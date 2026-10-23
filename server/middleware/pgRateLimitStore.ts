import { sql } from 'drizzle-orm';
import type { Store, Options, ClientRateLimitInfo } from 'express-rate-limit';
import { db } from '../db';

/**
 * Postgres-backed store for express-rate-limit. The app runs as a pm2
 * cluster (2 instances), so the default in-memory store undercounts by
 * the instance count. One atomic upsert per request keeps counts exact
 * across instances. Fails OPEN on DB errors: rate limiting degrades
 * rather than turning every API call into a 500.
 */
export class PgRateLimitStore implements Store {
  private windowMs = 60_000;
  /**
   * The text before every key in api_rate_limits, `<prefix>:`. Public under
   * this name because express-rate-limit reads `store.prefix` in its
   * ERR_ERL_DOUBLE_COUNT check. Without it the check groups every
   * PgRateLimitStore by class name, so two limiters that key one request by
   * the same value (an IP limiter and a host limiter for 127.0.0.1) look
   * like one key counted twice, although their rows are separate.
   */
  readonly prefix: string;

  constructor(prefix: string) {
    this.prefix = `${prefix}:`;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const namespacedKey = `${this.prefix}${key}`;
    const windowSecs = this.windowMs / 1000;

    try {
      const result = await db.execute(sql`
        INSERT INTO api_rate_limits (key, hits, reset_at)
        VALUES (${namespacedKey}, 1, NOW() + make_interval(secs => ${windowSecs}))
        ON CONFLICT (key) DO UPDATE SET
          hits = CASE
            WHEN api_rate_limits.reset_at < NOW() THEN 1
            ELSE api_rate_limits.hits + 1
          END,
          reset_at = CASE
            WHEN api_rate_limits.reset_at < NOW() THEN NOW() + make_interval(secs => ${windowSecs})
            ELSE api_rate_limits.reset_at
          END
        RETURNING hits, reset_at
      `);

      const row = result.rows[0] as { hits: number; reset_at: string | Date };
      return {
        totalHits: Number(row.hits),
        resetTime: new Date(row.reset_at),
      };
    } catch (err) {
      console.warn('[rate-limit] DB store unavailable, failing open:', (err as Error).message);
      return { totalHits: 1, resetTime: new Date(Date.now() + this.windowMs) };
    }
  }

  async decrement(key: string): Promise<void> {
    const namespacedKey = `${this.prefix}${key}`;
    await db
      .execute(
        sql`UPDATE api_rate_limits SET hits = GREATEST(hits - 1, 0) WHERE key = ${namespacedKey}`,
      )
      .catch(() => {});
  }

  async resetKey(key: string): Promise<void> {
    const namespacedKey = `${this.prefix}${key}`;
    await db.execute(sql`DELETE FROM api_rate_limits WHERE key = ${namespacedKey}`).catch(() => {});
  }
}
