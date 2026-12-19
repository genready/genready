import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { draftSetup } from './draft';
import { SETUP_PROMPTS } from '../../../shared/aiTracking';
import { createTrackingLlm, LlmAnswerError } from './llm';

/** The real openai SDK on a fake fetch, so the test sees the request that leaves the server. */
const fetchMock = vi.fn<typeof fetch>();
const ENV = { OPENROUTER_API_KEY: 'test-key' };
const INPUTS = {
  hostname: 'example.com',
  displayName: null,
  pages: [],
  queries: [],
  topCountry: null,
};

function answer(choice: unknown, status = 200) {
  fetchMock.mockImplementation(
    async () =>
      new Response(JSON.stringify(choice), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
  );
}
const choices = (content: string | null, finish_reason: string) => ({
  choices: [{ index: 0, finish_reason, message: { role: 'assistant', content } }],
});
const sentBody = (call = 0) => JSON.parse(String(fetchMock.mock.calls[call][1]?.body));

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('createTrackingLlm', () => {
  it('every request carries zdr, data_collection deny and require_parameters', async () => {
    answer(choices('{"ok":1}', 'stop'));
    const llm = createTrackingLlm({ ...ENV, AI_TRACKING_LLM_MODEL: 'vendor/model' })!;
    await expect(llm.complete('the rules', 'the data')).resolves.toBe('{"ok":1}');
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    );
    expect(sentBody()).toMatchObject({
      model: 'vendor/model',
      temperature: 0.2,
      max_tokens: 16000,
      reasoning: { effort: 'low' },
      provider: { zdr: true, data_collection: 'deny', require_parameters: true },
      messages: [
        { role: 'system', content: 'the rules' },
        { role: 'user', content: 'the data' },
      ],
    });
  });

  it('asks for the strict schema of the draft', async () => {
    answer(choices('{}', 'stop'));
    await createTrackingLlm(ENV)!.complete('a', 'b');
    const { response_format: format } = sentBody();
    expect(format).toMatchObject({ type: 'json_schema', json_schema: { strict: true } });
    const schema = format.json_schema.schema;
    expect(schema.required).toEqual(['brandNames', 'language', 'prompts']);
    expect(schema.additionalProperties).toBe(false);
    const prompt = schema.properties.prompts.items;
    expect(prompt.required).toEqual(['text', 'searchQuery', 'group', 'fromSearchConsole']);
    expect(prompt.additionalProperties).toBe(false);
    expect(prompt.properties.group.enum).toEqual([
      'problem',
      'best',
      'topic',
      'alternatives',
      'branded',
    ]);
  });

  it('names the draft schema by default and sends a schema that the caller passes', async () => {
    answer(choices('{}', 'stop'));
    const llm = createTrackingLlm(ENV)!;
    await llm.complete('a', 'b');
    expect(sentBody(0).response_format.json_schema.name).toBe('tracking_setup');

    const schema = {
      type: 'object',
      required: ['places'],
      properties: { places: { type: 'array' } },
    };
    await llm.complete('a', 'b', { schema: { name: 'gap_kinds', schema } });
    expect(sentBody(1).response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'gap_kinds', strict: true, schema },
    });
    // Everything else of the request stays the same.
    const { response_format: _a, ...first } = sentBody(0);
    const { response_format: _b, ...second } = sentBody(1);
    expect(second).toEqual(first);
  });

  it.each([
    ['no choice', { error: { code: 502, message: 'upstream' } }],
    ['finish_reason error', choices('{', 'error')],
  ])('marks an error of the provider in a 200 response: %s', async (message, body) => {
    answer(body);
    await expect(createTrackingLlm(ENV)?.complete('a', 'b')).rejects.toMatchObject({
      name: 'LlmAnswerError',
      message,
      providerFailed: true,
    });
  });

  describe('a 200 response', () => {
    const rawBody = (body: string) =>
      fetchMock.mockImplementation(
        async () =>
          new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }),
      );

    it.each([
      ['cut off', '{"choices":[{"index":0,"finish_re'],
      ['empty', ''],
      ['not JSON', '<html>gateway</html>'],
    ])('with a body that is %s is a failed request', async (_name, body) => {
      rawBody(body);
      const llm = createTrackingLlm(ENV)!;
      await expect(llm.complete('a', 'b')).rejects.toMatchObject({
        name: 'LlmAnswerError',
        message: 'broken response body',
        providerFailed: true,
      });
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await expect(draftSetup(INPUTS, llm, SETUP_PROMPTS)).rejects.toMatchObject({
        requestFailed: true,
      });
      logged.mockRestore();
    });

    it('with invalid JSON from the model stays an unusable answer', async () => {
      rawBody(JSON.stringify(choices('{"brandNames":["A"', 'stop')));
      const llm = createTrackingLlm(ENV)!;
      await expect(llm.complete('a', 'b')).resolves.toBe('{"brandNames":["A"');
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await expect(draftSetup(INPUTS, llm, SETUP_PROMPTS)).rejects.toMatchObject({
        message: 'invalid JSON',
        requestFailed: false,
      });
      logged.mockRestore();
    });
  });

  it('throws when the answer is cut off (finish_reason length)', async () => {
    answer(choices('{"brandNames":["A"', 'length'));
    const result = createTrackingLlm(ENV)!.complete('a', 'b');
    await expect(result).rejects.toThrow(LlmAnswerError);
    await expect(result).rejects.toThrow('finish_reason length');
    await expect(result).rejects.toMatchObject({ providerFailed: false });
  });

  it.each([
    ['no choices', {}],
    ['empty text', choices('', 'stop')],
    ['null text', choices(null, 'stop')],
  ])('throws when the answer has %s', async (_name, body) => {
    answer(body);
    await expect(createTrackingLlm(ENV)!.complete('a', 'b')).rejects.toThrow(LlmAnswerError);
  });

  it('sends one request only when the host fails', async () => {
    answer({ error: { message: 'down' } }, 503);
    await expect(createTrackingLlm(ENV)!.complete('a', 'b')).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe('a model without reasoning', () => {
    const reply = (status: number, body: unknown) => async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    const notFound = reply(404, { error: { message: 'No endpoints found' } });

    it('gets the same request once more without the reasoning after a 404', async () => {
      fetchMock
        .mockImplementationOnce(notFound)
        .mockImplementationOnce(reply(200, choices('{"ok":1}', 'stop')));
      await expect(createTrackingLlm(ENV)?.complete('a', 'b')).resolves.toBe('{"ok":1}');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const { reasoning, ...rest } = sentBody(0);
      expect(reasoning).toEqual({ effort: 'low' });
      expect(sentBody(1)).toEqual(rest);
      expect(rest.provider).toEqual({
        zdr: true,
        data_collection: 'deny',
        require_parameters: true,
      });
    });

    it('fails after a second 404', async () => {
      fetchMock.mockImplementation(notFound);
      await expect(createTrackingLlm(ENV)?.complete('a', 'b')).rejects.toMatchObject({
        status: 404,
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('another error is sent once', async () => {
      fetchMock.mockImplementation(reply(429, { error: { message: 'slow down' } }));
      await expect(createTrackingLlm(ENV)?.complete('a', 'b')).rejects.toMatchObject({
        status: 429,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('the time limit', () => {
    const realFetch = globalThis.fetch;
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    let server: Server;
    let limit: ReturnType<typeof vi.spyOn>;
    let requests: number;

    /** A host that sends the headers and a part of the body, then nothing more. */
    async function stallingHost(firstStatus = 200) {
      requests = 0;
      server = createServer((_req, res) => {
        requests += 1;
        if (requests === 1 && firstStatus !== 200) {
          res.writeHead(firstStatus, { 'content-type': 'application/json' }).end('{}');
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write('{"choices":[');
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      fetchMock.mockImplementation((_url, init) => realFetch(`http://127.0.0.1:${port}/`, init));
      limit = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(300));
    }
    afterEach(async () => {
      limit.mockRestore();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });

    it('covers a body that never ends', { timeout: 3000 }, async () => {
      await stallingHost();
      const failure = await createTrackingLlm(ENV)
        ?.complete('a', 'b')
        .catch((e) => e);
      expect(failure).toBeInstanceOf(Error);
      // Not an answer problem, so draftSetup does not ask again.
      expect(failure).not.toBeInstanceOf(LlmAnswerError);
      expect(failure).not.toBeInstanceOf(SyntaxError);
      expect(requests).toBe(1);
      expect(limit.mock.calls).toEqual([[60_000]]);
    });

    it('is one limit for both requests of a call', { timeout: 3000 }, async () => {
      await stallingHost(404);
      await expect(createTrackingLlm(ENV)?.complete('a', 'b')).rejects.toThrow();
      expect(requests).toBe(2);
      expect(limit.mock.calls).toEqual([[60_000]]);
    });
  });

  it('does not send the OpenAI account ids of the environment to OpenRouter', async () => {
    vi.stubEnv('OPENAI_ORG_ID', 'org-1');
    vi.stubEnv('OPENAI_PROJECT_ID', 'proj-1');
    answer(choices('{}', 'stop'));
    await createTrackingLlm(ENV)!.complete('a', 'b');
    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect(headers.get('openai-organization')).toBeNull();
    expect(headers.get('openai-project')).toBeNull();
  });

  it('logs no request, also when OPENAI_LOG is debug', async () => {
    vi.stubEnv('OPENAI_LOG', 'debug');
    const spies = (['debug', 'info', 'log', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    answer(choices('{}', 'stop'));
    await createTrackingLlm(ENV)!.complete('a', 'a private query');
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });

  it('returns null without OPENROUTER_API_KEY', () => {
    expect(createTrackingLlm({})).toBeNull();
    expect(createTrackingLlm({ OPENROUTER_API_KEY: ' ' })).toBeNull();
  });
});
