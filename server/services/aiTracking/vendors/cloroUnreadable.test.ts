import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AI_ENGINES, type AiEngine } from '../../../../shared/aiTracking';
import { createCloroVendor } from './cloro';
import { isEmptyAnswer } from './types';

/** Complete vendor responses that hold no answer: each must not become a false "not named" result. */
type Block = Record<string, unknown>;

/** The recorded response of an engine, with `patch` on the part that holds the answer. */
function recorded(engine: AiEngine, patch: Block = {}): unknown {
  const file = new URL(`./fixtures/${engine}.json`, import.meta.url);
  const body = JSON.parse(readFileSync(file, 'utf8')) as { response: Block };
  const block = engine === 'aioverview' ? (body.response.aioverview as Block) : body.response;
  Object.assign(block, patch);
  return body;
}

function vendorFor(...bodies: unknown[]) {
  let calls = 0;
  const fetchImpl = (async () =>
    Response.json(bodies[Math.min(calls++, bodies.length - 1)])) as typeof fetch;
  return { vendor: createCloroVendor({ apiKey: 'k', fetchImpl }), calls: () => calls };
}
const poll = (body: unknown) => vendorFor(body).vendor.poll('a');

const CREDITS: Record<AiEngine, number> = { chatgpt: 5, aioverview: 5, aimode: 4, gemini: 4 };
const NO_TEXT = { text: undefined, markdown: undefined };

describe.each(AI_ENGINES)('an answer of %s without a text', (engine) => {
  const unreadable = {
    state: 'failed',
    error: 'unparseable_response',
    creditsCharged: CREDITS[engine],
  };

  it('is a paid unreadable answer when it has sources', async () => {
    expect(await poll(recorded(engine))).toMatchObject({ state: 'completed' });
    expect(await poll(recorded(engine, NO_TEXT))).toEqual(unreadable);
    expect(await poll(recorded(engine, { text: ' \n', markdown: null }))).toEqual(unreadable);
  });

  it('is also unreadable when no source can be read', async () => {
    const patch = { ...NO_TEXT, sources: [{ link: 'https://a.example/' }] };
    expect(await poll(recorded(engine, patch))).toEqual(unreadable);
  });

  it.each([[[]], [null], [undefined]])(
    'stays an empty answer when the sources are %j',
    async (sources) => {
      const result = await poll(recorded(engine, { ...NO_TEXT, sources }));
      if (result.state !== 'completed') throw new Error('expected completed');
      expect(result.answer).toMatchObject({ text: '', sources: [] });
      expect(isEmptyAnswer(result.answer)).toBe(true);
    },
  );

  it('is normal with a short text and sources', async () => {
    const result = await poll(recorded(engine, { text: 'Yes.', markdown: undefined }));
    expect(result).toMatchObject({ state: 'completed', answer: { text: 'Yes.' } });
  });
});

describe('a Google search without an AI Overview', () => {
  it('stays a normal answer', async () => {
    const body = recorded('aioverview') as { response: Block };
    const result = await poll({ ...body, response: { ...body.response, aioverview: null } });
    expect(result).toEqual({
      state: 'completed',
      answer: { text: '', sources: [], entities: [], aioPresent: false, creditsCharged: 5 },
    });
  });
});

describe('an empty country list', () => {
  it.each([[[]], [['USA', '1A']]])('%j is an error and is not cached', async (list) => {
    const { vendor, calls } = vendorFor(list, ['US']);
    await expect(vendor.countries('chatgpt')).rejects.toMatchObject({
      name: 'VendorError',
      kind: 'other',
    });
    expect(await vendor.countries('chatgpt')).toEqual(['US']);
    expect(calls()).toBe(2);
  });
});
