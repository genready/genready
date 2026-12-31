import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request } from 'express';

// A signup carries the campaign of the visit that led to it. The link between
// the visit and the signup is the daily visitor hash, never a browser-stored
// identifier, so attribution needs no cookie consent.

const { insertedValues, firstViews } = vi.hoisted(() => ({
  insertedValues: [] as Record<string, any>[],
  /** What the database gives for the oldest page view. */
  firstViews: [] as { path: unknown; referrer: unknown }[],
}));

vi.mock('../db', () => ({
  pool: {},
  db: {
    select: () => ({
      from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => firstViews }) }) }),
    }),
    insert: () => ({
      values: (v: Record<string, any>) => {
        insertedValues.push(v);
        return Promise.resolve();
      },
    }),
  },
}));

const { recordHistory } = vi.hoisted(() => ({
  recordHistory: vi.fn(async (_row: unknown) => {}),
}));
vi.mock('./accountHistory', () => ({ recordAccountHistory: recordHistory }));

import { firstPageOfVisitor, recordSignup, signupRequest } from './signupAttribution';

beforeEach(() => {
  insertedValues.length = 0;
  firstViews.length = 0;
});

const visitor = { ipAddress: '203.0.113.77', userAgent: 'Firefox' };

describe('recordSignup', () => {
  it('stores a signup event with the campaign of the same visitor', async () => {
    const lookup = vi.fn(async () => ({ utm_source: 'reddit', utm_campaign: 'audit-thread' }));

    await recordSignup({ userId: 'u1', method: 'password', ...visitor }, lookup);

    const [row] = insertedValues;
    expect(row).toMatchObject({
      userId: 'u1',
      eventType: 'signup',
      eventData: {
        method: 'password',
        utm: { utm_source: 'reddit', utm_campaign: 'audit-thread' },
      },
    });
    // The lookup searched the visitor hash that the signup row itself carries.
    expect(lookup).toHaveBeenCalledWith(row.sessionId);
    expect(row.sessionId).toMatch(/^[0-9a-f]{32}$/);
  });

  it('stores the signup without a campaign when the visit had none', async () => {
    await recordSignup({ userId: 'u1', method: 'google', ...visitor }, async () => null);

    expect(insertedValues[0].eventData).toEqual({ method: 'google' });
  });

  it('uses a campaign given by the caller and skips the lookup', async () => {
    const lookup = vi.fn(async () => ({ utm_source: 'reddit' }));

    await recordSignup(
      { userId: 'u1', method: 'wordpress', utm: { utm_source: 'wordpress-plugin' } },
      lookup,
    );

    expect(lookup).not.toHaveBeenCalled();
    expect(insertedValues[0].eventData).toEqual({
      method: 'wordpress',
      utm: { utm_source: 'wordpress-plugin' },
    });
  });

  it('skips the lookup when there is no visitor address', async () => {
    const lookup = vi.fn(async () => ({ utm_source: 'reddit' }));

    await recordSignup({ userId: 'u1', method: 'password', userAgent: 'Firefox' }, lookup);

    expect(lookup).not.toHaveBeenCalled();
    expect(insertedValues[0].eventData).toEqual({ method: 'password' });
  });

  it('still stores the signup when the lookup fails', async () => {
    await recordSignup({ userId: 'u1', method: 'password', ...visitor }, async () => {
      throw new Error('db down');
    });

    expect(insertedValues[0]).toMatchObject({
      eventType: 'signup',
      eventData: { method: 'password' },
    });
  });

  it('never rejects, so a signup cannot fail because of analytics', async () => {
    const failing = vi.fn(async () => {
      throw new Error('db down');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(
      recordSignup({ userId: 'u1', method: 'password', ...visitor }, failing, async () => {
        throw new Error('insert failed');
      }),
    ).resolves.toBeUndefined();
  });
});

describe('the account history', () => {
  it('keeps the sign-up and its method', async () => {
    recordHistory.mockClear();
    await recordSignup({ userId: 'u1', method: 'google', ...visitor }, async () => null);
    expect(recordHistory.mock.calls).toEqual([
      [{ userId: 'u1', kind: 'signup', detail: 'google' }],
    ]);
  });

  it('does not stop the event when it fails', async () => {
    recordHistory.mockRejectedValueOnce(new Error('down'));
    await recordSignup({ userId: 'u1', method: 'google', ...visitor }, async () => null);
    expect(insertedValues[0]).toMatchObject({ eventType: 'signup' });
  });
});

describe('the first page of the visit', () => {
  const noCampaign = async () => null;
  const signUp = (host: string, firstPage: Parameters<typeof recordSignup>[3]) =>
    recordSignup(
      { userId: 'u1', method: 'password', ...visitor, host },
      noCampaign,
      undefined,
      firstPage,
    );

  it('is stored with the sign-up, with the site before it', async () => {
    const lookup = vi.fn(async () => ({ source: 'news.example', landing: '/wordpress' }));
    await signUp('genready.ai', lookup);

    expect(insertedValues[0].eventData).toEqual({
      method: 'password',
      source: 'news.example',
      landing: '/wordpress',
    });
    expect(lookup).toHaveBeenCalledWith(insertedValues[0].sessionId);
  });

  it.each([
    ['genready.ai', 'genready.ai'],
    ['genready.ai', 'www.genready.ai'],
    ['localhost:5000', 'localhost'],
  ])('leaves out our own site as a source (%s, %s)', async (host, source) => {
    await signUp(host, async () => ({ source, landing: '/' }));
    expect(insertedValues[0].eventData).toEqual({ method: 'password', landing: '/' });
  });

  it('does not stop the event when the lookup fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await signUp('genready.ai', async () => {
      throw new Error('db down');
    });
    expect(insertedValues[0].eventData).toEqual({ method: 'password' });
  });

  it('is not looked up for a sign-up without a visitor', async () => {
    const lookup = vi.fn();
    await recordSignup({ userId: 'u1', method: 'wordpress' }, noCampaign, undefined, lookup);
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    ['https://news.example/post', { source: 'news.example', landing: '/wordpress' }],
    ['', { landing: '/wordpress' }],
    [null, { landing: '/wordpress' }],
    ['nonsense', { landing: '/wordpress' }],
  ])('comes from the oldest page view (referrer: %s)', async (referrer, expected) => {
    firstViews.push({ path: '/wordpress', referrer });
    expect(await firstPageOfVisitor('hash')).toEqual(expected);
  });

  it('is empty without a page view', async () => {
    expect(await firstPageOfVisitor('hash')).toEqual({});
  });
});

describe('signupRequest', () => {
  it('passes on the host of the request', () => {
    const req = { headers: { host: 'genready.ai' } } as unknown as Request;
    expect(signupRequest(req).host).toBe('genready.ai');
  });

  it('passes the internal mark of the browser on to the event', async () => {
    const req = { headers: {}, cookies: { gr_internal: '1' } } as unknown as Request;
    const track = vi.fn().mockResolvedValue(undefined);
    await recordSignup(
      { userId: 'u1', method: 'password', ...signupRequest(req) },
      async () => null,
      track,
    );
    expect(track.mock.calls[0][0].signals.internalBrowser).toBe(true);
  });

  it('reads the address and user agent the way the events route does', () => {
    const req = { ip: '::ffff:203.0.113.77', headers: { 'user-agent': 'Firefox' } } as any;
    expect(signupRequest(req)).toMatchObject({ ipAddress: '203.0.113.77', userAgent: 'Firefox' });
  });
});
