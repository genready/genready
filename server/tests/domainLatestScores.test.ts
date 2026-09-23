import { describe, it, expect, vi } from 'vitest';

// Mock db before importing the service (db.ts throws without DATABASE_URL)
vi.mock('../db', () => ({ db: {} }));

import { extractOverallScore, attachLatestScores } from '../services/domainService';
import type { Domain } from '@shared/schemas/domains';

describe('extractOverallScore', () => {
  it('rounds the aggregate overall score', () => {
    expect(extractOverallScore({ overall: 72.6, content: 1 })).toBe(73);
  });
  it('returns null for missing or non-numeric scores', () => {
    expect(extractOverallScore(null)).toBeNull();
    expect(extractOverallScore({})).toBeNull();
    expect(extractOverallScore({ overall: 'high' })).toBeNull();
    expect(extractOverallScore({ overall: Number.NaN })).toBeNull();
  });
});

describe('attachLatestScores', () => {
  const base = { id: 'd1', hostname: 'a.com' } as Domain;
  const other = { id: 'd2', hostname: 'b.com' } as Domain;

  it('adds the latest score and completion time per domain', () => {
    const completedAt = new Date('2026-09-20T10:00:00Z');
    const [withScore, withoutScore] = attachLatestScores(
      [base, other],
      [{ domainId: 'd1', aggregateScores: { overall: 81.2 }, completedAt }],
    );
    expect(withScore).toMatchObject({
      id: 'd1',
      latestScore: 81,
      lastAnalyzedAt: '2026-09-20T10:00:00.000Z',
    });
    expect(withoutScore).toMatchObject({ id: 'd2', latestScore: null, lastAnalyzedAt: null });
  });

  it('does not mutate the input domains', () => {
    const input = [{ ...base }];
    attachLatestScores(input, [
      { domainId: 'd1', aggregateScores: { overall: 50 }, completedAt: null },
    ]);
    expect(input[0]).not.toHaveProperty('latestScore');
  });
});
