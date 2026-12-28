import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * Phase 3e guard. A route reads the data of a request through req.account
 * (ownerId, plan, owner), and the person through req.account.actorId. A read of
 * the user's id, plan, trial, site pick or brand fields on req.user would show
 * a member the data of their own empty row, so no route may do it.
 * A role read (req.user.role) and a presence check (if (!req.user)) are fine.
 */

const ROOT = path.resolve(__dirname, '..', '..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const FIELDS = 'id|plan|trialEndsAt|sitePick|brandName|brandLogo|brandColor';
const REQ = 'req|authReq|apiReq';
const CAST = String.raw`\(\s*(?:${REQ})\s+as\s+[^)]+\)`;
const USER = String.raw`(?:\b(?:${REQ})\s*\.\s*user|${CAST}\s*[?!]?\s*\.\s*user|\(\s*(?:${REQ})\s*\.\s*user\s+as\s+[^)]+\))`;
/** user<op>.<field>, where op is nothing, ? or ! */
const READ_FIELD = new RegExp(String.raw`${USER}\s*[?!]?\s*\.\s*(?:${FIELDS})\b`);
/** The alias form: const user = req.user; */
const ALIAS = new RegExp(String.raw`=\s*${USER}\s*;`);

/** The forbidden pattern; true when the line reads a user field that the account owns. */
function readsUserData(line: string): boolean {
  return READ_FIELD.test(line) || ALIAS.test(line);
}

/** Every file that is not an allowlist file is scanned. Each entry has its reason. */
const ALLOWLIST: Record<string, string> = {
  'server/auth.ts': 'sets req.user, and GET /api/auth/user shows the person',
  'server/middleware/apiKeyAuth.ts': 'sets req.user',
  'server/routes/polar.ts': 'every route is behind requireOwner (the owner is the user)',
  'server/routes/sitePick.ts': 'every route is behind requireOwner (the owner is the user)',
};

const DIRS = ['server/routes', 'server/middleware', 'server/mcp', 'server/ee', 'server/utils'];

function sourceFiles(): string[] {
  const out: string[] = ['server/auth.ts'];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (entry.name.endsWith('.ts') && !/\.(test|db\.test)\.ts$/.test(entry.name)) {
        out.push(rel);
      }
    }
  };
  DIRS.forEach(walk);
  return out;
}

describe('the user reads of the routes', () => {
  it('reads no user id, plan, trial or brand field outside the allowlist', () => {
    const hits: string[] = [];
    for (const file of sourceFiles()) {
      if (file in ALLOWLIST) continue;
      read(file)
        .split('\n')
        .forEach((line, i) => {
          const code = line.trim();
          if (code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')) return;
          if (readsUserData(line)) hits.push(`${file}:${i + 1}: ${code}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it('catches each alias form', () => {
    for (const line of [
      'const x = req.user!.id;',
      'const x = authReq.user?.id;',
      'const x = (req as AuthenticatedRequest).user!.id;',
      'const x = (req.user as any)?.plan;',
      'const x = apiReq.user.trialEndsAt;',
      'const user = req.user;',
      'const user = authReq.user;',
      'const x = req.user.sitePick;',
      'const x = req.user.brandName;',
      'const x = req.user.brandLogo;',
      'const x = req.user.brandColor;',
      'const x = (req as any).user?.id;',
    ]) {
      expect(readsUserData(line), line).toBe(true);
    }
  });

  it('lets a role read and a presence check pass', () => {
    for (const line of [
      'const r = req.user.role;',
      'const r = req.user!.role;',
      'if (!req.user) return;',
      'if (!authReq.user) {',
      'const ok = Boolean(authReq.user);',
      'const x = req.user ? 1 : 2;',
      'const x = req.account!.ownerId;',
      'const x = req.user.identity;',
      'const x = req.user.planned;',
    ]) {
      expect(readsUserData(line), line).toBe(false);
    }
  });
  it('puts requireOwner on every owner-only route', () => {
    const missing: string[] = [];
    /** The source text of each router.<verb>( call: from its start to the next one. */
    const blocks = (file: string) => {
      const src = read(file);
      const starts = [...src.matchAll(/^router\.(get|post|put|patch|delete)\(/gm)].map(
        (m) => m.index as number,
      );
      return starts.map((start, i) => src.slice(start, starts[i + 1] ?? src.length));
    };
    const check = (file: string, pick: (block: string) => boolean, expected: number) => {
      const found = blocks(file).filter(pick);
      expect(found.length, `${file}: routes found`).toBe(expected);
      for (const block of found) {
        if (!block.includes('requireOwner'))
          missing.push(`${file}: ${block.split('\n').slice(0, 2).join(' ').trim()}`);
      }
    };

    // Polar: 6 routes, and the webhook (signed by Polar, no user).
    check('server/routes/polar.ts', (b) => !b.includes("'/webhooks'"), 6);
    check('server/routes/sitePick.ts', () => true, 1);
    check('server/routes/account.ts', (b) => b.includes("'/api/account'"), 1);
    check('server/routes/searchConsole.ts', (b) => /\$\{BASE\}\/connect'?`/.test(b), 1);
    check('server/routes/searchConsole.ts', (b) => /\$\{BASE\}\/callback`/.test(b), 1);
    check(
      'server/routes/searchConsole.ts',
      (b) => b.startsWith('router.delete(') && b.includes('/connections/:id'),
      1,
    );
    expect(missing).toEqual([]);
  });

  it('resolves the account after every req.user assignment', () => {
    /** Assignments of req.user that need no account. Each entry has its reason. */
    const NO_ACCOUNT: Record<string, string> = {
      'server/auth.ts:req.user = undefined;':
        'the optional-auth catch clears the user, and the next line clears req.account',
      'server/ee/account.ts:req.user = undefined;':
        'attachAccount itself: a refused account reads a shared report as a visitor, and req.account is not set yet',
    };
    const gaps: string[] = [];
    // The same files as the read guard above, so a new assignment anywhere in these trees is checked.
    for (const file of sourceFiles()) {
      const lines = read(file).split('\n');
      lines.forEach((line, i) => {
        const code = line.trim();
        if (code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')) return;
        // An assignment to req.user (or authReq.user, apiReq.user), not a comparison.
        if (!new RegExp(String.raw`\b(?:${REQ})\.user\s*=[^=]`).test(line)) return;
        if (`${file}:${code}` in NO_ACCOUNT) return;
        const next = lines.slice(i, i + 4).join('\n');
        if (!next.includes('attachAccount(')) gaps.push(`${file}:${i + 1}: ${code}`);
      });
    }
    expect(gaps).toEqual([]);
  });
});
