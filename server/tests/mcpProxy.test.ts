/**
 * The published stdio package is a thin proxy onto the hosted MCP endpoint,
 * so the tool list a stdio client sees must be the hosted list, verbatim.
 * This is what keeps the two surfaces from drifting again.
 */
import { describe, it, expect, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerGenReadyTools } from '../mcp/tools';
import type { ApiRequest } from '../mcp/apiClient';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createProxyServer } from '../../mcp-server/src/proxy';
import { STATIC_TOOLS } from '../../mcp-server/src/toolList';
import { hostedToolList } from '../../scripts/generate-mcp-tool-list';
import { PACKAGE_VERSION, resolveConfig } from '../../mcp-server/src/config';

describe('stdio proxy config', () => {
  it('requires an API key', () => {
    const result = resolveConfig({});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('GENREADY_API_KEY');
  });

  it('defaults to the hosted endpoint', () => {
    const result = resolveConfig({ GENREADY_API_KEY: 'gr_live_x' });
    expect(result.ok && result.config.mcpUrl.href).toBe('https://genready.ai/mcp');
  });

  it('derives the endpoint from the legacy GENREADY_API_URL', () => {
    const result = resolveConfig({
      GENREADY_API_KEY: 'gr_live_x',
      GENREADY_API_URL: 'https://staging.genready.ai/api/v1',
    });
    expect(result.ok && result.config.mcpUrl.href).toBe('https://staging.genready.ai/mcp');
  });

  it('refuses to send the key over plain http to a remote host', () => {
    const remote = resolveConfig({
      GENREADY_API_KEY: 'gr_live_x',
      GENREADY_MCP_URL: 'http://evil.example/mcp',
    });
    const local = resolveConfig({
      GENREADY_API_KEY: 'gr_live_x',
      GENREADY_MCP_URL: 'http://localhost:5000/mcp',
    });
    expect(remote.ok).toBe(false);
    expect(local.ok).toBe(true);
  });

  it('reports the version published in package.json', () => {
    const pkg = JSON.parse(
      readFileSync(resolve(__dirname, '../../mcp-server/package.json'), 'utf8'),
    );
    expect(PACKAGE_VERSION).toBe(pkg.version);
  });
});

const REPORT_ID = '11111111-1111-1111-1111-111111111111';

async function hostedClient(api: ApiRequest) {
  const hosted = new McpServer({ name: 'genready', version: 'test' });
  registerGenReadyTools(hosted, api);
  const upstream = new Client({ name: 'genready-stdio-proxy', version: 'test' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([hosted.connect(b), upstream.connect(a)]);
  return upstream;
}

async function throughProxy(getUpstream: () => Promise<Client>) {
  const proxy = createProxyServer(getUpstream, { name: 'genready', version: 'test' });
  const downstream = new Client({ name: 'claude-desktop', version: 'test' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([proxy.connect(b), downstream.connect(a)]);
  return downstream;
}

describe('stdio proxy', () => {
  it('exposes exactly the hosted tool list', async () => {
    const api = vi.fn() as unknown as ApiRequest;
    const upstream = await hostedClient(api);
    const downstream = await throughProxy(async () => upstream);

    const hostedTools = await upstream.listTools();
    const proxiedTools = await downstream.listTools();

    expect(proxiedTools.tools).toEqual(hostedTools.tools);
  });

  it('forwards tool calls and returns the hosted result unchanged', async () => {
    const api = vi.fn().mockResolvedValue({
      data: {
        reportId: REPORT_ID,
        url: 'https://example.com',
        status: 'completed',
        scores: { overall: 80 },
        fixChecklist: [],
        locked: [],
      },
    }) as unknown as ApiRequest;
    const upstream = await hostedClient(api);
    const downstream = await throughProxy(async () => upstream);

    const direct: any = await upstream.callTool({
      name: 'get_report',
      arguments: { report_id: REPORT_ID },
    });
    const proxied: any = await downstream.callTool({
      name: 'get_report',
      arguments: { report_id: REPORT_ID },
    });

    expect(proxied.content).toEqual(direct.content);
    expect(proxied.structuredContent).toEqual(direct.structuredContent);
  });

  it('serves the bundled tool list when the hosted endpoint is unreachable', async () => {
    const proxy = createProxyServer(
      async () => {
        throw new Error('GENREADY_API_KEY is not set');
      },
      { name: 'genready', version: 'test' },
      STATIC_TOOLS,
    );
    const downstream = new Client({ name: 'directory-scanner', version: 'test' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([proxy.connect(b), downstream.connect(a)]);

    const listed = await downstream.listTools();
    const call: any = await downstream.callTool({ name: 'get_usage', arguments: {} });

    expect(listed.tools.map((t) => t.name)).toEqual(STATIC_TOOLS.map((t) => t.name));
    expect(call.isError).toBe(true);
    expect(call.content[0].text).toContain('GENREADY_API_KEY');
  });

  it('keeps the bundled tool list identical to the hosted list', async () => {
    // On failure run: npx tsx scripts/generate-mcp-tool-list.ts
    const hosted = await hostedToolList();
    expect(JSON.parse(JSON.stringify(STATIC_TOOLS))).toEqual(JSON.parse(JSON.stringify(hosted)));
  });

  it('turns an upstream connection failure into an actionable tool error', async () => {
    const downstream = await throughProxy(async () => {
      throw new Error('401 Unauthorized');
    });

    const result: any = await downstream.callTool({ name: 'get_usage', arguments: {} });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('GENREADY_API_KEY');
  });

  it('retries the upstream connection after a failure instead of caching it', async () => {
    const api = vi.fn().mockResolvedValue({ data: { plan: 'pro' } }) as unknown as ApiRequest;
    const upstream = await hostedClient(api);
    let calls = 0;
    const downstream = await throughProxy(async () => {
      calls += 1;
      if (calls === 1) throw new Error('network down');
      return upstream;
    });

    const first: any = await downstream.callTool({ name: 'get_usage', arguments: {} });
    const second: any = await downstream.callTool({ name: 'get_usage', arguments: {} });

    expect(first.isError).toBe(true);
    expect(second.isError).toBeFalsy();
  });
});
