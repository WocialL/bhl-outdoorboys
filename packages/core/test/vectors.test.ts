// Generates/validates docs/protocol-vectors.json, the cross-language conformance file.
// The Go suite (server/internal/proto) re-parses these bytes independently; Swift/Kotlin ports must too.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cellToChildren, cellToParent, latLngToCell } from 'h3-js';
import { describe, expect, it } from 'vitest';
import {
  K_ERROR, K_HELLO, K_OPS, K_PRESENCE, K_SYNC, K_VECTOR, Writer, cellToHex, decodeFrame, deriveKeys, encodeFrame, encodeInvite, hexToCell,
  isValidCell, parentOf, signPresence, toHex, verifyOp, decodeOp, Op, Vector,
} from '../src';
import { A1, A2, A3, OpFactory, replicaOf } from './helpers';
import { createRoom } from '../src';

const FILE = resolve(__dirname, '../../../docs/protocol-vectors.json');

function build() {
  // Fixed, human-checkable room (NOT random): rid 0102..08, secret 0x10..0x1f
  const room = createRoom({ name: 'Vector Room', originLat: 52.3, originLng: 20.56 }, ((): ((n: number) => Uint8Array) => {
    let call = 0;
    return (n) => (call++ === 0 ? Uint8Array.from({ length: n }, (_, i) => i + 1) : Uint8Array.from({ length: n }, (_, i) => 0x10 + i));
  })());
  const keys = deriveKeys(room);
  const f = new OpFactory(room);

  const leafCells = [latLngToCell(52.3, 20.56, 12), latLngToCell(52.30012, 20.56015, 12), latLngToCell(52.3003, 20.5604, 12), latLngToCell(52.2, 20.5, 12)];
  const cells = leafCells.map(hexToCell);

  const cellVectors = [
    ...leafCells.map((h) => ({ hex: h, valid12: true, valid11: false, parent11: cellToParent(h, 11), parent10: cellToParent(h, 10) })),
    ...[latLngToCell(52.3, 20.56, 11)].map((h) => ({ hex: h, valid12: false, valid11: true, parent11: h, parent10: cellToParent(h, 10) })),
    { hex: '0', valid12: false, valid11: false, parent11: null, parent10: null },
    { hex: cellToHex(hexToCell(leafCells[0]) | (1n << 63n)), valid12: false, valid11: false, parent11: null, parent10: null },
    { hex: cellToHex(hexToCell(leafCells[0]) ^ 7n), valid12: false, valid11: false, parent11: null, parent10: null }, // digit 15 != 7
  ];

  const varints = [0, 1, 127, 128, 255, 300, 16384, 2 ** 31, 2 ** 32 + 5].map((v) => ({ value: String(v), hex: toHex(new Writer().uvarint(v).done()) }));
  const badVarints = ['8000', 'ffffffffffffffffffff01', '80'];

  const ops: Record<string, Op> = {
    cover: f.cover(A1, cells),
    alert: f.alert(A1, 3, 'SOS: noga'),
    alertNoPos: undefined as unknown as Op,
    resolve: undefined as unknown as Op,
    manual: f.manual(A2, hexToCell(latLngToCell(52.3, 20.56, 11)), 2, 7),
    unknown: f.unknown(A3, 77),
  };
  ops.resolve = f.resolve(A2, ops.alert);
  const opVectors = Object.entries(ops)
    .filter(([, o]) => o)
    .map(([name, o]) => ({ name, author: toHex(o.author), seq: o.seq, lc: o.lc, type: o.type, payload: toHex(o.payload), raw: toHex(o.raw) }));

  const tampered = Uint8Array.from(ops.cover.raw);
  tampered[tampered.length - 1] ^= 0xff;

  const vector: Vector = new Map([[toHex(A1), 2], [toHex(A2), 1]]);
  const pres = signPresence(keys, room.rid, { author: A1, pn: 3, lat: 52.3, lng: 20.56, acc: 8, t: 1_700_000_000, nick: 'Ania' });
  const allOps = Object.values(ops).filter(Boolean);
  const frames = [
    { name: 'hello', hex: toHex(encodeFrame({ kind: K_HELLO, rid: room.rid, token: keys.token, vector })) },
    { name: 'sync', hex: toHex(encodeFrame({ kind: K_SYNC, rid: room.rid, vector, ops: allOps })) },
    { name: 'ops', hex: toHex(encodeFrame({ kind: K_OPS, rid: room.rid, ops: [ops.alert] })) },
    { name: 'vector', hex: toHex(encodeFrame({ kind: K_VECTOR, rid: room.rid, vector })) },
    { name: 'error', hex: toHex(encodeFrame({ kind: K_ERROR, rid: room.rid, code: 2, msg: 'auth' })) },
    { name: 'presence', hex: toHex(encodeFrame({ kind: K_PRESENCE, rid: room.rid, items: [pres] })) },
  ];

  const r = replicaOf(room);
  r.addMany(allOps);
  const state = [{ name: 'all-ops', ops: allOps.map((o) => toHex(o.raw)), expected: r.canonical() }];

  return {
    description: 'Hextrop protocol v1 conformance vectors. Regenerate: npm run vectors -w @hextrop/core. Consumers: packages/core (vitest), server/internal/proto (go test).',
    room: {
      rid: toHex(room.rid), secret: toHex(room.secret), invite: encodeInvite(room), macKey: toHex(keys.macKey), token: toHex(keys.token),
      name: room.name, originLatE7: Math.round(room.originLat * 1e7), originLngE7: Math.round(room.originLng * 1e7),
    },
    varints, badVarints, cells: cellVectors, ops: opVectors, tamperedCover: toHex(tampered), frames,
    presence: { author: toHex(A1), pn: 3, nick: 'Ania', raw: toHex(pres.raw) },
    state,
    childrenOfDisplayCell: { cell11: latLngToCell(52.3, 20.56, 11), children12: cellToChildren(latLngToCell(52.3, 20.56, 11), 12) },
  };
}

