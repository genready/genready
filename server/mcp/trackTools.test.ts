import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { withOwnToolTexts } from './selfHostTools';
import { withToolTracking, type ToolCall } from './trackTools';

const ANSWER = { content: [{ type: 'text' as const, text: 'the report' }] };
const REFUSED = { content: [{ type: 'text' as const, text: 'No such report.' }], isError: true };

type Wrap = (server: McpServer) => McpServer;

/** A client of a server with 4 tools, which are registered through `wrap`. */
async function connect(wrap: Wrap) {
  const real = new McpServer({ name: 'test', version: '1' });
  const server = wrap(real);
  const inputSchema = { url: z.string() };
  const description = 'Reads a report. Uses one API credit per call.';
  server.registerTool('get_report', { description, inputSchema }, async ({ url }) => ({
    ...ANSWER,
    _meta: { url },
  }));
  server.registerTool('refused', { inputSchema }, async () => REFUSED);
  server.registerTool('broken', { inputSchema }, async () => {
    throw new Error('the database is away');
  });
  // The SDK gives a tool without an input only one argument.
  server.registerTool('get_usage', {}, async (extra) => ({
    ...ANSWER,
    _meta: { hasSignal: extra.signal instanceof AbortSignal },
  }));
  const client = new Client({ name: 'agent', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([real.connect(a), client.connect(b)]);
  return client;
}

const tracked = async () => {
  const calls: ToolCall[] = [];
  return { calls, client: await connect((s) => withToolTracking(s, (call) => calls.push(call))) };
};
const input = { arguments: { url: 'https://customer.example/secret' } };

afterEach(() => vi.unstubAllEnvs());

describe('withToolTracking', () => {
  it('records a call that worked and gives the answer of the tool', async () => {
    const { calls, client } = await tracked();
    const answer = await client.callTool({ name: 'get_report', ...input });
    expect(answer).toMatchObject({ ...ANSWER, _meta: { url: input.arguments.url } });
    expect(calls).toEqual([{ tool: 'get_report', ok: true, ms: expect.any(Number) }]);
  });

  it('records name, result and duration, and nothing of the input or the answer', async () => {
    const { calls, client } = await tracked();
    await client.callTool({ name: 'get_report', ...input });
    expect(Object.keys(calls[0]!).sort()).toEqual(['ms', 'ok', 'tool']);
    expect(Number.isInteger(calls[0]!.ms)).toBe(true);
    expect(calls[0]!.ms).toBeGreaterThanOrEqual(0);
  });

  it('records an answer with isError as a call that failed', async () => {
    const { calls, client } = await tracked();
    expect(await client.callTool({ name: 'refused', ...input })).toMatchObject(REFUSED);
    expect(calls).toMatchObject([{ tool: 'refused', ok: false }]);
  });

  it('records a tool that throws as a call that failed, and the error goes on', async () => {
    const { calls, client } = await tracked();
    const answer = await client.callTool({ name: 'broken', ...input });
    expect(answer.isError).toBe(true);
    expect(JSON.stringify(answer.content)).toContain('the database is away');
    expect(calls).toMatchObject([{ tool: 'broken', ok: false }]);
  });

  it('works for a tool without an input', async () => {
    const { calls, client } = await tracked();
    const answer = await client.callTool({ name: 'get_usage' });
    expect(answer._meta).toEqual({ hasSignal: true });
    expect(calls).toMatchObject([{ tool: 'get_usage', ok: true }]);
  });

  it('gives the answer when the record throws', async () => {
    const client = await connect((s) =>
      withToolTracking(s, () => {
        throw new Error('no table');
      }),
    );
    expect(await client.callTool({ name: 'get_report', ...input })).toMatchObject(ANSWER);
    expect(await client.callTool({ name: 'refused', ...input })).toMatchObject(REFUSED);
  });

  it.each<[string, (record: (call: ToolCall) => void) => Wrap]>([
    ['inside', (record) => (s) => withOwnToolTexts(withToolTracking(s, record))],
    ['outside', (record) => (s) => withToolTracking(withOwnToolTexts(s), record)],
  ])('works %s the texts of a self-hosted copy', async (_place, wrap) => {
    vi.stubEnv('SELF_HOSTED', '1');
    const calls: ToolCall[] = [];
    const client = await connect(wrap((call) => calls.push(call)));
    const { tools } = await client.listTools();
    expect(tools.find(({ name }) => name === 'get_report')!.description).not.toContain('credit');
    await client.callTool({ name: 'get_report', ...input });
    expect(calls).toMatchObject([{ tool: 'get_report', ok: true }]);
  });
});
