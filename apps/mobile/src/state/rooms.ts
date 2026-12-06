import { ApiError, Room, createRoom, decodeInvite, encodeInvite, joinByCode as apiJoin, registerRoom } from '@hextrop/core';
import { getApp, setApp } from '../platform/db';
import { randomBytes } from '../platform/rng';
import type { RoomPackage } from './types';

export const DEFAULT_RES = 11; // cell edge about 25 m
export const DEFAULT_RING_K = 12; // area radius in cells (about 500 m)

// Server is optional infrastructure: every function here works (or degrades) without it.
export const SERVER_URL = process.env.EXPO_PUBLIC_HEXTROP_URL ?? 'http://localhost:8080';

export const pkgFromRoom = (room: Room, code: string | null): RoomPackage => ({
  invite: encodeInvite(room),
  code,
  name: room.name,
  ipp: { lat: room.originLat, lng: room.originLng },
  ringK: room.ringK,
  res: room.res,
});

export const roomFromPkg = (p: RoomPackage): Room => decodeInvite(p.invite);

/** QR payload -> package. Null for anything that is not a Hextrop invite. */
export function parsePackage(data: string): RoomPackage | null {
  try {
    return pkgFromRoom(decodeInvite(data), null);
  } catch {
    return null;
  }
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

/** Creates the room locally (works offline). Tries to register a join code with the server, but never blocks on it. */
export async function createRoomLocal(name: string, ipp: { lat: number; lng: number }): Promise<RoomPackage> {
  const room = createRoom({ name, originLat: ipp.lat, originLng: ipp.lng, ringK: DEFAULT_RING_K }, randomBytes);
  const code = await registerCode(room);
  return pkgFromRoom(room, code);
}

/** Best effort: returns the 6-char code or null when the server is unreachable. */
export async function registerCode(room: Room): Promise<string | null> {
  try {
    return await withTimeout(registerRoom(SERVER_URL, room), 4000);
  } catch {
    return null;
  }
}

/** Join with a 6-char code. Needs the server once; afterwards the phone is self-sufficient. */
export async function joinByCode(code: string): Promise<RoomPackage> {
  try {
    const room = await withTimeout(apiJoin(SERVER_URL, code), 6000);
    return pkgFromRoom(room, code.trim().toUpperCase());
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new Error('Brak połączenia z serwerem. Zeskanuj kod QR od osoby obok, to działa bez internetu.');
  }
}

// ---- "current room" survives app restarts, so the app opens straight into the action with no network ----

export async function saveCurrent(p: RoomPackage): Promise<void> {
  await setApp('current', JSON.stringify(p));
}

/** Persist a server code assigned after the room was already created offline. */
export async function persistRegisteredCode(pkg: RoomPackage, code: string): Promise<void> {
  await saveCurrent({ ...pkg, code });
}

export async function loadCurrent(): Promise<RoomPackage | null> {
  const s = await getApp('current');
  if (!s) return null;
  try {
    return JSON.parse(s) as RoomPackage;
  } catch {
    return null;
  }
}
export const clearCurrent = (): Promise<void> => setApp('current', null);
