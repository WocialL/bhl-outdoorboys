import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Op, Replica, CanonicalState, ManualMode, toHex, CellId, K_OPS, encodeFrame, decodeFrame } from '../src';
import { A1, A2, A3, OpFactory, replicaOf, testRoom, walk, disp } from './helpers';

// Small deterministic PRNG so every failing seed is reproducible.
function prng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 0x100000000;
  };
}

const room = testRoom();
const POOL: CellId[] = walk(60);
const MANUAL_CELLS = [disp(52.3, 20.56), disp(52.3005, 20.5612), disp(52.301, 20.562)];

/** Build a random but valid causal-ish op set from three authors. */
function scenario(seed: number, size: number): Op[] {
  const rnd = prng(seed);
  const f = new OpFactory(room);
  const authors = [A1, A2, A3];
  const ops: Op[] = [];
  const alerts: Op[] = [];
  for (let i = 0; i < size; i++) {
    const a = authors[Math.floor(rnd() * 3)];
    const r = rnd();
    if (r < 0.45) {
      const n = 1 + Math.floor(rnd() * 8);
      const cells = Array.from({ length: n }, () => POOL[Math.floor(rnd() * POOL.length)]);
      ops.push(f.cover(a, cells, Math.floor(rnd() * 5) + 1));
    } else if (r < 0.7) {
      // small lc range on purpose: forces lc ties so the author tiebreak is exercised
      ops.push(f.manual(a, MANUAL_CELLS[Math.floor(rnd() * 3)], Math.floor(rnd() * 4) as ManualMode, Math.floor(rnd() * 4) + 1));
    } else if (r < 0.85) {
      const al = f.alert(a, ((Math.floor(rnd() * 3) + 1) as 1 | 2 | 3), 'n' + i);
      alerts.push(al);
      ops.push(al);
    } else if (r < 0.93 && alerts.length) {
      ops.push(f.resolve(a, alerts[Math.floor(rnd() * alerts.length)]));
    } else {
      ops.push(f.unknown(a, 90 + Math.floor(rnd() * 20)));
    }
  }
  return ops;
}

function shuffle<T>(xs: T[], rnd: () => number): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const reference = (ops: Op[]): CanonicalState => {
  const r = replicaOf(room);
  r.addMany(ops);
  return r.canonical();
};

describe('convergence (property tests)', () => {
  it('any permutation, duplication and batching yields identical state', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1e9 }), fc.integer({ min: 1, max: 80 }), (seed, size) => {
        const ops = scenario(seed, size);
        const expected = reference(ops);
        const rnd = prng(seed ^ 0x9e3779b9);
        // duplicate some ops up to 3 times, then shuffle
        const noisy = shuffle(ops.flatMap((o) => Array(1 + Math.floor(rnd() * 3)).fill(o)), rnd);
        // deliver in random batch sizes, through the wire codec, as several separate frames
        const r = replicaOf(room);
        for (let i = 0; i < noisy.length; ) {
          const n = 1 + Math.floor(rnd() * 7);
          const frame = decodeFrame(encodeFrame({ kind: K_OPS, rid: room.rid, ops: noisy.slice(i, i + n) }))!;
          if (frame.kind === K_OPS) r.addMany(frame.ops);
          i += n;
        }
        expect(r.canonical()).toEqual(expected);
      }),
      { numRuns: 300 },
    );
  });

  it('every split of the op set across two replicas converges after a vector sync', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1e9 }), fc.integer({ min: 2, max: 60 }), (seed, size) => {
        const ops = scenario(seed, size);
        const rnd = prng(seed + 7);
        const a = replicaOf(room);
        const b = replicaOf(room);
        for (const o of ops) {
          const r = rnd();
          if (r < 0.4) a.add(o);
          else if (r < 0.8) b.add(o);
          else {
            a.add(o);
            b.add(o);
          }
        }
        // two sync rounds, each side sends only what the other lacks
        for (let round = 0; round < 2; round++) {
          const toB = a.opsBeyond(b.vector());
          const toA = b.opsBeyond(a.vector());
          b.addMany(toB);
          a.addMany(toA);
        }
        expect(a.canonical()).toEqual(b.canonical());
        expect(a.canonical()).toEqual(reference(ops));
        expect(a.ops.size).toBe(ops.length);
      }),
      { numRuns: 200 },
    );
  });

  it('presence is last-writer-wins by counter regardless of order', () => {
    const r1 = replicaOf(room);
    const r2 = replicaOf(room);
    const mk = (pn: number, lat: number) => ({ author: A1, pn, lat, lng: 20.5, acc: 5, t: 1, nick: 'A', tag: new Uint8Array(8), raw: new Uint8Array(0) });
    const ps = [mk(1, 52.1), mk(3, 52.3), mk(2, 52.2)];
    for (const p of ps) r1.addPresence(p, true);
    for (const p of [...ps].reverse()) r2.addPresence(p, true);
    expect(r1.presence.get(toHex(A1))!.lat).toBe(52.3);
    expect(r2.presence.get(toHex(A1))!.lat).toBe(52.3);
  });
});

