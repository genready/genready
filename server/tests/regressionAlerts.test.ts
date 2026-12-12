import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const {
  mockGetUser,
  mockFindRunById,
  mockGetDomain,
  mockSendRegressionEmail,
  mockSelect,
  rowsByTable,
  whereCalls,
} = vi.hoisted(() => {
  const rowsByTable = new Map<unknown, unknown[]>();
  const whereCalls: { table: unknown; where: unknown }[] = [];
  const mockSelect = vi.fn(() => ({
    from: (table: unknown) => ({
      where: (where: unknown) => {
        whereCalls.push({ table, where });
        return Promise.resolve(rowsByTable.get(table) ?? []);
      },
    }),
  }));
  return {
    mockGetUser: vi.fn(),
    mockFindRunById: vi.fn(),
    mockGetDomain: vi.fn(),
    mockSendRegressionEmail: vi.fn(),
    mockSelect,
    rowsByTable,
    whereCalls,
  };
});

vi.mock('../db', () => ({ db: { select: mockSelect }, pool: {} }));
vi.mock('../storage', () => ({ storage: { getUser: mockGetUser } }));
vi.mock('../services/siteFixPlanLoader', () => ({ findRunById: mockFindRunById }));
vi.mock('../services/domainService', () => ({ getDomain: mockGetDomain }));
vi.mock('../services/regressionEmail', () => ({ sendRegressionEmail: mockSendRegressionEmail }));

import {
  collectRunRegressions,
  emailSiteRunRegressions,
  regressionEmailRecipient,
} from '../services/regressionAlerts';
import { findings } from '@shared/schemas/findings';
import { siteAnalysisPages } from '@shared/schemas/domains';
import type { ReconcileResult } from '../services/findings/lifecycle';

function user(over: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    email: 'owner@example.com',
    plan: 'pro',
    role: 'user',
    regressionEmails: true,
    ...over,
  };
}

describe('regressionEmailRecipient', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
  });

  it('returns the address of a Pro user with regression alerts on', async () => {
    mockGetUser.mockResolvedValue(user());

    await expect(regressionEmailRecipient('user-1')).resolves.toEqual({
      to: 'owner@example.com',
    });
    expect(mockGetUser).toHaveBeenCalledWith('user-1');
  });

  it('returns null for a Free user', async () => {
    mockGetUser.mockResolvedValue(user({ plan: 'free' }));

    await expect(regressionEmailRecipient('user-1')).resolves.toBeNull();
  });

  it('returns null when the user turned regression alerts off', async () => {
    mockGetUser.mockResolvedValue(user({ regressionEmails: false }));

    await expect(regressionEmailRecipient('user-1')).resolves.toBeNull();
  });

  it('returns null for a user with no email', async () => {
    mockGetUser.mockResolvedValue(user({ email: '' }));

    await expect(regressionEmailRecipient('user-1')).resolves.toBeNull();
  });

  it('returns null for an unknown user', async () => {
    mockGetUser.mockResolvedValue(undefined);

    await expect(regressionEmailRecipient('user-1')).resolves.toBeNull();
  });
});

const RUN_ID = '33333333-3333-3333-3333-333333333333';
const DOMAIN_ID = '22222222-2222-2222-2222-222222222222';
const REPORT_A = '44444444-4444-4444-4444-444444444444';
const REPORT_B = '55555555-5555-5555-5555-555555555555';
const STARTED_AT = new Date('2026-12-12T08:00:00Z');

/** A deterministic rule at version 1, and a judgment rule. */
const DETERMINISTIC = 'content.headings.structure';
const JUDGMENT = 'content.entities.thin';

function findingRow(over: Record<string, unknown> = {}) {
  return { ruleId: DETERMINISTIC, severity: 'critical', verifiedRuleVersion: 1, ...over };
}

function siteResult(alertable: { ruleId: string; severity: string }[]): ReconcileResult {
  return {
    inserts: [],
    statusChanges: [],
    touched: [],
    regressed: [],
    alertable,
    events: [],
  } as unknown as ReconcileResult;
}

function findingsQueries() {
  return whereCalls.filter((c) => c.table === findings);
}

function render(where: unknown) {
  return new PgDialect().sqlToQuery(where as SQL);
}

function resetDb() {
  mockSelect.mockClear();
  rowsByTable.clear();
  whereCalls.length = 0;
}

