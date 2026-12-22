import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const { mockListConnections, mockRevokeConnection } = vi.hoisted(() => ({
  mockListConnections: vi.fn(),
  mockRevokeConnection: vi.fn(),
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
// ee/account reads storage only to resolve a team member; the mock auth below never does.
vi.mock('../storage', () => ({ storage: {} }));
vi.mock('../auth', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    // `x-test-owner`: a team member (id user-1) of that owner.
    const owner = req.headers['x-test-owner'];
    if (owner) withMemberAccount(req, { id: 'user-1' }, { id: owner });
    else withOwnerAccount(req, { id: 'user-1' });
    next();
  },
}));
vi.mock('../services/oauth/tokens', () => ({
  listConnections: mockListConnections,
  revokeConnection: mockRevokeConnection,
}));

import connectionsRouter from '../routes/oauthConnections';
import { withMemberAccount, withOwnerAccount } from './helpers/fakeAccount';

const GRANT_ID = '44444444-4444-4444-4444-444444444444';

function app() {
  const server = express();
  server.use(express.json());
  server.use(connectionsRouter);
  return server;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockListConnections.mockResolvedValue([]);
  mockRevokeConnection.mockResolvedValue(true);
});

// The connections belong to the person, not to the account.
describe('a team member', () => {
  it('lists and revokes own connections, not those of the owner', async () => {
    await request(app()).get('/api/oauth/connections').set('x-test-owner', 'owner-1');
    expect(mockListConnections).toHaveBeenCalledWith('user-1');

    const res = await request(app())
      .delete(`/api/oauth/connections/${GRANT_ID}`)
      .set('x-test-owner', 'owner-1');
    expect(res.status).toBe(200);
    expect(mockRevokeConnection).toHaveBeenCalledWith('user-1', GRANT_ID);
  });
});

describe('GET /api/oauth/connections', () => {
  it('lists what the signed-in person has connected', async () => {
    mockListConnections.mockResolvedValue([
      {
        grantId: GRANT_ID,
        clientId: 'https://app.example.com/client.json',
        clientName: 'Example MCP Client',
        scopes: ['analyze', 'report:read'],
        connectedAt: '2026-09-20T10:00:00.000Z',
        lastUsedAt: null,
      },
    ]);

    const res = await request(app()).get('/api/oauth/connections');

    expect(res.status).toBe(200);
    expect(res.body.connections).toHaveLength(1);
    expect(res.body.connections[0]).toMatchObject({ clientName: 'Example MCP Client' });
    expect(mockListConnections).toHaveBeenCalledWith('user-1');
  });

  it('never returns token material, only what it is for', async () => {
    mockListConnections.mockResolvedValue([
      {
        grantId: GRANT_ID,
        clientId: 'https://app.example.com/client.json',
        clientName: 'Example',
        scopes: ['analyze'],
        connectedAt: '2026-09-20T10:00:00.000Z',
        lastUsedAt: null,
      },
    ]);

    const res = await request(app()).get('/api/oauth/connections');

    const body = JSON.stringify(res.body);
    expect(body).not.toContain('tokenHash');
    expect(body).not.toContain('access_token');
  });

  it('answers politely when nothing is connected', async () => {
    const res = await request(app()).get('/api/oauth/connections');
    expect(res.status).toBe(200);
    expect(res.body.connections).toEqual([]);
  });
});

describe('DELETE /api/oauth/connections/:grantId', () => {
  it('disconnects an application the caller owns', async () => {
    const res = await request(app()).delete(`/api/oauth/connections/${GRANT_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.revoked).toBe(true);
    // Scoped to the caller, so a known id is not enough on its own.
    expect(mockRevokeConnection).toHaveBeenCalledWith('user-1', GRANT_ID);
  });

  it('does not confirm that another account has such a connection', async () => {
    mockRevokeConnection.mockResolvedValue(false);

    const res = await request(app()).delete(`/api/oauth/connections/${GRANT_ID}`);

    // A 403 here would tell an attacker the id is real.
    expect(res.status).toBe(404);
  });

  it('rejects an id that is not a UUID before touching anything', async () => {
    const res = await request(app()).delete('/api/oauth/connections/not-a-uuid');

    expect(res.status).toBe(400);
    expect(mockRevokeConnection).not.toHaveBeenCalled();
  });

  it('reports a failure rather than pretending it worked', async () => {
    mockRevokeConnection.mockRejectedValue(new Error('database is down'));

    const res = await request(app()).delete(`/api/oauth/connections/${GRANT_ID}`);

    expect(res.status).toBe(500);
    expect(res.body.revoked).toBeUndefined();
  });
});
