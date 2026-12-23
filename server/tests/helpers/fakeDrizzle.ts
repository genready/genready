/**
 * An in-memory stand-in for the small part of Drizzle that the Search
 * Console services use, so route and service tests run real queries against
 * real rows without a database.
 *
 * Use it in two places:
 *   vi.mock('drizzle-orm', async () => ({
 *     ...(await vi.importActual('drizzle-orm')),
 *     ...(await import('./helpers/fakeDrizzle')).fakeOperators,
 *   }));
 *   vi.mock('../db', async () => ({ db: (await import('./helpers/fakeDrizzle')).fakeDb.db }));
 *
 * The mocked operators (eq, and, ...) return predicates that only this fake
 * understands. Supported: select(fields?).from().innerJoin().where().limit().for() (no lock, but
 * `locks` records it),
 * insert().values().onConflictDoUpdate()/onConflictDoNothing().returning(),
 * update().set().where().returning(), delete().where().returning(),
 * transaction(), execute() of a SET LOCAL. Unique constraints, ON DELETE CASCADE and the default
 * values of an insert are declared with `configure`. Anything else throws, so a query the fake does not model
 * fails loudly instead of passing by accident.
 */
import { randomUUID } from 'node:crypto';

type Row = Record<string, unknown>;
type Table = object;
type Ctx = Map<Table, Row>;
type Pred = (ctx: Ctx) => boolean;

const PRED = Symbol('fakePredicate');
interface FakePred {
  [PRED]: Pred;
}

interface Column {
  table: Table;
  name: string;
  columnType: string;
}

function isColumn(v: unknown): v is Column {
  return typeof v === 'object' && v !== null && 'table' in v && 'name' in v && 'columnType' in v;
}

function keyOf(col: Column): string {
  const table = col.table as Record<string, unknown>;
  const key = Object.keys(table).find((k) => table[k] === col);
  if (!key) throw new Error(`fakeDrizzle: no key for column ${col.name}`);
  return key;
}

function valueOf(ctx: Ctx, v: unknown): unknown {
  if (!isColumn(v)) return v;
  const row = ctx.get(v.table);
  if (!row) throw new Error(`fakeDrizzle: column ${v.name} is not in this query`);
  return row[keyOf(v)];
}

function pred(fn: Pred): FakePred {
  return { [PRED]: fn };
}

function test(p: unknown, ctx: Ctx): boolean {
  if (p === undefined) return true;
  const fn = (p as FakePred)?.[PRED];
  if (!fn) throw new Error('fakeDrizzle: unsupported condition (use the mocked operators)');
  return fn(ctx);
}

