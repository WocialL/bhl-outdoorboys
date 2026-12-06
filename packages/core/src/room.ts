import { DecodeError, Reader, Writer, concat, fromBase64Url, fromUtf8, toBase64Url, toHex, utf8 } from './bytes';
import { Rng, defaultRng, hmac256 } from './crypto';

export const INVITE_PREFIX = 'S1.';

export interface Room {
  rid: Uint8Array; // 8 bytes
  secret: Uint8Array; // 16 bytes
  name: string;
  originLat: number; // degrees
  originLng: number;
  ringK: number;
  res: number; // display resolution, 11 in v1
}

export interface RoomKeys {
  macKey: Uint8Array;
  token: Uint8Array; // 16 bytes
}

const E7 = 1e7;
export const toE7 = (deg: number): number => Math.round(deg * E7);
export const fromE7 = (v: number): number => v / E7;

export function createRoom(input: { name: string; originLat: number; originLng: number; ringK?: number }, rng: Rng = defaultRng): Room {
  return {
    rid: rng(8),
    secret: rng(16),
    name: input.name.trim().slice(0, 40),
    originLat: input.originLat,
    originLng: input.originLng,
    ringK: input.ringK ?? 12,
    res: 11,
  };
}

export function deriveKeys(room: Pick<Room, 'rid' | 'secret'>): RoomKeys {
  return {
    macKey: hmac256(room.secret, utf8('hextrop/v1/mac')),
    token: hmac256(room.secret, concat(utf8('hextrop/v1/access'), room.rid)).subarray(0, 16),
  };
}

/**
 * BLE GATT service UUID of a room: HMAC(secret, "hextrop/v1/ble")[0..16) as an RFC 4122 v4-shaped UUID.
 * Phones advertise and scan for exactly this UUID, so they only find (and connect to) phones of the same
 * room, and outsiders cannot link the advertisement to a room id. Lowercase, 8-4-4-4-12.
 */
export function bleServiceUuid(room: Pick<Room, 'secret'>): string {
  const b = hmac256(room.secret, utf8('hextrop/v1/ble')).slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = toHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function encodeInvite(r: Room): string {
  const nameBytes = utf8(r.name);
  if (nameBytes.length > 40) throw new RangeError('room name too long');
  const body = new Writer().u8(1).bytes(r.rid).bytes(r.secret).i32(toE7(r.originLat)).i32(toE7(r.originLng)).u8(r.ringK).u8(r.res).bytes(nameBytes).done();
  return INVITE_PREFIX + toBase64Url(body);
}

export function decodeInvite(s: string): Room {
  const t = s.trim();
  if (!t.startsWith(INVITE_PREFIX)) throw new DecodeError('not a Hextrop invite');
  const r = new Reader(fromBase64Url(t.slice(INVITE_PREFIX.length)));
  const ver = r.u8();
  if (ver !== 1) throw new DecodeError('unsupported invite version');
  const rid = r.bytes(8).slice();
  const secret = r.bytes(16).slice();
  const originLat = r.i32() / E7;
  const originLng = r.i32() / E7;
  const ringK = r.u8();
  const res = r.u8();
  const name = fromUtf8(r.rest());
  if (res !== 11 || Math.abs(originLat) > 90 || Math.abs(originLng) > 180 || name.length === 0) throw new DecodeError('invalid invite');
  return { rid, secret, name, originLat, originLng, ringK, res };
}

export const ridHex = (r: Pick<Room, 'rid'>): string => toHex(r.rid);
