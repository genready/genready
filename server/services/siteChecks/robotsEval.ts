/**
 * Minimal RFC 9309-style robots.txt evaluator.
 * Group selection: a bot uses its own user-agent group if one exists,
 * otherwise the '*' group. Rule matching: longest path prefix wins;
 * on equal length, Allow beats Disallow. Empty Disallow means allow-all.
 */

interface RobotsRule {
  allow: boolean;
  path: string;
}

export interface RobotsRules {
  groups: Map<string, RobotsRule[]>;
}

export function parseRobots(content: string): RobotsRules {
  const groups = new Map<string, RobotsRule[]>();
  let currentAgents: string[] = [];
  let lastWasAgent = false;

  for (const rawLine of content.split('\n')) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === 'user-agent') {
      if (!lastWasAgent) currentAgents = [];
      currentAgents.push(value.toLowerCase());
      for (const agent of currentAgents) {
        if (!groups.has(agent)) groups.set(agent, []);
      }
      lastWasAgent = true;
    } else if (field === 'allow' || field === 'disallow') {
      lastWasAgent = false;
      if (field === 'disallow' && value === '') continue; // empty disallow = allow all
      for (const agent of currentAgents) {
        groups.get(agent)?.push({ allow: field === 'allow', path: value });
      }
    } else {
      lastWasAgent = false;
    }
  }
  return { groups };
}

const REGEX_METACHARS = /[.+?^${}()|[\]\\]/g;

/**
 * Converts a robots.txt rule path into a regex that matches it as a pattern:
 * - `*` matches any sequence of characters
 * - a trailing `$` anchors the match to the end of the path
 * - everything else is matched literally, anchored at the start
 */
function ruleToRegExp(rulePath: string): RegExp {
  const hasEndAnchor = rulePath.endsWith('$');
  const body = hasEndAnchor ? rulePath.slice(0, -1) : rulePath;
  const pattern = body
    .split('*')
    .map((segment) => segment.replace(REGEX_METACHARS, '\\$&'))
    .join('.*');
  return new RegExp(`^${pattern}${hasEndAnchor ? '$' : ''}`);
}

export function isAllowed(rules: RobotsRules, bot: string, path: string): boolean {
  const group = rules.groups.get(bot.toLowerCase()) ?? rules.groups.get('*');
  if (!group || group.length === 0) return true;

  let best: RobotsRule | null = null;
  for (const rule of group) {
    if (!ruleToRegExp(rule.path).test(path)) continue;
    if (
      best === null ||
      rule.path.length > best.path.length ||
      (rule.path.length === best.path.length && rule.allow && !best.allow)
    ) {
      best = rule;
    }
  }
  return best === null ? true : best.allow;
}
