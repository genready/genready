import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getTableName } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { domains } from '@shared/schemas/domains';
import {
  searchConsoleConnections,
  searchConsoleDaily,
  searchConsoleDomainLinks,
  searchConsoleProperties,
} from '@shared/schemas/searchConsole';
import {
  aiBotDaily,
  aiBotIntentionalBlocks,
  aiBotPageDaily,
  aiBotSites,
  cloudflareConnections,
  cloudflareDomainLinks,
  cloudflareZones,
} from '@shared/schemas/aiBots';

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: {} }));
vi.mock('../services/polarService', () => ({
  getCustomerState: vi.fn(),
  revokeSubscription: vi.fn(),
  deleteCustomerByExternalId: vi.fn(),
}));

import {
  type AccountDeletionDeps,
  checkRenewingSubscription,
  deleteAccount,
  deleteBillingCustomer,
  revokeAllSubscriptions,
  uploadedFilePath,
} from '../services/accountDeletion';
import { withKeyLock } from '../utils/keyedLock';
import { removeCachedPdfsForUser, pdfCacheFilename } from '../utils/pdfCache';

const USER_ID = '11111111-1111-4111-8111-111111111111';

function notFound() {
  return Object.assign(new Error('Customer not found'), { statusCode: 404 });
}

describe('checkRenewingSubscription', () => {
  it('treats a user Polar has never seen as having no subscription', async () => {
    await expect(
      checkRenewingSubscription(USER_ID, async () => Promise.reject(notFound())),
    ).resolves.toBe('none');
  });

  it('is none when the customer has no active subscription', async () => {
    await expect(
      checkRenewingSubscription(USER_ID, async () => ({ activeSubscriptions: [] })),
    ).resolves.toBe('none');
  });

  it('is none when the only subscription is already set to end', async () => {
    await expect(
      checkRenewingSubscription(USER_ID, async () => ({
        activeSubscriptions: [{ status: 'active', cancelAtPeriodEnd: true }],
      })),
    ).resolves.toBe('none');
  });

  it('is renewing when any subscription will charge again', async () => {
    await expect(
      checkRenewingSubscription(USER_ID, async () => ({
        activeSubscriptions: [
          { status: 'active', cancelAtPeriodEnd: true },
          { status: 'active', cancelAtPeriodEnd: false },
        ],
      })),
    ).resolves.toBe('renewing');
  });

  it('counts a €0 Free-plan subscription by default (self-serve rule)', async () => {
    await expect(
      checkRenewingSubscription(USER_ID, async () => ({
        activeSubscriptions: [{ status: 'active', cancelAtPeriodEnd: false, amount: 0 }],
      })),
    ).resolves.toBe('renewing');
  });

  it('ignores a €0 Free-plan subscription when asked (admin rule)', async () => {
    await expect(
      checkRenewingSubscription(
        USER_ID,
        async () => ({
          activeSubscriptions: [{ status: 'active', cancelAtPeriodEnd: false, amount: 0 }],
        }),
        { ignoreFree: true },
      ),
    ).resolves.toBe('none');
  });

  it('treats a subscription with no amount as chargeable even when ignoring free', async () => {
    await expect(
      checkRenewingSubscription(
        USER_ID,
        async () => ({ activeSubscriptions: [{ status: 'active', cancelAtPeriodEnd: false }] }),
        { ignoreFree: true },
      ),
    ).resolves.toBe('renewing');
  });

  it('fails closed on any other billing error, so a paying account is never deleted blind', async () => {
    const outage = Object.assign(new Error('Service unavailable'), { statusCode: 503 });
    await expect(
      checkRenewingSubscription(USER_ID, async () => Promise.reject(outage)),
    ).rejects.toThrow('Service unavailable');
  });
});

