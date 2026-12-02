import { parseAiBotPermissions, type AiCrawlerName } from './robots.js';
import { assertSafePublicUrl } from './ssrf.js';

export interface BrokenLinkItem {
  url: string;
  status: number | null;
  error: string | null;
}

export interface SeoGeoAuditReport {
  url: string;
  finalUrl: string;
  httpStatus: number | null;
  seoGeoScore: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  title: string | null;
  titleLength: number;
  metaDescriptionLength: number;
  canonicalUrl: string | null;
  h1Count: number;
  jsonLdTypes: string[];
  hasOpenGraph: boolean;
  hasTwitterCard: boolean;
  hasLlmsTxt: boolean;
  hasSitemapXml: boolean;
  aiBotsAllowed: Record<AiCrawlerName, boolean>;
  linksChecked: number;
  brokenLinkCount: number;
  brokenLinks: BrokenLinkItem[];
  findings: string[];
  error: string | null;
  auditedAt: string;
}

const USER_AGENT = 'CaliberFoundrySeoGeoBot/1.0 (+https://caliberfoundry.com)';

function collectJsonLdTypes(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdTypes(item, out);
    return;
  }
  if (!node || typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  if (typeof obj['@type'] === 'string') out.add(obj['@type']);
  else if (Array.isArray(obj['@type'])) {
    for (const t of obj['@type']) if (typeof t === 'string') out.add(t);
  }
  if (obj['@graph']) collectJsonLdTypes(obj['@graph'], out);
}

/**
 * Extracts Schema.org JSON-LD @type names from script[type="application/ld+json"] blocks.
 */
export function extractJsonLdTypes(html: string): string[] {
  const types = new Set<string>();
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    try {
      collectJsonLdTypes(JSON.parse(m[1].trim()), types);
    } catch {
      // Ignore malformed JSON-LD blocks cleanly
    }
  }
  return Array.from(types);
}

/**
 * Audits a URL for technical SEO elements, JSON-LD Schema.org, outgoing broken links, /llms.txt, and AI bot rules.
 */