function same(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

function compare(
  ctx: Ctx,
  a: unknown,
  b: unknown,
  fn: (x: number | string, y: number | string) => boolean,
): boolean {
  const x = valueOf(ctx, a);
  const y = valueOf(ctx, b);
  if (x == null || y == null) return false;
  return fn(x as number | string, y as number | string);
}

export const fakeOperators = {
  eq: (a: unknown, b: unknown) => pred((c) => same(valueOf(c, a), valueOf(c, b))),
  ne: (a: unknown, b: unknown) => pred((c) => !same(valueOf(c, a), valueOf(c, b))),
  isNull: (a: unknown) => pred((c) => valueOf(c, a) == null),
  isNotNull: (a: unknown) => pred((c) => valueOf(c, a) != null),
  inArray: (a: unknown, list: unknown[]) => pred((c) => list.some((v) => same(valueOf(c, a), v))),
  notInArray: (a: unknown, list: unknown[]) =>
    pred((c) => !list.some((v) => same(valueOf(c, a), v))),
  // SQL comparison: a null on either side is never true.
  lt: (a: unknown, b: unknown) => pred((c) => compare(c, a, b, (x, y) => x < y)),
  lte: (a: unknown, b: unknown) => pred((c) => compare(c, a, b, (x, y) => x <= y)),
  gt: (a: unknown, b: unknown) => pred((c) => compare(c, a, b, (x, y) => x > y)),
  gte: (a: unknown, b: unknown) => pred((c) => compare(c, a, b, (x, y) => x >= y)),
  /** As in SQL: `%` is any text, `_` is any character, and a backslash takes the next one as it is. */
  like: (a: unknown, pattern: string) => {
    const source = pattern.replace(/\\?[\s\S]/g, (part) => {
      if (part === '%') return '[\\s\\S]*';
      if (part === '_') return '[\\s\\S]';
      return part.slice(-1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    });
    const matcher = new RegExp(`^${source}$`);
    return pred((c) => matcher.test(String(valueOf(c, a) ?? '')));
  },
  and: (...ps: unknown[]) => pred((c) => ps.every((p) => p === undefined || test(p, c))),
  or: (...ps: unknown[]) => pred((c) => ps.some((p) => p !== undefined && test(p, c))),
};

/** The text of an sql`` fragment, so `excluded.<column>` can be recognised. */
function sqlText(chunk: unknown): string {
  if (typeof chunk === 'string') return chunk;
  const c = chunk as { queryChunks?: unknown[]; value?: unknown };
  if (Array.isArray(c?.queryChunks)) return c.queryChunks.map(sqlText).join('');
  if (Array.isArray(c?.value)) return c.value.join('');
  if (typeof c?.value === 'string') return c.value;
  return '';
}

/**
 * Resolve the `set` of onConflictDoUpdate for one inserted row. A value of
 * sql`excluded.<column>` takes that column from the row being inserted.
 */
function resolveSet(table: Table, set: Row, values: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(set)) {
    const m = v && typeof v === 'object' ? /^excluded\.(\w+)$/.exec(sqlText(v)) : null;
    if (!m) {
      out[k] = v;
      continue;
    }
    const t = table as Record<string, unknown>;
    const key = Object.keys(t).find((n) => isColumn(t[n]) && (t[n] as Column).name === m[1]);
    if (!key) throw new Error(`fakeDrizzle: unknown excluded column ${m[1]}`);
    out[k] = values[key];
  }
  return out;
}

interface Cascade {
  child: Table;
  childKey: string;
  parent: Table;
  parentKey: string;
}

function project(ctx: Ctx, base: Table, fields?: Record<string, unknown>): Row {
  if (!fields) return { ...(ctx.get(base) as Row) };
  return Object.fromEntries(Object.entries(fields).map(([k, col]) => [k, valueOf(ctx, col)]));
}

function uniqueViolation(): Error {
  return Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
  });
}

/** A query result that can be awaited directly or refined with more calls. */
function thenable<T extends object>(run: () => unknown, extra: T): T & PromiseLike<unknown> {
  const promiseLike: PromiseLike<unknown> = {
    then: (onOk, onErr) => Promise.resolve().then(run).then(onOk, onErr),
  };
  return { ...extra, ...promiseLike };
}

export class FakeDb {
  private tables = new Map<Table, Row[]>();
  private uniques = new Map<Table, string[][]>();
  private cascades: Cascade[] = [];
  private defaults = new Map<Table, () => Row>();
  /** Each `.for(strength)` in order. It takes no lock. */
  readonly locks: { table: Table; strength: string }[] = [];

  configure(opts: {
    uniques?: [Table, string[][]][];
    cascades?: Cascade[];
    defaults?: [Table, () => Row][];
  }): void {
    this.uniques = new Map(opts.uniques ?? []);
    this.defaults = new Map(opts.defaults ?? []);
    this.cascades = opts.cascades ?? [];
  }

  reset(): void {
    this.tables = new Map();
    this.locks.length = 0;
  }

  rows(table: Table): Row[] {
    if (!this.tables.has(table)) this.tables.set(table, []);
    return this.tables.get(table)!;
  }

  seed(table: Table, row: Row): Row {
    const full = { ...row };
    if ('id' in (table as Row) && full.id === undefined) full.id = randomUUID();
    this.checkUnique(table, full);
    this.rows(table).push(full);
    return full;
  }

  private checkUnique(table: Table, row: Row, ignore?: Row): void {
    for (const keys of this.uniques.get(table) ?? []) {
      const clash = this.rows(table).some(
        (other) => other !== ignore && keys.every((k) => same(other[k], row[k])),
      );
      if (clash) throw uniqueViolation();
    }
  }

  private deleteRows(table: Table, doomed: Row[]): void {
    const list = this.rows(table);
    this.tables.set(
      table,
      list.filter((r) => !doomed.includes(r)),
    );
    for (const c of this.cascades.filter((x) => x.parent === table)) {
      const ids = doomed.map((r) => r[c.parentKey]);
      const children = this.rows(c.child).filter((r) => ids.includes(r[c.childKey]));
      if (children.length) this.deleteRows(c.child, children);
    }
  }