describe('revokeAllSubscriptions', () => {
  it('revokes every active subscription, paid or free', async () => {
    const revoke = vi.fn().mockResolvedValue(undefined);
    const count = await revokeAllSubscriptions(
      USER_ID,
      async () => ({
        activeSubscriptions: [
          { id: 'sub-free', status: 'active', amount: 0 },
          { id: 'sub-pro', status: 'active', amount: 2900, cancelAtPeriodEnd: true },
        ],
      }),
      revoke,
    );
    expect(count).toBe(2);
    expect(revoke.mock.calls.map((c) => c[0])).toEqual(['sub-free', 'sub-pro']);
  });

  it('does nothing for a customer Polar has never seen', async () => {
    const revoke = vi.fn();
    await expect(
      revokeAllSubscriptions(USER_ID, async () => Promise.reject(notFound()), revoke),
    ).resolves.toBe(0);
    expect(revoke).not.toHaveBeenCalled();
  });

  it('throws when the lookup fails for any other reason', async () => {
    const outage = Object.assign(new Error('Service unavailable'), { statusCode: 503 });
    await expect(
      revokeAllSubscriptions(USER_ID, async () => Promise.reject(outage), vi.fn()),
    ).rejects.toThrow('Service unavailable');
  });

  it('throws when a revoke fails, so the caller can refuse to delete', async () => {
    const revoke = vi.fn().mockRejectedValue(new Error('Forbidden'));
    await expect(
      revokeAllSubscriptions(
        USER_ID,
        async () => ({ activeSubscriptions: [{ id: 'sub-pro', status: 'active', amount: 2900 }] }),
        revoke,
      ),
    ).rejects.toThrow('Forbidden');
  });
});

// Polar matches checkout customers by email and never lets an external_id
// change once set. A customer left behind by a deleted account keeps the old
// user id, so the next account registered with that email pays into a
// subscription whose webhooks point at nobody and is never upgraded.
describe('deleteBillingCustomer', () => {
  it('deletes the Polar customer linked to the user', async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    await expect(deleteBillingCustomer(USER_ID, remove)).resolves.toBe(true);
    expect(remove).toHaveBeenCalledWith(USER_ID);
  });

  it('does nothing for a customer Polar has never seen', async () => {
    const remove = vi.fn().mockRejectedValue(notFound());
    await expect(deleteBillingCustomer(USER_ID, remove)).resolves.toBe(false);
  });

  it('throws on any other failure, so the caller can refuse to delete', async () => {
    const outage = Object.assign(new Error('Service unavailable'), { statusCode: 503 });
    await expect(deleteBillingCustomer(USER_ID, vi.fn().mockRejectedValue(outage))).rejects.toThrow(
      'Service unavailable',
    );
  });
});

describe('uploadedFilePath', () => {
  it('maps our own avatar and logo URLs to files, dropping the cache-buster', () => {
    expect(uploadedFilePath('/attached_assets/uploads/avatars/a.png?t=123')).toBe(
      'attached_assets/uploads/avatars/a.png',
    );
    expect(uploadedFilePath('/attached_assets/uploads/logos/b.webp')).toBe(
      'attached_assets/uploads/logos/b.webp',
    );
  });

  it('ignores anything that is not a file we stored', () => {
    expect(uploadedFilePath('https://lh3.googleusercontent.com/a/photo.jpg')).toBeNull();
    expect(uploadedFilePath('/attached_assets/uploads/avatars/../../../.env')).toBeNull();
    expect(uploadedFilePath('/attached_assets/uploads/other/c.png')).toBeNull();
    expect(uploadedFilePath(null)).toBeNull();
    expect(uploadedFilePath('')).toBeNull();
  });
});

