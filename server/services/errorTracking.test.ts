import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The types that the table has from the last 7 days, or an error of the database. */
const { stored, checks, trackEvent, sendOpsAlert } = vi.hoisted(() => ({
  stored: { types: new Set<string>(), error: null as Error | null },
  checks: { count: 0 },
  trackEvent: vi.fn(),
  sendOpsAlert: vi.fn(),
}));

vi.mock('./opsAlert', () => ({ sendOpsAlert }));
vi.mock('./analyticsService', () => ({ trackEvent }));
vi.mock('./errorTypes', () => ({
  isKnownErrorType: async (type: string) => {
    checks.count++;
    await Promise.resolve();
    if (stored.error) throw stored.error;
    return stored.types.has(type);
  },
}));
vi.mock('../utils/appVersion', () => ({ APP_VERSION: 'abc12345' }));

import { recordError, resetErrorEmails } from './errorTracking';

const PERSON =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const serverError = (message = 'Error: boom', route = '/api/things/:id') => ({
  eventType: 'server_error' as const,
  eventData: { method: 'GET', route, status: 500, message, stack: 'at run (index.js:1:2)' },
});
const browserError = (message: string, userAgent = PERSON) => ({
  eventType: 'client_error' as const,
  eventData: { kind: 'error', path: '/pricing', message },
  userAgent,
});
const rows = () => trackEvent.mock.calls.map(([event]) => event);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-09T12:00:00Z'), toFake: ['Date'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  resetErrorEmails();
  stored.types.clear();
  stored.error = null;
  checks.count = 0;
  sendOpsAlert.mockReset().mockResolvedValue(undefined);
  // A stored row makes its type known.
  trackEvent.mockReset().mockImplementation(async ({ eventData }) => {
    stored.types.add(eventData.fingerprint);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('recordError', () => {
  it('stores a new type with its key and the version, and sends one email', async () => {
    await recordError(serverError());

    expect(rows()).toEqual([
      {
        eventType: 'server_error',
        eventData: {
          ...serverError().eventData,
          fingerprint: 'server|GET /api/things/:id|Error: boom',
          version: 'abc12345',
        },
      },
    ]);
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    const [subject, text] = sendOpsAlert.mock.calls[0];
    expect(subject).toBe('New error: Error: boom');
    expect(text).toContain('GET /api/things/:id');
    expect(text).toContain('abc12345');
    expect(text).toContain('at run (index.js:1:2)');
    expect(text).toMatch(/https?:\/\/\S+\/admin/);
  });

  it('cuts the message in the subject after 80 characters', async () => {
    await recordError(serverError(`Error: ${'x'.repeat(200)}`));
    expect(sendOpsAlert.mock.calls[0][0]).toBe(`New error: Error: ${'x'.repeat(73)}`);
  });

  it('sends no email for a type of the last 7 days, and stores the row', async () => {
    await recordError(serverError());
    await recordError(serverError());
    expect(rows()).toHaveLength(2);
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
  });

  it('sends an email again when the table has the type no more', async () => {
    await recordError(serverError());
    stored.types.clear();
    await recordError(serverError());
    expect(sendOpsAlert).toHaveBeenCalledTimes(2);
  });

  it('sends one email for 50 calls at the same time', async () => {
    await Promise.all(Array.from({ length: 50 }, () => recordError(serverError())));
    expect(rows()).toHaveLength(50);
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
  });

  it('uses the page of a browser error, without the ID in its address', async () => {
    await recordError({
      ...browserError('TypeError: x'),
      eventData: {
        kind: 'render',
        path: '/report/3f2b8c1e-9a4d-4b7e-8c21-5d6e7f8a9b0c',
        message: 'TypeError: x',
      },
    });
    expect(rows()[0].eventData.fingerprint).toBe('render|/report/:jobId|TypeError: x');
  });

  it('sends no email for a bot, and one when a person has the same error', async () => {
    const headless = PERSON.replace('Chrome/159', 'HeadlessChrome/159');
    await recordError(browserError('TypeError: x', headless));
    await recordError({ ...browserError('TypeError: y'), signals: { automated: true } });
    expect(rows()).toHaveLength(2);
    expect(sendOpsAlert).not.toHaveBeenCalled();
  });

  it('sends an email for a server error that a bot caused', async () => {
    await recordError({ ...serverError(), userAgent: 'curl/8.0' });
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
  });

  it('sends 10 emails a day (UTC), and the last one says so', async () => {
    for (let i = 0; i < 12; i++) await recordError(serverError(`Error: type ${i}`));
    expect(rows()).toHaveLength(12);
    expect(sendOpsAlert).toHaveBeenCalledTimes(10);
    const texts = sendOpsAlert.mock.calls.map(([, text]) => text as string);
    expect(texts.map((text) => /last error email of today/.test(text))).toEqual([
      ...Array(9).fill(false),
      true,
    ]);

    vi.setSystemTime(new Date('2027-01-10T00:00:01Z'));
    await recordError(serverError('Error: type 13'));
    expect(sendOpsAlert).toHaveBeenCalledTimes(11);
  });

  it('stores the row when the check fails, and never rejects', async () => {
    stored.error = new Error('no connection');
    await expect(recordError(serverError())).resolves.toBeUndefined();
    expect(rows()).toHaveLength(1);
  });

  it('sends one email while the database does not answer, not one for each route', async () => {
    stored.error = new Error('no connection');
    for (const route of ['/a', '/b', '/c']) await recordError(serverError('Error: x', route));
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    expect(sendOpsAlert.mock.calls[0][1]).toContain('The database does not answer.');

    stored.error = null;
    await recordError(serverError('Error: other'));
    expect(sendOpsAlert).toHaveBeenCalledTimes(2);
  });

  it('sends one email while no row can be stored, and works again after that', async () => {
    trackEvent.mockRejectedValueOnce(new Error('full')).mockRejectedValueOnce(new Error('full'));
    for (let i = 0; i < 3; i++) await recordError(serverError());
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    // 7 days later the type is new again.
    stored.types.clear();
    await recordError(serverError());
    expect(sendOpsAlert).toHaveBeenCalledTimes(2);
  });

  it('never rejects when the row or the email fails', async () => {
    trackEvent.mockRejectedValue(new Error('Failed query\nparams: tok_123'));
    sendOpsAlert.mockRejectedValue(new Error('mail'));
    await expect(recordError(serverError())).resolves.toBeUndefined();
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    const log = JSON.stringify(vi.mocked(console.error).mock.calls.map(String));
    expect(log).not.toContain('tok_123');
  });
});
