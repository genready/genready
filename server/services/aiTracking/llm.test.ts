import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTrackingLlm, LlmAnswerError } from './llm';

/** The real openai SDK on a fake fetch, so the test sees the request that leaves the server. */
const fetchMock = vi.fn<typeof fetch>();
const ENV = { OPENROUTER_API_KEY: 'test-key' };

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
const sentBody = () => JSON.parse(String(fetchMock.mock.calls[0][1]?.body));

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
      max_tokens: 8000,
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

  it('throws when the answer is cut off (finish_reason length)', async () => {
    answer(choices('{"brandNames":["A"', 'length'));
    const result = createTrackingLlm(ENV)!.complete('a', 'b');
    await expect(result).rejects.toThrow(LlmAnswerError);
    await expect(result).rejects.toThrow('finish_reason length');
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
