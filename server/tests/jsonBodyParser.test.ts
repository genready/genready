import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { bodyParseErrorHandler, jsonBodyParser } from '../middleware/bodyParseError';

function app() {
  const a = express();
  a.use(jsonBodyParser);
  a.use(bodyParseErrorHandler);
  a.post('/api/v1/artifacts/robots_txt/merge', (req, res) => {
    res.json({ length: req.body.content.length });
  });
  a.post('/api/v1/artifacts/llms_txt/merge', (req, res) => {
    res.json({ length: req.body.content.length });
  });
  a.post('/api/v1/artifacts/jsonld/merge', (req, res) => res.json({ ok: true }));
  a.post('/api/v1/other', (req, res) => res.json({ ok: true }));
  return a;
}

describe('jsonBodyParser', () => {
  it('parses a ~500 KiB body on the merge path', async () => {
    const res = await request(app())
      .post('/api/v1/artifacts/robots_txt/merge')
      .send({ content: 'x'.repeat(500 * 1024) });
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(500 * 1024);
  });

  it('answers 413 for a ~150 KB body on another /api/v1 path', async () => {
    const res = await request(app())
      .post('/api/v1/other')
      .send({ content: 'x'.repeat(150_000) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('still answers 413 above 600 KB on the merge path', async () => {
    const res = await request(app())
      .post('/api/v1/artifacts/robots_txt/merge')
      .send({ content: 'x'.repeat(700_000) });
    expect(res.status).toBe(413);
  });

  it('parses a ~500 KiB body on the llms merge path', async () => {
    const res = await request(app())
      .post('/api/v1/artifacts/llms_txt/merge')
      .send({ content: 'x'.repeat(500 * 1024) });
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(500 * 1024);
  });

  it('keeps the default limit on the JSON-LD merge path', async () => {
    const res = await request(app())
      .post('/api/v1/artifacts/jsonld/merge')
      .send({ content: 'x'.repeat(150_000) });
    expect(res.status).toBe(413);
  });
});
