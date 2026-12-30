/** The key of the caller goes to this address, so it must be the address of this server. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLoopbackApi, resolveLoopbackApiUrl } from './apiClient';

beforeEach(() => {
  vi.stubEnv('PORT', undefined);
  vi.stubEnv('HOST', undefined);
  vi.stubEnv('MCP_API_URL', undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('resolveLoopbackApiUrl', () => {
  it.each([undefined, ''])('is port 5000 for PORT=%j', (port) => {
    vi.stubEnv('PORT', port);
    expect(resolveLoopbackApiUrl()).toBe('http://127.0.0.1:5000/api/v1');
  });

  it('follows the port of this server', () => {
    vi.stubEnv('PORT', '3030');
    expect(resolveLoopbackApiUrl()).toBe('http://127.0.0.1:3030/api/v1');
  });

  // localhost can mean ::1, where a server on these addresses does not listen.
  it.each(['', '127.0.0.1', '0.0.0.0'])('is an IPv4 address for HOST=%j', (host) => {
    vi.stubEnv('HOST', host);
    expect(resolveLoopbackApiUrl()).toBe('http://127.0.0.1:5000/api/v1');
  });

  it.each(['::1', '::', 'localhost'])('stays localhost for HOST=%j', (host) => {
    vi.stubEnv('HOST', host);
    expect(resolveLoopbackApiUrl()).toBe('http://localhost:5000/api/v1');
  });

  it('takes MCP_API_URL before the port', () => {
    vi.stubEnv('PORT', '3030');
    vi.stubEnv('MCP_API_URL', 'http://10.0.0.7:5000/api/v1');
    expect(resolveLoopbackApiUrl()).toBe('http://10.0.0.7:5000/api/v1');
  });

  it.each(['https://example.com/api/v1', 'no address'])(
    'goes back to the port of this server for MCP_API_URL=%j',
    (url) => {
      vi.stubEnv('PORT', '3030');
      vi.stubEnv('MCP_API_URL', url);
      expect(resolveLoopbackApiUrl()).toBe('http://127.0.0.1:3030/api/v1');
    },
  );
});

describe('createLoopbackApi', () => {
  it('names the MCP server, so the usage log can tell it from a direct call', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ data: {} }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await createLoopbackApi('k', 'http://127.0.0.1:5000/api/v1')('GET', '/usage');
    vi.unstubAllGlobals();
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('User-Agent')).toMatch(
      /^genready-mcp\/\d+\.\d+\.\d+$/,
    );
  });
});
