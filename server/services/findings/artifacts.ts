/**
 * Generates the files a deterministic fix actually needs: robots.txt,
 * llms.txt and a JSON-LD block, ready to commit.
 *
 * Two rules hold everywhere here, and they are what make these safe to write
 * into someone else's repository:
 *
 *   1. Never invent a fact. A date, an author, a description of what a company
 *      does: if we did not measure it, it goes in as TODO and `needsHumanInput`
 *      is set. A plausible-looking wrong answer is worse than a blank.
 *   2. Never widen access the owner did not ask for. A blanket `Disallow: /`
 *      stays exactly as written; AI crawlers get their own explicit groups.
 *      What any other crawler may read never changes, and a path blocked for
 *      every crawler (through `User-agent: *`) is left for the owner to judge.
 *
 * Pure string work: callers gather the inputs.
 */

import { isAllowed, parseRobots } from '../siteChecks/robotsEval';

/** The crawlers the analyzer scores against. */
export const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-User',
  'PerplexityBot',
  'Google-Extended',
] as const;

export interface GeneratedArtifact {
  kind: 'robots_txt' | 'llms_txt' | 'jsonld';
  filename: string;
  contentType: string;
  content: string;
  /** False when the current file already does the right thing. */
  changed: boolean;
  /** True when the file embeds text taken from the site. */
  containsSiteText: boolean;
  /** True when a TODO is left for a person to fill in. */
  needsHumanInput: boolean;
  /** What was changed, and what is left to do. */
  notes: string[];
  /**
   * Short lines safe to show someone who cannot see the file: bot names,
   * field names and our own wording only, never text read from the site.
   */
  summary: string[];
  /** Set only when robots.txt could not be read, so nothing was generated. */
  unreadable?: true;
}

// ── robots.txt ─────────────────────────────────────────────────────────────

interface RobotsInput {
  /** The file as served today, or null when there is none. */
  current: string | null;
  sitemapUrl?: string;
  bots?: readonly string[];
  /**
   * Path of the scanned page. When given, AI crawlers kept off it by their
   * own rules are let in to that page only.
   */
  pagePath?: string;
}

interface ParsedLine {
  raw: string;
  field: string | null;
  value: string;
}

function parseLines(text: string): ParsedLine[] {
  return text.split(/\r?\n/).map((raw) => {
    const withoutComment = raw.replace(/#.*$/, '').trim();
    const colon = withoutComment.indexOf(':');
    if (colon === -1) return { raw, field: null, value: '' };
    return {
      raw,
      field: withoutComment.slice(0, colon).trim().toLowerCase(),
      value: withoutComment.slice(colon + 1).trim(),
    };
  });
}

/** Does this disallow value block the whole site? */
function blocksEverything(value: string): boolean {
  return value === '/' || value === '/*';
}

interface RobotsGroup {
  agentLines: number[];
  ruleLines: number[];
  lastLine: number;
}

/**
 * Groups the way robots.txt defines them: one or more user-agent lines, then
 * the rules under them. Blank and comment lines do not end a group.
 */
function findGroups(lines: ParsedLine[]): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let previousWasAgent = false;
  lines.forEach((line, i) => {
    if (line.field === 'user-agent') {
      if (!previousWasAgent || current === null) {
        current = { agentLines: [], ruleLines: [], lastLine: i };
        groups.push(current);
      }
      current.agentLines.push(i);
      current.lastLine = i;
      previousWasAgent = true;
      return;
    }
    if (line.field === null) return;
    previousWasAgent = false;
    if (current !== null && (line.field === 'allow' || line.field === 'disallow')) {
      current.ruleLines.push(i);
      current.lastLine = i;
    }
  });
  return groups;
}

function groupText(lines: ParsedLine[], group: RobotsGroup): string {
  return [...group.agentLines, ...group.ruleLines].map((i) => lines[i].raw).join('\n');
}

function canonicalBot(bots: readonly string[], value: string): string {
  return bots.find((b) => b.toLowerCase() === value.toLowerCase()) ?? value;
}

/**
 * An AI crawler listed in the same group as another crawler can't have its
 * rules changed without changing the other crawler's too. When that group
 * blocks the whole site, or the scanned page, give the AI crawlers a copy of
 * the group's rules of their own. The other crawlers keep the original group,
 * minus the AI user-agent lines, so what they may read is unchanged.
 */
