import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { Actor, log } from 'apify';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { auditPageSeoGeo } from './auditor.js';
import { createSeoGeoMcpServer } from './mcpServer.js';

const ActorInputSchema = z.object({
  urls: z.array(z.string().min(4)).min(1).max(200),
  checkBrokenLinks: z.boolean().optional().default(true),
  maxLinksPerPage: z.number().int().min(0).max(40).optional().default(10),
  timeoutMs: z.number().int().min(1000).max(30000).optional().default(8000),
});

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > 1024 * 1024) throw new Error('Request payload exceeds 1MB limit');
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text ? JSON.parse(text) : undefined;
}

/**
 * Starts the Apify Standby Server Actor HTTP listener at /mcp with multi-tenant PPE billing.
 */
export async function startStandbySeoGeoMcpServer(options?: {
  port?: number;
  allowPrivateHosts?: boolean;
  chargeFn?: (requestId?: string) => Promise<{ allowed: boolean; reason?: string }>;
}): Promise<{ httpServer: http.Server; port: number; close: () => Promise<void> }> {
  const targetPort = options?.port ?? (Actor.config.get('standbyPort') || 8080);
  const chargeFn =
    options?.chargeFn ??
    (async (requestId?: string) => {
      const pricingInfo = Actor.getChargingManager().getPricingInfo();
      if (!pricingInfo.isPayPerEvent) return { allowed: true };
      const res = await Actor.charge({
        eventName: 'page-audited',
        count: 1,
        requestId,
        idempotencyKey: requestId ? `req-${requestId}-${crypto.randomUUID()}` : crypto.randomUUID(),
      });
      return res.chargedCount < 1 ? { allowed: false, reason: 'Pay-per-event budget limit reached.' } : { allowed: true };
    });

  const httpServer = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.headers['x-apify-container-server-readiness-probe']) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('Readiness probe OK\n');
      return;
    }
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    if (reqUrl.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', mode: 'standby-mcp' }));
      return;
    }
    if (reqUrl.pathname !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found', expectedMcpPath: '/mcp' }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'method_not_allowed', message: 'Standby /mcp expects POST JSON-RPC.' }));
      return;
    }
    const reqIdHdr = req.headers['x-actor-request-id'] ?? req.headers['x-apify-request-id'];
    const apifyRequestId = Array.isArray(reqIdHdr) ? reqIdHdr[0] : reqIdHdr;

    try {
      const parsedBody = await readJsonBody(req);
      const server = createSeoGeoMcpServer({
        allowPrivateHosts: options?.allowPrivateHosts ?? process.env.ALLOW_PRIVATE_FETCH === 'true',
        onBillablePage: () => chargeFn(apifyRequestId),
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    } catch (err) {
      log.error('Standby SEO/GEO MCP request failed', { error: err instanceof Error ? err.message : String(err) });
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'internal_error' }));
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(targetPort, () => {
      httpServer.removeListener('error', reject);
      resolve();
    });
  });

  const addr = httpServer.address();
  return {
    httpServer,
    port: typeof addr === 'object' && addr ? addr.port : targetPort,
    close: () => new Promise<void>((resolve, reject) => httpServer.close((e) => (e ? reject(e) : resolve()))),
  };
}

/**
 * Executes batch SEO & GEO audits across target URLs with PPE billing and SUMMARY record.
 */
export async function runBatchSeoGeoAudit(
  rawInput: unknown,
  allowPrivateHosts = false
): Promise<{ audited: number; stoppedByBudget: boolean }> {
  const inputObj = rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  const parsed = ActorInputSchema.parse({
    ...inputObj,
    urls:
      Array.isArray(inputObj.urls) && inputObj.urls.length > 0
        ? inputObj.urls
        : ['https://caliberfoundry.com', 'https://apify.com'],
  });

  const isPayPerEvent = Actor.getChargingManager().getPricingInfo().isPayPerEvent;
  let audited = 0;
  let stoppedByBudget = false;

  for (const url of parsed.urls) {
    let limitReached = false;
    if (isPayPerEvent) {
      const charge = await Actor.charge({
        eventName: 'page-audited',
        count: 1,
        idempotencyKey: `seo-${crypto.createHash('sha256').update(url).digest('hex').slice(0, 12)}-${audited}`,
      });
      if (charge.chargedCount < 1) {
        stoppedByBudget = true;
        break;
      }
      limitReached = charge.eventChargeLimitReached;
    }

    const report = await auditPageSeoGeo({
      url,
      checkBrokenLinks: parsed.checkBrokenLinks,
      maxLinksPerPage: parsed.maxLinksPerPage,
      timeoutMs: parsed.timeoutMs,
      allowPrivateHosts,
    });
    await Actor.pushData(report);
    audited += 1;

    if (limitReached) {
      stoppedByBudget = audited < parsed.urls.length;
      break;
    }
  }

  const summary = { audited, stoppedByBudget };
  await Actor.setValue('SUMMARY', summary);
  return summary;
}

async function main(): Promise<void> {
  await Actor.init();
  const isStandby = process.env.APIFY_META_ORIGIN === 'STANDBY' || process.env.MCP_STANDBY_MODE === 'true';
  if (isStandby) {
    const standby = await startStandbySeoGeoMcpServer();
    log.info('Technical SEO & GEO Auditor running in Standby MCP mode', { port: standby.port });
    const shutdown = async () => {
      await standby.close();
      await Actor.exit();
    };
    process.once('SIGINT', () => void shutdown());
    process.once('SIGTERM', () => void shutdown());
    return;
  }
  try {
    const rawInput = await Actor.getInput();
    const summary = await runBatchSeoGeoAudit(rawInput, process.env.ALLOW_PRIVATE_FETCH === 'true');
    log.info('Batch SEO/GEO audit finished', summary);
  } finally {
    await Actor.exit();
  }
}

const isEntrypoint = process.argv[1]?.endsWith('main.js') || process.argv[1]?.endsWith('main.ts');
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
