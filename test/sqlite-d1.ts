/** A local stand-in for D1 built on node:sqlite, same subset of the API the app uses. */
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { Db, Stmt, Value } from '@/lib/server/db';

class LocalStmt implements Stmt {
  constructor(private db: DatabaseSync, private q: string, private values: Value[] = []) {}
  bind(...values: Value[]) {
    return new LocalStmt(this.db, this.q, values);
  }
  private s(): StatementSync {
    return this.db.prepare(this.q);
  }
  async all<T>() {
    return { results: this.s().all(...this.values) as T[] };
  }
  async first<T>() {
    return (this.s().get(...this.values) as T) ?? null;
  }
  async run() {
    return { meta: { changes: Number(this.s().run(...this.values).changes) } };
  }
  runSync() {
    return this.s().run(...this.values);
  }
}

export function localD1(): Db & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  const dir = path.resolve(import.meta.dirname, '../migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) raw.exec(readFileSync(path.join(dir, f), 'utf8'));
  return {
    raw,
    prepare: (q: string) => new LocalStmt(raw, q),
    async batch(stmts: Stmt[]) {
      raw.exec('BEGIN');
      try {
        const out = stmts.map((s) => (s as LocalStmt).runSync());
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
