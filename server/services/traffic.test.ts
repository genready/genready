import { describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { classifyTraffic, INTERNAL_COOKIE, requestSignals } from './traffic';

const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) ';

describe('classifyTraffic by user agent', () => {
  it.each([
    ['person', WIN + 'Chrome/159.0.0.0 Safari/537.36'],
    ['person', WIN + 'Chrome/159.0.0.0 Safari/537.36 Edg/159.0.3412.51'],
    ['person', WIN + 'Chrome/159.0.0.0 Safari/537.36 OPR/125.0.5729.21'],
    // Chrome sent its full version until version 109.
    ['person', WIN + 'Chrome/100.0.4896.75 Safari/537.36'],
    ['person', ANDROID + 'Chrome/158.0.8127.107 Mobile Safari/537.36'],
    // A phone brand with "bot" in its name.
    [
      'person',
      'Mozilla/5.0 (Linux; Android 13; CUBOT X70) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36',
    ],
    [
      'person',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0',
    ],
    [
      'person',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 19_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.2 Mobile/15E148 Safari/604.1',
    ],
    // Real browsers that send the full version, with their own name.
    [
      'person',
      'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/31.0.0.10.60 Chrome/120.0.6099.210 VR Safari/537.36',
    ],
    [
      'person',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) QtWebEngine/6.8.2 Chrome/122.0.6261.171 Safari/537.36',
    ],
    ['person', WIN + 'Some-App/2.1.0 Chrome/130.0.6723.191 Electron/33.4.0 Safari/537.36'],
    ['person', undefined],
    ['person', ''],
    // Playwright sends the full version.
    ['bot', WIN + 'Chrome/156.0.8078.4 Safari/537.36'],
    ['bot', WIN + 'HeadlessChrome/156.0.0.0 Safari/537.36'],
    ['bot', WIN + 'Chrome/145.0.0.0 Safari/537.36 (compatible; meta-webindexer/1.1)'],
    [
      'bot',
      'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) Chrome/158.0.8127.107 Mobile Safari/537.36 (compatible; GoogleOther)',
    ],
    ['bot', 'python-httpx/0.28'],
    ['bot', 'curl/8.5.0'],
    ['internal', 'GenReadyPrerenderer/1.0'],
    ['internal', 'Mozilla/5.0 (compatible; GenReadyBot/1.0; +https://genready.ai/bot)'],
    ['agent', 'genready-mcp/1.2.0'],
    ['agent', 'Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)'],
    ['agent', 'Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)'],
  ])('is %s for %s', (label, userAgent) => {
    expect(classifyTraffic({ userAgent })).toBe(label);
  });
});

describe('classifyTraffic by signal', () => {
  it('takes the signals in order: internal, agent, bot', () => {
    expect(classifyTraffic({ internalBrowser: true, automated: true })).toBe('internal');
    expect(classifyTraffic({ internalAccount: true, viaMcp: true })).toBe('internal');
    expect(classifyTraffic({ viaMcp: true, userAgent: 'python-httpx/0.28' })).toBe('agent');
    expect(classifyTraffic({ automated: true })).toBe('bot');
  });
});

describe('requestSignals', () => {
  const read = (req: unknown) => requestSignals(req as Request);

  it('reads the internal mark from the cookie and the automation from the body', () => {
    expect(read({ cookies: { [INTERNAL_COOKIE]: '1' }, body: { automated: true } })).toEqual({
      internalBrowser: true,
      automated: true,
    });
  });

  it('accepts only the exact values', () => {
    expect(read({ cookies: { [INTERNAL_COOKIE]: '0' }, body: { automated: 'true' } })).toEqual({
      internalBrowser: false,
      automated: false,
    });
  });

  it.each([{}, { cookies: undefined, body: null }, { cookies: {}, body: 'text' }])(
    'works without cookies and body: %j',
    (req) => {
      expect(read(req)).toEqual({ internalBrowser: false, automated: false });
    },
  );
});
