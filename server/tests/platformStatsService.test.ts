import { describe, it, expect } from 'vitest';
import {
  buildPlatformStats,
  emptyStats,
  fetchPlatformStats,
  FINDING_MIN_PERCENT,
  FINDING_LIMIT,
  type QueryablePool,
} from '../services/platformStatsService';

describe('buildPlatformStats', () => {
  it('maps finding rows to the public shape', () => {
    const stats = buildPlatformStats([
      { framework: 'Next.js', missing_percent: 91 },
      { framework: 'React', missing_percent: 52 },
    ]);
    expect(stats.recentFindings).toEqual([
      { framework: 'Next.js', missingPercent: 91 },
      { framework: 'React', missingPercent: 52 },
    ]);
  });

  it('handles an empty result set', () => {
    expect(buildPlatformStats([])).toEqual({ recentFindings: [] });
  });

  it('drops findings with no framework', () => {
    const stats = buildPlatformStats([
      { framework: null, missing_percent: 91 },
      { framework: 'Astro', missing_percent: 10 },
    ]);
    expect(stats.recentFindings).toEqual([{ framework: 'Astro', missingPercent: 10 }]);
  });

  // Number(null) is 0, which is finite - without an explicit null guard this
  // would publish "React 0% invisible", the opposite of the claim.
  it('drops a finding whose percentage is missing rather than calling it 0%', () => {
    const stats = buildPlatformStats([{ framework: 'React', missing_percent: null }]);
    expect(stats.recentFindings).toEqual([]);
  });

  it('drops a finding below the reporting threshold', () => {
    const stats = buildPlatformStats([
      { framework: 'React', missing_percent: FINDING_MIN_PERCENT - 1 },
      { framework: 'Next.js', missing_percent: FINDING_MIN_PERCENT },
    ]);
    expect(stats.recentFindings).toEqual([
      { framework: 'Next.js', missingPercent: FINDING_MIN_PERCENT },
    ]);
  });

  it('never leaks a url or hostname into the payload', () => {
    const stats = buildPlatformStats([
      { framework: 'Next.js', missing_percent: 91, url: 'https://private.example.com/secret' },
    ]);
    expect(JSON.stringify(stats)).not.toContain('private.example.com');
    expect(Object.keys(stats.recentFindings[0])).toEqual(['framework', 'missingPercent']);
  });
});

describe('emptyStats', () => {
  it('is a safe payload with no findings', () => {
    expect(emptyStats()).toEqual({ recentFindings: [] });
  });
});

describe('fetchPlatformStats', () => {
  it('constrains the findings query to the documented threshold and limit', async () => {
    const seen: string[] = [];
    const pool: QueryablePool = {
      query: async (text: string) => {
        seen.push(text);
        return { rows: [{ framework: 'Next.js', missing_percent: 91 }] };
      },
    };

    const stats = await fetchPlatformStats(pool);

    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain(`>= ${FINDING_MIN_PERCENT}`);
    expect(seen[0]).toContain(`LIMIT ${FINDING_LIMIT}`);
    expect(seen[0]).toContain('DISTINCT ON');
    expect(stats.recentFindings).toEqual([{ framework: 'Next.js', missingPercent: 91 }]);
  });

  // The scan count and average scan time were removed from the homepage; the
  // endpoint should no longer pay for the aggregate that produced them.
  it('no longer queries report totals', async () => {
    const seen: string[] = [];
    const pool: QueryablePool = {
      query: async (text: string) => {
        seen.push(text);
        return { rows: [] };
      },
    };
    await fetchPlatformStats(pool);
    expect(seen.join('\n')).not.toContain('avg(');
    expect(seen.join('\n')).not.toContain('percentile_cont');
  });
});