function splitSharedGroups(
  text: string,
  bots: readonly string[],
  botSet: ReadonlySet<string>,
  pagePath: string | null,
): { text: string; moved: string[] } {
  const lines = parseLines(text);
  const remove = new Set<number>();
  const insertAfter = new Map<number, string[]>();
  const moved: string[] = [];

  for (const group of findGroups(lines)) {
    const ai = group.agentLines.filter((i) => botSet.has(lines[i].value.toLowerCase()));
    if (ai.length === 0 || ai.length === group.agentLines.length) continue;

    const blocksSite = group.ruleLines.some(
      (i) => lines[i].field === 'disallow' && blocksEverything(lines[i].value),
    );
    const own = parseRobots(groupText(lines, group));
    const blocksPage =
      pagePath !== null && ai.some((i) => !isAllowed(own, lines[i].value, pagePath));
    if (!blocksSite && !blocksPage) continue;

    for (const i of ai) {
      remove.add(i);
      moved.push(canonicalBot(bots, lines[i].value));
    }
    insertAfter.set(group.lastLine, [
      '',
      ...ai.map((i) => lines[i].raw),
      ...group.ruleLines.map((i) => lines[i].raw),
    ]);
  }

  if (moved.length === 0) return { text, moved };
  const out: string[] = [];
  lines.forEach((line, i) => {
    if (!remove.has(i)) out.push(line.raw);
    const extra = insertAfter.get(i);
    if (extra) out.push(...extra);
  });
  return { text: out.join('\n'), moved };
}

