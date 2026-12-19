/**
 * Data access over Cloudflare D1. The types below are the subset of the D1 API the app uses,
 * so tests can plug in a local SQLite with the same shape (see test/sqlite-d1.ts).
 */

export type Value = string | number | null;

export interface Stmt {
  bind(...values: Value[]): Stmt;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
}

export interface Db {
  prepare(query: string): Stmt;
  /** Runs statements as one transaction: if one fails, none is applied. */
  batch(statements: Stmt[]): Promise<unknown[]>;
}

type Env = Record<string, unknown> & { DB?: Db };
const g = globalThis as unknown as { __env?: Env };

/**
 * Outside a request (cron handler, tests) there is no Next.js context: pass the bindings here.
 * Tests use it to plug in a local SQLite with the D1 shape.
 */
export function setEnv(env: Env | undefined) {
  g.__env = env;
}
export const setTestDb = (db: Db | undefined) => setEnv(db ? { DB: db } : undefined);

async function cfEnv(): Promise<Env> {
  if (g.__env) return g.__env;
  const { getCloudflareContext } = await import('@opennextjs/cloudflare');
  return (await getCloudflareContext({ async: true })).env as unknown as Env;
}

export async function getDb(): Promise<Db> {
  const db = (await cfEnv()).DB;
  if (!db) throw new Error('D1 binding "DB" is missing (see wrangler.jsonc)');
  return db;
}

/** Reads a Cloudflare variable or secret (process.env wins, for local development). */
export async function envVar(name: string): Promise<string | undefined> {
  if (process.env[name]) return process.env[name];
  try {
    const v = (await cfEnv())[name];
    return typeof v === 'string' && v !== '' ? v : undefined;
  } catch {
    return undefined;
  }
}

/** Any binding (R2 bucket, email sender) by name. */
export async function binding<T>(name: string): Promise<T | null> {
  try {
    return ((await cfEnv())[name] as T) ?? null;
  } catch {
    return null;
  }
}

const clean = (v: unknown[]): Value[] =>
  v.map((x) => (x === undefined ? null : typeof x === 'boolean' ? (x ? 1 : 0) : (x as Value)));

export const stmt = (db: Db, q: string, ...v: unknown[]) => db.prepare(q).bind(...clean(v));

export async function all<T>(q: string, ...v: unknown[]): Promise<T[]> {
  return (await stmt(await getDb(), q, ...v).all<T>()).results;
}

export async function first<T>(q: string, ...v: unknown[]): Promise<T | null> {
  return stmt(await getDb(), q, ...v).first<T>();
}

export async function run(q: string, ...v: unknown[]) {
  return (await stmt(await getDb(), q, ...v).run()).meta.changes;
}

/** Atomic batch. Each entry is [sql, ...params]. */
export async function batch(entries: [string, ...unknown[]][]) {
  const db = await getDb();
  return db.batch(entries.map(([q, ...v]) => stmt(db, q, ...v)));
}

/** True when the anti-clash trigger rejected a write: someone else took that time. */
export function isClash(e: unknown) {
  const msg = e instanceof Error ? `${e.message} ${(e.cause as Error | undefined)?.message ?? ''}` : String(e);
  return msg.includes('CLASH');
}

export const uuid = () => crypto.randomUUID();

/** Comma list of ? for IN (...) clauses. */
export const qs = (n: number) => Array.from({ length: n }, () => '?').join(',');

/** Parses JSON text columns in place. */
export function parseJson<T>(row: T, ...cols: (keyof T)[]): T {
  for (const c of cols) {
    const v = row[c] as unknown;
    if (typeof v === 'string') (row as Record<keyof T, unknown>)[c] = v ? JSON.parse(v) : null;
  }
  return row;
}

export const bool = (v: unknown) => v === 1 || v === true || v === '1';