describe('merge semantics', () => {
  it('coverage is a set union: the same cell sent twice does not double count', () => {
    const f = new OpFactory(room);
    const cells = walk(20);
    const r = replicaOf(room);
    r.add(f.cover(A1, cells));
    r.add(f.cover(A2, cells)); // a relay/second walker covering the same cells
    expect(r.cover.size).toBe(cells.length);
  });

  it('manual LWW uses (lc, author), not arrival order', () => {
    const f = new OpFactory(room);
    const cell = MANUAL_CELLS[0];
    const lo = f.manual(A1, cell, 1, 5);
    const hi = f.manual(A2, cell, 3, 9);
    for (const order of [[lo, hi], [hi, lo]]) {
      const r = replicaOf(room);
      r.addMany(order);
      const v = r.cellView(toHex8(cell));
      expect(v.flag).toBe('blocked');
    }
    // lc tie: author bytes decide (A2 > A1)
    const t1 = f.manual(A1, cell, 1, 20);
    const t2 = f.manual(A2, cell, 2, 20);
    const r = replicaOf(room);
    r.addMany([t2, t1]);
    expect(r.cellView(toHex8(cell)).flag).toBe('recheck');
  });

  it('resolve can arrive before its alert', () => {
    const f = new OpFactory(room);
    const al = f.alert(A1, 2);
    const res = f.resolve(A2, al);
    const r = replicaOf(room);
    r.add(res);
    r.add(al);
    expect(r.alerts).toHaveLength(0);
  });

  it('derived percent: 7 children = 100, recheck caps at 99, confirmed forces 100', () => {
    const f = new OpFactory(room);
    const c11 = MANUAL_CELLS[1];
    // all 7 children of c11
    const kids = childrenOf(c11);
    const r = replicaOf(room);
    r.add(f.cover(A1, kids.slice(0, 3)));
    expect(r.cellView(toHex8(c11)).pct).toBe(42);
    r.add(f.cover(A1, kids));
    expect(r.cellView(toHex8(c11)).pct).toBe(100);
    r.add(f.manual(A1, c11, 2));
    expect(r.cellView(toHex8(c11))).toMatchObject({ pct: 99, flag: 'recheck' });
    const r2 = replicaOf(room);
    r2.add(f.manual(A2, c11, 1));
    expect(r2.cellView(toHex8(c11))).toMatchObject({ pct: 100, flag: 'none' });
  });

  it('forged and unknown ops: bad tag is rejected, unknown type is kept but inert', () => {
    const f = new OpFactory(room);
    const r = replicaOf(room);
    const u = f.unknown(A1);
    expect(r.add(u)).toBe('new');
    expect(r.canonical()).toEqual(replicaOf(room).canonical());
    expect(r.vector().get(toHex(A1))).toBe(1);
    const forged = { ...f.cover(A1, walk(3)), tag: new Uint8Array(8) };
    forged.raw = Uint8Array.from(forged.raw);
    forged.raw.fill(0, forged.raw.length - 8);
    expect(r.add(forged)).toBe('invalid');
  });

  it('vector only advances over contiguous prefixes', () => {
    const f = new OpFactory(room);
    const o1 = f.cover(A1, walk(2));
    const o2 = f.cover(A1, walk(3));
    const o3 = f.cover(A1, walk(4));
    const r = replicaOf(room);
    r.add(o3);
    expect(r.vector().get(toHex(A1))).toBe(0);
    r.add(o1);
    expect(r.vector().get(toHex(A1))).toBe(1);
    r.add(o2);
    expect(r.vector().get(toHex(A1))).toBe(3);
  });

  it('equivocation (same id, different bytes) converges to the smaller encoding', () => {
    const f1 = new OpFactory(room);
    const f2 = new OpFactory(room);
    const x = f1.cover(A1, walk(5));
    const y = f2.cover(A1, walk(9));
    const r1 = replicaOf(room);
    const r2 = replicaOf(room);
    r1.addMany([x, y]);
    r2.addMany([y, x]);
    expect(r1.canonical()).toEqual(r2.canonical());
  });
});

import { latLngToCell, cellToChildren } from 'h3-js';
import { cellToHex, hexToCell } from '../src';
function toHex8(c: CellId) {
  return cellToHex(c);
}
function childrenOf(c11: CellId): CellId[] {
  return cellToChildren(cellToHex(c11), 12).map(hexToCell);
}
void latLngToCell;
