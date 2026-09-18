import { describe, it, expect, vi } from 'vitest';
import { verifyFindings, type ResourceFetcher } from '../services/findings/verifyService';
import { projectChecklist } from '../services/findings/project';
import type { ChecklistItem } from '@shared/fixChecklist';
import type { Finding } from '@shared/findings/contract';

const PAGE = 'https://example.com/pricing';

function findingsFrom(items: ChecklistItem[]): Finding[] {
  return projectChecklist(items, { url: PAGE, scope: 'full' });
}

const robotsItem: ChecklistItem = {
  severity: 'high',
  category: 'crawlability',
  metric: 'AI Access Rules',
  problem: 'GPTBot is blocked in robots.txt.',
  fix: 'Allow AI crawlers.',
};

const headingsItem: ChecklistItem = {
  severity: 'medium',
  category: 'content',
  metric: 'Heading Structure',
  problem: 'Found 2 H1 tags.',
  fix: 'Use exactly one H1.',
};

const cohesionItem: ChecklistItem = {
  severity: 'medium',
  category: 'content',
  metric: 'Topic Focus',
  problem: 'Topic coherence is 6/10.',
  fix: 'Keep sections on topic.',
};

/** A fetcher that serves canned bodies and records what was asked for. */
function fetcher(bodies: Record<string, { status?: number; body: string }>) {
  const calls: string[] = [];
  const fn = vi.fn(async (url: string) => {
    calls.push(url);
    const hit = bodies[url];
    if (!hit) return { status: 404, finalUrl: url, body: '' };
    return { status: hit.status ?? 200, finalUrl: url, body: hit.body };
  });
  return Object.assign(fn, { calls });
}

describe('verifyFindings', () => {
  it('marks a finding verified when every assertion passes', async () => {
    const fetchResource = fetcher({
      'https://example.com/robots.txt': { body: 'User-agent: *\nAllow: /' },
    });

    const [result] = await verifyFindings(findingsFrom([robotsItem]), { fetchResource });

    expect(result.status).toBe('verified');
    expect(result.ruleId).toBe('crawl.robots.ai_blocked');
    expect(result.checks.every((c) => c.passed)).toBe(true);
  });

  it('marks a finding still failing and says which check failed', async () => {
    const fetchResource = fetcher({
      'https://example.com/robots.txt': { body: 'User-agent: GPTBot\nDisallow: /' },
    });

    const [result] = await verifyFindings(findingsFrom([robotsItem]), { fetchResource });

    expect(result.status).toBe('still_failing');
    expect(result.checks.some((c) => !c.passed && c.detail.includes('GPTBot'))).toBe(true);
  });

  it('fetches each resource once even when several findings need it', async () => {
    const fetchResource = fetcher({
      'https://example.com/robots.txt': { body: 'User-agent: *\nAllow: /' },
      [PAGE]: { body: '<html><body><h1>One</h1></body></html>' },
    });

    const results = await verifyFindings(findingsFrom([robotsItem, headingsItem]), {
      fetchResource,
    });

    expect(results).toHaveLength(2);
    expect(results.every((r) => r.status === 'verified')).toBe(true);
    expect(fetchResource.calls.filter((u) => u === PAGE)).toHaveLength(1);
  });

  it('does not claim a judgment finding is fixed: it needs a fresh scan', async () => {
    const fetchResource = fetcher({});

    const [result] = await verifyFindings(findingsFrom([cohesionItem]), { fetchResource });

    expect(result.status).toBe('unverifiable');
    expect(result.reason).toMatch(/analyze_website|fresh scan/i);
    expect(fetchResource).not.toHaveBeenCalled();
  });

  it('treats an unreachable site as unproven, never as fixed', async () => {
    const fetchResource = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as ResourceFetcher;

    const [result] = await verifyFindings(findingsFrom([robotsItem]), { fetchResource });

    expect(result.status).toBe('unverifiable');
    expect(result.checks.every((c) => !c.passed)).toBe(true);
  });

  it('stops before fetching an unreasonable number of resources', async () => {
    const findings = Array.from({ length: 30 }, (_, i) => {
      const [finding] = projectChecklist([headingsItem], { url: `${PAGE}/${i}`, scope: 'full' });
      return finding;
    });
    const fetchResource = fetcher({});

    const results = await verifyFindings(findings, { fetchResource, maxResources: 10 });

    expect(fetchResource.calls.length).toBeLessThanOrEqual(10);
    expect(results.filter((r) => r.status === 'unverifiable').length).toBeGreaterThan(0);
    expect(results).toHaveLength(findings.length);
  });

  it('records when the verification ran', async () => {
    const fetchResource = fetcher({
      'https://example.com/robots.txt': { body: 'User-agent: *\nAllow: /' },
    });

    const [result] = await verifyFindings(findingsFrom([robotsItem]), { fetchResource });

    expect(new Date(result.verifiedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });
});
