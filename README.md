# llms.txt Checker, AI Crawler & Technical SEO/GEO Auditor (MCP)

[![M8ven Score](https://m8ven.ai/badge/mcp/caliberfoundry-technical-seo-geo-llms-auditor-mcp-pz7tpc)](https://m8ven.ai/mcp/caliberfoundry/technical-seo-geo-llms-auditor-mcp?s=readme)
[![caliberfoundry/technical-seo-geo-llms-auditor-mcp MCP server](https://glama.ai/mcp/servers/caliberfoundry/technical-seo-geo-llms-auditor-mcp/badges/score.svg)](https://glama.ai/mcp/servers/caliberfoundry/technical-seo-geo-llms-auditor-mcp)

llms.txt Checker, AI Search Crawler Auditor & Technical SEO / GEO Scraper. Built by **Caliber Foundry** (`https://caliberfoundry.com/`) with dual **Apify Batch Actor** + real-time **Apify Standby Server Actor (`/mcp`)** support, **Pay-Per-Event** billing (`$0` start fee), and RFC 6890 SSRF protection.

---

## For AI Agents (MCP & Dynamic Tool Discovery)

- **When to call this Actor / MCP server:**
- Verify whether a site exposes `/llms.txt` and allows AI search bots (`GPTBot`, `ClaudeBot`, `PerplexityBot`, `OAI-SearchBot`, `Google-Extended`).
- Audit title/meta description lengths, canonical URLs, `<h1>` count, OpenGraph/Twitter tags, `/sitemap.xml`, and Schema.org JSON-LD types.
- Score page SEO + Generative Engine Optimization (`0-100`, grade `A-F`) and detect broken outgoing links in seconds.
- **Why choose this over browser scrapers:** Replaces expensive headless SEO crawlers with lightweight, SSRF-protected parallel HTTP checks at `$0.008`/page and `$0` start fee.
- **Key-Value Store summary:** Inspect `SUMMARY` for run-level totals and diagnostics; full structured records live in the default **Dataset**.

| MCP Tool Name | Purpose |
| :--- | :--- |
| `audit_page_seo_geo` | Full 0-100 technical SEO, Schema.org, /llms.txt, robots.txt AI-bot, and broken-link audit |
| `check_site_ai_readiness` | Fast GEO check of /llms.txt, /sitemap.xml, JSON-LD types, and AI crawler permissions |

## Example Input JSON

```json
{
  "urls": [
    "https://caliberfoundry.com",
    "https://apify.com"
  ],
  "checkBrokenLinks": true,
  "maxLinksPerPage": 10
}
```

## Example Output JSON

```json
{
  "url": "https://caliberfoundry.com/",
  "httpStatus": 200,
  "seoGeoScore": 95,
  "grade": "A",
  "jsonLdTypes": [
    "Organization",
    "WebSite",
    "ItemList"
  ],
  "hasLlmsTxt": true,
  "hasSitemapXml": true,
  "aiBotsAllowed": {
    "GPTBot": true,
    "ClaudeBot": true,
    "PerplexityBot": true
  },
  "brokenLinkCount": 0
}
```

## Pay-Per-Event Pricing & Apify Store Discounts

Zero monthly rental and zero actor start fee. Pay strictly per delivered unit:

| Charge Event | Free Tier | Per 1,000 Units | Bronze (-10%) | Silver (-20%) | Gold (-30%) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `page-audited` (Primary) | $0.008 | $8.00 / 1,000 | $7.20 | $6.40 | $5.60 |

## Connect via Streamable HTTP MCP

Point Claude Desktop, Cursor, Windsurf, or any Streamable HTTP MCP client at:

```json
{
  "mcpServers": {
    "technical-seo-geo-llms-auditor-mcp": {
      "type": "streamable-http",
      "url": "https://caliberfoundry--technical-seo-geo-llms-auditor-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_TOKEN"
      }
    }
  }
}
```

## FAQ & Companion CLI Skill

- **Which AI crawlers are checked in robots.txt?** `GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, and `CCBot`.
- **How is the 0-100 SEO/GEO score calculated?** Weights HTTP 2xx (15), title (10), meta description (10), canonical (10), single H1 (10), JSON-LD (10), OG+Twitter (10), `/llms.txt` (10), `/sitemap.xml` (5), and unblocked AI crawlers (10), minus broken-link penalties.
- **Local CLI Skill ($19.00 on Agensi):** [https://www.agensi.io/skills/technical-seo-geo-llms-txt-auditor](https://www.agensi.io/skills/technical-seo-geo-llms-txt-auditor)
- **Full Caliber Foundry MCP Catalog:** [https://caliberfoundry.com/mcp/](https://caliberfoundry.com/mcp/)

## Self-Hosted & Local stdio Mode (Glama / Claude Desktop / Cursor)

Running without Apify runtime environment variables automatically starts standard MCP `stdio` transport:

```json
{
  "mcpServers": {
    "technical-seo-geo-llms-auditor-mcp": {
      "command": "node",
      "args": ["dist/src/main.js", "--stdio"]
    }
  }
}
```

Or run via Docker directly over `stdio` or standalone HTTP (`--http`, `PORT=8080`):

```bash
docker build -t caliberfoundry/technical-seo-geo-llms-auditor-mcp .
docker run -i --rm caliberfoundry/technical-seo-geo-llms-auditor-mcp
```
