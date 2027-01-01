import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const { mockValidateApiKey, mockValidateAccessToken, mockTrackEvent, mockTrackEventOnce, stubApi } =
  vi.hoisted(() => ({
    mockValidateApiKey: vi.fn(),
    mockValidateAccessToken: vi.fn(),
    mockTrackEvent: vi.fn(),
    mockTrackEventOnce: vi.fn(async () => {}),
    stubApi: vi.fn(),
  }));

vi.mock('../services/apiKeyService', () => ({ validateApiKey: mockValidateApiKey }));
// The router now also accepts OAuth tokens, and that path opens a database
// handle at import time.
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../services/oauth/tokens', () => ({
  validateAccessToken: mockValidateAccessToken,
  touchToken: vi.fn(),
}));
vi.mock('../services/analyticsService', () => ({
  trackEvent: mockTrackEvent,
  trackEventOnce: mockTrackEventOnce,
}));
vi.mock('../middleware/securityMiddleware', () => ({ getClientIp: () => '203.0.113.7' }));
// Production listens on localhost:5000 on the same host: tool calls must never reach it.
vi.mock('../mcp/apiClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../mcp/apiClient')>()),
  createLoopbackApi: () => stubApi,
}));

import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import mcpRouter from '../mcp/router';
import { createProxyServer } from '../../mcp-server/src/proxy';

const KEY = 'gr_live_test_key';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/mcp', mcpRouter);
  return app;
}

function rpc(method: string, params: Record<string, unknown> = {}, id = 1) {
  return { jsonrpc: '2.0', id, method, params };
}

const MCP_HEADERS = {
  Accept: 'application/json, text/event-stream',
  'Content-Type': 'application/json',
};

describe('POST /mcp (stateless Streamable HTTP)', () => {
  beforeEach(() => {
    mockValidateApiKey.mockReset();
    mockValidateAccessToken.mockReset();
  });

  it('rejects a request with no API key', async () => {
    const res = await request(makeApp()).post('/mcp').set(MCP_HEADERS).send(rpc('tools/list'));

    expect(res.status).toBe(401);
    expect(mockValidateApiKey).not.toHaveBeenCalled();
  });

  it('does not accept the API key as a query parameter', async () => {
    const res = await request(makeApp())
      .post(`/mcp?apiKey=${KEY}`)
      .set(MCP_HEADERS)
      .send(rpc('tools/list'));

    expect(res.status).toBe(401);
  });

  it('rejects an invalid or revoked key', async () => {
    mockValidateApiKey.mockResolvedValue(null);

    const res = await request(makeApp())
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', `Bearer ${KEY}`)
      .send(rpc('tools/list'));

    expect(res.status).toBe(401);
    expect(mockValidateApiKey).toHaveBeenCalledWith(KEY, '203.0.113.7');
  });

  it('answers initialize with the genready server identity', async () => {
    mockValidateApiKey.mockResolvedValue({ id: 'k1' });

    const res = await request(makeApp())
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', `Bearer ${KEY}`)
      .send(
        rpc('initialize', {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test', version: '1.0.0' },
        }),
      );

    expect(res.status).toBe(200);
    expect(res.body.result.serverInfo.name).toBe('genready');
    expect(res.headers['mcp-session-id']).toBeUndefined();
  });

  it('refuses an API key bound to one WordPress site', async () => {
    mockValidateApiKey.mockResolvedValue({ id: 'k1', domainId: 'd1' });

    const res = await request(makeApp())
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', `Bearer ${KEY}`)
      .send(rpc('tools/list'));

    expect(res.status).toBe(403);
    expect(res.body.error.message).toBe(
      'This credential is limited to one WordPress site and cannot use MCP.',
    );
  });

  it('refuses an OAuth token bound to one WordPress site', async () => {
    mockValidateAccessToken.mockResolvedValue({
      ok: true,
      token: { id: 't1', userId: 'user-1', clientId: 'c', domainId: 'd1' },
      scopes: ['report:read'],
    });

    const res = await request(makeApp())
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer opaque-token')
      .send(rpc('tools/list'));

    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/limited to one WordPress site/);
  });

  it('refuses a bound API key on the legacy SSE endpoint', async () => {
    mockValidateApiKey.mockResolvedValue({ id: 'k1', domainId: 'd1' });

    const res = await request(makeApp()).get('/mcp/sse').set('Authorization', `Bearer ${KEY}`);

    expect(res.status).toBe(403);
  });

  it('lists the same tools the stdio package forwards', async () => {
    mockValidateApiKey.mockResolvedValue({ id: 'k1' });

    const res = await request(makeApp())
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', `Bearer ${KEY}`)
      .send(rpc('tools/list'));

    expect(res.status).toBe(200);
    const names = res.body.result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(['get_fix_plan', 'list_domains', 'get_report']));
  });

  it('rejects oversized JSON-RPC batches before touching the key store', async () => {
    const batch = Array.from({ length: 6 }, (_, i) => rpc('tools/list', {}, i + 1));

    const res = await request(makeApp())
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', `Bearer ${KEY}`)
      .send(batch);

    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/batches are limited/i);
    expect(mockValidateApiKey).not.toHaveBeenCalled();
  });

  it('refuses GET and DELETE because the endpoint holds no sessions', async () => {
    const app = makeApp();
    expect((await request(app).get('/mcp')).status).toBe(405);
    expect((await request(app).delete('/mcp')).status).toBe(405);
  });
});

