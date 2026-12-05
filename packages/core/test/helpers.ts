import { latLngToCell } from 'h3-js';
import { Op, Replica, Room, Unsigned, alertPayload, coverPayload, createRoom, deriveKeys, hexToCell, manualPayload, resolvePayload, signOp, OP_ALERT, OP_COVER, OP_MANUAL, OP_RESOLVE, AlertKind, ManualMode, CellId } from '../src';

export const fixedRng = (seed: number) => (n: number) => {
  const out = new Uint8Array(n);
  let x = seed >>> 0;
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
};

export const testRoom = (): Room => createRoom({ name: 'Test Kampinos', originLat: 52.3, originLng: 20.56 }, fixedRng(1));
export const keysOf = (r: Room) => deriveKeys(r);

export const A1 = Uint8Array.from([1, 1, 1, 1, 1, 1, 1, 1]);
export const A2 = Uint8Array.from([2, 2, 2, 2, 2, 2, 2, 2]);
export const A3 = Uint8Array.from([3, 3, 3, 3, 3, 3, 3, 3]);

export const leaf = (lat: number, lng: number): CellId => hexToCell(latLngToCell(lat, lng, 12));
export const disp = (lat: number, lng: number): CellId => hexToCell(latLngToCell(lat, lng, 11));

/** Deterministic walk of leaf cells starting near the origin. */
export function walk(n: number, lat0 = 52.3, lng0 = 20.56, step = 0.00012): CellId[] {
  const out: CellId[] = [];
  for (let i = 0; i < n; i++) out.push(leaf(lat0 + i * step * 0.7, lng0 + i * step));
  return [...new Set(out)];
}

export class OpFactory {
  private seq = new Map<string, number>();
  private lc = 0;
  constructor(readonly room: Room) {}
  private mk(author: Uint8Array, type: number, payload: Uint8Array, lc?: number): Op {
    const k = author.join();
    const seq = (this.seq.get(k) ?? 0) + 1;
    this.seq.set(k, seq);
    const u: Unsigned = { author, seq, lc: lc ?? ++this.lc, type, payload };
    return signOp(deriveKeys(this.room), this.room.rid, u);
  }
  cover(author: Uint8Array, cells: CellId[], lc?: number) {
    return this.mk(author, OP_COVER, coverPayload(cells), lc);
  }
  alert(author: Uint8Array, kind: AlertKind, note = '', lc?: number) {
    return this.mk(author, OP_ALERT, alertPayload({ kind, pos: { lat: 52.3, lng: 20.56 }, t: 1_700_000_000, note }), lc);
  }
  resolve(author: Uint8Array, target: Op, lc?: number) {
    return this.mk(author, OP_RESOLVE, resolvePayload(target.author, target.seq), lc);
  }
  manual(author: Uint8Array, cell: CellId, mode: ManualMode, lc?: number) {
    return this.mk(author, OP_MANUAL, manualPayload(cell, mode), lc);
  }
  unknown(author: Uint8Array, type = 99) {
    return this.mk(author, type, Uint8Array.from([1, 2, 3]));
  }
}

export const replicaOf = (room: Room) => new Replica(room, deriveKeys(room));