  private select(fields?: Record<string, unknown>) {
    return {
      from: (base: Table) => {
        const joins: { table: Table; on: unknown }[] = [];
        let where: unknown;
        let limit: number | undefined;
        const run = () => {
          let ctxs: Ctx[] = this.rows(base).map((r) => new Map([[base, r]]));
          for (const j of joins) {
            ctxs = ctxs.flatMap((ctx) =>
              this.rows(j.table)
                .map((r) => new Map([...ctx, [j.table, r]]))
                .filter((c) => test(j.on, c)),
            );
          }
          const out = ctxs.filter((c) => test(where, c)).map((c) => project(c, base, fields));
          return limit === undefined ? out : out.slice(0, limit);
        };
        const q: any = thenable(run, {
          innerJoin: (table: Table, on: unknown) => (joins.push({ table, on }), q),
          where: (p: unknown) => ((where = p), q),
          limit: (n: number) => ((limit = n), q),
          orderBy: () => q,
          for: (strength: string) => (this.locks.push({ table: base, strength }), q),
        });
        return q;
      },
    };
  }

  private insert(table: Table) {
    return {
      values: (input: Row | Row[]) => {
        const list = Array.isArray(input) ? input : [input];
        let conflict: { target: Column[]; set?: Row } | undefined;
        let returning: Record<string, unknown> | true | undefined;
        const run = () => {
          const written: Row[] = [];
          for (const values of list) {
            const keys = conflict?.target.map(keyOf);
            const existing = keys
              ? this.rows(table).find((r) => keys.every((k) => same(r[k], values[k])))
              : undefined;
            if (existing && conflict) {
              if (conflict.set) {
                const set = resolveSet(table, conflict.set, values);
                const next = { ...existing, ...set };
                this.checkUnique(table, next, existing);
                Object.assign(existing, set);
                written.push(existing);
              }
              continue;
            }
            written.push(this.seed(table, { ...this.defaults.get(table)?.(), ...values }));
          }
          if (!returning) return undefined;
          return written.map((r) =>
            project(new Map([[table, r]]), table, returning === true ? undefined : returning),
          );
        };
        const q: any = thenable(run, {
          onConflictDoUpdate: (o: { target: Column | Column[]; set: Row }) => {
            conflict = { target: [o.target].flat(), set: o.set };
            return q;
          },
          onConflictDoNothing: (o: { target: Column | Column[] }) => {
            if (!o?.target) throw new Error('fakeDrizzle: give onConflictDoNothing a target');
            conflict = { target: [o.target].flat() };
            return q;
          },
          returning: (f?: Record<string, unknown>) => ((returning = f ?? true), q),
        });
        return q;
      },
    };
  }

  private update(table: Table) {
    return {
      set: (values: Row) => {
        let where: unknown;
        let returning: Record<string, unknown> | true | undefined;
        const run = () => {
          const hit = this.rows(table).filter((r) => test(where, new Map([[table, r]])));
          for (const r of hit) this.checkUnique(table, { ...r, ...values }, r);
          for (const r of hit) Object.assign(r, values);
          if (!returning) return undefined;
          return hit.map((r) =>
            project(new Map([[table, r]]), table, returning === true ? undefined : returning),
          );
        };
        const q: any = thenable(run, {
          where: (p: unknown) => ((where = p), q),
          returning: (f?: Record<string, unknown>) => ((returning = f ?? true), q),
        });
        return q;
      },
    };
  }

  private delete(table: Table) {
    let where: unknown;
    let returning: Record<string, unknown> | true | undefined;
    const run = () => {
      const hit = this.rows(table).filter((r) => test(where, new Map([[table, r]])));
      this.deleteRows(table, hit);
      if (!returning) return undefined;
      return hit.map((r) =>
        project(new Map([[table, r]]), table, returning === true ? undefined : returning),
      );
    };
    const q: any = thenable(run, {
      where: (p: unknown) => ((where = p), q),
      returning: (f?: Record<string, unknown>) => ((returning = f ?? true), q),
    });
    return q;
  }

  readonly db = {
    select: (fields?: Record<string, unknown>) => this.select(fields),
    insert: (table: Table) => this.insert(table),
    update: (table: Table) => this.update(table),
    delete: (table: Table) => this.delete(table),
    /** Only a setting of the transaction, which the fake ignores. */
    execute: async (query: unknown) => {
      if (!sqlText(query).startsWith('SET LOCAL ')) {
        throw new Error('fakeDrizzle: execute supports SET LOCAL only');
      }
    },
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(this.db),
  };
}

export const fakeDb = new FakeDb();
