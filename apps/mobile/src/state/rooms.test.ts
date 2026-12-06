import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createRoom, encodeInvite } from '@hextrop/core';

const appStore = vi.hoisted(() => new Map<string, string>());
const randomBytesMock = vi.hoisted(() => vi.fn((n: number) => new Uint8Array(n).fill(7)));

vi.mock('../platform/db', () => ({
  getApp: vi.fn(async (key: string) => appStore.get(key) ?? null),
  setApp: vi.fn(async (key: string, value: string | null) => {
    if (value === null) appStore.delete(key);
    else appStore.set(key, value);
  }),
}));

vi.mock('../platform/rng', () => ({ randomBytes: randomBytesMock }));

import { clearCurrent, createRoomLocal, joinByCode, loadCurrent, parsePackage, persistRegisteredCode, pkgFromRoom, registerCode, roomFromPkg, saveCurrent } from './rooms';

const room = () => createRoom({ name: 'Akcja leśna', originLat: 52.3, originLng: 20.56 }, (n) => new Uint8Array(n).fill(3));

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  appStore.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('mobile room packages', () => {
  it('converts room invites to QR packages and safely rejects invalid QR content', () => {
    const r = room();
    const pkg = pkgFromRoom(r, 'AB12CD');
    expect(roomFromPkg(pkg)).toEqual(r);
    expect(parsePackage(pkg.invite)).toMatchObject({ code: null, name: r.name, ipp: { lat: r.originLat, lng: r.originLng } });
    expect(parsePackage('not-a-hextrop-invite')).toBeNull();
  });
});

describe('mobile room creation and registration', () => {
  it('creates a room locally when the server is offline', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);

    const pkg = await createRoomLocal('  Kampinos  ', { lat: 52.3, lng: 20.56 });
    expect(pkg).toMatchObject({ code: null, name: 'Kampinos', ringK: 12, res: 11 });
    expect(pkg.invite).toBeTruthy();
    expect(randomBytesMock).toHaveBeenCalledWith(8);
    expect(randomBytesMock).toHaveBeenCalledWith(16);
  });

  it('registers a code when available and returns null for HTTP or timeout failures', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'ZX98YU' }), { status: 201 }))
      .mockResolvedValueOnce(new Response('', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    const r = room();

    await expect(registerCode(r)).resolves.toBe('ZX98YU');
    await expect(registerCode(r)).resolves.toBeNull();

    fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
    const timedOut = registerCode(r);
    await vi.advanceTimersByTimeAsync(4000);
    await expect(timedOut).resolves.toBeNull();
  });

  it('persists a code assigned after an offline room was already opened', async () => {
    const pkg = pkgFromRoom(room(), null);

    await persistRegisteredCode(pkg, 'ZX98YU');

    await expect(loadCurrent()).resolves.toEqual({ ...pkg, code: 'ZX98YU' });
  });
});

describe('mobile join flow', () => {
  it('normalizes the code sent to the server and returns a room package', async () => {
    const invite = encodeInvite(room());
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ invite }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const pkg = await joinByCode(' ab12cd ');
    expect(pkg).toMatchObject({ code: 'AB12CD', name: 'Akcja leśna' });
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({ code: 'AB12CD' });
  });

  it('preserves server API errors and translates network failures for QR fallback', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(joinByCode('ABC123')).rejects.toBeInstanceOf(ApiError);
    await expect(joinByCode('ABC123')).rejects.toThrow('Zeskanuj kod QR od osoby obok');
  });
});

describe('remembering the current mobile room', () => {
  it('saves, reloads, handles corrupt saved data, and clears the current room', async () => {
    const pkg = pkgFromRoom(room(), null);
    await expect(loadCurrent()).resolves.toBeNull();
    await saveCurrent(pkg);
    expect(appStore.get('current')).toBe(JSON.stringify(pkg));
    await expect(loadCurrent()).resolves.toEqual(pkg);

    appStore.set('current', '{bad json');
    await expect(loadCurrent()).resolves.toBeNull();
    await saveCurrent(pkg);
    await clearCurrent();
    await expect(loadCurrent()).resolves.toBeNull();
  });
});
