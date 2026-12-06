import { describe, expect, it, vi } from 'vitest';
import { MemoryStore, RoomSession, TrackRecorder, cellToHex, distanceM, loadStoredOps } from '../src';
import { disp, fixedRng, testRoom } from './helpers';

const walkFixes = (n: number, stepM = 14) =>
  Array.from({ length: n }, (_, i) => ({ lat: 52.3, lng: 20.56 + (i * stepM) / (111320 * Math.cos((52.3 * Math.PI) / 180)), acc: 6, t: 1000 + i * 10_000 }));

describe('TrackRecorder', () => {
  it('interpolates between 10 s samples so a walked line has no gaps', () => {
    const rec = new TrackRecorder();
    const withInterp = new Set<bigint>();
    for (const f of walkFixes(30)) rec.ingest(f).forEach((c) => withInterp.add(c));
    const rec2 = new TrackRecorder({ ...(rec as any).opt, maxGapMs: 0 }); // no interpolation: sample points only
    const sampleOnly = new Set<bigint>();
    for (const f of walkFixes(30)) rec2.ingest(f).forEach((c) => sampleOnly.add(c));
    expect(withInterp.size).toBeGreaterThan(sampleOnly.size);
  });
  it('does not bridge a time gap or a teleport', () => {
    const rec = new TrackRecorder();
    rec.ingest({ lat: 52.3, lng: 20.56, acc: 5, t: 0 });
    const far = rec.ingest({ lat: 52.31, lng: 20.56, acc: 5, t: 10_000 }); // 1.1 km in 10 s
    expect(far.length).toBeLessThan(10);
    const late = rec.ingest({ lat: 52.3101, lng: 20.56, acc: 5, t: 400_000 });
    expect(late.length).toBeLessThan(10);
  });
  it('ignores poor accuracy and invalid coordinates', () => {
    const rec = new TrackRecorder();
    expect(rec.ingest({ lat: 52.3, lng: 20.56, acc: 80, t: 0 })).toEqual([]);
    expect(rec.ingest({ lat: NaN, lng: 20.56, acc: 5, t: 0 })).toEqual([]);
  });
  it('distance helper is sane', () => {
    expect(distanceM(52.3, 20.56, 52.3, 20.56 + 0.001)).toBeGreaterThan(60);
  });
});

describe('RoomSession persistence', () => {
  it('reopening from the store restores state and continues seq without reuse', async () => {
    const room = testRoom();
    const store = new MemoryStore();
    const s1 = await RoomSession.open(room, { store, nickname: 'a', rng: fixedRng(5), coverFlushMs: 0 });
    for (const f of walkFixes(12)) await s1.recordFix(f);
    await s1.flushCoverage();
    await s1.reportAlert(2, 'x', null);
    const before = s1.replica.canonical();
    const maxSeq = Math.max(...[...s1.replica.ops.values()].map((o) => o.seq));

    const s2 = await RoomSession.open(room, { store, nickname: 'a', rng: fixedRng(6) });
    expect(s2.authorHex).toBe(s1.authorHex); // identity is persisted
    expect(s2.replica.canonical()).toEqual(before);
    await s2.reportAlert(1, 'y', null);
    expect(Math.max(...[...s2.replica.ops.values()].map((o) => o.seq))).toBe(maxSeq + 1);
  });
  it('only new cells become ops; local cover is visible immediately', async () => {
    const room = testRoom();
    const s = await RoomSession.open(room, { store: new MemoryStore(), nickname: 'a', rng: fixedRng(5), coverFlushMs: 0 });
    for (const f of walkFixes(10)) await s.recordFix(f);
    await s.flushCoverage();
    const ops1 = s.replica.ops.size;
    const cells = s.replica.cover.size;
    expect(cells).toBeGreaterThan(5);
    for (const f of walkFixes(10)) await s.recordFix({ ...f, t: f.t + 1e6 }); // same route again
    await s.flushCoverage();
    expect(s.replica.cover.size).toBe(cells);
    expect(s.replica.ops.size).toBe(ops1); // nothing new to say, nothing sent
    void cellToHex;
  });
});

describe('RoomSession actions', () => {
  it('serializes local ops, resolves alerts, applies manual flags, and persists presence counters', async () => {
    const room = testRoom();
    const store = new MemoryStore();
    const session = await RoomSession.open(room, {
      store,
      nickname: 'Ratowniczka bardzo długo',
      rng: fixedRng(5),
      now: () => 1_700_000_123_456,
    });
    const changed = vi.fn();
    const unsubscribe = session.subscribe(changed);

    const ids = await Promise.all([
      session.reportAlert(3, 'SOS', null),
      session.reportAlert(2, 'Osoba', { lat: 52.3, lng: 20.56 }),
    ]);
    expect(ids.map((id) => Number(id.split(':')[1])).sort()).toEqual([1, 2]);
    expect(session.replica.alerts).toHaveLength(2);
    expect(session.replica.alerts[0].t).toBe(1_700_000_123);

    await session.resolveAlert(ids[0]);
    expect(session.replica.alerts).toHaveLength(1);

    const cell = cellToHex(disp(52.3, 20.56));
    await session.setManual(cell, 3);
    expect(session.replica.cellView(cell)).toMatchObject({ flag: 'blocked' });

    const fix = { lat: 52.3, lng: 20.56, acc: 7, t: 1_700_000_123_456 };
    await session.publishPresence(fix);
    expect(await store.getMeta('pn')).toBe('1');
    expect(session.replica.presence.get(session.authorHex)).toMatchObject({ pn: 1, nick: 'Ratowniczka bard' });
    expect(session.status.peers).toBe(0);
    expect(changed).toHaveBeenCalled();
    const callsBeforeUnsubscribe = changed.mock.calls.length;

    unsubscribe();
    await session.publishPresence(fix);
    expect(await store.getMeta('pn')).toBe('2');
    expect(changed).toHaveBeenCalledTimes(callsBeforeUnsubscribe);
    expect((await loadStoredOps(store)).map((op) => op.seq).sort()).toEqual([1, 2, 3, 4]);
  });

  it('stop flushes buffered coverage before shutting down', async () => {
    const session = await RoomSession.open(testRoom(), {
      store: new MemoryStore(),
      nickname: 'a',
      rng: fixedRng(8),
      coverFlushMs: 60_000,
      now: () => 1000,
    });
    await session.recordFix({ lat: 52.3, lng: 20.56, acc: 5, t: 1000 });
    expect(session.ownTrail).toHaveLength(1);
    expect(session.lastKnownFix?.lat).toBe(52.3);
    expect(session.replica.cover.size).toBe(0);

    await session.stop();
    expect(session.replica.cover.size).toBeGreaterThan(0);
    expect(session.replica.ops.size).toBe(1);
  });
});
