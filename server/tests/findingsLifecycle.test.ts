import { describe, it, expect } from 'vitest';
import {
  categoriesForScope,
  reconcileFindings,
  type StoredFindingRow,
} from '../services/findings/lifecycle';
import { projectChecklist } from '../services/findings/project';
import { normalizeTarget, targetKey } from '../services/findings/fingerprint';
import { ruleVersion } from '@shared/findings/alertable';
import type { ChecklistItem } from '@shared/fixChecklist';
import type { Finding } from '@shared/findings/contract';

const PAGE = 'https://example.com/pricing';
const OTHER_PAGE = 'https://example.com/about';
const PAGE_KEY = targetKey(normalizeTarget(PAGE));
const OTHER_PAGE_KEY = targetKey(normalizeTarget(OTHER_PAGE));
const NOW = new Date('2026-09-21T10:00:00.000Z');

const robotsItem: ChecklistItem = {
  severity: 'high',
  category: 'crawlability',
  metric: 'AI Access Rules',
  problem: 'GPTBot is blocked in robots.txt.',
  fix: 'Allow AI crawlers.',
};

const cohesionItem: ChecklistItem = {
  severity: 'medium',
  category: 'content',
  metric: 'Topic Focus',
  problem: 'Topic coherence is 6/10.',
  fix: 'Keep sections on topic.',
};

function observe(items: ChecklistItem[], url = PAGE): Finding[] {
  return projectChecklist(items, { url, scope: 'full' });
}

const [robotsFinding] = observe([robotsItem]);
const [cohesionFinding] = observe([cohesionItem]);
const [otherPageRobots] = observe([robotsItem], OTHER_PAGE);

function stored(
  overrides: Partial<StoredFindingRow> & Pick<StoredFindingRow, 'fingerprint'>,
): StoredFindingRow {
  return {
    ruleId: 'crawl.robots.ai_blocked',
    targetKey: PAGE_KEY,
    status: 'open',
    ignoredUntil: null,
    reason: null,
    ...overrides,
  };
}

describe('categoriesForScope', () => {
  it('limits a narrow page scan to the checks it actually ran', () => {
    expect(categoriesForScope('content')).toEqual(['content']);
    expect(categoriesForScope('crawlability')).toEqual(['crawlability']);
  });

  it('covers both page categories on a full scan, and every category site-wide', () => {
    expect([...categoriesForScope('full')].sort()).toEqual(['content', 'crawlability']);
    expect([...categoriesForScope('site')].sort()).toEqual([
      'agent_readiness',
      'content',
      'crawlability',
      'discovery',
    ]);
  });
});

