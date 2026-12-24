import { describe, it, expect } from 'vitest';
import { DEFAULT_PROMPTS, ensureDefaultPrompts, type PromptStore } from './defaultPrompts';

type Row = { name: string; description: string; prompt: string; isActive: boolean };

/** An in-memory store. `failCreate` lets a test play a start that loses a race. */
function memoryStore(initial: Row[] = [], failCreate?: (name: string) => Error | null) {
  const rows = new Map(initial.map((r) => [r.name, r]));
  const created: string[] = [];
  const store: PromptStore = {
    getAIPrompt: async (name) => rows.get(name) as never,
    createAIPrompt: async (row) => {
      const error = failCreate?.(row.name);
      if (error) {
        // The other process wrote the row first.
        rows.set(row.name, { ...row, isActive: true });
        throw error;
      }
      rows.set(row.name, row as Row);
      created.push(row.name);
      return row as never;
    },
  };
  return { store, rows, created };
}

const NAMES = ['page_description', 'page_type_detection', 'semantic_summary', 'tone_analysis'];

describe('DEFAULT_PROMPTS', () => {
  it('lists the 4 prompts, each with a description and a prompt', () => {
    expect(DEFAULT_PROMPTS.map((p) => p.name).sort()).toEqual(NAMES);
    for (const p of DEFAULT_PROMPTS) {
      expect(p.description.length).toBeGreaterThan(10);
      expect(p.prompt).toContain('{{content}}');
    }
  });

  it('asks the tone prompt for the JSON that the readability score reads', () => {
    const tone = DEFAULT_PROMPTS.find((p) => p.name === 'tone_analysis')!;
    expect(tone.prompt).toContain('audience_tone_analysis');
    expect(tone.prompt).toContain('suitability_assessment');
  });
});

describe('ensureDefaultPrompts', () => {
  it('creates all 4 prompts, also page_type_detection, in an empty store', async () => {
    const { store, rows } = memoryStore();
    const created = await ensureDefaultPrompts(store);
    expect([...created].sort()).toEqual(NAMES);
    expect([...rows.keys()].sort()).toEqual(NAMES);
    for (const row of rows.values()) expect(row.isActive).toBe(true);
  });

  it('does not change a prompt that exists, also an edited or inactive one', async () => {
    const edited: Row = {
      name: 'tone_analysis',
      description: 'mine',
      prompt: 'My own text {{content}}',
      isActive: false,
    };
    const { store, rows } = memoryStore([edited]);
    const created = await ensureDefaultPrompts(store);
    expect(created).not.toContain('tone_analysis');
    expect(created).toHaveLength(3);
    expect(rows.get('tone_analysis')).toBe(edited);
  });

  it('creates nothing on a second run', async () => {
    const { store, created } = memoryStore();
    await ensureDefaultPrompts(store);
    created.length = 0;
    expect(await ensureDefaultPrompts(store)).toEqual([]);
    expect(created).toEqual([]);
  });

  const duplicate = Object.assign(new Error('duplicate key value'), { code: '23505' });
  // The installed drizzle-orm can wrap the driver error: the real error is in `cause`.
  const wrapped = Object.assign(new Error('Failed query: insert into "ai_prompts"'), {
    cause: duplicate,
  });

  it.each([
    ['the driver error', duplicate],
    ['a wrapped Drizzle error', wrapped],
  ])('does not fail when another process creates the same prompt (%s)', async (_name, error) => {
    const { store } = memoryStore([], (name) => (name === 'semantic_summary' ? error : null));
    const created = await ensureDefaultPrompts(store);
    expect(created).not.toContain('semantic_summary');
    expect(created).toHaveLength(3);
  });

  it.each([
    ['plain', new Error('connection lost')],
    ['wrapped', Object.assign(new Error('Failed query'), { cause: new Error('connection lost') })],
  ])('throws an error that is not a lost race (%s)', async (_name, down) => {
    const { store } = memoryStore([], () => down);
    await expect(ensureDefaultPrompts(store)).rejects.toBe(down);
  });
});
