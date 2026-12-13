import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('../auth', async () => {
  const { createHmac } = await import('crypto');
  return {
    sendTransactionalEmail: h.send,
    deriveSubKey: (label: string) =>
      createHmac('sha256', 'test-only-dummy-secret-0123456789abcdef0123').update(label).digest(),
  };
});

import { buildRegressionEmail, sendRegressionEmail } from '../services/regressionEmail';
import { verifyEmailLink } from '../services/emailLinkToken';
import { RULES } from '@shared/findings/rules';

const knownRuleId = Object.keys(RULES)[0];

function items(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    ruleId: i === 0 ? knownRuleId : `unknown-rule-${i}`,
    severity: 'high',
  }));
}

function input(over: Partial<Parameters<typeof buildRegressionEmail>[0]> = {}) {
  return {
    userId: 'user-1',
    host: 'example.com',
    target: 'https://example.com/',
    scannedAt: new Date('2026-12-12T10:00:00Z'),
    items: items(1),
    link: { kind: 'report' as const, reportId: 'rep-1' },
    ...over,
  };
}

beforeEach(() => {
  h.send.mockReset();
  h.send.mockResolvedValue(undefined);
});

describe('buildRegressionEmail', () => {
  it('uses the singular subject, heading and intro for one item', () => {
    const mail = buildRegressionEmail(input());
    expect(mail.subject).toBe('A fix on example.com stopped working');
    expect(mail.html).toContain('A fix stopped working');
    expect(mail.text).toContain(
      'GenReady scanned https://example.com/ on 12 Dec 2026. 1 problem that had gone away is back.',
    );
    expect(mail.text).toContain(`${RULES[knownRuleId].metric} (high)`);
  });

  it('lists 10 entries and "and 2 more" for 12 items', () => {
    const mail = buildRegressionEmail(input({ items: items(12) }));
    expect(mail.subject).toBe('12 fixes on example.com stopped working');
    expect(mail.text).toContain('12 problems that had gone away are back.');
    expect(mail.html.match(/<li/g)).toHaveLength(10);
    expect(mail.html).toContain('and 2 more');
    expect(mail.text).toContain('and 2 more');
  });

  it('lists a rule that regressed on several pages once, with the page count', () => {
    const same = Array.from({ length: 3 }, () => ({ ruleId: knownRuleId, severity: 'high' }));
    const mail = buildRegressionEmail(input({ items: same }));
    expect(mail.subject).toBe('3 fixes on example.com stopped working');
    expect(mail.html).toContain('3 fixes stopped working');
    expect(mail.text).toContain('3 problems that had gone away are back.');
    expect(mail.html.match(/<li/g)).toHaveLength(1);
    expect(mail.text).toContain(`- ${RULES[knownRuleId].metric} (high) on 3 pages`);
  });

  it('keeps one rule apart by severity', () => {
    const mixed = [
      { ruleId: knownRuleId, severity: 'high' },
      { ruleId: knownRuleId, severity: 'critical' },
    ];
    const mail = buildRegressionEmail(input({ items: mixed }));
    expect(mail.html.match(/<li/g)).toHaveLength(2);
    expect(mail.text).not.toContain('pages');
  });

  it('caps the grouped lines, and counts the groups left over', () => {
    const many = [...items(12), { ruleId: knownRuleId, severity: 'high' }];
    const mail = buildRegressionEmail(input({ items: many }));
    expect(mail.subject).toBe('13 fixes on example.com stopped working');
    expect(mail.html.match(/<li/g)).toHaveLength(10);
    expect(mail.text).toContain(`${RULES[knownRuleId].metric} (high) on 2 pages`);
    // 13 findings, 12 groups: 10 lines and 2 groups left, not 3 findings.
    expect(mail.text).toContain('and 2 more');
    expect(mail.text).not.toContain('and 3 more');
  });

  it('shows the id for an unknown rule', () => {
    const mail = buildRegressionEmail(input({ items: items(2) }));
    expect(mail.html).toContain('unknown-rule-1 (high)');
  });

  it('escapes the target in the html', () => {
    const mail = buildRegressionEmail(input({ target: '<script>alert(1)</script>' }));
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
  });

  it('sets the one-click unsubscribe headers with a valid token', () => {
    const mail = buildRegressionEmail(input());
    expect(mail.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const m = mail.headers['List-Unsubscribe'].match(
      /^<https:\/\/genready\.ai\/api\/email\/regression-alerts\/unsubscribe\?u=([^&]+)&t=([^>]+)>$/,
    );
    expect(m).not.toBeNull();
    expect(decodeURIComponent(m![1])).toBe('user-1');
    expect(verifyEmailLink('user-1', 'regression-alerts-unsubscribe', m![2])).toBe(true);
    expect(mail.html).toContain('Unsubscribe');
    expect(mail.html).toContain('/help/regression-email-alerts');
  });

  it('does not promise one click in the footer: the link opens a confirm page', () => {
    const mail = buildRegressionEmail(input());
    expect(mail.html).not.toMatch(/one click/i);
    expect(mail.text).not.toMatch(/one click/i);
    expect(mail.text).toContain('Turn them off: Unsubscribe https://genready.ai/');
  });

  it('links to the report or the site dashboard', () => {
    expect(buildRegressionEmail(input()).html).toContain('/report/rep-1');
    expect(buildRegressionEmail(input()).html).toContain('Open the report');
    const domain = buildRegressionEmail(input({ link: { kind: 'domain', domainId: 'dom-1' } }));
    expect(domain.html).toContain('/dashboard/domains/dom-1');
    expect(domain.html).toContain('Open the site dashboard');
  });
});

describe('sendRegressionEmail', () => {
  it('sends the built email with its headers', async () => {
    await sendRegressionEmail('owner@example.com', input());
    const mail = h.send.mock.calls[0][0];
    expect(mail.to).toBe('owner@example.com');
    expect(mail.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });

  it('never rejects when sending fails', async () => {
    h.send.mockRejectedValue(new Error('resend down'));
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(sendRegressionEmail('owner@example.com', input())).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