describe('reconcileFindings', () => {
  it.each(['open', 'fixed_pending', 'regressed'] as const)(
    'leaves a row that is %s when the scan could not check its rule',
    (status) => {
      const row = stored({ fingerprint: robotsFinding.fingerprint, status });
      const other = stored({
        fingerprint: cohesionFinding.fingerprint,
        ruleId: cohesionFinding.ruleId,
      });
      const result = reconcileFindings({
        stored: [row, other],
        observed: [],
        scope: 'full',
        targetKey: PAGE_KEY,
        now: NOW,
        uncheckedRules: new Set(['crawl.robots.ai_blocked']),
      });
      expect(result.statusChanges.map((c) => c.fingerprint)).toEqual([other.fingerprint]);
    },
  );

  it('still records a finding that it did see for such a rule', () => {
    const result = reconcileFindings({
      stored: [stored({ fingerprint: robotsFinding.fingerprint, status: 'verified' })],
      observed: [robotsFinding],
      scope: 'full',
      targetKey: PAGE_KEY,
      now: NOW,
      uncheckedRules: new Set(['crawl.robots.ai_blocked']),
    });
    expect(result.regressed).toEqual([robotsFinding]);
  });

  it('records a problem it has never seen before', () => {
    const result = reconcileFindings({
      stored: [],
      observed: [robotsFinding],
      scope: 'full',
      targetKey: PAGE_KEY,
      now: NOW,
    });

    expect(result.inserts).toHaveLength(1);
    expect(result.inserts[0]).toMatchObject({
      fingerprint: robotsFinding.fingerprint,
      ruleId: 'crawl.robots.ai_blocked',
      status: 'open',
    });
    expect(result.events.map((e) => e.type)).toEqual(['opened']);
  });

  it('leaves an already-open problem alone', () => {
    const result = reconcileFindings({
      stored: [stored({ fingerprint: robotsFinding.fingerprint })],
      observed: [robotsFinding],
      scope: 'full',
      targetKey: PAGE_KEY,
      now: NOW,
    });

    expect(result.inserts).toEqual([]);
    expect(result.statusChanges).toEqual([]);
    expect(result.events).toEqual([]);
    // Still seen, so the row's last-seen stamp moves even with no status change.
    expect(result.touched).toContain(robotsFinding.fingerprint);
  });

  it('calls a fix that came back regressed, and says so', () => {
    const result = reconcileFindings({
      stored: [stored({ fingerprint: robotsFinding.fingerprint, status: 'verified' })],
      observed: [robotsFinding],
      scope: 'full',
      targetKey: PAGE_KEY,
      now: NOW,
    });

    expect(result.statusChanges).toEqual([
      expect.objectContaining({ fingerprint: robotsFinding.fingerprint, status: 'regressed' }),
    ]);
    expect(result.regressed.map((f) => f.ruleId)).toEqual(['crawl.robots.ai_blocked']);
    expect(result.events[0]).toMatchObject({ type: 'regressed', from: 'verified' });
  });

  describe('alertable regressions', () => {
    function reconcileVerified(finding: Finding, verifiedRuleVersion?: number | null) {
      return reconcileFindings({
        stored: [
          stored({ fingerprint: finding.fingerprint, status: 'verified', verifiedRuleVersion }),
        ],
        observed: [finding],
        scope: 'full',
        targetKey: PAGE_KEY,
        now: NOW,
      });
    }

    it('marks a high-severity regression as email-worthy', () => {
      const result = reconcileVerified(robotsFinding, ruleVersion(robotsFinding.ruleId));

      expect(result.regressed).toHaveLength(1);
      expect(result.alertable).toHaveLength(1);
    });

    it('keeps a medium-severity regression out of the email', () => {
      const result = reconcileVerified({ ...robotsFinding, severity: 'medium' }, 1);

      expect(result.regressed).toHaveLength(1);
      expect(result.alertable).toHaveLength(0);
    });

    it('treats a row with no stored rule version as version 1', () => {
      expect(ruleVersion('crawl.meta.restrictive')).toBe(1);
      const [metaFinding] = observe([{ ...robotsItem, metric: 'Meta Tag Restrictions' }]);
      expect(reconcileVerified(metaFinding, null).alertable).toHaveLength(1);
    });

    // The robots.txt rule is at version 2. A finding from before it can come
    // back without a change on the site, so it must not send an email.
    it.each([null, 1])('sends no email for a robots.txt fix verified at version %s', (version) => {
      const result = reconcileVerified(robotsFinding, version);

      expect(result.regressed).toHaveLength(1);
      expect(result.alertable).toHaveLength(0);
    });

    it('keeps a regression out of the email when the rule changed after the fix was verified', () => {
      const result = reconcileVerified(robotsFinding, 0);

      expect(result.regressed).toHaveLength(1);
      expect(result.alertable).toHaveLength(0);
    });

    it('says nothing about a finding that is already regressed', () => {
      const result = reconcileFindings({
        stored: [stored({ fingerprint: robotsFinding.fingerprint, status: 'regressed' })],
        observed: [robotsFinding],
        scope: 'full',
        targetKey: PAGE_KEY,
        now: NOW,
      });

      expect(result.regressed).toEqual([]);
      expect(result.alertable).toEqual([]);
      expect(result.statusChanges).toEqual([]);
    });

    it('does not count a reopened claimed fix as email-worthy', () => {
      const result = reconcileFindings({
        stored: [stored({ fingerprint: robotsFinding.fingerprint, status: 'fixed_pending' })],
        observed: [robotsFinding],
        scope: 'full',
        targetKey: PAGE_KEY,
        now: NOW,
      });

      expect(result.alertable).toEqual([]);
    });
  });

  it('reopens a fix that was only claimed, never confirmed', () => {
    const result = reconcileFindings({
      stored: [stored({ fingerprint: robotsFinding.fingerprint, status: 'fixed_pending' })],
      observed: [robotsFinding],
      scope: 'full',
      targetKey: PAGE_KEY,
      now: NOW,
    });

    expect(result.statusChanges[0]).toMatchObject({ status: 'open' });
    // Never confirmed fixed, so this is not a regression.
    expect(result.regressed).toEqual([]);
    expect(result.events[0]).toMatchObject({ type: 'reopened', from: 'fixed_pending' });
  });

  it('marks a problem resolved when a scan that checked for it no longer finds it', () => {
    const result = reconcileFindings({
      stored: [stored({ fingerprint: robotsFinding.fingerprint, status: 'open' })],
      observed: [],
      scope: 'full',
      targetKey: PAGE_KEY,
      now: NOW,
    });

    expect(result.statusChanges[0]).toMatchObject({ status: 'verified' });
    expect(result.events[0]).toMatchObject({ type: 'resolved_by_scan' });
  });

  it('never closes a finding whose check did not run in this scan', () => {
    const contentStored = stored({
      fingerprint: cohesionFinding.fingerprint,
      ruleId: 'content.cohesion.low',
      status: 'open',
    });

    const result = reconcileFindings({
      stored: [contentStored],
      observed: [],
      scope: 'crawlability',
      targetKey: PAGE_KEY,
      now: NOW,
    });

    expect(result.statusChanges).toEqual([]);
    expect(result.events).toEqual([]);
  });

  it('never closes a finding on another page of the same site', () => {
    // Findings are grouped per site, so rows for /about can reach a scan of
    // /pricing. Closing them would report work nobody did, and the next scan
    // of /about would then read as a regression and page the client.
    expect(otherPageRobots.fingerprint).not.toBe(robotsFinding.fingerprint);

    const result = reconcileFindings({
      stored: [
        stored({ fingerprint: robotsFinding.fingerprint, status: 'open' }),
        stored({
          fingerprint: otherPageRobots.fingerprint,
          targetKey: OTHER_PAGE_KEY,
          status: 'open',
        }),
      ],
      observed: [robotsFinding],
      scope: 'full',
      targetKey: PAGE_KEY,
      now: NOW,
    });

    expect(result.statusChanges).toEqual([]);
    expect(result.events).toEqual([]);
    expect(result.touched).toEqual([robotsFinding.fingerprint]);
  });

  it('still closes its own page while another page is stored alongside', () => {
    const result = reconcileFindings({
      stored: [
        stored({ fingerprint: robotsFinding.fingerprint, status: 'open' }),
        stored({
          fingerprint: otherPageRobots.fingerprint,
          targetKey: OTHER_PAGE_KEY,
          status: 'open',
        }),
      ],
      observed: [],
      scope: 'full',
      targetKey: PAGE_KEY,
      now: NOW,
    });

    expect(result.statusChanges).toEqual([
      expect.objectContaining({ fingerprint: robotsFinding.fingerprint, status: 'verified' }),
    ]);
  });

  it('leaves an ignored finding ignored, even when the scan still sees it', () => {
    const result = reconcileFindings({
      stored: [
        stored({
          fingerprint: robotsFinding.fingerprint,
          status: 'ignored',
          reason: 'Staging only',
        }),
      ],
      observed: [robotsFinding],
      scope: 'full',
      targetKey: PAGE_KEY,
      now: NOW,
    });

    expect(result.statusChanges).toEqual([]);
    expect(result.events).toEqual([]);
    expect(result.touched).toContain(robotsFinding.fingerprint);
  });

  it('brings back an ignore that has run out', () => {
    const result = reconcileFindings({
      stored: [
        stored({
          fingerprint: robotsFinding.fingerprint,
          status: 'ignored',
          ignoredUntil: new Date('2026-09-01T00:00:00.000Z'),
        }),
      ],
      observed: [robotsFinding],
      scope: 'full',
      targetKey: PAGE_KEY,
      now: NOW,
    });

    expect(result.statusChanges[0]).toMatchObject({ status: 'open' });
    expect(result.events[0]).toMatchObject({ type: 'reopened', from: 'ignored' });
  });

  it('does not resolve an ignored finding that has gone quiet', () => {
    const result = reconcileFindings({
      stored: [stored({ fingerprint: robotsFinding.fingerprint, status: 'ignored' })],
      observed: [],
      scope: 'full',
      targetKey: PAGE_KEY,
      now: NOW,
    });

    expect(result.statusChanges).toEqual([]);
  });

  it('handles a scan that changes several findings at once', () => {
    const result = reconcileFindings({
      stored: [
        stored({ fingerprint: robotsFinding.fingerprint, status: 'verified' }),
        stored({
          fingerprint: cohesionFinding.fingerprint,
          ruleId: 'content.cohesion.low',
          status: 'open',
        }),
      ],
      observed: [robotsFinding],
      scope: 'full',
      targetKey: PAGE_KEY,
      now: NOW,
    });

    const byFingerprint = Object.fromEntries(
      result.statusChanges.map((c) => [c.fingerprint, c.status]),
    );
    expect(byFingerprint[robotsFinding.fingerprint]).toBe('regressed');
    expect(byFingerprint[cohesionFinding.fingerprint]).toBe('verified');
  });
});
