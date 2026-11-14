import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it, expect } from 'vitest';
import { GENREADY_BOT_USER_AGENT, crawlerPageHeaders } from './crawlerIdentity';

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
