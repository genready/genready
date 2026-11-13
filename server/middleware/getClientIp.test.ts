/**
 * Security audit run-1: genready.ai is not behind a CDN, so CF-Connecting-IP,
 * True-Client-IP, X-Real-IP and Fastly-Client-IP come straight from the
 * client. getClientIp must ignore them and use req.ip, which Express reads
 * from the X-Forwarded-For entry that Caddy writes (trust proxy = loopback).
 */
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../db', () => ({ db: {}, pool: {} }));

const { getClientIp } = await import('./securityMiddleware');

const makeApp = () => {
  const app = express();
  app.set('trust proxy', 'loopback');
  app.get('/ip', (req, res) => res.json({ ip: getClientIp(req) }));
  return app;
};

describe('getClientIp', () => {
  const app = makeApp();

  it.each([
    ['cf-connecting-ip', '8.8.8.8'],
    ['true-client-ip', '8.8.4.4'],
    ['x-real-ip', '1.1.1.1'],
    ['fastly-client-ip', '9.9.9.9'],
    ['cf-connecting-ip', 'localhost'],
  ])('ignores a %s header that the client sets (%s)', async (header, value) => {
    const res = await request(app).get('/ip').set(header, value);
    expect(res.body.ip).not.toBe(value);
    expect(res.body.ip).toBe('unknown');
  });

  it('uses the X-Forwarded-For entry that the loopback proxy (Caddy) adds', async () => {
    const res = await request(app).get('/ip').set('X-Forwarded-For', '203.0.113.5');
    expect(res.body.ip).toBe('203.0.113.5');
  });

  it('uses the entry Caddy adds, not a fake leftmost entry from the client', async () => {
    // Caddy replaces client XFF, but if a value got through, only the
    // rightmost untrusted hop counts.
    const res = await request(app)
      .get('/ip')
      .set('X-Forwarded-For', '192.0.2.77, 203.0.113.5')
      .set('cf-connecting-ip', '8.8.8.8');
    expect(res.body.ip).toBe('203.0.113.5');
  });

  it('gives one value to requests that differ only in fake headers', async () => {
    const a = await request(app)
      .get('/ip')
      .set('X-Forwarded-For', '203.0.113.9')
      .set('cf-connecting-ip', '8.8.8.8');
    const b = await request(app)
      .get('/ip')
      .set('X-Forwarded-For', '203.0.113.9')
      .set('true-client-ip', '8.8.4.4')
      .set('x-real-ip', '1.1.1.1');
    expect(a.body.ip).toBe('203.0.113.9');
    expect(b.body.ip).toBe('203.0.113.9');
  });

  it('removes the IPv4-mapped IPv6 prefix', async () => {
    const res = await request(app).get('/ip').set('X-Forwarded-For', '::ffff:203.0.113.6');
    expect(res.body.ip).toBe('203.0.113.6');
  });

  it('returns unknown for a loopback request with no proxy header', async () => {
    const res = await request(app).get('/ip');
    expect(res.body.ip).toBe('unknown');
  });
});
