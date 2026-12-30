import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ query: vi.fn(), send: vi.fn(), getSnapshotView: vi.fn() }));
vi.mock('../../db', () => ({ pool: { query: h.query }, db: {} }));
vi.mock('../../auth', () => ({ sendTransactionalEmail: h.send }));
vi.mock('../../utils/publicAppUrl', () => ({ publicAppUrl: () => 'https://genready.ai' }));
vi.mock('./queue', () => ({
  errorLabel: (err: unknown) => (err instanceof Error ? err.name : 'unknown'),
  hasTracking: ({ plan }: { plan: string | null }) => !!plan && plan !== 'free',
}));
vi.mock('./snapshot', () => ({ getSnapshotView: h.getSnapshotView }));

import { buildSnapshotEmail, notifyFinished } from './snapshotEmail';

const NOW = new Date('2026-12-30T10:00:00Z');
const INPUT = {
  hostname: 'example.com',
  reportId: 'r1',
  domainId: 'd1',
  mentioned: 2,
  answers: 20,
};
const row = (over: Record<string, unknown> = {}) => ({
  user_id: 'u1',
  domain_id: 'd1',
  hostname: 'example.com',
  report_id: 'r1',
  email: 'a@example.com',
  plan: 'free',
  role: 'user',
  removed: false,
  ...over,
});
let logs: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  for (const mock of Object.values(h)) mock.mockReset();
  h.send.mockResolvedValue(undefined);
  h.getSnapshotView.mockResolvedValue({ status: 'done', answers: 20, mentioned: 2 });
  logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => logs.mockRestore());

describe('buildSnapshotEmail', () => {
  it('gives the count and leads to the report', () => {
    const { subject, html, text } = buildSnapshotEmail(INPUT);
    expect(subject).toContain('example.com');
    for (const body of [subject, html, text]) expect(body).toContain('2 of 20');
    for (const body of [html, text]) {
      expect(body).toContain('https://genready.ai/dashboard/report/r1');
      expect(body).toContain('https://genready.ai/pricing');
      // The snapshot can also start by itself on the site page.
      expect(body).not.toContain('you asked for');
      expect(body).not.toContain('\u2014');
    }
  });

  it('without a report it leads to the site', () => {
    const { text } = buildSnapshotEmail({ ...INPUT, reportId: null });
    expect(text).toContain('https://genready.ai/dashboard/domains/d1/visibility');
    expect(text).not.toContain('/report/');
  });

  it('names no plans and no prices in a self-hosted copy', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    try {
      const { html, text } = buildSnapshotEmail(INPUT);
      for (const body of [html, text]) {
        expect(body).toContain('2 of 20');
        expect(body).not.toMatch(/pricing|plan/i);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('has its own words when no answer names the brand', () => {
    const { subject, text } = buildSnapshotEmail({ ...INPUT, mentioned: 0 });
    expect(subject).not.toContain('0 of 20');
    expect(text).toContain('None of the 20 AI answers');
  });

  it('escapes the host in the HTML', () => {
    const { html } = buildSnapshotEmail({ ...INPUT, hostname: '<b>x</b>.com' });
    expect(html).not.toContain('<b>x</b>');
  });
});

describe('notifyFinished', () => {
  it('claims the finished rows before it sends, one email each', async () => {
    h.query.mockResolvedValue({ rows: [row(), row({ user_id: 'u2', email: 'b@example.com' })] });
    await notifyFinished(NOW);
    expect(h.query).toHaveBeenCalledTimes(1);
    expect(h.query.mock.calls[0][0]).toContain('notified_at IS NULL');
    expect(h.query.mock.calls[0][1]).toEqual([NOW]);
    expect(h.send.mock.calls.map(([mail]) => mail.to)).toEqual(['a@example.com', 'b@example.com']);
  });

  it('sends nothing for a removed site and for an account that has a paid plan by now', async () => {
    h.query.mockResolvedValue({ rows: [row({ removed: true }), row({ plan: 'pro1' })] });
    await notifyFinished(NOW);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('one email that fails stops neither the others nor the job', async () => {
    h.query.mockResolvedValue({ rows: [row(), row({ email: 'b@example.com' })] });
    h.send.mockRejectedValueOnce(new Error('down'));
    await expect(notifyFinished(NOW)).resolves.toBeUndefined();
    expect(h.send).toHaveBeenCalledTimes(2);
    // The log never holds the address.
    expect(JSON.stringify(logs.mock.calls)).not.toContain('@example.com');
  });
});
