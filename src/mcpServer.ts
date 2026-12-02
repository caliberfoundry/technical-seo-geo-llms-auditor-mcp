import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { auditPageSeoGeo } from './auditor.js';

export interface McpServerOptions {
  allowPrivateHosts?: boolean;
  onBillablePage?: () => Promise<{ allowed: boolean; reason?: string }>;
}

/**
 * Builds an MCP server exposing technical SEO, Schema.org, broken links, and AI-Search readiness tools.
 */
export function createSeoGeoMcpServer(options?: McpServerOptions): McpServer {
  const server = new McpServer({
    name: 'caliberfoundry-technical-seo-geo-auditor',
    version: '1.0.0',
  });

  server.registerTool(
    'audit_page_seo_geo',
    {
      title: 'Audit Page Technical SEO, Schema.org & GEO/AI Readiness',
      description: 'Use when running a full Technical SEO and Generative Engine Optimization (GEO) audit on a URL. Checks HTTP status, title, meta description, canonical, H1, Schema.org JSON-LD, OpenGraph/Twitter cards, /llms.txt, /sitemap.xml, robots.txt AI bots, and broken links, returning a 0-100 A-F scorecard.',
      inputSchema: {
        url: z.string().url().describe('Public HTTPS page URL to audit.'),
        checkBrokenLinks: z.boolean().optional().default(true).describe('Probe outgoing links for 4xx/5xx status codes.'),
        maxLinksPerPage: z.number().int().min(0).max(40).optional().default(10).describe('Max outgoing links to verify.'),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ url, checkBrokenLinks, maxLinksPerPage }) => {
      if (options?.onBillablePage) {
        const charge = await options.onBillablePage();
        if (!charge.allowed) {
          return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: 'charge_limit_reached', reason: charge.reason }) }] };
        }
      }
      const report = await auditPageSeoGeo({
        url,
        checkBrokenLinks,
        maxLinksPerPage,
        allowPrivateHosts: options?.allowPrivateHosts ?? false,
      });
      return { content: [{ type: 'text', text: JSON.stringify(report, null, 2) }] };
    }
  );

  server.registerTool(
    'check_site_ai_readiness',
    {
      title: 'Check Site AI Crawler & llms.txt Readiness',
      description: 'Use when quickly checking whether a domain is ready for AI search engines (ChatGPT, Claude, Perplexity). Inspects robots.txt rules for GPTBot/ClaudeBot/PerplexityBot/OAI-SearchBot/Google-Extended, /llms.txt, /sitemap.xml, and JSON-LD without crawling outgoing links.',
      inputSchema: {
        url: z.string().url().describe('Public website homepage URL.'),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ url }) => {
      if (options?.onBillablePage) {
        const charge = await options.onBillablePage();
        if (!charge.allowed) {
          return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: 'charge_limit_reached', reason: charge.reason }) }] };
        }
      }
      const report = await auditPageSeoGeo({
        url,
        checkBrokenLinks: false,
        maxLinksPerPage: 0,
        allowPrivateHosts: options?.allowPrivateHosts ?? false,
      });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                url: report.finalUrl,
                seoGeoScore: report.seoGeoScore,
                grade: report.grade,
                hasLlmsTxt: report.hasLlmsTxt,
                hasSitemapXml: report.hasSitemapXml,
                jsonLdTypes: report.jsonLdTypes,
                aiBotsAllowed: report.aiBotsAllowed,
                findings: report.findings,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  return server;
}
