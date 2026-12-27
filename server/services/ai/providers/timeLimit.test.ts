import http from 'http';
import type { AddressInfo } from 'net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as BaseModule from './base';

const LIMIT_MS = vi.hoisted(() => 200);
vi.mock('./base', async (importOriginal) => ({
  ...(await importOriginal<typeof BaseModule>()),
  AI_TIMEOUT_MS: LIMIT_MS,
}));

import { AnthropicProvider } from './anthropic';
import { GeminiProvider } from './gemini';
import { GroqProvider } from './groq';
import { OpenAIProvider } from './openai';

let server: http.Server;
let address: string;
/** The part of the answer that arrives before the server stops. */
let part: 'nothing' | 'headers' | 'half';

beforeAll(async () => {
  server = http.createServer((_req, res) => {
    if (part === 'nothing') return;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (part === 'headers') res.flushHeaders();
    else res.write('{"choices": [');
  });
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** The provider, with its client on the server of this test. */
function at(provider: OpenAIProvider | AnthropicProvider | GroqProvider) {
  (provider as unknown as { client: { baseURL: string } }).client.baseURL = address;
  return provider;
}
const PROVIDERS = {
  OpenAI: () => at(new OpenAIProvider('placeholder')),
  Anthropic: () => at(new AnthropicProvider('placeholder')),
  Groq: () => at(new GroqProvider('placeholder')),
  Gemini: () => {
    vi.stubEnv('GOOGLE_GEMINI_BASE_URL', address);
    return new GeminiProvider('placeholder');
  },
};

// A scan keeps its place, and the tree of its page, until the AI answers.
describe.each(Object.entries(PROVIDERS))('a request to %s', (_, make) => {
  it.each(['nothing', 'headers', 'half'] as const)(
    'ends at the time limit when the server sent: %s',
    async (sent) => {
      part = sent;
      const provider = make();
      const start = Date.now();
      const requests = [
        provider.generateCustomAnalysis('text', '{{content}}'),
        provider.analyzeContent({ textContent: 'text' }),
      ];
      for (const result of await Promise.allSettled(requests))
        expect(result).toMatchObject({ status: 'rejected', reason: { reason: 'error' } });
      // Also all the attempts together: a new one does not start the time again.
      expect(Date.now() - start).toBeGreaterThanOrEqual(LIMIT_MS - 20);
      expect(Date.now() - start).toBeLessThan(3 * LIMIT_MS);
    },
    3_000,
  );
});

it('the limit is long enough for a normal answer', async () => {
  const { AI_TIMEOUT_MS } = await vi.importActual<typeof BaseModule>('./base');
  expect(AI_TIMEOUT_MS).toBe(90_000);
});
