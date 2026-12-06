import { describe, expect, it } from 'vitest';
import { MemoryStore, loadStoredOps } from '../src';
import { A1, OpFactory, testRoom, walk } from './helpers';

describe('MemoryStore', () => {
  it('keeps metadata and returns copies of stored operation bytes', async () => {
    const store = new MemoryStore();
    expect(await store.getMeta('author')).toBeNull();
    await store.setMeta('author', '010203');
    expect(await store.getMeta('author')).toBe('010203');

    const raw = Uint8Array.from([1, 2, 3]);
    await store.putOp(raw);
    raw[0] = 9;
    const loaded = await store.loadOps();
    expect(loaded).toEqual([Uint8Array.from([1, 2, 3])]);
    loaded[0][1] = 8;
    expect(await store.loadOps()).toEqual([Uint8Array.from([1, 2, 3])]);
  });
});

describe('loadStoredOps', () => {
  it('decodes valid records and skips corrupt records without aborting restore', async () => {
    const op = new OpFactory(testRoom()).cover(A1, walk(2));
    const store = new MemoryStore();
    await store.putOp(Uint8Array.from([1, 2]));
    await store.putOp(op.raw);
    await store.putOp(Uint8Array.from([0xff]));

    await expect(loadStoredOps(store)).resolves.toEqual([op]);
  });
});