export async function auditPageSeoGeo(options: {
  url: string;
  checkBrokenLinks?: boolean;
  maxLinksPerPage?: number;
  timeoutMs?: number;
  allowPrivateHosts?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<SeoGeoAuditReport> {
  const auditedAt = new Date().toISOString();
  const timeoutMs = options.timeoutMs ?? 8000;
  const fetchImpl = options.fetchImpl ?? fetch;

  const defaultBots: Record<AiCrawlerName, boolean> = {
    GPTBot: true,
    'OAI-SearchBot': true,
    ClaudeBot: true,
    PerplexityBot: true,
    'Google-Extended': true,
    CCBot: true,
  };

  let parsedUrl: URL;
  try {
    parsedUrl = await assertSafePublicUrl(options.url, options.allowPrivateHosts ?? false);
  } catch (err) {
    return {
      url: options.url,
      finalUrl: options.url,
      httpStatus: null,
      seoGeoScore: 0,
      grade: 'F',
      title: null,
      titleLength: 0,
      metaDescriptionLength: 0,
      canonicalUrl: null,
      h1Count: 0,
      jsonLdTypes: [],
      hasOpenGraph: false,
      hasTwitterCard: false,
      hasLlmsTxt: false,
      hasSitemapXml: false,
      aiBotsAllowed: defaultBots,
      linksChecked: 0,
      brokenLinkCount: 0,
      brokenLinks: [],
      findings: ['Blocked or invalid target URL'],
      error: err instanceof Error ? err.message : String(err),
      auditedAt,
    };
  }

  let finalUrl = parsedUrl.toString();
  let httpStatus: number | null = null;
  let html = '';
  let rootError: string | null = null;

  try {
    const res = await fetchImpl(finalUrl, {
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    httpStatus = res.status;
    finalUrl = res.url || finalUrl;
    html = (await res.text()).slice(0, 600000);
  } catch (err) {
    rootError = err instanceof Error ? err.message : String(err);
  }

  const origin = new URL(finalUrl).origin;
  const [robotsRes, llmsRes, sitemapRes] = await Promise.allSettled([
    fetchImpl(`${origin}/robots.txt`, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(Math.min(timeoutMs, 4000)) }),
    fetchImpl(`${origin}/llms.txt`, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(Math.min(timeoutMs, 4000)) }),
    fetchImpl(`${origin}/sitemap.xml`, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(Math.min(timeoutMs, 4000)) }),
  ]);

  let aiBotsAllowed = defaultBots;
  if (robotsRes.status === 'fulfilled' && robotsRes.value.ok) {
    aiBotsAllowed = parseAiBotPermissions(await robotsRes.value.text());
  }

  let hasLlmsTxt = false;
  if (llmsRes.status === 'fulfilled' && llmsRes.value.ok) {
    const txt = await llmsRes.value.text();
    hasLlmsTxt = txt.trim().length > 20 && !/<html/i.test(txt.slice(0, 200));
  }

  let hasSitemapXml = false;
  if (sitemapRes.status === 'fulfilled' && sitemapRes.value.ok) {
    const sm = await sitemapRes.value.text();
    hasSitemapXml = /<(?:urlset|sitemapindex)\b/i.test(sm.slice(0, 1200));
  }

  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim() || null;
  const metaDesc =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)?.[1]?.trim() ||
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i)?.[1]?.trim() ||
    '';
  const canonicalUrl =
    html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)?.[1]?.trim() ||
    html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i)?.[1]?.trim() ||
    null;
  const h1Count = [...html.matchAll(/<h1\b/gi)].length;
  const jsonLdTypes = extractJsonLdTypes(html);
  const hasOpenGraph = /<meta[^>]+property=["']og:(?:title|description|type)["']/i.test(html);
  const hasTwitterCard = /<meta[^>]+name=["']twitter:card["']/i.test(html);

  const brokenLinks: BrokenLinkItem[] = [];
  let linksChecked = 0;

  if ((options.checkBrokenLinks ?? true) && html && (options.maxLinksPerPage ?? 10) > 0) {
    const rawHrefs = [...html.matchAll(/<a\b[^>]+href=["']([^"'#]+)["']/gi)].map((m) => m[1].trim());
    const candidates: string[] = [];
    const seenLinks = new Set<string>();
    for (const href of rawHrefs) {
      if (/^(mailto:|tel:|javascript:)/i.test(href)) continue;
      try {
        const resolved = new URL(href, finalUrl);
        if ((resolved.protocol === 'http:' || resolved.protocol === 'https:') && !seenLinks.has(resolved.href)) {
          seenLinks.add(resolved.href);
          candidates.push(resolved.href);
        }
      } catch {
        // Skip malformed href
      }
      if (candidates.length >= (options.maxLinksPerPage ?? 10)) break;
    }

    await Promise.all(
      candidates.map(async (linkUrl) => {
        try {
          await assertSafePublicUrl(linkUrl, options.allowPrivateHosts ?? false);
          linksChecked += 1;
          const r = await fetchImpl(linkUrl, {
            method: 'HEAD',
            headers: { 'user-agent': USER_AGENT },
            redirect: 'follow',
            signal: AbortSignal.timeout(Math.min(timeoutMs, 5000)),
          });
          if (r.status === 405 || r.status === 403) {
            const getR = await fetchImpl(linkUrl, {
              headers: { 'user-agent': USER_AGENT },
              redirect: 'follow',
              signal: AbortSignal.timeout(Math.min(timeoutMs, 5000)),
            });
            if (getR.status >= 400 && getR.status !== 403) brokenLinks.push({ url: linkUrl, status: getR.status, error: null });
          } else if (r.status >= 400) {
            brokenLinks.push({ url: linkUrl, status: r.status, error: null });
          }
        } catch (err) {
          if (!(err instanceof Error && err.name === 'UnsafeUrlError')) {
            brokenLinks.push({ url: linkUrl, status: null, error: err instanceof Error ? err.message : String(err) });
          }
        }
      })
    );
  }

  const findings: string[] = [];
  let score = 100;
  if (!httpStatus || httpStatus >= 400) {
    score = 0;
    findings.push(`HTTP fetch failed (${httpStatus ?? rootError ?? 'error'})`);
  } else {
    if (!title || title.length < 15 || title.length > 70) { score -= 12; findings.push('Title tag missing or outside optimal 15–70 chars'); }
    if (!metaDesc || metaDesc.length < 50 || metaDesc.length > 170) { score -= 10; findings.push('Meta description missing or outside 50–170 chars'); }
    if (!canonicalUrl) { score -= 8; findings.push('Missing rel=canonical tag'); }
    if (h1Count !== 1) { score -= 8; findings.push(`Expected 1 H1 tag, found ${h1Count}`); }
    if (jsonLdTypes.length === 0) { score -= 12; findings.push('No Schema.org JSON-LD structured data detected'); }
    if (!hasOpenGraph) { score -= 6; findings.push('Missing Open Graph metadata'); }
    if (!hasSitemapXml) { score -= 8; findings.push('No /sitemap.xml detected'); }
    if (!hasLlmsTxt) { score -= 8; findings.push('No /llms.txt AI discovery manifest found'); }
    const blockedAi = Object.entries(aiBotsAllowed).filter(([, ok]) => !ok).map(([bot]) => bot);
    if (blockedAi.length > 0) { score -= 10; findings.push(`AI crawlers blocked in robots.txt: ${blockedAi.join(', ')}`); }
    if (brokenLinks.length > 0) { score -= Math.min(20, brokenLinks.length * 5); findings.push(`${brokenLinks.length} broken outgoing link(s) detected`); }
  }

  const clamped = Math.max(0, Math.min(100, score));
  const grade: SeoGeoAuditReport['grade'] = clamped >= 90 ? 'A' : clamped >= 75 ? 'B' : clamped >= 60 ? 'C' : clamped >= 40 ? 'D' : 'F';

  return {
    url: options.url,
    finalUrl,
    httpStatus,
    seoGeoScore: clamped,
    grade,
    title,
    titleLength: title?.length ?? 0,
    metaDescriptionLength: metaDesc.length,
    canonicalUrl,
    h1Count,
    jsonLdTypes,
    hasOpenGraph,
    hasTwitterCard,
    hasLlmsTxt,
    hasSitemapXml,
    aiBotsAllowed,
    linksChecked,
    brokenLinkCount: brokenLinks.length,
    brokenLinks,
    findings,
    error: rootError,
    auditedAt,
  };
}