describe('deleteAccount', () => {
  const noTeam = {
    listMemberships: async () => [],
    afterOwnerDeleted: async () => {},
    revokeCloudflareApprovals: async () => {},
    readHistoryFacts: async () => null,
    recordDeleted: async () => {},
  };
  const user = {
    id: USER_ID,
    avatar: '/attached_assets/uploads/avatars/me.png?t=1',
    brandLogo: '/attached_assets/uploads/logos/brand.png',
  };

  it('deletes the rows first, then the files and cached PDFs', async () => {
    const calls: string[] = [];
    await deleteAccount(user, {
      ...noTeam,
      deleteUserRows: async (id) => {
        calls.push(`rows:${id}`);
        return true;
      },
      removeFile: async (rel) => {
        calls.push(`file:${rel}`);
      },
      removeCachedPdfs: async (id) => {
        calls.push(`pdfs:${id}`);
      },
    });
    expect(calls).toEqual([
      `rows:${USER_ID}`,
      'file:attached_assets/uploads/avatars/me.png',
      'file:attached_assets/uploads/logos/brand.png',
      `pdfs:${USER_ID}`,
    ]);
  });

  it('touches no files when the account row was not deleted', async () => {
    const removeFile = vi.fn();
    const removeCachedPdfs = vi.fn();
    await expect(
      deleteAccount(user, {
        ...noTeam,
        deleteUserRows: async () => false,
        removeFile,
        removeCachedPdfs,
      }),
    ).rejects.toThrow();
    expect(removeFile).not.toHaveBeenCalled();
    expect(removeCachedPdfs).not.toHaveBeenCalled();
  });

  it('still succeeds when a leftover file cannot be removed', async () => {
    await expect(
      deleteAccount(user, {
        ...noTeam,
        deleteUserRows: async () => true,
        removeFile: async () => {
          throw new Error('EACCES');
        },
        removeCachedPdfs: async () => {
          throw new Error('EACCES');
        },
      }),
    ).resolves.toBeUndefined();
  });

  describe('the account history', () => {
    const facts = {
      plan: 'pro1',
      paid: true,
      accountAgeDays: 40,
      daysOnPlan: 30,
      finishedScans: 3,
      internal: false,
    };
    const run = async (
      { gone = true, fails = false }: { gone?: boolean; fails?: boolean },
      by?: 'self' | 'admin',
    ) => {
      const calls: unknown[] = [];
      const deletion = deleteAccount(
        user,
        {
          ...noTeam,
          readHistoryFacts: async (id) => {
            calls.push(`facts:${id}`);
            return facts;
          },
          revokeCloudflareApprovals: async () => void calls.push('revoke'),
          deleteUserRows: async () => {
            calls.push('rows');
            return gone;
          },
          recordDeleted: async (...args) => {
            calls.push(args);
            if (fails) throw new Error('down');
          },
          removeFile: async () => {},
          removeCachedPdfs: async () => {},
        },
        by,
      );
      await (gone ? deletion : expect(deletion).rejects.toThrow());
      return calls;
    };

    it('reads the facts before the rows go, and keeps the deletion after', async () => {
      expect(await run({})).toEqual(['revoke', `facts:${USER_ID}`, 'rows', [facts, 'self']]);
      expect((await run({}, 'admin')).at(-1)).toEqual([facts, 'admin']);
    });

    it('keeps nothing when the rows did not go', async () => {
      expect(await run({ gone: false })).toEqual(['revoke', `facts:${USER_ID}`, 'rows']);
    });

    // Polar tells us about the revoke while the deletion runs. The end of the
    // plan must be in one row: that of the webhook or that of the deletion.
    it('does not let a change of the plan come between the facts and the rows', async () => {
      const calls: string[] = [];
      const webhook = (name: string) =>
        withKeyLock(`plan:${USER_ID}`, async () => {
          // As storePlan: it does not wait for the row.
          void withKeyLock(`history:${USER_ID}`, async () => {
            await new Promise((resolve) => setTimeout(resolve, 5));
            calls.push(`history of ${name}`);
          });
          calls.push(name);
        });
      const late: Promise<void>[] = [];
      await deleteAccount(user, {
        ...noTeam,
        revokeCloudflareApprovals: async () => void webhook('early webhook'),
        readHistoryFacts: async () => {
          calls.push('facts');
          late.push(webhook('late webhook'));
          await new Promise((resolve) => setTimeout(resolve, 5));
          return facts;
        },
        deleteUserRows: async () => {
          calls.push('rows');
          return true;
        },
        recordDeleted: async () => void calls.push('deleted'),
        removeFile: async () => {},
        removeCachedPdfs: async () => {},
      });
      await Promise.all(late);
      expect(calls.slice(0, 5)).toEqual([
        'early webhook',
        'history of early webhook',
        'facts',
        'rows',
        'deleted',
      ]);
    });

    it('does not fail the deletion', async () => {
      expect((await run({ fails: true })).at(-1)).toEqual([facts, 'self']);
    });
  });

  describe('with Cloudflare approvals', () => {
    const run = async (revokeCloudflareApprovals: (id: string) => Promise<void>) => {
      const calls: string[] = [];
      await deleteAccount(user, {
        ...noTeam,
        revokeCloudflareApprovals: (id) => {
          calls.push(`revoke:${id}`);
          return revokeCloudflareApprovals(id);
        },
        deleteUserRows: async () => {
          calls.push('rows');
          return true;
        },
        removeFile: async () => {},
        removeCachedPdfs: async () => {},
      });
      return calls;
    };
    const DONE = [`revoke:${USER_ID}`, 'rows'];

    it('revokes them before the rows go, because the rows hold the tokens', async () => {
      let revoked = false;
      const calls = await run(async () => {
        await Promise.resolve();
        revoked = true;
      });
      expect(calls).toEqual(DONE);
      expect(revoked).toBe(true);
    });

    it('still deletes the account when the revoke fails, and logs no error text', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(await run(async () => Promise.reject(new Error('token abc')))).toEqual(DONE);
      expect(JSON.stringify(spy.mock.calls)).toContain(USER_ID);
      expect(JSON.stringify(spy.mock.calls)).not.toContain('token abc');
      spy.mockRestore();
    });

    it('waits at most 10 seconds for Cloudflare', async () => {
      vi.useFakeTimers();
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const done = vi.fn();
        const deletion = run(() => new Promise(() => {})).then(done);
        await vi.advanceTimersByTimeAsync(9_900);
        expect(done).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(200);
        await deletion;
        expect(done).toHaveBeenCalledWith(DONE);
      } finally {
        spy.mockRestore();
        vi.useRealTimers();
      }
    });
  });

  describe('with a team', () => {
    const rows = [
      { userId: 'm1', email: 'm1@x.com', role: 'member' as const, createdVia: null },
      { userId: 'c1', email: 'c1@x.com', role: 'client' as const, createdVia: 'invite' },
    ];
    const deps = (
      calls: string[],
      over: Partial<AccountDeletionDeps> = {},
    ): AccountDeletionDeps => ({
      deleteUserRows: async () => {
        calls.push('rows');
        return true;
      },
      removeFile: async () => {},
      removeCachedPdfs: async () => {},
      listMemberships: async (ownerId) => {
        calls.push(`list:${ownerId}`);
        return rows;
      },
      afterOwnerDeleted: async (name, list) => {
        calls.push(`after:${name}:${list.length}`);
      },
      revokeCloudflareApprovals: async () => {},
      readHistoryFacts: async () => null,
      recordDeleted: async () => {},
      ...over,
    });

    it('reads the memberships before the rows go and tells the team after', async () => {
      const calls: string[] = [];
      await deleteAccount({ ...user, brandName: 'Acme Web', name: 'Ann' }, deps(calls));
      expect(calls).toEqual([`list:${USER_ID}`, 'rows', 'after:Acme Web:2']);
    });

    it('names the agency after the owner when there is no brand name', async () => {
      const calls: string[] = [];
      await deleteAccount({ ...user, name: 'Ann' }, deps(calls));
      expect(calls).toContain('after:Ann:2');
    });

    it('does not tell the team when the rows were not deleted', async () => {
      const calls: string[] = [];
      await expect(
        deleteAccount(user, deps(calls, { deleteUserRows: async () => false })),
      ).rejects.toThrow();
      expect(calls.some((c) => c.startsWith('after'))).toBe(false);
    });

    it('still deletes the account when the team read fails, and logs no message', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const calls: string[] = [];
      await expect(
        deleteAccount(
          user,
          deps(calls, {
            listMemberships: async () => {
              throw Object.assign(new Error('relation "x" for m1@x.com does not exist'), {
                name: 'NeonDbError',
              });
            },
          }),
        ),
      ).resolves.toBeUndefined();
      expect(calls[0]).toBe('rows');
      expect(calls[1]).toMatch(/^after:.*:0$/);
      const logged = JSON.stringify(spy.mock.calls);
      expect(logged).toContain(USER_ID);
      expect(logged).toContain('NeonDbError');
      expect(logged).not.toContain('m1@x.com');
      spy.mockRestore();
    });

    it('still succeeds when the team notice throws, and logs it without addresses', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      await expect(
        deleteAccount(
          user,
          deps([], {
            afterOwnerDeleted: async () => {
              throw new Error('boom for m1@x.com');
            },
          }),
        ),
      ).resolves.toBeUndefined();
      expect(spy).toHaveBeenCalled();
      expect(JSON.stringify(spy.mock.calls)).not.toContain('m1@x.com');
      spy.mockRestore();
    });
  });
});

