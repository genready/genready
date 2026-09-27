import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: {} }));
vi.mock('../services/polarService', () => ({ getCustomerState: vi.fn() }));

import {
  checkRenewingSubscription,
  deleteAccount,
  uploadedFilePath,
} from '../services/accountDeletion';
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

  it('fails closed on any other billing error, so a paying account is never deleted blind', async () => {
    const outage = Object.assign(new Error('Service unavailable'), { statusCode: 503 });
    await expect(
      checkRenewingSubscription(USER_ID, async () => Promise.reject(outage)),
    ).rejects.toThrow('Service unavailable');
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
  const user = {
    id: USER_ID,
    avatar: '/attached_assets/uploads/avatars/me.png?t=1',
    brandLogo: '/attached_assets/uploads/logos/brand.png',
  };

  it('deletes the rows first, then the files and cached PDFs', async () => {
    const calls: string[] = [];
    await deleteAccount(user, {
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
      deleteAccount(user, { deleteUserRows: async () => false, removeFile, removeCachedPdfs }),
    ).rejects.toThrow();
    expect(removeFile).not.toHaveBeenCalled();
    expect(removeCachedPdfs).not.toHaveBeenCalled();
  });

  it('still succeeds when a leftover file cannot be removed', async () => {
    await expect(
      deleteAccount(user, {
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
