/** docs/self-host, the guide for people who run their own copy, compared with the code. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { spendLimits } from '../services/aiTracking/config';
import { listenLimits } from '../services/listen/config';
import { INSTALL_HELP_URL, KEYS_GUIDE_ANCHORS, SERVICES } from './services';

const FOLDER = path.resolve('docs/self-host');
const PAGES = readdirSync(FOLDER).filter((name) => name.endsWith('.md'));
const read = (file: string) => readFileSync(file, 'utf8');
const withoutCode = (text: string) => text.replace(/^\s*```[\s\S]*?^\s*```$/gm, '');

/** The anchor that GitHub makes from a heading. */
const anchorOf = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');

const anchorsIn = (file: string) =>
  [...withoutCode(read(file)).matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => anchorOf(heading));

describe('docs/self-host/keys.md', () => {
  const sections = read(path.join(FOLDER, 'keys.md'))
    .split(/^## /m)
    .slice(1)
    .map((text) => ({ anchor: anchorOf(text.split('\n')[0]), text }));

  it('has one heading for each service, in the order of the code', () => {
    expect(sections.map(({ anchor }) => anchor)).toEqual(KEYS_GUIDE_ANCHORS);
  });

  it.each(SERVICES.map((service) => [service.name, service] as const))(
    '%s: the variables to copy and the price are those of the code',
    (_name, service) => {
      const text = sections.find(({ anchor }) => anchor === service.id)?.text ?? '';
      const lines = [...text.matchAll(/^\s*([A-Z][A-Z0-9_]+)=(.*)$/gm)];
      const names = lines.map(([, name]) => name);
      // The limits of the costs have a default, so no service needs them.
      expect(names.filter((name) => !name.endsWith('_CAP_USD'))).toEqual(service.env);
      for (const [, name, value] of lines) {
        if (name.endsWith('_ENABLED')) expect(value, name).toBe('1');
      }
      expect(text.split('\n')[2]).toMatch(service.free ? /^\*\*Free/ : /^\*\*Paid\.\*\*/);
      expect(text).toMatch(/\]\(https:\/\//);
    },
  );

  it.each([
    ['ai-visibility', spendLimits({}).capUsd],
    ['listen', listenLimits({}).capUsd],
  ])('%s: the default limit is that of the code', (id, limit) => {
    const text = sections.find(({ anchor }) => anchor === id)?.text;
    expect(text).toContain(` ${limit} USD in a month`);
  });

  describe('AI providers', () => {
    const KEYS = { Groq: 'GROQ', OpenAI: 'OPENAI', Anthropic: 'ANTHROPIC', Gemini: 'GEMINI' };
    const page = read(path.join(FOLDER, 'keys.md'));
    afterEach(() => vi.unstubAllEnvs());

    it('are in the order in which GenReady uses their keys', async () => {
      const names = /the first one of this list: ([^.]+)\./.exec(page)?.[1].split(', ') ?? [];
      expect([...names].sort()).toEqual(Object.keys(KEYS).sort());
      for (const key of Object.values(KEYS)) vi.stubEnv(`${key}_API_KEY`, 'placeholder');
      for (const name of names) {
        // The factory reads the keys when it is made.
        vi.resetModules();
        const { AIProviderFactory } = await import('../services/ai/factory');
        const used = AIProviderFactory.getInstance().autoConfigureBestProvider();
        expect(used).toBe(name.toLowerCase());
        vi.stubEnv(`${KEYS[name as keyof typeof KEYS]}_API_KEY`, undefined);
      }
    });

    it('names the default model of Gemini', async () => {
      vi.stubEnv('GEMINI_MODEL', undefined);
      const { geminiModel } = await import('../services/ai/providers/gemini');
      expect(page).toContain(`GenReady uses the model \`${geminiModel()}\``);
    });
  });
});

describe('the links of docs/self-host', () => {
  it.each(PAGES)('%s: each link to a file or a heading leads somewhere', (page) => {
    const targets = [...withoutCode(read(path.join(FOLDER, page))).matchAll(/\]\(([^)\s]+)\)/g)]
      .map(([, target]) => target)
      .filter((target) => !/^https?:/.test(target));
    const broken = targets.filter((target) => {
      const [name, anchor] = target.split('#');
      const file = name ? path.join(FOLDER, name) : path.join(FOLDER, page);
      return !existsSync(file) || (anchor !== undefined && !anchorsIn(file).includes(anchor));
    });
    expect(broken).toEqual([]);
  });

  it('has the heading that the setup check links to', () => {
    const [, page, anchor] = /self-host\/(.+)#(.+)$/.exec(INSTALL_HELP_URL) ?? [];
    expect(anchorsIn(path.join(FOLDER, page))).toContain(anchor);
  });
});

describe('docs/self-host/problems.md', () => {
  const page = read(path.join(FOLDER, 'problems.md'));
  const headingsIn = (part: string) => {
    const text = page.split(/^## /m).find((one) => one.startsWith(`${part}\n`)) ?? '';
    return [...text.matchAll(/^### (.+)$/gm)].map(([, heading]) => heading);
  };
  const files = [
    'server/selfHost/startErrors.ts',
    'server/selfHost/secrets.ts',
    'server/utils/ownAddress.ts',
    'server/utils/trustProxy.ts',
    'server/utils/ipSafety.ts',
    'server/workers/analysis/errorDetection.ts',
    'client/src/lib/add-domain-errors.ts',
    'shared/aiStatus.ts',
  ];
  const code = files.map(read).join('\n');

  it.each([...headingsIn('GenReady cannot start'), ...headingsIn('Problems with a scan')])(
    'the code still has the message "%s"',
    (heading) => {
      expect(code.includes(heading)).toBe(true);
    },
  );

  it('has headings for both parts', () => {
    expect(headingsIn('GenReady cannot start').length).toBeGreaterThan(5);
    expect(headingsIn('Problems with a scan').length).toBeGreaterThan(5);
  });
});