describe('removeCachedPdfsForUser', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'genready-pdfs-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("removes only that user's cached PDFs", async () => {
    const mine = [
      pdfCacheFilename({ kind: 'report', id: 'r1', userId: USER_ID, whiteLabel: false }),
      pdfCacheFilename({
        kind: 'site',
        id: 's1',
        userId: USER_ID,
        whiteLabel: true,
        brandTag: 'acme',
      }),
    ];
    const theirs = [
      pdfCacheFilename({ kind: 'report', id: 'r1', userId: 'someone-else', whiteLabel: false }),
      pdfCacheFilename({ kind: 'report', id: 'r2', userId: null, whiteLabel: false }),
    ];
    for (const name of [...mine, ...theirs]) fs.writeFileSync(path.join(dir, name), 'pdf');

    await removeCachedPdfsForUser(USER_ID, dir);

    expect(fs.readdirSync(dir).sort()).toEqual([...theirs].sort());
  });

  it('does nothing when the cache directory does not exist', async () => {
    await expect(
      removeCachedPdfsForUser(USER_ID, path.join(dir, 'missing')),
    ).resolves.toBeUndefined();
  });
});

// Account deletion removes the users row and relies on ON DELETE CASCADE.
// Every Search Console table must reach the user through a cascading chain,
// or a deleted account leaves Google tokens and traffic data behind.
describe('Search Console tables cascade on account deletion', () => {
  const cascadesTo = (table: Parameters<typeof getTableConfig>[0], target: string) =>
    getTableConfig(table).foreignKeys.some(
      (fk) => getTableName(fk.reference().foreignTable) === target && fk.onDelete === 'cascade',
    );

  it('connections and properties cascade from users', () => {
    expect(cascadesTo(searchConsoleConnections, 'users')).toBe(true);
    expect(cascadesTo(searchConsoleProperties, 'users')).toBe(true);
    expect(cascadesTo(searchConsoleProperties, 'search_console_connections')).toBe(true);
  });

  it('domain links and daily rows cascade from domains and properties', () => {
    for (const table of [searchConsoleDomainLinks, searchConsoleDaily]) {
      expect(cascadesTo(table, 'domains'), getTableName(table)).toBe(true);
      expect(cascadesTo(table, 'search_console_properties'), getTableName(table)).toBe(true);
    }
  });

  it('domains cascade from users, closing the chain', () => {
    expect(cascadesTo(domains, 'users')).toBe(true);
  });
});

