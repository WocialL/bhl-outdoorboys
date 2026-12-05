import { describe, expect, it } from 'vitest';
import { MemoryStore, RoomSession, TrackRecorder, cellToHex, distanceM } from '../src';
import { fixedRng, testRoom } from './helpers';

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
