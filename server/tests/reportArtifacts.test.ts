import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFetcher } = vi.hoisted(() => ({ mockFetcher: vi.fn() }));
vi.mock('../services/findings/verifyService', () => ({ defaultFetcher: mockFetcher }));

import {
  ROBOTS_UNREADABLE_MESSAGE,
  botsForReport,
  buildJsonLdArtifact,
  buildRobotsArtifact,
  buildSiteLlmsArtifact,
  clearRobotsCache,
  fetchRobots,
  fetchRobotsCached,
} from '../services/findings/reportArtifacts';

const ORIGIN = 'https://example.com';

beforeEach(() => {
  vi.clearAllMocks();
  clearRobotsCache();
});

describe('fetchRobots', () => {
  it('reads a 2xx body', async () => {
    mockFetcher.mockResolvedValue({ status: 200, finalUrl: '', body: 'User-agent: *' });
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'ok', body: 'User-agent: *' });
    expect(mockFetcher).toHaveBeenCalledWith('https://example.com/robots.txt');
  });

  it('treats 404 and 410 as no file', async () => {
    mockFetcher.mockResolvedValueOnce({ status: 404, finalUrl: '', body: '' });
    mockFetcher.mockResolvedValueOnce({ status: 410, finalUrl: '', body: '' });
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'missing' });
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'missing' });
  });

  it('treats a server error or a network failure as unreadable', async () => {
    mockFetcher.mockResolvedValueOnce({ status: 503, finalUrl: '', body: '' });
    mockFetcher.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'unreadable' });
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'unreadable' });
  });

  it('treats a body over 512 KiB as unreadable', async () => {
    // Two bytes per character: under 512k characters, but about 800 KiB in UTF-8.
    const body = `User-agent: *\n# ${'é'.repeat(400 * 1024)}`;
    expect(body.length).toBeLessThan(512 * 1024);
    mockFetcher.mockResolvedValueOnce({ status: 200, finalUrl: '', body });
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'unreadable' });
  });

  it('treats a body cut off at the fetch cap as unreadable', async () => {
    mockFetcher.mockResolvedValueOnce({
      status: 200,
      finalUrl: '',
      body: 'User-agent: *\nDisallow: /a',
      truncated: true,
    });
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'unreadable' });
  });

  it('treats an HTML page served as robots.txt as no file', async () => {
    for (const body of [
      '<!doctype html><html><body>App</body></html>',
      '\uFEFF\n  <html lang="en"></html>',
      '<?xml version="1.0"?><error/>',
    ]) {
      mockFetcher.mockResolvedValueOnce({ status: 200, finalUrl: '', body });
      expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'missing' });
    }
  });
});

describe('fetchRobotsCached', () => {
  it('fetches once per origin within ten minutes, then again after', async () => {
    mockFetcher.mockResolvedValue({ status: 200, finalUrl: '', body: 'User-agent: *' });
    await fetchRobotsCached(ORIGIN, 0);
    await fetchRobotsCached(ORIGIN, 9 * 60 * 1000);
    expect(mockFetcher).toHaveBeenCalledTimes(1);
    await fetchRobotsCached(ORIGIN, 10 * 60 * 1000 + 1);
    expect(mockFetcher).toHaveBeenCalledTimes(2);
  });

  it('does not cache a failure, so a retry a minute later can succeed', async () => {
    mockFetcher.mockRejectedValueOnce(new Error('ECONNRESET'));
    mockFetcher.mockResolvedValueOnce({ status: 200, finalUrl: '', body: 'User-agent: *' });
    expect((await fetchRobotsCached(ORIGIN, 0)).kind).toBe('unreadable');
    expect((await fetchRobotsCached(ORIGIN, 60_000)).kind).toBe('ok');
  });
});

describe('buildRobotsArtifact', () => {
  it('web mode refuses to write a file it could not read', async () => {
    mockFetcher.mockRejectedValue(new Error('ETIMEDOUT'));
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'web');
    expect(artifact.changed).toBe(false);
    expect(artifact.content).toBe('');
    expect(artifact.summary).toEqual([ROBOTS_UNREADABLE_MESSAGE]);
  });

  it('never hands back the site HTML as a robots.txt', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: '<!DOCTYPE html>\n<html><head><title>Shop</title></head></html>',
    });
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'web');
    expect(artifact.content).not.toContain('<html');
    expect(artifact.content).toContain('User-agent: *');
  });

  it('api mode keeps its old behaviour and writes a fresh file', async () => {
    mockFetcher.mockRejectedValue(new Error('ETIMEDOUT'));
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'api');
    expect(artifact.changed).toBe(true);
    expect(artifact.content).toContain('User-agent: *');
  });
});

describe('botsForReport', () => {
  it('adds every crawler the scan flagged to the default list, once', () => {
    const bots = botsForReport({
      deterministicData: {
        crawlability_analysis: {
          robotsAnalysis: { blockedGenerativeAgents: ['GPTBot', 'anthropic-ai', 'ANTHROPIC-AI'] },
        },
      },
    });
    expect(bots.filter((b) => b.toLowerCase() === 'anthropic-ai')).toHaveLength(1);
    expect(bots.filter((b) => b === 'GPTBot')).toHaveLength(1);
  });

  it('drops names that are not safe robots.txt tokens', () => {
    const bots = botsForReport({
      deterministicData: {
        crawlability_analysis: {
          robotsAnalysis: { blockedGenerativeAgents: ['Evil\nDisallow: /', 'two words', '', 42] },
        },
      },
    });
    expect(bots.some((b) => /\s/.test(b))).toBe(false);
    expect(bots).toHaveLength(7);
  });

  it('falls back to the default list on old reports', () => {
    expect(botsForReport({})).toContain('GPTBot');
  });
});

describe('buildJsonLdArtifact', () => {
  it('passes what the page already has, so complete markup is left alone', () => {
    const artifact = buildJsonLdArtifact({
      url: 'https://example.com/post',
      deterministicData: {
        enhanced_schema_analysis: {
          likelyPageType: 'Article',
          richResultEligibility: { missingForEligibility: [] },
        },
        schema_analysis: { detected_types: [{ type: 'Article' }, 'BreadcrumbList'] },
      },
    });
    expect(artifact.changed).toBe(false);
  });
});

describe('buildSiteLlmsArtifact', () => {
  it('tells people how agents find the file (llms.txt v2 discovery)', () => {
    const artifact = buildSiteLlmsArtifact('example.com', [
      { url: 'https://example.com/docs', pageType: 'documentation', title: 'Docs' },
    ]);
    expect(artifact.notes.join(' ')).toContain('rel="describedby"');
  });
});
