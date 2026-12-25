import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('../server/tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../server/db', async () => ({
  db: (await import('../server/tests/helpers/fakeDrizzle')).fakeDb.db,
}));

import { findings } from '@shared/schemas/findings';
import { siteAnalyses } from '@shared/schemas/domains';
import { fakeDb } from '../server/tests/helpers/fakeDrizzle';
import { deleteFalseRobotsFindings } from './delete-false-robots-findings';

const RULE = 'crawl.robots.ai_blocked';
const HOST = 'customer.example';

/** The row that "Unblock AI crawlers in robots.txt (0 pages)" left behind. */
const oldRow = (over: object = {}) => ({
  id: 'f1',
  userId: 'u1',
  ownerKey: 'domain:d1',
  ruleId: RULE,
  scopeLevel: 'site',
  severity: 'critical',
  status: 'open',
  primaryUrl: null,
  ...over,
});
const FIREWALL_ONLY = { status: 'fail', totalBlockedPages: 0, firewallBlockedPages: 3 };
const REAL_BLOCK = { status: 'fail', totalBlockedPages: 2, firewallBlockedPages: 3 };
const NO_BLOCK = { status: 'pass', totalBlockedPages: 0, firewallBlockedPages: 0 };
const NO_ANSWER = { status: 'error', firewallBlockedPages: 3 };

/** Runs of a domain, the oldest first. */
function runs(aiAccess: object[], over: object = {}) {
  aiAccess.forEach((answer, i) =>
    fakeDb.seed(siteAnalyses, {
      domainId: 'd1',
      status: 'complete',
      completedAt: new Date(Date.UTC(2026, 10, i + 1)),
      siteChecks: { aiAccess: answer },
      ...over,
    }),
  );
}
const left = () => fakeDb.rows(findings).map((row) => row.id);

let printed: string[];
const run = (apply: boolean) =>
  deleteFalseRobotsFindings({ apply, print: (line) => printed.push(line) });

beforeEach(() => {
  fakeDb.reset();
  printed = [];
});

describe('delete-false-robots-findings', () => {
  it('shows the old row in a dry run and keeps it', async () => {
    fakeDb.seed(findings, oldRow());
    runs([FIREWALL_ONLY]);
    await run(false);
    expect(left()).toEqual(['f1']);
    expect(printed.join('\n')).toContain('f1');
    expect(printed.join('\n')).toContain('Dry run');
  });

  it.each(['open', 'regressed', 'fixed_pending', 'verified'])(
    'deletes the old row with status %s when it may write',
    async (status) => {
      fakeDb.seed(findings, oldRow({ status }));
      runs([FIREWALL_ONLY]);
      await run(true);
      expect(left()).toEqual([]);
    },
  );

  it.each<[string, object, object[]]>([
    ['the owner ignored it', { status: 'ignored' }, [FIREWALL_ONLY]],
    ['it is about one page', { scopeLevel: 'page' }, [FIREWALL_ONLY]],
    ['the pages of the site raised it', { scopeLevel: 'template' }, [FIREWALL_ONLY]],
    ['it has another rule', { ruleId: 'crawl.firewall.blocks_ai' }, [FIREWALL_ONLY]],
    ['it is about another domain', { ownerKey: 'domain:d2' }, [FIREWALL_ONLY]],
    ['robots.txt blocks pages now', {}, [FIREWALL_ONLY, REAL_BLOCK]],
    ['no firewall blocks now', {}, [FIREWALL_ONLY, NO_BLOCK]],
    ['no run has an answer', {}, [NO_ANSWER]],
  ])('keeps the row when %s', async (_name, over, answers) => {
    fakeDb.seed(findings, oldRow(over));
    runs(answers);
    await run(true);
    expect(left()).toEqual(['f1']);
  });

  it('looks at the last complete run that has an answer', async () => {
    fakeDb.seed(findings, oldRow());
    runs([NO_BLOCK, FIREWALL_ONLY, NO_ANSWER]);
    runs([REAL_BLOCK], { status: 'failed', completedAt: new Date('2026-12-01') });
    runs([REAL_BLOCK], { siteChecks: null, completedAt: new Date('2026-12-02') });
    await run(true);
    expect(left()).toEqual([]);
  });

  it('counts the rows of a site where robots.txt did block pages in an earlier run', async () => {
    fakeDb.seed(findings, oldRow());
    runs([REAL_BLOCK, FIREWALL_ONLY]);
    await run(false);
    expect(printed.join('\n')).toMatch(/earlier run.*: 1$/m);
  });

  it('prints no address and no user', async () => {
    fakeDb.seed(findings, oldRow({ primaryUrl: `https://${HOST}/` }));
    runs([FIREWALL_ONLY]);
    await run(true);
    expect(printed.join('\n')).not.toMatch(/customer|https?:|u1/);
  });
});
