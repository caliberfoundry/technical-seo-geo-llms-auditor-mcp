export const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ClaudeBot',
  'PerplexityBot',
  'Google-Extended',
  'CCBot',
] as const;

export type AiCrawlerName = (typeof AI_CRAWLERS)[number];

/**
 * Evaluates whether major AI search & training crawlers are allowed root access (/) by robots.txt.
 */
export function parseAiBotPermissions(robotsTxt: string): Record<AiCrawlerName, boolean> {
  const lines = robotsTxt
    .split(/\r?\n/)
    .map((l) => l.split('#')[0].trim())
    .filter(Boolean);

  const rulesByAgent = new Map<string, Array<{ type: 'allow' | 'disallow'; path: string }>>();
  let currentAgents: string[] = [];

  for (const line of lines) {
    const uaMatch = line.match(/^user-agent:\s*(.+)$/i);
    if (uaMatch) {
      currentAgents = [uaMatch[1].trim().toLowerCase()];
      for (const ag of currentAgents) {
        if (!rulesByAgent.has(ag)) rulesByAgent.set(ag, []);
      }
      continue;
    }
    const disMatch = line.match(/^disallow:\s*(.*)$/i);
    if (disMatch && currentAgents.length > 0) {
      for (const ag of currentAgents) rulesByAgent.get(ag)?.push({ type: 'disallow', path: disMatch[1].trim() });
      continue;
    }
    const allowMatch = line.match(/^allow:\s*(.*)$/i);
    if (allowMatch && currentAgents.length > 0) {
      for (const ag of currentAgents) rulesByAgent.get(ag)?.push({ type: 'allow', path: allowMatch[1].trim() });
    }
  }

  const isAllowed = (agent: string): boolean => {
    const specific = rulesByAgent.get(agent.toLowerCase());
    const wildcard = rulesByAgent.get('*') ?? [];
    const rules = specific && specific.length > 0 ? specific : wildcard;
    if (rules.length === 0) return true;
    const blocksRoot = rules.some((r) => r.type === 'disallow' && (r.path === '/' || r.path === '/*'));
    const explicitlyAllowsRoot = rules.some((r) => r.type === 'allow' && r.path === '/');
    return explicitlyAllowsRoot || !blocksRoot;
  };

  return {
    GPTBot: isAllowed('GPTBot'),
    'OAI-SearchBot': isAllowed('OAI-SearchBot'),
    ClaudeBot: isAllowed('ClaudeBot'),
    PerplexityBot: isAllowed('PerplexityBot'),
    'Google-Extended': isAllowed('Google-Extended'),
    CCBot: isAllowed('CCBot'),
  };
}