describe('shared vectors', () => {
  it('match the committed file (set UPDATE_VECTORS=1 / npm run vectors to regenerate)', () => {
    const fresh = JSON.stringify(build(), null, 2) + '\n';
    if (process.env.UPDATE_VECTORS) {
      writeFileSync(FILE, fresh);
      return;
    }
    expect(readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n')).toBe(fresh);
  });

  it('the TS implementation passes its own vectors independently of the generator path', () => {
    const v = JSON.parse(readFileSync(FILE, 'utf8'));
    const keysFromVector = { macKey: Uint8Array.from(Buffer.from(v.room.macKey, 'hex')), token: Uint8Array.from(Buffer.from(v.room.token, 'hex')) };
    const rid = Uint8Array.from(Buffer.from(v.room.rid, 'hex'));
    for (const o of v.ops) {
      const op = decodeOp(Uint8Array.from(Buffer.from(o.raw, 'hex')));
      expect(verifyOp(keysFromVector, rid, op)).toBe(true);
      expect(toHex(op.raw)).toBe(o.raw);
    }
    expect(verifyOp(keysFromVector, rid, decodeOp(Uint8Array.from(Buffer.from(v.tamperedCover, 'hex'))))).toBe(false);
    for (const c of v.cells) {
      const cell = hexToCell(c.hex);
      expect(isValidCell(cell, 12)).toBe(c.valid12);
      expect(isValidCell(cell, 11)).toBe(c.valid11);
      if (c.valid12) expect(cellToHex(parentOf(cell, 11))).toBe(c.parent11);
    }
    for (const fr of v.frames) {
      const bytes = Uint8Array.from(Buffer.from(fr.hex, 'hex'));
      expect(toHex(encodeFrame(decodeFrame(bytes)!))).toBe(fr.hex);
    }
  });
});