const REPORT_ID = '11111111-1111-1111-1111-111111111111';

async function listen(): Promise<{ url: URL; close: () => Promise<void> }> {
  const server: HttpServer = await new Promise((resolve) => {
    const s = makeApp().listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: new URL(`http://127.0.0.1:${port}/mcp`),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

function httpClient(url: URL, key: string) {
  const client = new Client({ name: 'e2e', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${key}` } },
  });
  return { client, transport };
}

describe('POST /mcp end to end with the SDK client', () => {
  beforeEach(() => {
    mockValidateApiKey.mockReset();
    stubApi.mockReset();
  });

  it('connects, lists tools and returns the fix checklist over real HTTP', async () => {
    mockValidateApiKey.mockResolvedValue({ id: 'k1' });
    stubApi.mockResolvedValue({
      data: {
        reportId: REPORT_ID,
        url: 'https://example.com',
        status: 'completed',
        scores: { overall: 55 },
        fixChecklist: [
          {
            severity: 'high',
            category: 'crawlability',
            metric: 'AI Access Rules',
            problem: 'p',
            fix: 'f',
          },
        ],
        locked: [],
      },
    });
    const server = await listen();
    const { client, transport } = httpClient(server.url, KEY);

    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      const result: any = await client.callTool({
        name: 'get_report',
        arguments: { report_id: REPORT_ID },
      });

      expect(tools.map((t) => t.name)).toContain('get_fix_plan');
      expect(result.structuredContent.fixChecklist[0].metric).toBe('AI Access Rules');
      expect(stubApi).toHaveBeenCalledWith('GET', `/reports/${REPORT_ID}`);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('offers the fix_my_site prompt over the wire', async () => {
    mockValidateApiKey.mockResolvedValue({ id: 'k1' });
    const server = await listen();
    const { client, transport } = httpClient(server.url, KEY);

    try {
      await client.connect(transport);
      const { prompts } = await client.listPrompts();
      expect(prompts.map((p) => p.name)).toContain('fix_my_site');
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('serves the stdio proxy the same tools a direct HTTP client sees', async () => {
    mockValidateApiKey.mockResolvedValue({ id: 'k1' });
    const server = await listen();
    const direct = httpClient(server.url, KEY);
    const downstream = new Client({ name: 'claude-desktop', version: 'test' });

    try {
      await direct.client.connect(direct.transport);
      const proxy = createProxyServer(
        async () => {
          const upstream = httpClient(server.url, KEY);
          await upstream.client.connect(upstream.transport);
          return upstream.client;
        },
        { name: 'genready', version: 'test' },
      );
      const [a, b] = InMemoryTransport.createLinkedPair();
      await Promise.all([proxy.connect(b), downstream.connect(a)]);

      expect((await downstream.listTools()).tools).toEqual((await direct.client.listTools()).tools);
    } finally {
      await downstream.close();
      await direct.client.close();
      await server.close();
    }
  });

  it('fails to connect with a revoked key', async () => {
    mockValidateApiKey.mockResolvedValue(null);
    const server = await listen();
    const { client, transport } = httpClient(server.url, KEY);

    try {
      const err = await client.connect(transport).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 401 });
      expect((err as Error).message).toContain('not valid for this server');
    } finally {
      await server.close();
    }
  });

  it('tells an unauthorized caller where to go and authorize', async () => {
    const server = await listen();
    try {
      // No credential at all: the response has to carry the pointer to the
      // protected resource metadata, or a client cannot discover OAuth exists.
      const res = await fetch(server.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'initialize', id: 1 }),
      });

      expect(res.status).toBe(401);
      const header = res.headers.get('www-authenticate') ?? '';
      expect(header).toContain('Bearer');
      expect(header).toContain('/.well-known/oauth-protected-resource');
      expect(header).toContain('scope=');
    } finally {
      await server.close();
    }
  });

  it('accepts an OAuth access token in place of an API key', async () => {
    mockValidateApiKey.mockResolvedValue(null);
    mockValidateAccessToken.mockResolvedValue({
      ok: true,
      token: { id: 't1', userId: 'user-1', clientId: 'https://app.example.com/client.json' },
      scopes: ['analyze', 'report:read'],
    });

    const server = await listen();
    const { client, transport } = httpClient(server.url, 'oauth-access-token-value');
    try {
      await client.connect(transport);
      expect((await client.listTools()).tools.length).toBeGreaterThan(0);
      // An opaque token must not be run through the API key validator.
      expect(mockValidateApiKey).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('the tool calls that are recorded', () => {
  const call = { name: 'get_report', arguments: { report_id: REPORT_ID } };
  const event = (userId: string) => ({
    userId,
    eventType: 'mcp_tool_call',
    eventData: { tool: 'get_report', ok: true, ms: expect.any(Number) },
    ipAddress: '203.0.113.7',
    userAgent: 'claude-code/2.1',
    signals: { viaMcp: true },
  });
  const headers = (key: string) => ({
    Authorization: `Bearer ${key}`,
    'User-Agent': 'claude-code/2.1',
  });

  async function callOver(
    transportOf: (url: URL) => StreamableHTTPClientTransport | SSEClientTransport,
  ) {
    const server = await listen();
    const client = new Client({ name: 'agent', version: '1.0.0' });
    try {
      await client.connect(transportOf(server.url));
      return await client.callTool(call);
    } finally {
      await client.close();
      await server.close();
    }
  }
  const streamable = (key: string) => (url: URL) =>
    new StreamableHTTPClientTransport(url, { requestInit: { headers: headers(key) } });

  beforeEach(() => {
    mockValidateApiKey.mockReset();
    mockValidateAccessToken.mockReset();
    mockTrackEvent.mockReset().mockResolvedValue(undefined);
    stubApi.mockReset().mockResolvedValue({
      data: { reportId: REPORT_ID, url: 'https://customer.example', status: 'completed' },
    });
  });

  it('belong to the account of the API key', async () => {
    mockValidateApiKey.mockResolvedValue({ id: 'k1', userId: 'user-1' });
    await callOver(streamable(KEY));
    // Not the connection and not the list of the tools.
    expect(mockTrackEvent.mock.calls).toEqual([[event('user-1')]]);
  });

  it('belong to the account of the OAuth token', async () => {
    mockValidateAccessToken.mockResolvedValue({
      ok: true,
      token: { id: 't1', userId: 'user-2', clientId: 'c' },
      scopes: ['report:read'],
    });
    await callOver(streamable('opaque-token'));
    expect(mockTrackEvent.mock.calls).toEqual([[event('user-2')]]);
  });

  it('come from the old SSE transport too', async () => {
    mockValidateApiKey.mockResolvedValue({ id: 'k1', userId: 'user-3' });
    await callOver(
      (url) =>
        new SSEClientTransport(new URL('/mcp/sse', url), {
          requestInit: { headers: headers(KEY) },
        }),
    );
    expect(mockTrackEvent.mock.calls).toEqual([[event('user-3')]]);
  });

  it('never stop the answer: not when the write fails, not when it hangs', async () => {
    mockValidateApiKey.mockResolvedValue({ id: 'k1', userId: 'user-1' });
    mockTrackEvent.mockRejectedValueOnce(new Error('no table'));
    expect((await callOver(streamable(KEY))).isError).toBeFalsy();
    mockTrackEvent.mockReturnValueOnce(new Promise(() => {}));
    expect((await callOver(streamable(KEY))).isError).toBeFalsy();
    expect(mockTrackEvent).toHaveBeenCalledTimes(2);
  });
});

describe('what a new agent gets', () => {
  const connect = async (run: (client: Client) => Promise<unknown>) => {
    const server = await listen();
    const { client, transport } = httpClient(server.url, KEY);
    try {
      await client.connect(transport);
      return await run(client);
    } finally {
      await client.close();
      await server.close();
    }
  };

  beforeEach(() => {
    mockValidateApiKey.mockReset().mockResolvedValue({ id: 'k1', userId: 'user-1' });
    mockTrackEvent.mockReset().mockResolvedValue(undefined);
    mockTrackEventOnce.mockReset().mockResolvedValue(undefined);
  });

  it('a text that names the tool for a new account, and only tools that exist', async () => {
    await connect(async (client) => {
      const text = client.getInstructions() ?? '';
      expect(text).toMatch(/analyze_website/);
      const tools = (await client.listTools()).tools.map(({ name }) => name);
      const named = text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
      expect(named.filter((name) => !tools.includes(name))).toEqual([]);
    });
  });

  it('one record per account that the tools were loaded, and none for the connection', async () => {
    await connect(async () => {
      expect(mockTrackEventOnce).not.toHaveBeenCalled();
    });
    await connect((client) => client.listTools());
    expect(mockTrackEventOnce.mock.calls).toEqual([
      [expect.objectContaining({ userId: 'user-1', eventType: 'mcp_tools_listed' })],
    ]);
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('the tools also when the record fails or hangs', async () => {
    const count = (client: Client) => client.listTools().then(({ tools }) => tools.length);
    mockTrackEventOnce.mockRejectedValueOnce(new Error('no table'));
    expect(await connect(count)).toBeGreaterThan(0);
    mockTrackEventOnce.mockReturnValueOnce(new Promise(() => {}));
    expect(await connect(count)).toBeGreaterThan(0);
    expect(mockTrackEventOnce).toHaveBeenCalledTimes(2);
  });
});
