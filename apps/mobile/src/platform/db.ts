import * as SQLite from 'expo-sqlite';
import type { OpStore } from '@hextrop/core';

// One local database for everything the phone must never lose: ops (the room's data), per-room metadata, and the
// "current room" pointer. SQLite is durable across crashes and works with no network at all.

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export function db(): Promise<SQLite.SQLiteDatabase> {
  dbPromise ??= (async () => {
    const d = await SQLite.openDatabaseAsync('hextrop.db');
    await d.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS app(k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ops(rid TEXT NOT NULL, id INTEGER PRIMARY KEY AUTOINCREMENT, raw BLOB NOT NULL);
      CREATE INDEX IF NOT EXISTS ops_rid ON ops(rid);
      CREATE TABLE IF NOT EXISTS meta(rid TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY(rid, k));
    `);
    return d;
  })();
  return dbPromise;
}

export async function getApp(k: string): Promise<string | null> {
  const d = await db();
  const row = await d.getFirstAsync<{ v: string }>('SELECT v FROM app WHERE k = ?', [k]);
  return row?.v ?? null;
}

export async function setApp(k: string, v: string | null): Promise<void> {
  const d = await db();
  if (v === null) await d.runAsync('DELETE FROM app WHERE k = ?', [k]);
  else await d.runAsync('INSERT INTO app(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', [k, v]);
}

export class SqliteOpStore implements OpStore {
  constructor(private readonly rid: string) {}

  async loadOps(): Promise<Uint8Array[]> {
    const d = await db();
    const rows = await d.getAllAsync<{ raw: Uint8Array }>('SELECT raw FROM ops WHERE rid = ? ORDER BY id', [this.rid]);
    return rows.map((r) => r.raw);
  }

  async putOp(raw: Uint8Array): Promise<void> {
    const d = await db();
    await d.runAsync('INSERT INTO ops(rid, raw) VALUES(?, ?)', [this.rid, raw]);
  }

  async getMeta(k: string): Promise<string | null> {
    const d = await db();
    const row = await d.getFirstAsync<{ v: string }>('SELECT v FROM meta WHERE rid = ? AND k = ?', [this.rid, k]);
    return row?.v ?? null;
  }

  async setMeta(k: string, v: string): Promise<void> {
    const d = await db();
    await d.runAsync('INSERT INTO meta(rid, k, v) VALUES(?, ?, ?) ON CONFLICT(rid, k) DO UPDATE SET v = excluded.v', [this.rid, k, v]);
  }
}