// The same chain for the AI bot tables: a deleted account must not leave a
// Cloudflare token or bot traffic data behind.
describe('AI bot tables cascade on account deletion', () => {
  const foreignKey = (table: Parameters<typeof getTableConfig>[0], target: string) =>
    getTableConfig(table).foreignKeys.find(
      (fk) => getTableName(fk.reference().foreignTable) === target,
    );
  const cascadesTo = (table: Parameters<typeof getTableConfig>[0], target: string) =>
    foreignKey(table, target)?.onDelete === 'cascade';

  it('connections and zones cascade from users', () => {
    expect(cascadesTo(cloudflareConnections, 'users')).toBe(true);
    expect(cascadesTo(cloudflareZones, 'users')).toBe(true);
    expect(cascadesTo(cloudflareZones, 'cloudflare_connections')).toBe(true);
  });

  it('domain links cascade from domains and zones', () => {
    expect(cascadesTo(cloudflareDomainLinks, 'domains')).toBe(true);
    expect(cascadesTo(cloudflareDomainLinks, 'cloudflare_zones')).toBe(true);
  });

  it('site, block and visit tables cascade from domains', () => {
    for (const table of [aiBotSites, aiBotIntentionalBlocks, aiBotDaily, aiBotPageDaily]) {
      expect(cascadesTo(table, 'domains'), getTableName(table)).toBe(true);
    }
  });

  it('keeps a block when the user who made it is deleted', () => {
    expect(foreignKey(aiBotIntentionalBlocks, 'users')?.onDelete).toBe('set null');
  });
});
