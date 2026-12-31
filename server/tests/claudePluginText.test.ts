import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Anthropic's plugin directory checks every text of the plugin for words that
 * look like commands, settings or keys, and refuses the version when it finds
 * one (2.0.3 was refused on 2026-12-14). `claude plugin validate` does not run
 * that check. Add a pattern here when the directory names a new text.
 */
const ROOT = resolve(__dirname, '../../integrations/claude-code-plugin');
/** Notes for us. This file does not go to the public repository. */
const NOT_PUBLISHED = 'PUBLISHING.md';

/** The icon of 2.0.4, the version that is live in the directory. */
const LIVE_ICON = '93a2c732f781475ac74dc9a06e8e1a83565fd2f4c0e40a1890b4280ab4858ceb';

const REFUSED: [string, RegExp][] = [
  ['shell block', /```(bash|sh|shell|console)/],
  ['install or download command', /\b(npm|npx|pnpm|yarn|pip|brew|curl|wget)\b|git clone/],
  ['Claude Code command', /claude mcp|\/plugin (marketplace|install)|run `\/mcp`/i],
  ['command option', /(^|[\s`])--[a-z]/m],
  ['variable', /\$\{|\$[A-Z]/],
  ['settings or agent file', /\.mcp\.json|\.env\b|settings\.json|\.claude\b|CLAUDE\.md|AGENTS\.md/],
  ['key', /gr_live_|Bearer/],
  ['hook name', /SessionStart|PreToolUse|PostToolUse/],
  ['character code', /&#\d+;/],
];

/** Every text file, also those in folders that start with a dot. */
function textFiles(folder = ROOT): string[] {
  return readdirSync(folder)
    .flatMap((name) => {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) return textFiles(path);
      return /\.(md|json)$/.test(name) ? [relative(ROOT, path)] : [];
    })
    .filter((file) => file !== NOT_PUBLISHED);
}

const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const FILES = textFiles();
const INSTRUCTIONS = FILES.filter((file) => /^(skills|commands)\//.test(file));

describe('the texts of the Claude plugin', () => {
  it('are all found', () => {
    expect(FILES).toEqual(
      expect.arrayContaining(['README.md', '.mcp.json', '.claude-plugin/plugin.json']),
    );
    expect(INSTRUCTIONS.length).toBeGreaterThanOrEqual(6);
  });

  it.each(FILES)('%s has no text that the directory refuses', (file) => {
    const text = read(file);
    expect(REFUSED.filter(([, re]) => re.test(text)).map(([name]) => name)).toEqual([]);
  });

  // Once the plugin is live, a changed text with an address can stop an update.
  it.each(INSTRUCTIONS)('%s has no web address and no words about sign-in or keys', (file) => {
    expect(read(file)).not.toMatch(/https?:\/\/|OAuth|Authenticate|API key|api-keys|sign in/i);
  });

  it('README.md has only links in the form [text](target)', () => {
    const withoutLinks = read('README.md').replace(/\[[^\]]+\]\([^)\s]+\)/g, '');
    expect(withoutLinks).not.toMatch(/https?:\/\//);
  });

  it.each(['README.md', 'skills/genready-fix-loop/SKILL.md'])(
    '%s says which tools need a paid plan',
    (file) => {
      const rows = read(file)
        .split('\n')
        .filter((line) => line.startsWith('|'));
      for (const tool of ['start_site_analysis', 'get_artifact', 'verify_findings']) {
        expect(rows.find((row) => row.includes(tool))).toMatch(/Pro and Agency/);
      }
    },
  );

  it('say the real cost of a site scan', () => {
    const all = FILES.map(read).join('\n');
    expect(all).not.toMatch(/one credit per page\.|costs one credit per page/i);
    expect(all).not.toMatch(/credit for every page|at most 25 pages/i);
    expect(read('skills/scan-whole-site/SKILL.md')).toMatch(/needs a Pro or Agency plan/);
  });

  // A reviewer with a Free account must not meet a promise that the plan does not keep.
  it('say next to the promise which plan checks a fix on the live site', () => {
    const start = read('README.md').split('## Start')[1].split('## Use')[0];
    expect(start).toMatch(/Pro or Agency plan/);
    expect(read('README.md')).toMatch(/verifies each fix on the live site \(Pro and Agency\)/);
    const { description } = JSON.parse(read('.claude-plugin/plugin.json'));
    expect(description).toMatch(/Pro or Agency plan/);
  });

  it('do not promise a scan of every page', () => {
    expect(FILES.map(read).join('\n')).not.toMatch(/every page/i);
  });

  // The directory asks for a narrow trigger. A mere mention of a topic must not start a paid scan.
  it('start the fix loop only for a request to fix', () => {
    const skill = read('skills/genready-fix-loop/SKILL.md');
    const description = /^description: (.+)$/m.exec(skill)?.[1] ?? '';
    expect(description).not.toMatch(/mentions/i);
    expect(description).toMatch(/wants the fixes made/);
    expect(description).toMatch(/audit-ai-readiness/);
  });

  /**
   * The directory cannot check pictures. It refuses an update that adds, moves or changes one, and
   * a text that names one (2.0.5 was refused on 2026-12-30). It finds the icon at this place.
   */
  it('keep the one picture as it is in the live version, and no text names it', () => {
    const pictures = (readdirSync(ROOT, { recursive: true }) as string[]).filter((file) =>
      /\.(png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf)$/i.test(file),
    );
    expect(pictures).toEqual([join('.claude-plugin', 'icon.png')]);
    const icon = readFileSync(join(ROOT, '.claude-plugin/icon.png'));
    expect(createHash('sha256').update(icon).digest('hex')).toBe(LIVE_ICON);
    expect(FILES.filter((file) => /\.(png|jpe?g|svg)\b|"icon"/i.test(read(file)))).toEqual([]);
  });

  it('have one version', () => {
    const plugin = JSON.parse(read('.claude-plugin/plugin.json'));
    const marketplace = JSON.parse(read('.claude-plugin/marketplace.json'));
    expect(marketplace.plugins[0].version).toBe(plugin.version);
  });
});
