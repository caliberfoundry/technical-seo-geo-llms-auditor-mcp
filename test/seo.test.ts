import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Actor, Dataset } from 'apify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { auditPageSeoGeo, extractJsonLdTypes } from '../src/auditor.js';
import { runBatchSeoGeoAudit, startStandbySeoGeoMcpServer } from '../src/main.js';
import { parseAiBotPermissions } from '../src/robots.js';

function textOf(res: { content?: unknown; toolResult?: unknown }): string {
  const items = (res.content ?? []) as Array<{ type: string; text?: string }>;
  return items[0]?.text ?? '';
}

test('parseAiBotPermissions and extractJsonLdTypes detect crawler blocks and Schema.org types', () => {
  const perms = parseAiBotPermissions(`
    User-agent: GPTBot
    Disallow: /
    User-agent: ClaudeBot
    Allow: /
    User-agent: *
    Allow: /
  `);
  assert.equal(perms.GPTBot, false);
  assert.equal(perms.ClaudeBot, true);
  assert.equal(perms.PerplexityBot, true);

  const types = extractJsonLdTypes('<script type="application/ld+json">{"@type":["Organization","WebSite"]}</script>');
  assert.deepEqual(types, ['Organization', 'WebSite']);
});

test('auditPageSeoGeo blocks private/SSRF targets when allowPrivateHosts is false', async () => {
  const report = await auditPageSeoGeo({
    url: 'http://127.0.0.1:8080/admin',
    allowPrivateHosts: false,
  });
  assert.equal(report.seoGeoScore, 0);
  assert.equal(report.grade, 'F');
  assert.match(report.error ?? '', /Blocked private IP/);
});

test('Standby Server Actor (/mcp) handles readiness probe, billing, and budget cutoff', async () => {
  const mockSite = http.createServer((req, res) => {
    if (req.url === '/robots.txt') { res.writeHead(200).end('User-agent: *\nAllow: /\n'); return; }
    if (req.url === '/llms.txt') { res.writeHead(200).end('# Example Corp\nMachine-readable docs summary.'); return; }
    if (req.url === '/sitemap.xml') { res.writeHead(200).end('<urlset><url><loc>http://example/</loc></url></urlset>'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html' }).end(`
      <html><head>
        <title>Example Corp — Production Engineering Platform</title>
        <meta name="description" content="Production engineering platform for distributed automated web intelligence." />
        <link rel="canonical" href="http://example/" />
        <meta property="og:title" content="Example Corp" />
        <script type="application/ld+json">{"@type":"SoftwareApplication"}</script>
      </head><body><h1>Example Corp</h1></body></html>
    `);
  });
  await new Promise<void>((resolve) => mockSite.listen(0, '127.0.0.1', resolve));
  const addr = mockSite.address() as AddressInfo;

  let allow = true;
  const standby = await startStandbySeoGeoMcpServer({
    port: 0,
    allowPrivateHosts: true,
    chargeFn: async () => (!allow ? { allowed: false, reason: 'Budget exhausted' } : { allowed: true }),
  });

  try {
    const probe = await fetch(`http://127.0.0.1:${standby.port}/`, {
      headers: { 'x-apify-container-server-readiness-probe': '1' },
    });
    assert.equal(probe.status, 200);

    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${standby.port}/mcp`));
    const client = new Client({ name: 'seo-standby-test', version: '1.0.0' });
    await client.connect(transport);

    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map((t) => t.name).sort(), ['audit_page_seo_geo', 'check_site_ai_readiness']);

    const res = await client.callTool({
      name: 'check_site_ai_readiness',
      arguments: { url: `http://127.0.0.1:${addr.port}/` },
    });
    const parsed = JSON.parse(textOf(res));
    assert.equal(parsed.hasLlmsTxt, true);
    assert.equal(parsed.hasSitemapXml, true);
    assert.deepEqual(parsed.jsonLdTypes, ['SoftwareApplication']);

    allow = false;
    const blocked = await client.callTool({
      name: 'audit_page_seo_geo',
      arguments: { url: `http://127.0.0.1:${addr.port}/` },
    });
    assert.equal(blocked.isError, true);
    assert.match(textOf(blocked), /charge_limit_reached/);
    await transport.close();
  } finally {
    await standby.close();
    await new Promise<void>((resolve) => mockSite.close(() => resolve()));
  }
});

test('Live integration + Batch Dataset & SUMMARY KVS test on caliberfoundry.com', async () => {
  const tmpStorage = await fs.mkdtemp(path.join(os.tmpdir(), 'apify-seo-geo-test-'));
  process.env.CRAWLEE_STORAGE_DIR = tmpStorage;
  process.env.APIFY_LOCAL_STORAGE_DIR = tmpStorage;

  try {
    await Actor.init({ gracefulShutdown: false });
    const summary = await runBatchSeoGeoAudit({
      urls: ['https://caliberfoundry.com'],
      checkBrokenLinks: false,
      maxLinksPerPage: 0,
      timeoutMs: 8000,
    });
    assert.equal(summary.audited, 1);

    const dataset = await Dataset.open();
    const { items } = await dataset.getData();
    assert.equal(items.length, 1);
    assert.equal(items[0].httpStatus, 200);
    assert.ok(Number(items[0].seoGeoScore) >= 40);

    const kvsSummary = await Actor.getValue<Record<string, unknown>>('SUMMARY');
    assert.deepEqual(kvsSummary, { audited: 1, stoppedByBudget: false });
  } finally {
    await Actor.exit({ exit: false });
    delete process.env.CRAWLEE_STORAGE_DIR;
    delete process.env.APIFY_LOCAL_STORAGE_DIR;
    await fs.rm(tmpStorage, { recursive: true, force: true });
  }
});