describe('collectRunRegressions', () => {
  beforeEach(resetDb);

  it('queries the owner, the run report ids, regressed status and the run start', async () => {
    rowsByTable.set(findings, [findingRow()]);

    const items = await collectRunRegressions({
      userId: 'user-1',
      reportIds: [REPORT_A, REPORT_B],
      since: STARTED_AT,
    });

    expect(items).toEqual([{ ruleId: DETERMINISTIC, severity: 'critical' }]);
    expect(findingsQueries()).toHaveLength(1);
    const query = render(findingsQueries()[0].where);
    expect(query.sql).toContain('"user_id" =');
    expect(query.sql).toContain('"last_seen_report_id" in');
    expect(query.sql).toContain('"status" =');
    expect(query.sql).toContain('"regressed_at" >=');
    expect(query.params).toEqual(
      expect.arrayContaining(['user-1', REPORT_A, REPORT_B, 'regressed', STARTED_AT.toISOString()]),
    );
  });

  it('drops a medium row and a judgment row', async () => {
    rowsByTable.set(findings, [
      findingRow(),
      findingRow({ severity: 'medium' }),
      findingRow({ ruleId: JUDGMENT, severity: 'high' }),
    ]);

    const items = await collectRunRegressions({
      userId: 'user-1',
      reportIds: [REPORT_A],
      since: STARTED_AT,
    });

    expect(items).toEqual([{ ruleId: DETERMINISTIC, severity: 'critical' }]);
  });

  it('returns no items for no report ids, without a query', async () => {
    await expect(
      collectRunRegressions({ userId: 'user-1', reportIds: [], since: STARTED_AT }),
    ).resolves.toEqual([]);
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it('queries more than 1000 report ids in batches of 500', async () => {
    rowsByTable.set(findings, [findingRow()]);
    const reportIds = Array.from({ length: 1200 }, (_, i) => `report-${i}`);

    const items = await collectRunRegressions({ userId: 'user-1', reportIds, since: STARTED_AT });

    const batches = findingsQueries().map(
      (c) => render(c.where).params.filter((p) => String(p).startsWith('report-')).length,
    );
    expect(batches).toEqual([500, 500, 200]);
    expect(items).toHaveLength(3);
  });
});

describe('emailSiteRunRegressions', () => {
  beforeEach(() => {
    resetDb();
    mockGetUser.mockReset();
    mockFindRunById.mockReset();
    mockGetDomain.mockReset();
    mockSendRegressionEmail.mockReset();

    mockGetUser.mockResolvedValue(user());
    mockFindRunById.mockResolvedValue({
      id: RUN_ID,
      userId: 'user-1',
      domainId: DOMAIN_ID,
      kind: 'full',
      startedAt: STARTED_AT,
      createdAt: new Date('2026-12-12T07:59:00Z'),
      completedAt: new Date('2026-12-12T09:00:00Z'),
    });
    mockGetDomain.mockResolvedValue({ id: DOMAIN_ID, hostname: 'example.com' });
    mockSendRegressionEmail.mockResolvedValue(undefined);
    rowsByTable.set(siteAnalysisPages, [
      { analysisReportId: REPORT_A },
      { analysisReportId: REPORT_B },
    ]);
  });

  it('sends nothing for a rescan', async () => {
    mockFindRunById.mockResolvedValue({ ...(await mockFindRunById()), kind: 'rescan' });
    rowsByTable.set(findings, [findingRow()]);

    await emailSiteRunRegressions(
      RUN_ID,
      siteResult([{ ruleId: DETERMINISTIC, severity: 'high' }]),
    );

    expect(mockSendRegressionEmail).not.toHaveBeenCalled();
  });

  it('sends one email with the site item and the page items', async () => {
    rowsByTable.set(findings, [
      findingRow(),
      findingRow({ ruleId: 'content.schema.missing', severity: 'high' }),
    ]);

    await emailSiteRunRegressions(
      RUN_ID,
      siteResult([{ ruleId: 'crawl.robots.ai_blocked', severity: 'critical' }]),
    );

    expect(mockSendRegressionEmail).toHaveBeenCalledTimes(1);
    const [to, input] = mockSendRegressionEmail.mock.calls[0];
    expect(to).toBe('owner@example.com');
    expect(input).toMatchObject({
      userId: 'user-1',
      host: 'example.com',
      target: 'https://example.com',
      link: { kind: 'domain', domainId: DOMAIN_ID },
    });
    expect(input.items).toEqual([
      { ruleId: 'crawl.robots.ai_blocked', severity: 'critical' },
      { ruleId: DETERMINISTIC, severity: 'critical' },
      { ruleId: 'content.schema.missing', severity: 'high' },
    ]);
    const query = render(findingsQueries()[0].where);
    expect(query.params).toEqual(
      expect.arrayContaining([REPORT_A, REPORT_B, STARTED_AT.toISOString()]),
    );
  });

  it('sends nothing when the site and the pages have no regressions', async () => {
    await emailSiteRunRegressions(RUN_ID, siteResult([]));

    expect(mockSendRegressionEmail).not.toHaveBeenCalled();
  });

  it('sends nothing for a Free owner', async () => {
    mockGetUser.mockResolvedValue(user({ plan: 'free' }));
    rowsByTable.set(findings, [findingRow()]);

    await emailSiteRunRegressions(
      RUN_ID,
      siteResult([{ ruleId: DETERMINISTIC, severity: 'high' }]),
    );

    expect(mockSendRegressionEmail).not.toHaveBeenCalled();
  });

  it('counts page regressions when the site reconcile returned early', async () => {
    rowsByTable.set(findings, [findingRow()]);

    await emailSiteRunRegressions(RUN_ID, null);

    expect(mockSendRegressionEmail).toHaveBeenCalledTimes(1);
    expect(mockSendRegressionEmail.mock.calls[0][1].items).toHaveLength(1);
  });
});
