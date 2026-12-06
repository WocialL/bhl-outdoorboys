import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoom, toHex } from '@hextrop/core';
import { beginRender, rerender } from '../../test-mocks/react';
import { useRoomState } from './useRoomState';
import { pkgFromRoom } from './rooms';

vi.mock('react', async () => await import('../../test-mocks/react'));
vi.mock('../platform/ble', () => ({ BleTransport: class { static available = false; } }));
vi.mock('../platform/db', () => ({ SqliteOpStore: class {}, getApp: vi.fn(), setApp: vi.fn() }));
vi.mock('../platform/battery', () => ({ useBattery: () => null }));
vi.mock('../platform/gps', () => ({ startGps: vi.fn(), stopGps: vi.fn() }));
vi.mock('../platform/rng', () => ({ randomBytes: vi.fn() }));

const localAuthor = Uint8Array.from([9, 9, 9, 9, 9, 9, 9, 9]);
const remoteAuthor = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
const localHex = toHex(localAuthor);
const remoteHex = toHex(remoteAuthor);
const now = 1_800_000_000_000;

const pkg = () => {
  const room = createRoom({ name: 'Testowa akcja', originLat: 52.3, originLng: 20.56 }, (n) => new Uint8Array(n).fill(1));
  return { ...pkgFromRoom(room, 'AB12CD'), ringK: 1 };
};

function makeSession() {
  const alerts = [
    { id: 'person:1', author: remoteAuthor, kind: 2, pos: { lat: 52.31, lng: 20.57 }, t: 1_700_000_001, note: 'Widok osoby' },
    { id: 'sos:2', author: remoteAuthor, kind: 3, pos: { lat: 52.32, lng: 20.58 }, t: 1_700_000_002, note: 'Pomocy' },
    { id: 'mine:3', author: localAuthor, kind: 3, pos: { lat: 52.33, lng: 20.59 }, t: 1_700_000_003, note: '' },
    { id: 'trace:4', author: remoteAuthor, kind: 1, pos: null, t: 1_700_000_004, note: '' },
  ];
  const session = {
    authorHex: localHex,
    lastKnownFix: { lat: 52.3, lng: 20.56, acc: 5, t: now },
    ownTrail: [{ lat: 52.3, lng: 20.56 }, { lat: 52.301, lng: 20.561 }],
    status: { online: true, pending: 2, lastSyncAt: 123, peers: 1 },
    replica: {
      version: 1,
      alerts,
      presence: new Map([
        [localHex, { author: localAuthor, nick: 'Ja', lat: 52.3, lng: 20.56, t: 1_700_000_000 }],
        [remoteHex, { author: remoteAuthor, nick: '', lat: 52.31, lng: 20.57, t: 1_700_000_010 }],
      ]),
      cellView: vi.fn((_id: string) => ({ pct: 0, flag: 'none' as const })),
    },
    setManual: vi.fn(async () => {}),
    reportAlert: vi.fn(async () => 'new-alert'),
    resolveAlert: vi.fn(async () => {}),
  };
  return session;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  beginRender();
});

afterEach(() => vi.useRealTimers());

describe('mobile room view state', () => {
  it('returns useful empty defaults before a room session is ready', async () => {
    const state = useRoomState(pkg());
    expect(state.ids).toHaveLength(7);
    expect(Object.values(state.cells).every((cell) => cell.pct === 0 && cell.flag === 'none')).toBe(true);
    expect(state.stats).toMatchObject({ coveragePct: 0, areaHa: 0 });
    expect(state).toMatchObject({
      members: [], pins: [], me: null, alert: null, gps: 'starting', code: 'AB12CD', battery: null,
      sync: { online: false, pending: 0, lastSyncAt: null, peers: 0, ble: null },
      trail: [],
    });
    await expect(state.addPin('sos')).rejects.toThrow('Sesja nie jest gotowa');
    state.markCell(state.ids[0], 'done');
    state.removePin('missing');
    state.dismissAlert();
  });

  it('derives members, pins, alerts, map statistics, and local actions from session state', async () => {
    const session = makeSession();
    const ids = useRoomState(pkg()).ids;
    beginRender([session]);
    const cellView = session.replica.cellView;
    cellView.mockImplementation((id) => {
      if (id === ids[0]) return { pct: 40, flag: 'none' };
      if (id === ids[1]) return { pct: 100, flag: 'blocked' };
      return { pct: 80, flag: 'recheck' };
    });
    const state = useRoomState(pkg());

    expect(state.me).toEqual({ lat: 52.3, lng: 20.56 });
    expect(state.trail).toHaveLength(2);
    expect(state.members).toEqual([{ id: remoteHex, name: `Ratownik ${remoteHex.slice(0, 4)}`, lat: 52.31, lng: 20.57, seenAt: 1_700_000_010_000 }]);
    expect(state.pins.map((pin) => [pin.id, pin.kind, pin.mine, pin.by])).toEqual([
      ['person:1', 'person', false, `Ratownik ${remoteHex.slice(0, 4)}`],
      ['sos:2', 'sos', false, `Ratownik ${remoteHex.slice(0, 4)}`],
      ['mine:3', 'sos', true, 'Ty'],
    ]);
    expect(state.alert).toMatchObject({ id: 'sos:2', kind: 'sos', by: `Ratownik ${remoteHex.slice(0, 4)}` });
    expect(state.stats.coveragePct).toBe(73); // the blocked cell is omitted from the average
    expect(state.sync).toMatchObject({ online: true, pending: 2, lastSyncAt: 123, peers: 1 });

    state.markCell(ids[0], 'blocked');
    expect(session.setManual).toHaveBeenCalledWith(ids[0], 3);
    await expect(state.addPin('sos', 'Nowy alarm')).resolves.toBe('new-alert');
    expect(session.reportAlert).toHaveBeenCalledWith(3, 'Nowy alarm', { lat: 52.3, lng: 20.56 });
    state.removePin('person:1');
    expect(session.resolveAlert).toHaveBeenCalledWith('person:1');
    state.dismissAlert();

    rerender();
    expect(useRoomState(pkg()).alert?.id).toBe('person:1');
  });
});
