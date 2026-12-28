import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {}, pool: {} }));

import {
  attachState,
  fingerprintPrefix,
  ownerKeyForDomain,
  ownerKeyForOrigin,
} from '../services/findings/store';
import { projectChecklist } from '../services/findings/project';
import { normalizeTarget, targetKey } from '../services/findings/fingerprint';
import type { FindingRow } from '@shared/schemas/findings';

const PAGE = 'https://example.com/pricing';

const [finding] = projectChecklist(
  [
    {
      severity: 'high',
      category: 'crawlability',
      metric: 'AI Access Rules',
      problem: 'GPTBot is blocked.',
      fix: 'Allow AI crawlers.',
    },
  ],
  { url: PAGE, scope: 'full' },
);

function row(overrides: Partial<FindingRow> = {}): FindingRow {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    userId: 'user-1',
    ownerKey: 'origin:https://example.com',
    fingerprint: finding.fingerprint,
    targetKey: targetKey(normalizeTarget(PAGE)),
    ruleId: finding.ruleId,
    metric: finding.metric,
    category: finding.category,
    severity: finding.severity,
    status: 'verified',
    reason: null,
    ignoredUntil: null,
    scopeLevel: 'page',
    primaryUrl: PAGE,
    firstSeenAt: new Date('2026-09-01T00:00:00.000Z'),
    lastSeenAt: new Date('2026-09-21T00:00:00.000Z'),
    lastVerifiedAt: new Date('2026-09-20T00:00:00.000Z'),
    lastSeenReportId: null,
    updatedByApiKeyId: null,
    updatedAt: new Date('2026-09-21T00:00:00.000Z'),
    ...overrides,
  } as FindingRow;
}

describe('owner keys', () => {
  it('groups a page under its monitored domain when there is one', () => {
    expect(ownerKeyForDomain('22222222-2222-2222-2222-222222222222')).toBe(
      'domain:22222222-2222-2222-2222-222222222222',
    );
  });

  it('otherwise groups by origin, ignoring the path and letter case', () => {
    const key = ownerKeyForOrigin('https://Example.com/pricing?a=1');
    expect(key).toBe('origin:https://example.com');
    expect(ownerKeyForOrigin('https://example.com/other')).toBe(key);
  });

  it('keeps different origins apart', () => {
    expect(ownerKeyForOrigin('https://example.com')).not.toBe(
      ownerKeyForOrigin('https://staging.example.com'),
    );
  });
});

describe('attachState', () => {
  it('tells an agent what it already knew about a finding', () => {
    const [withState] = attachState([finding], [row()]);

    expect(withState.state).toMatchObject({
      status: 'verified',
      firstSeenAt: '2026-09-01T00:00:00.000Z',
      lastVerifiedAt: '2026-09-20T00:00:00.000Z',
    });
  });

  it('carries the reason a finding was silenced', () => {
    const [withState] = attachState(
      [finding],
      [row({ status: 'ignored', reason: 'Staging only' })],
    );

    expect(withState.state).toMatchObject({ status: 'ignored', reason: 'Staging only' });
  });

  // A site that is added after its first scans has rows under both owners.
  it('uses the row that a scan saw last, in whatever order they come', () => {
    const old = row({ status: 'verified', lastSeenAt: new Date('2026-09-01T00:00:00Z') });
    const now = row({ status: 'regressed', lastSeenAt: new Date('2026-09-20T00:00:00Z') });

    for (const rows of [
      [old, now],
      [now, old],
    ]) {
      expect(attachState([finding], rows)[0].state?.status).toBe('regressed');
    }
  });

  it('leaves a finding we have never stored untouched', () => {
    const [untouched] = attachState([finding], []);
    expect(untouched.state).toBeUndefined();
  });

  it('does not change anything else about the finding', () => {
    const [withState] = attachState([finding], [row()]);
    const { state: _state, ...rest } = withState;
    expect(rest).toEqual(finding);
  });
});

describe('fingerprintPrefix', () => {
  it('reads the hash out of the id an agent holds', () => {
    expect(fingerprintPrefix(finding.id)).toBe(`fp1:${finding.fingerprint.slice(4, 20)}`);
  });

  it('accepts a whole fingerprint too', () => {
    expect(fingerprintPrefix(finding.fingerprint)).toBe(finding.fingerprint);
  });

  it('refuses anything that is not a hash, so no wildcard reaches the query', () => {
    // These would otherwise become LIKE patterns matching rows we never issued.
    expect(fingerprintPrefix('rule~%')).toBeNull();
    expect(fingerprintPrefix('rule~_______')).toBeNull();
    expect(fingerprintPrefix('rule~abc')).toBeNull();
    expect(fingerprintPrefix('')).toBeNull();
  });
});
