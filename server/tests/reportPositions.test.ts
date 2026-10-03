import { describe, it, expect } from 'vitest';
import { aiPromptPositionsSchema, canEditReport } from '../services/reportPositions';

describe('canEditReport', () => {
  it('lets the owner edit', () => {
    expect(canEditReport({ userId: 'user-a' }, { id: 'user-a', role: 'user' })).toBe(true);
  });

  it('refuses another signed-in user, even though they can read the report by link', () => {
    expect(canEditReport({ userId: 'user-a' }, { id: 'user-b', role: 'user' })).toBe(false);
  });

  it('refuses everyone on an anonymous report', () => {
    expect(canEditReport({ userId: null }, { id: 'user-b', role: 'user' })).toBe(false);
  });

  it('lets an admin edit any report', () => {
    expect(canEditReport({ userId: 'user-a' }, { id: 'admin-1', role: 'admin' })).toBe(true);
  });
});

describe('aiPromptPositionsSchema', () => {
  it('accepts prompt names mapped to a placement', () => {
    expect(
      aiPromptPositionsSchema.safeParse({ 'Summarize the page': 'after-scores' }).success,
    ).toBe(true);
  });

  it('rejects non-string placements and oversized payloads', () => {
    expect(aiPromptPositionsSchema.safeParse({ a: { nested: true } }).success).toBe(false);
    expect(aiPromptPositionsSchema.safeParse({ a: 'x'.repeat(65) }).success).toBe(false);
    const many = Object.fromEntries(
      Array.from({ length: 101 }, (_, i) => [`p${i}`, 'after-scores']),
    );
    expect(aiPromptPositionsSchema.safeParse(many).success).toBe(false);
  });
});
