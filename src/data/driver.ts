/**
 * App 端的 SqlDriver：expo-sqlite 的同步 API。
 * 歌单操作量小，同步调用足够快；大量写入（比如导入上千首）在事务里做。
 */
import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import { Library, migrate, type SqlDriver, type SqlValue } from '@/core/data/library';

let lib: Library | null = null;

export function getLibrary(): Library {
  if (!lib) {
    const driver = expoDriver(openDatabaseSync('radioport.db'));
    migrate(driver);
    lib = new Library(driver);
  }
  return lib;
}

function expoDriver(db: SQLiteDatabase): SqlDriver {
  let depth = 0;
  return {
    exec: (sql) => db.execSync(sql),
    run: (sql, params: SqlValue[] = []) => ({ changes: db.runSync(sql, params).changes }),
    all: <T>(sql: string, params: SqlValue[] = []) => db.getAllSync<T>(sql, params),
    get: <T>(sql: string, params: SqlValue[] = []) => db.getFirstSync<T>(sql, params) ?? undefined,
    transaction: (fn) => {
      // 和测试驱动一样支持嵌套：外层 withTransactionSync，内层 savepoint
      if (depth === 0) {
        depth++;
        try {
          db.withTransactionSync(fn);
        } finally {
          depth--;
        }
        return;
      }
      const name = `sp${depth}`;
      db.execSync(`SAVEPOINT ${name}`);
      depth++;
      try {
        fn();
        depth--;
        db.execSync(`RELEASE ${name}`);
      } catch (e) {
        depth--;
        db.execSync(`ROLLBACK TO ${name}`);
        throw e;
      }
    },
  };
}
