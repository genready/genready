import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { limitedList } from './limitedList';
import { createApiKeyRequestSchema } from './schemas/api';

describe('limitedList', () => {
  const event = z.enum(['done', 'failed']);

  it('gives the same result as the list itself up to the limit', () => {
    const schema = z.object({
      a: limitedList(z.array(event).min(1), 3).default(['done']),
      b: limitedList(z.array(event), 3).optional(),
    });
    expect(schema.parse({})).toEqual({ a: ['done'] });
    expect(schema.parse({ a: ['done', 'failed', 'done'], b: [] })).toEqual({
      a: ['done', 'failed', 'done'],
      b: [],
    });
    for (const a of [[], ['other'], 'done', null, { length: 9 }]) {
      const plain = z.object({ a: z.array(event).min(1) }).safeParse({ a });
      expect(z.object({ a: schema.shape.a }).safeParse({ a }).error?.issues).toEqual(
        plain.error?.issues,
      );
    }
  });

  it('refuses a longer list before it checks an item', () => {
    const check = vi.fn(() => true);
    const schema = z.object({ list: limitedList(z.array(z.string().refine(check)), 3) });
    const result = schema.safeParse({ list: ['a', 'b', 'c', 'd'] });
    expect(check).not.toHaveBeenCalled();
    // The error of z.array(...).max(3).
    expect(result.error?.issues).toEqual(
      z.object({ list: z.array(z.any()).max(3) }).safeParse({ list: [1, 2, 3, 4] }).error?.issues,
    );
  });

  it('gives one error for a long list of wrong items', () => {
    const result = limitedList(z.array(event), 3).safeParse(Array(50_000).fill(1));
    expect(result.error?.issues).toHaveLength(1);
  });

  it('takes a text for the error', () => {
    const result = limitedList(z.array(event), 1, 'Pick at most 1 event').safeParse([
      'done',
      'done',
    ]);
    expect(result.error?.issues[0].message).toBe('Pick at most 1 event');
  });
});

describe('lists in request bodies', () => {
  /** The files with the request bodies. MCP tools publish their schema, so they use a plain max(). */
  const files = ['server/routes', 'server/ee/routes'].flatMap((dir) =>
    fs
      .readdirSync(dir)
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .map((name) => path.join(dir, name)),
  );

  it.each([...files, 'shared/aiVisibilityTypes.ts'])('%s limits each list', (file) => {
    const source = fs.readFileSync(file, 'utf8');
    const lists = source.match(/\bz\s*\.array\(/g) ?? [];
    const limited = source.match(/\blimitedList\(\s*z\s*\.array\(/g) ?? [];
    expect(limited).toHaveLength(lists.length);
  });

  it('limits the permissions of a new key', () => {
    const scopes = Array(51).fill('domain:read');
    expect(createApiKeyRequestSchema.safeParse({ name: 'a', scopes }).error?.issues).toMatchObject([
      { code: 'too_big', message: 'Pick at most 50 permissions' },
    ]);
  });
});
