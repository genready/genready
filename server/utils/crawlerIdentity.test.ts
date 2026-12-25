import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it, expect } from 'vitest';
import { BROWSER_USER_AGENT, GENREADY_BOT_USER_AGENT, crawlerPageHeaders } from './crawlerIdentity';
import { VERIFIER_USER_AGENT } from './verifierUserAgent';

const ROOT = join(__dirname, '..', '..');
const SERVER = join(ROOT, 'server');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'tests' ? [] : sourceFiles(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

const filesNaming = (needle: RegExp): string[] =>
  sourceFiles(SERVER)
    .filter((file) => needle.test(readFileSync(file, 'utf8')))
    .map((file) => relative(ROOT, file));

describe('crawler identity', () => {
  it('is the user agent the public /bot page tells site owners to expect', () => {
    const botPage = readFileSync(join(ROOT, 'client/src/pages/bot.tsx'), 'utf8');
    const documented = /const CHECK_UA = '([^']+)'/.exec(botPage)?.[1];
    expect(GENREADY_BOT_USER_AGENT).toBe(documented);
  });

  it('is the browser name the public /bot page says a check uses when GenReadyBot is refused', () => {
    const botPage = readFileSync(join(ROOT, 'client/src/pages/bot.tsx'), 'utf8');
    const documented = /const BROWSER_UA =\s*'([^']+)'/.exec(botPage)?.[1];
    expect(BROWSER_USER_AGENT).toBe(documented);
  });

  it('names on the /bot page the user agent of the check of a fix or a file', () => {
    const botPage = readFileSync(join(ROOT, 'client/src/pages/bot.tsx'), 'utf8');
    const documented = /const VERIFIER_UA = '([^']+)'/.exec(botPage)?.[1];
    expect(VERIFIER_USER_AGENT).toBe(documented);
    expect(botPage).toContain('{VERIFIER_UA}');
  });

  it('lists on the /bot page every GenReady name the server sends to a site', () => {
    const botPage = readFileSync(join(ROOT, 'client/src/pages/bot.tsx'), 'utf8');
    const names = sourceFiles(SERVER).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/\b(GenReady[A-Za-z-]*)\/\d/g)].map((m) => m[1]),
    );
    const unlisted = [...new Set(names)].filter((name) => !botPage.includes(name));
    // A webhook goes to an address that its owner gave us, and the plugin sends the other name to us.
    expect(unlisted.sort()).toEqual(['GenReady-Webhook', 'GenReady-WordPress']);
  });

  it('names on the /bot page the screenshot service that opens a page for us', () => {
    const botPage = readFileSync(join(ROOT, 'client/src/pages/bot.tsx'), 'utf8');
    const worker = readFileSync(join(ROOT, 'server/workers/analysisWorker.ts'), 'utf8');
    const host = /https:\/\/api\.([a-z.-]+)\/\?\$\{urlParams/.exec(worker)?.[1];
    expect(host).toBe('site-shot.com');
    expect(botPage).toContain(host);
    // The page says that we give the service no user agent to send.
    const params = /new URLSearchParams\(\{[\s\S]*?\}\)/.exec(worker)?.[0];
    expect(params).toContain('SCREENSHOT_CLEANUP_JS');
    expect(params).not.toMatch(/user_?agent/i);
  });

  it('names on the /bot page every AI crawler the firewall check sends', () => {
    const botPage = readFileSync(join(ROOT, 'client/src/pages/bot.tsx'), 'utf8').replace(
      /\s+/g,
      ' ',
    );
    const waf = readFileSync(join(ROOT, 'server/services/wafDetector.ts'), 'utf8');
    const probed = [...waf.matchAll(/name: '([^']+)'/g)].map((m) => m[1]);
    expect(probed.length).toBeGreaterThan(0);
    for (const name of probed) expect(botPage).toContain(name);
  });

  it('asks for a page the way a crawler does: by name, and for HTML', () => {
    const headers = crawlerPageHeaders();
    expect(headers['User-Agent']).toBe(GENREADY_BOT_USER_AGENT);
    expect(headers.Accept).toMatch(/^text\/html/);
  });

  it('is the only bot name the server sends: the old GenerativeReadiness name is gone', () => {
    expect(filesNaming(/GenerativeReadiness|generativereadiness\.com/)).toEqual([]);
  });

  it('is written in one place, so the plain fetch and the render cannot drift apart', () => {
    expect(filesNaming(/GenReadyBot\/1\.0/)).toEqual(['server/utils/crawlerIdentity.ts']);
  });
});
