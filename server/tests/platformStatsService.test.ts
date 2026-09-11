import { describe, it, expect } from 'vitest';
import {
  buildPlatformStats,
  emptyStats,
  fetchPlatformStats,
  SCAN_COUNT_OFFSET,
  DEFAULT_AVG_SCAN_TIME,
  FINDING_MIN_PERCENT,
  FINDING_LIMIT,
  MAX_PLAUSIBLE_SCAN_SECONDS,
  type QueryablePool,
} from '../services/platformStatsService';

describe('buildPlatformStats', () => {
  it('offsets the raw scan count', () => {
    const stats = buildPlatformStats({ total: 321, scan_seconds: '4.2' }, []);
    expect(stats.totalScans).toBe(321 + SCAN_COUNT_OFFSET);
    expect(stats.avgScanTime).toBe(4.2);
  });

  it('falls back to the default scan time when the average is missing', () => {
    expect(buildPlatformStats({ total: 1, scan_seconds: null }, []).avgScanTime).toBe(
      DEFAULT_AVG_SCAN_TIME,
    );
    expect(buildPlatformStats({ total: 1 }, []).avgScanTime).toBe(DEFAULT_AVG_SCAN_TIME);
    expect(buildPlatformStats({ total: 1, scan_seconds: 'nonsense' }, []).avgScanTime).toBe(
      DEFAULT_AVG_SCAN_TIME,
    );
  });

  it('treats a zero average as missing rather than reporting a 0s scan', () => {
    expect(buildPlatformStats({ total: 1, scan_seconds: '0' }, []).avgScanTime).toBe(
      DEFAULT_AVG_SCAN_TIME,
    );
  });

  // Regression: a stale updated_at once produced 28355.9 here, which the
  // homepage rendered as "472m 36s - Avg. analysis time".
  it('rejects an implausible scan time instead of publishing it', () => {
    expect(buildPlatformStats({ total: 1, scan_seconds: '28355.9' }, []).avgScanTime).toBe(
      DEFAULT_AVG_SCAN_TIME,
    );
    expect(
      buildPlatformStats({ total: 1, scan_seconds: String(MAX_PLAUSIBLE_SCAN_SECONDS + 1) }, [])
        .avgScanTime,
    ).toBe(DEFAULT_AVG_SCAN_TIME);
    expect(buildPlatformStats({ total: 1, scan_seconds: '7.3' }, []).avgScanTime).toBe(7.3);
  });

  it('handles a completely absent totals row', () => {
    const stats = buildPlatformStats(undefined, []);
    expect(stats.totalScans).toBe(SCAN_COUNT_OFFSET);
    expect(stats.recentFindings).toEqual([]);
  });

  it('maps finding rows to the public shape', () => {
    const stats = buildPlatformStats({ total: 0 }, [
      { framework: 'Next.js', missing_percent: 91 },
      { framework: 'React', missing_percent: 52 },
    ]);
    expect(stats.recentFindings).toEqual([
      { framework: 'Next.js', missingPercent: 91 },
      { framework: 'React', missingPercent: 52 },
    ]);
  });

  it('drops findings with no framework or an unusable percentage', () => {
    const stats = buildPlatformStats({ total: 0 }, [
      { framework: null, missing_percent: 91 },
      { framework: 'React', missing_percent: null },
      { framework: 'Astro', missing_percent: 10 },
    ]);
    expect(stats.recentFindings).toEqual([{ framework: 'Astro', missingPercent: 10 }]);
  });

  it('never leaks a url or hostname into the payload', () => {
    const stats = buildPlatformStats({ total: 0 }, [
      { framework: 'Next.js', missing_percent: 91, url: 'https://private.example.com/secret' },
    ]);
    expect(JSON.stringify(stats)).not.toContain('private.example.com');
    expect(Object.keys(stats.recentFindings[0])).toEqual(['framework', 'missingPercent']);
  });
});

describe('emptyStats', () => {
  it('is a safe payload with no findings', () => {
    expect(emptyStats()).toEqual({
      totalScans: SCAN_COUNT_OFFSET,
      avgScanTime: DEFAULT_AVG_SCAN_TIME,
      recentFindings: [],
    });
  });
});

describe('fetchPlatformStats', () => {
  it('constrains the findings query to the documented threshold and limit', async () => {
    const seen: string[] = [];
    const pool: QueryablePool = {
      query: async (text: string) => {
        seen.push(text);
        return text.includes('missing_percent')
          ? { rows: [{ framework: 'Next.js', missing_percent: 91 }] }
          : { rows: [{ total: 10, scan_seconds: '3.1' }] };
      },
    };

    const stats = await fetchPlatformStats(pool);

    const totalsSql = seen.find((t) => t.includes('scan_seconds'));
    expect(totalsSql).toBeDefined();
    expect(totalsSql).toContain('percentile_cont');
    expect(totalsSql).toContain("interval '5 minutes'");

    const findingsSql = seen.find((t) => t.includes('missing_percent'));
    expect(findingsSql).toBeDefined();
    expect(findingsSql).toContain(`>= ${FINDING_MIN_PERCENT}`);
    expect(findingsSql).toContain(`LIMIT ${FINDING_LIMIT}`);
    expect(findingsSql).toContain('DISTINCT ON');
    expect(stats.totalScans).toBe(10 + SCAN_COUNT_OFFSET);
    expect(stats.recentFindings).toHaveLength(1);
  });
});