/** A literal path robots.txt will not read as a pattern (`*`, `$`) or a comment. */
const LITERAL_PATH = /^\/[^\s*$#]*$/;

/**
 * Lets AI crawlers read the scanned page when their own (AI-only) groups keep
 * them off it: an `Allow: <path>$` rule matches that page exactly and nothing
 * else, so every other path they were kept off stays blocked. Crawlers that
 * only follow `User-agent: *` are left alone; that block applies to everyone.
 */
function allowPage(
  text: string,
  bots: readonly string[],
  botSet: ReadonlySet<string>,
  pagePath: string,
): { text: string; allowed: string[] } {
  const lines = parseLines(text);
  const rules = parseRobots(text);
  const groups = findGroups(lines);
  const insertAfter = new Set<number>();
  const candidates: string[] = [];

  for (const bot of bots) {
    const key = bot.toLowerCase();
    if (!rules.groups.has(key) || isAllowed(rules, bot, pagePath)) continue;
    const own = groups.filter(
      (g) =>
        g.agentLines.some((i) => lines[i].value.toLowerCase() === key) &&
        g.agentLines.every((i) => botSet.has(lines[i].value.toLowerCase())),
    );
    if (own.length === 0) continue;
    for (const g of own) insertAfter.add(g.agentLines[g.agentLines.length - 1]);
    candidates.push(bot);
  }
  if (candidates.length === 0) return { text, allowed: [] };

  const out: string[] = [];
  lines.forEach((line, i) => {
    out.push(line.raw);
    if (insertAfter.has(i)) out.push(`Allow: ${pagePath}$`);
  });
  const result = out.join('\n');
  const after = parseRobots(result);
  const allowed = candidates.filter((bot) => isAllowed(after, bot, pagePath));
  return allowed.length > 0 ? { text: result, allowed } : { text, allowed: [] };
}

const MAX_NAMED_BOTS = 5;

/** "A, B and 3 more AI crawlers" keeps a summary line readable. */
export function nameBots(names: readonly string[]): string {
  if (names.length <= MAX_NAMED_BOTS) return names.join(', ');
  const rest = names.length - MAX_NAMED_BOTS;
  return `${names.slice(0, MAX_NAMED_BOTS).join(', ')} and ${rest} more AI crawlers`;
}

const NO_SITE_WIDE_BLOCKS = 'No site-wide AI crawler blocks to remove.';

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function generateRobotsTxt(input: RobotsInput): GeneratedArtifact {
  const bots = input.bots ?? AI_CRAWLERS;
  const notes: string[] = [];

  if (input.current === null || input.current.trim() === '') {
    const lines = [
      '# Allow AI crawlers to read the site.',
      'User-agent: *',
      'Allow: /',
      '',
      ...(input.sitemapUrl ? [`Sitemap: ${input.sitemapUrl}`, ''] : []),
    ];
    notes.push('There was no robots.txt, so this is a new file that allows every crawler.');
    if (input.sitemapUrl) notes.push('Added the sitemap line.');
    return {
      kind: 'robots_txt',
      filename: 'robots.txt',
      contentType: 'text/plain',
      content: lines.join('\n'),
      changed: true,
      containsSiteText: false,
      needsHumanInput: false,
      notes,
      summary: [
        'Creates a robots.txt that lets every crawler in',
        ...(input.sitemapUrl ? ['Adds your sitemap'] : []),
      ],
    };
  }

  const botSet = new Set(bots.map((b) => b.toLowerCase()));
  const pagePath =
    input.pagePath !== undefined && LITERAL_PATH.test(input.pagePath) ? input.pagePath : null;
  const split = splitSharedGroups(input.current, bots, botSet, pagePath);
  const lines = parseLines(split.text);
  const output: string[] = [];
  const unblocked: string[] = [];
  let sitemapAdded = false;

  // Which group each line belongs to, so a Disallow can be judged by the
  // user-agents above it.
  let currentAgents: string[] = [];
  let previousWasAgent = false;
  let wildcardBlocksAll = false;

  for (const line of lines) {
    if (line.field === 'user-agent') {
      if (!previousWasAgent) currentAgents = [];
      currentAgents.push(line.value.toLowerCase());
      previousWasAgent = true;
      output.push(line.raw);
      continue;
    }
    previousWasAgent = false;

    if (line.field === 'disallow' && blocksEverything(line.value)) {
      const aiAgents = currentAgents.filter((agent) => botSet.has(agent));
      // Only flip the rule when the group is exclusively AI crawlers.
      if (aiAgents.length > 0 && aiAgents.length === currentAgents.length) {
        output.push(line.raw.replace(/disallow/i, 'Allow'));
        for (const agent of aiAgents) {
          const name = bots.find((b) => b.toLowerCase() === agent) ?? agent;
          if (!unblocked.includes(name)) unblocked.push(name);
        }
        continue;
      }
      if (currentAgents.includes('*')) wildcardBlocksAll = true;
    }

    output.push(line.raw);
  }

  let content = output.join('\n');

  if (wildcardBlocksAll) {
    // Editing the wildcard group would open the site to every scraper, which
    // is not what was asked for. Give the AI crawlers their own groups.
    const groups = bots.map((bot) => `User-agent: ${bot}\nAllow: /`).join('\n\n');
    content = `${content.trimEnd()}\n\n# Allow AI crawlers, while the rules above still apply to everyone else.\n${groups}\n`;
    notes.push(
      'robots.txt disallowed everything for all user agents. Rather than changing that rule, this adds explicit groups for the AI crawlers, so no other crawler gains access.',
    );
    for (const bot of bots) {
      if (!unblocked.includes(bot)) unblocked.push(bot);
    }
  }

  const page = pagePath
    ? allowPage(content, bots, botSet, pagePath)
    : { text: content, allowed: [] as string[] };
  content = page.text;
  const pageLine =
    page.allowed.length > 0
      ? `Lets ${nameBots(page.allowed)} read this page. Their other blocked paths stay blocked.`
      : null;

  for (const bot of unblocked) {
    notes.push(`Unblocked ${bot}.`);
  }
  if (split.moved.length > 0) {
    notes.push(
      `Moved ${nameBots(split.moved)} into a group of their own with the same rules, so you can change theirs without touching other crawlers.`,
    );
  }
  if (pageLine) notes.push(pageLine);

  const hasSitemap = lines.some((l) => l.field === 'sitemap');
  if (input.sitemapUrl && !hasSitemap) {
    content = `${content.trimEnd()}\n\nSitemap: ${input.sitemapUrl}\n`;
    notes.push('Added the sitemap line.');
    sitemapAdded = true;
  }

  const changed = notes.length > 0;
  // Only whole-site blocks are rewritten, so this is all an unchanged file
  // can honestly claim: path-scoped or shared-group rules may still apply.
  if (!changed) notes.push(NO_SITE_WIDE_BLOCKS);

  const summary = changed
    ? [
        ...(unblocked.length > 0 ? [`Unblocks ${nameBots(unblocked)}`] : []),
        ...(pageLine ? [pageLine] : []),
        ...(sitemapAdded ? ['Adds your sitemap'] : []),
        'Your other rules stay exactly as written',
      ]
    : [NO_SITE_WIDE_BLOCKS];

  return {
    kind: 'robots_txt',
    filename: 'robots.txt',
    contentType: 'text/plain',
    content,
    changed,
    containsSiteText: false,
    needsHumanInput: false,
    notes,
    summary,
  };
}

// ── llms.txt ───────────────────────────────────────────────────────────────

export interface LlmsTxtSectionInput {
  title: string;
  links: { name: string; url: string; notes?: string | null }[];
}

interface LlmsTxtInput {
  siteName: string;
  /** One sentence about the site. Null when we have not measured one. */
  summary?: string | null;
  sections: LlmsTxtSectionInput[];
}

const SUMMARY_TODO = '> TODO: one sentence describing what this site is and who it is for.';

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function generateLlmsTxt(input: LlmsTxtInput): GeneratedArtifact {
  const notes: string[] = [];
  const lines: string[] = [`# ${oneLine(input.siteName)}`, ''];

  const summary = input.summary?.trim();
  if (summary) {
    lines.push(`> ${oneLine(summary)}`, '');
  } else {
    lines.push(SUMMARY_TODO, '');
    notes.push(
      'No summary was available, so the blockquote is a TODO. Write one sentence yourself rather than letting a model guess at what the site does.',
    );
  }

  const usableSections = input.sections.filter((section) => section.links.length > 0);
  for (const section of usableSections) {
    lines.push(`## ${oneLine(section.title)}`, '');
    for (const link of section.links) {
      const note = link.notes?.trim();
      lines.push(`- [${oneLine(link.name)}](${link.url})${note ? `: ${oneLine(note)}` : ''}`);
    }
    lines.push('');
  }

  if (usableSections.length === 0) {
    lines.push(
      '## Pages',
      '',
      '- TODO: list your most important pages as [name](url): description',
      '',
    );
    notes.push(
      'No pages were available for this site, so the page list is a TODO. Run a site analysis, or list the pages you want AI agents to read first.',
    );
  } else {
    notes.push(
      `Listed ${usableSections.reduce((n, s) => n + s.links.length, 0)} pages across ${usableSections.length} section(s). Point links at markdown versions of the pages where you have them.`,
    );
  }

  const needsHumanInput = !summary || usableSections.length === 0;

  const pageCount = usableSections.reduce((n, s) => n + s.links.length, 0);
  const summaryLines =
    usableSections.length > 0
      ? [
          `Lists ${plural(pageCount, 'page', 'pages')} in ${plural(usableSections.length, 'section', 'sections')}`,
        ]
      : ['No pages yet. Run a site analysis to list them.'];
  if (!summary && usableSections.length > 0) {
    summaryLines.push('One line left for you: a sentence about what the site is');
  }

  return {
    kind: 'llms_txt',
    filename: 'llms.txt',
    contentType: 'text/plain',
    content: lines.join('\n'),
    changed: true,
    containsSiteText: Boolean(summary) || usableSections.length > 0,
    needsHumanInput,
    notes,
    summary: summaryLines,
  };
}

// ── JSON-LD ────────────────────────────────────────────────────────────────

interface JsonLdInput {
  type: string;
  url: string;
  /** Only values actually measured on the page. Anything absent becomes TODO. */
  fields: Record<string, string | undefined>;
  requiredProps: string[];
  /**
   * What the scan found already on the page. When it has the target type and
   * nothing is missing, there is nothing to change.
   */
  existing?: { types: string[]; missingProps: string[] };
}

/**
 * `</script>` inside a JSON string is legal JSON but ends the script element in
 * an HTML parser, so the page text after it would execute as markup.
 */
function escapeForScript(json: string): string {
  return json.replace(/<\/(script)/gi, '<\\/$1');
}

export function generateJsonLd(input: JsonLdInput): GeneratedArtifact {
  const notes: string[] = [];
  const missing: string[] = [];

  const node: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': input.type,
    url: input.url,
  };

  let containsSiteText = false;
  for (const [key, value] of Object.entries(input.fields)) {
    if (value === undefined || value === null || value === '') continue;
    node[key] = value;
    containsSiteText = true;
  }

  for (const prop of input.requiredProps) {
    if (node[prop] !== undefined) continue;
    node[prop] = `TODO: ${prop}`;
    missing.push(prop);
  }

  if (missing.length > 0) {
    notes.push(
      `Fill in: ${missing.join(', ')}. These are facts about the page that we did not measure, so they are left as TODO rather than guessed.`,
    );
  }
  notes.push(`Paste this into the <head> of ${input.url}, or into the template that renders it.`);

  const json = escapeForScript(JSON.stringify(node, null, 2));
  const content = `<script type="application/ld+json">\n${json}\n</script>`;
  const alreadyComplete =
    input.existing !== undefined &&
    input.existing.types.includes(input.type) &&
    input.existing.missingProps.length === 0;

  if (alreadyComplete) {
    const line = `This page already has complete ${input.type} markup. Nothing to change.`;
    return {
      kind: 'jsonld',
      filename: 'jsonld.html',
      contentType: 'text/html',
      content,
      changed: false,
      containsSiteText,
      needsHumanInput: false,
      notes: [line],
      summary: [line],
    };
  }

  const measured = Object.keys(input.fields).filter((key) => {
    const value = input.fields[key];
    return value !== undefined && value !== null && value !== '';
  });
  const summary = [
    measured.length > 0
      ? `Adds ${input.type} markup with ${measured.join(', ')}`
      : `Adds ${input.type} markup`,
  ];
  if (missing.length > 0) {
    summary.push(
      `${plural(missing.length, 'field', 'fields')} left for you: ${missing.join(', ')}`,
    );
  }

  return {
    kind: 'jsonld',
    filename: 'jsonld.html',
    contentType: 'text/html',
    content,
    changed: true,
    containsSiteText,
    needsHumanInput: missing.length > 0,
    notes,
    summary,
  };
}
