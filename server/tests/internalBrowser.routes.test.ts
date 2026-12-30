import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';
import internalBrowserRouter from '../routes/internalBrowser';

const app = express();
app.use(cookieParser());
app.use((_req, res, next) => {
  res.locals.cspNonce = 'the-nonce';
  next();
});
app.use(internalBrowserRouter);

const cookiesOf = (res: request.Response) =>
  ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).join('\n');

beforeEach(() => vi.stubEnv('NODE_ENV', 'test'));
afterEach(() => vi.unstubAllEnvs());

describe('GET /internal-browser', () => {
  it('marks the browser, for our own events and for Umami', async () => {
    const res = await request(app).get('/internal-browser?set=on');
    expect(res.status).toBe(200);
    const cookie = cookiesOf(res);
    expect(cookie).toContain('gr_internal=1');
    expect(cookie).toContain('Max-Age=31536000');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(res.text).toContain('<script nonce="the-nonce">');
    expect(res.text).toContain("localStorage.setItem('umami.disabled', '1')");
    expect(res.text).toContain('This browser is internal.');
  });

  it('removes the mark', async () => {
    const res = await request(app).get('/internal-browser?set=off').set('Cookie', 'gr_internal=1');
    expect(cookiesOf(res)).toMatch(/gr_internal=;.*Expires=Thu, 01 Jan 1970/);
    expect(res.text).toContain("localStorage.removeItem('umami.disabled')");
    expect(res.text).toContain('This browser is not internal.');
  });

  it.each([
    ['', 'This browser is not internal.'],
    ['gr_internal=1', 'This browser is internal.'],
  ])('without a value it only shows the state (cookie "%s")', async (cookie, text) => {
    const res = await request(app).get('/internal-browser').set('Cookie', cookie);
    expect(cookiesOf(res)).toBe('');
    expect(res.text).toContain(text);
    expect(res.text).not.toContain('<script');
  });

  it('ignores another value and does not repeat it', async () => {
    const res = await request(app).get('/internal-browser').query({ set: '<b>x</b>' });
    expect(res.status).toBe(200);
    expect(cookiesOf(res)).toBe('');
    expect(res.text).not.toContain('<b>x</b>');
  });

  it.each(['', '?set=on', '?set=off'])('stays out of search and caches: "%s"', async (query) => {
    const res = await request(app).get(`/internal-browser${query}`);
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-type']).toContain('text/html');
  });
});
