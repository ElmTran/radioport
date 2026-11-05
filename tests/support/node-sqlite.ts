/**
 * 测试用的 SqlDriver：Node 24 自带的 node:sqlite，内存数据库。
 */
import { DatabaseSync } from 'node:sqlite';

import type { SqlDriver, SqlValue } from '@/core/data/library';

export function memoryDriver(): SqlDriver {
  const db = new DatabaseSync(':memory:');
  let depth = 0;
  return {
    exec: (sql) => db.exec(sql),
    run: (sql, params: SqlValue[] = []) => {
      const r = db.prepare(sql).run(...params);
      return { changes: Number(r.changes) };
    },
    all: <T>(sql: string, params: SqlValue[] = []) => db.prepare(sql).all(...params) as T[],
    get: <T>(sql: string, params: SqlValue[] = []) => db.prepare(sql).get(...params) as T | undefined,
    transaction: (fn) => {
      // 支持嵌套：内层用 savepoint
      const name = `sp${depth}`;
      db.exec(depth === 0 ? 'BEGIN' : `SAVEPOINT ${name}`);
      depth++;
      try {
        fn();
        depth--;
        db.exec(depth === 0 ? 'COMMIT' : `RELEASE ${name}`);
      } catch (e) {
        depth--;
        db.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}`);
        throw e;
      }
    },
  };
}
