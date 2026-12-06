import { describe, expect, it, vi } from 'vitest';
import * as SQLite from 'expo-sqlite';
import { database } from '../../test-mocks/expo-sqlite';
import { SqliteOpStore, db, getApp, setApp } from './db';

describe('mobile SQLite persistence', () => {
  it('initializes one database, persists app state, ops, and room metadata', async () => {
    const open = vi.spyOn(SQLite, 'openDatabaseAsync');
    const exec = vi.spyOn(database, 'execAsync');
    const getFirst = vi.spyOn(database, 'getFirstAsync');
    const run = vi.spyOn(database, 'runAsync');
    const getAll = vi.spyOn(database, 'getAllAsync');

    const first = db();
    const second = db();
    expect(first).toBe(second);
    await expect(first).resolves.toBe(database);
    expect(open).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith('hextrop.db');
    expect(exec).toHaveBeenCalledOnce();
    expect(exec.mock.calls[0][0]).toContain('CREATE TABLE IF NOT EXISTS ops');

    getFirst.mockResolvedValueOnce({ v: 'saved-room' });
    await expect(getApp('current')).resolves.toBe('saved-room');
    expect(getFirst).toHaveBeenCalledWith('SELECT v FROM app WHERE k = ?', ['current']);
    getFirst.mockResolvedValueOnce(null);
    await expect(getApp('missing')).resolves.toBeNull();

    await setApp('current', '{"room":1}');
    expect(run).toHaveBeenCalledWith('INSERT INTO app(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', ['current', '{"room":1}']);
    await setApp('current', null);
    expect(run).toHaveBeenCalledWith('DELETE FROM app WHERE k = ?', ['current']);

    const store = new SqliteOpStore('room-id');
    const raw = Uint8Array.from([1, 2, 3]);
    await store.putOp(raw);
    expect(run).toHaveBeenCalledWith('INSERT INTO ops(rid, raw) VALUES(?, ?)', ['room-id', raw]);
    getAll.mockResolvedValueOnce([{ raw }]);
    await expect(store.loadOps()).resolves.toEqual([raw]);
    expect(getAll).toHaveBeenCalledWith('SELECT raw FROM ops WHERE rid = ? ORDER BY id', ['room-id']);

    getFirst.mockResolvedValueOnce({ v: 'meta-value' });
    await expect(store.getMeta('author')).resolves.toBe('meta-value');
    getFirst.mockResolvedValueOnce(null);
    await expect(store.getMeta('missing')).resolves.toBeNull();
    await store.setMeta('pn', '3');
    expect(run).toHaveBeenCalledWith('INSERT INTO meta(rid, k, v) VALUES(?, ?, ?) ON CONFLICT(rid, k) DO UPDATE SET v = excluded.v', ['room-id', 'pn', '3']);
  });
});
