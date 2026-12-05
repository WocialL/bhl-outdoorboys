import { DecodeError, Reader, Writer, cmpBytes, concat, fromUtf8, toHex, utf8 } from './bytes';
import { hmac256 } from './crypto';
import { CellId, DISPLAY_RES, LEAF_RES, isValidCell } from './h3bits';
import { RoomKeys, fromE7, toE7 } from './room';

export const OP_COVER = 1;
export const OP_ALERT = 2;
export const OP_RESOLVE = 3;
export const OP_MANUAL = 4;

export const MAX_PAYLOAD = 16384;
export const MAX_COVER_CELLS = 1000;
export const MAX_NOTE_BYTES = 140;
export const TAG_LEN = 8;

export type AlertKind = 1 | 2 | 3; // trace, person, sos
export type ManualMode = 0 | 1 | 2 | 3; // clear, confirmed, recheck, blocked

export interface Op {
  author: Uint8Array; // 8
  seq: number;
  lc: number;
  type: number;
  payload: Uint8Array;
  tag: Uint8Array; // 8
  raw: Uint8Array; // canonical encoding incl. tag
}

export type Unsigned = Pick<Op, 'author' | 'seq' | 'lc' | 'type' | 'payload'>;

export type ParsedOp =
  | { type: typeof OP_COVER; cells: CellId[] }
  | { type: typeof OP_ALERT; kind: AlertKind; pos: { lat: number; lng: number } | null; t: number; note: string }
  | { type: typeof OP_RESOLVE; author: Uint8Array; seq: number }
  | { type: typeof OP_MANUAL; cell: CellId; mode: ManualMode };

export const opKey = (author: Uint8Array, seq: number): string => toHex(author) + ':' + seq;
export const idOf = (op: Pick<Op, 'author' | 'seq'>): string => opKey(op.author, op.seq);

/** Priority class: lower is more urgent. */
export function opClass(type: number): 0 | 1 | 2 {
  if (type === OP_ALERT || type === OP_RESOLVE) return 0;
  if (type === OP_COVER) return 2;
  return 1;
}

function body(u: Unsigned): Uint8Array {
  return new Writer().bytes(u.author).uvarint(u.seq).uvarint(u.lc).u8(u.type).uvarint(u.payload.length).bytes(u.payload).done();
}

const tagOf = (keys: RoomKeys, rid: Uint8Array, b: Uint8Array): Uint8Array => hmac256(keys.macKey, concat(rid, b)).subarray(0, TAG_LEN);

export function signOp(keys: RoomKeys, rid: Uint8Array, u: Unsigned): Op {
  if (u.author.length !== 8 || u.seq < 1 || u.payload.length > MAX_PAYLOAD) throw new RangeError('invalid op');
  const b = body(u);
  const tag = tagOf(keys, rid, b).slice();
  return { ...u, tag, raw: concat(b, tag) };
}

export function verifyOp(keys: RoomKeys, rid: Uint8Array, op: Op): boolean {
  const expect = tagOf(keys, rid, op.raw.subarray(0, op.raw.length - TAG_LEN));
  return cmpBytes(expect, op.tag) === 0;
}

export function readOp(r: Reader): Op {
  const start = r.pos;
  const author = r.bytes(8).slice();
  const seq = r.uvarint();
  const lc = r.uvarint();
  const type = r.u8();
  const plen = r.uvarint();
  if (seq < 1) throw new DecodeError('seq must be >= 1');
  if (plen > MAX_PAYLOAD) throw new DecodeError('payload too large');
  const payload = r.bytes(plen).slice();
  const tag = r.bytes(TAG_LEN).slice();
  return { author, seq, lc, type, payload, tag, raw: r.b.slice(start, r.pos) };
}

export const decodeOp = (b: Uint8Array): Op => {
  const r = new Reader(b);
  const op = readOp(r);
  if (r.left) throw new DecodeError('trailing bytes after op');
  return op;
};

// ---- payload builders -----------------------------------------------------

export function coverPayload(cells: Iterable<CellId>): Uint8Array {
  const sorted = [...new Set(cells)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (sorted.length < 1 || sorted.length > MAX_COVER_CELLS) throw new RangeError('cover cell count out of range');
  const w = new Writer().uvarint(sorted.length);
  let prev = 0n;
  sorted.forEach((c, i) => {
    if (!isValidCell(c, LEAF_RES)) throw new RangeError('invalid res-12 cell');
    w.uvarint(i === 0 ? c : c - prev);
    prev = c;
  });
  return w.done();
}

export function alertPayload(a: { kind: AlertKind; pos: { lat: number; lng: number } | null; t: number; note: string }): Uint8Array {
  const note = utf8(a.note);
  if (note.length > MAX_NOTE_BYTES) throw new RangeError('note too long');
  const w = new Writer().u8(a.kind).u8(a.pos ? 1 : 0);
  if (a.pos) w.i32(toE7(a.pos.lat)).i32(toE7(a.pos.lng));
  return w.uvarint(a.t).bytes(note).done();
}

export const resolvePayload = (author: Uint8Array, seq: number): Uint8Array => new Writer().bytes(author).uvarint(seq).done();

export const manualPayload = (cell: CellId, mode: ManualMode): Uint8Array => new Writer().u64(cell).u8(mode).done();

// ---- payload parsing (null = unknown type or malformed; never throws) ------

export function parseOp(op: Pick<Op, 'type' | 'payload'>): ParsedOp | null {
  try {
    const r = new Reader(op.payload);
    switch (op.type) {
      case OP_COVER: {
        const n = r.uvarint();
        if (n < 1 || n > MAX_COVER_CELLS) return null;
        const cells: CellId[] = [];
        let prev = 0n;
        for (let i = 0; i < n; i++) {
          const d = r.uvarintBig();
          if (i > 0 && d === 0n) return null;
          prev = i === 0 ? d : prev + d;
          if (!isValidCell(prev, LEAF_RES)) return null;
          cells.push(prev);
        }
        return { type: OP_COVER, cells };
      }
      case OP_ALERT: {
        const kind = r.u8();
        const flags = r.u8();
        if (kind < 1 || kind > 3) return null;
        let pos: { lat: number; lng: number } | null = null;
        if (flags & 1) {
          const lat = fromE7(r.i32());
          const lng = fromE7(r.i32());
          if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
          pos = { lat, lng };
        }
        const t = r.uvarint();
        const noteBytes = r.rest();
        if (noteBytes.length > MAX_NOTE_BYTES) return null;
        return { type: OP_ALERT, kind: kind as AlertKind, pos, t, note: fromUtf8(noteBytes) };
      }
      case OP_RESOLVE: {
        const author = r.bytes(8).slice();
        return { type: OP_RESOLVE, author, seq: r.uvarint() };
      }
      case OP_MANUAL: {
        const cell = r.u64();
        const mode = r.u8();
        if (!isValidCell(cell, DISPLAY_RES) || mode > 3) return null;
        return { type: OP_MANUAL, cell, mode: mode as ManualMode };
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}
