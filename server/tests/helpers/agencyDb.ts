import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { inArray, like } from 'drizzle-orm';
import { sessions, users, type User } from '@shared/schemas/auth';
import { apiKeys, apiUsageLog } from '@shared/schemas/api';
import { domains } from '@shared/schemas/domains';
import { accountMembers, clients } from '@shared/schemas/agency';

/**
 * The rows of an agency account on the e2e test database: an owner, sites,
 * team members, clients and client users. Runs only against the database in
 * ~/.genready-e2e-db and never prints its URL. Every email carries the run ID
 * (agency-db-<run>-<n>@example.com), and close() deletes the users, which
 * cascades to members, clients, sites, sessions, keys and usage rows.
 */
export class AgencyDb {
  private readonly run = randomBytes(4).toString('hex');
  private count = 0;
  private readonly userIds: string[] = [];
  private readonly siteIds: string[] = [];
  private readonly clientIds: string[] = [];
  private m!: {
    db: (typeof import('../../db'))['db'];
    pool: (typeof import('../../db'))['pool'];
  };

  /** Refuses unless DATABASE_URL is the e2e test database. */
  async open(): Promise<void> {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    const dbModule = await import('../../db');
    this.m = { db: dbModule.db, pool: dbModule.pool };
  }

  private next(): number {
    this.count += 1;
    return this.count;
  }

  private async insertUser(plan: string, label: string): Promise<User> {
    const n = this.next();
    const [row] = await this.m.db
      .insert(users)
      .values({ email: `agency-db-${this.run}-${n}@example.com`, name: `${label} ${n}`, plan })
      .returning();
    this.userIds.push(row.id);
    return row;
  }

  /** An address of this run that no user holds yet. close() deletes the user that signs up with it. */
  emailFor(label: string): string {
    return `agency-db-${this.run}-${label}@example.com`;
  }

  async owner(plan: string): Promise<User> {
    return this.insertUser(plan, 'Owner');
  }

  /** A live site of the owner, or a paused or archived one. Returns its id. */
  async site(
    ownerId: string,
    opts: { paused?: boolean; archived?: boolean; clientName?: string | null } = {},
  ): Promise<string> {
    const n = this.next();
    const [row] = await this.m.db
      .insert(domains)
      .values({
        userId: ownerId,
        hostname: `agency-db-${this.run}-${n}.example.com`,
        verificationToken: randomBytes(16).toString('hex'),
        pausedAt: opts.paused ? new Date() : null,
        archivedAt: opts.archived ? new Date() : null,
        clientName: opts.clientName ?? null,
      })
      .returning({ id: domains.id });
    this.siteIds.push(row.id);
    return row.id;
  }

  /** A team seat in the account of the owner. */
  async member(
    ownerId: string,
    opts: { suspended?: boolean; createdAt?: Date } = {},
  ): Promise<User> {
    const user = await this.insertUser('free', 'Member');
    await this.m.db.insert(accountMembers).values({
      userId: user.id,
      ownerId,
      role: 'member',
      suspendedAt: opts.suspended ? new Date() : null,
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
    });
    return user;
  }

  /** A client of the owner. Returns its id. */
  async client(ownerId: string, name: string): Promise<string> {
    const [row] = await this.m.db
      .insert(clients)
      .values({ ownerId, name })
      .returning({ id: clients.id });
    this.clientIds.push(row.id);
    return row.id;
  }

  /** A login of a client of the owner. */
  async clientUser(
    ownerId: string,
    clientId: string,
    opts: { suspended?: boolean } = {},
  ): Promise<User> {
    const user = await this.insertUser('free', 'Client user');
    await this.m.db.insert(accountMembers).values({
      userId: user.id,
      ownerId,
      role: 'client',
      clientId,
      suspendedAt: opts.suspended ? new Date() : null,
    });
    return user;
  }

  /** The Cookie header value of a session for the user (the real token and session row). */
  async cookie(user: User): Promise<string> {
    const { issueSessionToken } = await import('../../auth');
    const { token } = await issueSessionToken(user);
    return `auth-token=${token}`;
  }

  /** A real API key of the user. Returns the plain key. */
  async apiKey(user: User, scopes: string[]): Promise<string> {
    const { generateApiKey } = await import('../../services/apiKeyService');
    const key = await generateApiKey(user.id, 'agency db test', scopes);
    return key.plaintextKey;
  }

  /**
   * Rows of this run that still exist in the tables that hang on its users:
   * users, sites, clients, team rows, sessions, keys and usage rows.
   * Zero after close().
   */
  async leftovers(): Promise<number> {
    const { db } = this.m;
    const counts = await Promise.all([
      db.select({ id: users.id }).from(users).where(inArray(users.id, this.userIds)),
      db.select({ id: domains.id }).from(domains).where(inArray(domains.id, this.siteIds)),
      db.select({ id: clients.id }).from(clients).where(inArray(clients.id, this.clientIds)),
      db
        .select({ id: accountMembers.userId })
        .from(accountMembers)
        .where(inArray(accountMembers.userId, this.userIds)),
      db.select({ id: sessions.id }).from(sessions).where(inArray(sessions.userId, this.userIds)),
      db.select({ id: apiKeys.id }).from(apiKeys).where(inArray(apiKeys.userId, this.userIds)),
      db
        .select({ id: apiUsageLog.id })
        .from(apiUsageLog)
        .where(inArray(apiUsageLog.userId, this.userIds)),
    ]);
    return counts.reduce((sum, rows) => sum + rows.length, 0);
  }

  private pattern(): string {
    return `agency-db-${this.run}-%`;
  }

  /**
   * Delete every row of the run (the users cascade), close the pool, and
   * return the count of rows left behind (leftovers). A caller expects 0.
   */
  async close(): Promise<number> {
    if (!this.m) return 0;
    await this.m.db.delete(users).where(like(users.email, this.pattern()));
    const left = await this.leftovers();
    await this.m.pool.end();
    return left;
  }
}
