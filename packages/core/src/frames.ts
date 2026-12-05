import { DecodeError, Reader, Writer, concat, fromUtf8, toHex, utf8 } from './bytes';
import { hmac256 } from './crypto';
import { Op, TAG_LEN, readOp } from './ops';
import { RoomKeys, fromE7, toE7 } from './room';

export const PROTO_VER = 1;
export const K_HELLO = 1;
export const K_SYNC = 2;
export const K_OPS = 3;
export const K_VECTOR = 4;
export const K_ERROR = 5;
export const K_PRESENCE = 6;

export const MAX_VECTOR = 4096;
export const MAX_NICK_BYTES = 32;

export type Vector = Map<string, number>; // author hex -> contiguous upTo

export interface Presence {
  author: Uint8Array;
  pn: number;
  lat: number;
  lng: number;
  acc: number;
  t: number;
  nick: string;
  tag: Uint8Array;
  raw: Uint8Array;
}

export type Frame =
  | { kind: typeof K_HELLO; rid: Uint8Array; token: Uint8Array; vector: Vector }
  | { kind: typeof K_SYNC; rid: Uint8Array; vector: Vector; ops: Op[] }
  | { kind: typeof K_OPS; rid: Uint8Array; ops: Op[] }
  | { kind: typeof K_VECTOR; rid: Uint8Array; vector: Vector }
  | { kind: typeof K_ERROR; rid: Uint8Array; code: number; msg: string }
  | { kind: typeof K_PRESENCE; rid: Uint8Array; items: Presence[] };

function writeVector(w: Writer, v: Vector) {
  const keys = [...v.keys()].sort();
  w.uvarint(keys.length);
  for (const k of keys) {
    w.bytes(Uint8Array.from(k.match(/../g)!.map((h) => parseInt(h, 16)))).uvarint(v.get(k)!);
  }
}

function readVector(r: Reader): Vector {
  const n = r.uvarint();
  if (n > MAX_VECTOR) throw new DecodeError('vector too large');
  const v: Vector = new Map();
  for (let i = 0; i < n; i++) {
    const a = toHex(r.bytes(8));
    v.set(a, r.uvarint());
  }
  return v;
}

export function encodeFrame(f: Frame): Uint8Array {
  const w = new Writer().u8(PROTO_VER).u8(f.kind).bytes(f.rid);
  switch (f.kind) {
    case K_HELLO:
      w.bytes(f.token);
      writeVector(w, f.vector);
      break;
    case K_SYNC:
      writeVector(w, f.vector);
      w.uvarint(f.ops.length);
      for (const o of f.ops) w.bytes(o.raw);
      break;
    case K_OPS:
      w.uvarint(f.ops.length);
      for (const o of f.ops) w.bytes(o.raw);
      break;
    case K_VECTOR:
      writeVector(w, f.vector);
      break;
    case K_ERROR:
      w.u8(f.code).bytes(utf8(f.msg));
      break;
    case K_PRESENCE:
      w.uvarint(f.items.length);
      for (const p of f.items) w.bytes(p.raw);
      break;
  }
  return w.done();
}

export class UnsupportedVersion extends DecodeError {}

export function decodeFrame(b: Uint8Array): Frame | null {
  const r = new Reader(b);
  const ver = r.u8();
  if (ver !== PROTO_VER) throw new UnsupportedVersion('unsupported frame version ' + ver);
  const kind = r.u8();
  const rid = r.bytes(8).slice();
  const readOps = () => {
    const n = r.uvarint();
    if (n > 100000) throw new DecodeError('too many ops');
    const ops: Op[] = [];
    for (let i = 0; i < n; i++) ops.push(readOp(r));
    return ops;
  };
  switch (kind) {
    case K_HELLO:
      return { kind, rid, token: r.bytes(16).slice(), vector: readVector(r) };
    case K_SYNC: {
      const vector = readVector(r);
      return { kind, rid, vector, ops: readOps() };
    }
    case K_OPS:
      return { kind, rid, ops: readOps() };
    case K_VECTOR:
      return { kind, rid, vector: readVector(r) };
    case K_ERROR:
      return { kind, rid, code: r.u8(), msg: fromUtf8(r.rest()) };
    case K_PRESENCE: {
      const n = r.uvarint();
      if (n > 100000) throw new DecodeError('too many presence records');
      const items: Presence[] = [];
      for (let i = 0; i < n; i++) items.push(readPresence(r));
      return { kind, rid, items };
    }
    default:
      return null; // unknown kind: ignore
  }
}

// ---- presence ---------------------------------------------------------------

function presenceBody(p: Pick<Presence, 'author' | 'pn' | 'lat' | 'lng' | 'acc' | 't' | 'nick'>): Uint8Array {
  const nick = utf8(p.nick);
  if (nick.length > MAX_NICK_BYTES) throw new RangeError('nickname too long');
  return new Writer().bytes(p.author).uvarint(p.pn).i32(toE7(p.lat)).i32(toE7(p.lng)).uvarint(Math.round(p.acc)).uvarint(p.t).uvarint(nick.length).bytes(nick).done();
}

export function signPresence(keys: RoomKeys, rid: Uint8Array, p: Pick<Presence, 'author' | 'pn' | 'lat' | 'lng' | 'acc' | 't' | 'nick'>): Presence {
  const b = presenceBody(p);
  const tag = hmac256(keys.macKey, concat(rid, b)).subarray(0, TAG_LEN).slice();
  return { ...p, acc: Math.round(p.acc), lat: fromE7(toE7(p.lat)), lng: fromE7(toE7(p.lng)), tag, raw: concat(b, tag) };
}

export function readPresence(r: Reader): Presence {
  const start = r.pos;
  const author = r.bytes(8).slice();
  const pn = r.uvarint();
  const lat = fromE7(r.i32());
  const lng = fromE7(r.i32());
  const acc = r.uvarint();
  const t = r.uvarint();
  const nlen = r.uvarint();
  if (nlen > MAX_NICK_BYTES) throw new DecodeError('nick too long');
  const nick = fromUtf8(r.bytes(nlen));
  const tag = r.bytes(TAG_LEN).slice();
  return { author, pn, lat, lng, acc, t, nick, tag, raw: r.b.slice(start, r.pos) };
}

export function verifyPresence(keys: RoomKeys, rid: Uint8Array, p: Presence): boolean {
  const expect = hmac256(keys.macKey, concat(rid, p.raw.subarray(0, p.raw.length - TAG_LEN))).subarray(0, TAG_LEN);
  return expect.every((x, i) => x === p.tag[i]) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
}
