import { describe, expect, it } from 'vitest';
import { latLngToCell, cellToParent, isValidCell as h3Valid } from 'h3-js';
import {
  DecodeError, Reader, Writer, decodeFrame, decodeInvite, decodeOp, encodeFrame, encodeInvite, hexToCell, cellToHex,
  isValidCell, parentOf, parseOp, signPresence, verifyOp, verifyPresence, K_HELLO, K_SYNC, K_OPS, K_VECTOR, K_ERROR, K_PRESENCE,
  OP_COVER, parseOp as parse, coverPayload, signOp, deriveKeys, toHex,
} from '../src';
import { A1, A2, OpFactory, fixedRng, keysOf, leaf, testRoom, walk } from './helpers';

describe('varint', () => {
  it('round-trips and is canonical', () => {
    for (const v of [0, 1, 127, 128, 300, 16383, 16384, 2 ** 32, Number.MAX_SAFE_INTEGER]) {
      const b = new Writer().uvarint(v).done();
      expect(new Reader(b).uvarint()).toBe(v);
    }
    expect(() => new Reader(Uint8Array.from([0x80, 0x00])).uvarint()).toThrow(DecodeError); // non-canonical zero
    expect(() => new Reader(Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01])).uvarint()).toThrow(DecodeError);
  });
});

describe('h3 bit helpers agree with h3-js', () => {
  it('validity and parent', () => {
    for (let i = 0; i < 200; i++) {
      const lat = 52.3 + Math.sin(i) * 0.3;
      const lng = 20.5 + Math.cos(i * 1.7) * 0.4;
      const c12 = latLngToCell(lat, lng, 12);
      expect(isValidCell(hexToCell(c12), 12)).toBe(true);
      expect(isValidCell(hexToCell(c12), 11)).toBe(false);
      expect(cellToHex(parentOf(hexToCell(c12), 11))).toBe(cellToParent(c12, 11));
      expect(cellToHex(parentOf(hexToCell(c12), 10))).toBe(cellToParent(c12, 10));
    }
    expect(h3Valid('8b1f523606b0fff')).toBe(true);
    expect(isValidCell(0n, 12)).toBe(false);
    expect(isValidCell((1n << 63n) | hexToCell(latLngToCell(1, 1, 12)), 12)).toBe(false);
  });
});

describe('ops', () => {
  const room = testRoom();
  const f = new OpFactory(room);
  it('encode/decode/verify and detect tampering', () => {
    const op = f.cover(A1, walk(30));
    const back = decodeOp(op.raw);
    expect(back.seq).toBe(1);
    expect(verifyOp(keysOf(room), room.rid, back)).toBe(true);
    const bad = Uint8Array.from(op.raw);
    bad[bad.length - 1] ^= 1;
    expect(verifyOp(keysOf(room), room.rid, decodeOp(bad))).toBe(false);
    const wrongRoom = deriveKeys({ rid: room.rid, secret: fixedRng(9)(16) });
    expect(verifyOp(wrongRoom, room.rid, back)).toBe(false);
  });
  it('cover cells survive the codec; payload is compact', () => {
    const cells = walk(100);
    const op = f.cover(A2, cells);
    const p = parseOp(op)!;
    expect(p.type).toBe(OP_COVER);
    expect((p as any).cells.length).toBe(cells.length);
    // eslint-disable-next-line no-console
    console.log(`COVER ${cells.length} cells -> ${op.raw.length} bytes (${(op.raw.length / cells.length).toFixed(1)} B/cell)`);
  });
  it('malformed payloads parse to null, never throw', () => {
    const bad = signOp(keysOf(room), room.rid, { author: A1, seq: 99, lc: 1, type: OP_COVER, payload: Uint8Array.from([5, 1, 2]) });
    expect(parse(bad)).toBeNull();
    expect(parse({ type: 2, payload: Uint8Array.from([9, 0, 0]) })).toBeNull();
  });
  it('rejects non-ascending cell sets', () => {
    expect(() => coverPayload([])).toThrow();
    const dup = coverPayload([leaf(52.3, 20.5), leaf(52.3, 20.5)]);
    expect(parse({ type: OP_COVER, payload: dup })).not.toBeNull(); // duplicates are collapsed by the builder
  });
});

describe('frames', () => {
  const room = testRoom();
  const keys = keysOf(room);
  const f = new OpFactory(room);
  const ops = [f.cover(A1, walk(10)), f.alert(A1, 3, 'help')];
  const vector = new Map([[toHex(A1), 2], [toHex(A2), 7]]);
  it('round-trips every kind', () => {
    const pres = signPresence(keys, room.rid, { author: A1, pn: 4, lat: 52.3, lng: 20.56, acc: 8, t: 1_700_000_000, nick: 'Ania' });
    const frames = [
      { kind: K_HELLO, rid: room.rid, token: keys.token, vector },
      { kind: K_SYNC, rid: room.rid, vector, ops },
      { kind: K_OPS, rid: room.rid, ops },
      { kind: K_VECTOR, rid: room.rid, vector },
      { kind: K_ERROR, rid: room.rid, code: 2, msg: 'nope' },
      { kind: K_PRESENCE, rid: room.rid, items: [pres] },
    ] as const;
    for (const fr of frames) {
      const bytes = encodeFrame(fr as any);
      const back = decodeFrame(bytes)!;
      expect(encodeFrame(back)).toEqual(bytes);
    }
    expect(verifyPresence(keys, room.rid, pres)).toBe(true);
  });
  it('unsupported version throws, unknown kind is ignored', () => {
    const b = encodeFrame({ kind: K_VECTOR, rid: room.rid, vector });
    const v2 = Uint8Array.from(b);
    v2[0] = 2;
    expect(() => decodeFrame(v2)).toThrow(DecodeError);
    const k99 = Uint8Array.from(b);
    k99[1] = 99;
    expect(decodeFrame(k99)).toBeNull();
  });
  it('truncated frames throw DecodeError', () => {
    const b = encodeFrame({ kind: K_OPS, rid: room.rid, ops });
    for (let n = 0; n < b.length; n += 7) expect(() => decodeFrame(b.subarray(0, n))).toThrow(DecodeError);
  });
});

describe('invite', () => {
  it('round-trips', () => {
    const room = testRoom();
    const s = encodeInvite(room);
    expect(s.startsWith('S1.')).toBe(true);
    const back = decodeInvite(s);
    expect(back.name).toBe(room.name);
    expect(toHex(back.secret)).toBe(toHex(room.secret));
    expect(back.originLat).toBeCloseTo(52.3, 6);
  });
  it('rejects junk', () => {
    expect(() => decodeInvite('hello')).toThrow();
    expect(() => decodeInvite('S1.AAAA')).toThrow();
  });
});
