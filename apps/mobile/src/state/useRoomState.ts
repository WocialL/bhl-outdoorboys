import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as h3 from 'h3-js';
import * as Network from 'expo-network';
import { RoomSession, WsTransport, bleServiceUuid, wsUrl, type AlertRecord, type Transport, toHex } from '@hextrop/core';
import { BleTransport, type BleState } from '../platform/ble';
import { SqliteOpStore } from '../platform/db';
import { useBattery } from '../platform/battery';
import { startGps, stopGps } from '../platform/gps';
import { randomBytes } from '../platform/rng';
import { SERVER_URL, registerCode, roomFromPkg, saveCurrent } from './rooms';
import type {
  CellAction, CellState, GpsStatus, IncomingAlert, LatLng, Member, Pin, PinKind, RoomPackage, SyncInfo,
} from './types';

const KIND_TO_NUM = { trace: 1, person: 2, sos: 3 } as const;
const NUM_TO_KIND: Record<number, PinKind> = { 1: 'trace', 2: 'person', 3: 'sos' };
const ACTION_TO_MODE: Record<CellAction, 0 | 1 | 2 | 3> = { clear: 0, done: 1, recheck: 2, blocked: 3 };
const PRESENCE_EVERY_MS = 60_000;

/**
 * Real room state for the UI, derived from the local op log (RoomSession). Everything shown here comes from this
 * phone's own data or from ops/presence that other phones actually sent; nothing is simulated.
 * The shape returned is the one the screens already consumed.
 */
export function useRoomState(pkg: RoomPackage) {
  const [session, setSession] = useState<RoomSession | null>(null);
  const [tick, setTick] = useState(0);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [gps, setGps] = useState<GpsStatus>('starting');
  const [code, setCode] = useState<string | null>(pkg.code);
  const [ble, setBle] = useState<BleState | null>(null);
  const battery = useBattery();
  const ws = useRef<WsTransport | null>(null);
  const lastPresence = useRef(0);

  const room = useMemo(() => roomFromPkg(pkg), [pkg]);
  const center = useMemo(() => h3.latLngToCell(pkg.ipp.lat, pkg.ipp.lng, pkg.res), [pkg]);
  const ids = useMemo(() => h3.gridDisk(center, pkg.ringK), [center, pkg.ringK]);

  useEffect(() => {
    let cancelled = false;
    let s: RoomSession | null = null;
    let unsub: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let netSub: { remove: () => void } | null = null;

    (async () => {
      s = await RoomSession.open(room, { store: new SqliteOpStore(toHex(room.rid)), nickname: 'Ratownik', rng: randomBytes });
      if (cancelled) return void (await s.stop());
      await saveCurrent({ ...pkg, code });
      // coalesce redraws: a burst of ops should not re-render the map hundreds of times
      unsub = s.subscribe(() => {
        if (!timer) timer = setTimeout(() => ((timer = null), setTick((t) => t + 1)), 250);
      });
      // GPS asks for location first; Bluetooth asks only after that dialog is answered (see BleTransport).
      const gpsStart = startGps((fix) => {
        void s!.recordFix(fix);
        if (fix.t - lastPresence.current >= PRESENCE_EVERY_MS) {
          lastPresence.current = fix.t;
          void s!.publishPresence(fix);
        }
      });
      const t = new WsTransport({ url: wsUrl(SERVER_URL) });
      ws.current = t;
      const transports: Transport[] = [t];
      // Nearby phones of the same room sync directly over Bluetooth, with or without internet.
      if (BleTransport.available) {
        setBle('idle');
        transports.push(new BleTransport(bleServiceUuid(room), s.authorHex, (b) => !cancelled && setBle(b.state), gpsStart));
      }
      s.start(transports);
      netSub = Network.addNetworkStateListener((st) => {
        if (st.isInternetReachable !== false && st.isConnected) {
          t.nudge();
          s?.engine.syncNow();
        }
      });
      setSession(s);
      if (!pkg.code) void registerCode(room).then((c) => c && !cancelled && setCode(c)); // offline-created room gets its code later

      const g = await gpsStart;
      if (!cancelled) setGps(g === 'tracking' ? 'tracking' : g === 'foreground-only' ? 'foreground-only' : 'denied');
    })().catch(() => setGps('denied'));

    return () => {
      cancelled = true;
      unsub?.();
      netSub?.remove();
      if (timer) clearTimeout(timer);
      void stopGps();
      void s?.stop();
    };
  }, [room]); // eslint-disable-line react-hooks/exhaustive-deps

  const r = session?.replica;
  const me = useMemo<LatLng | null>(() => {
    const f = session?.lastKnownFix;
    return f ? { lat: f.lat, lng: f.lng } : null;
  }, [session, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const cells = useMemo(() => {
    const out: Record<string, CellState> = {};
    for (const id of ids) {
      const v = r?.cellView(id) ?? { pct: 0, flag: 'none' as const };
      out[id] = { pct: v.pct, flag: v.flag };
    }
    return out;
  }, [ids, r, r?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = useCallback(
    (author: Uint8Array) => r?.presence.get(toHex(author))?.nick || `Ratownik ${toHex(author).slice(0, 4)}`,
    [r],
  );

  const members = useMemo<Member[]>(() => {
    if (!r || !session) return [];
    const now = Date.now();
    return [...r.presence.values()]
      .filter((p) => toHex(p.author) !== session.authorHex)
      .map((p) => ({ id: toHex(p.author), name: p.nick || `Ratownik ${toHex(p.author).slice(0, 4)}`, lat: p.lat, lng: p.lng, seenAt: Math.min(now, p.t * 1000) }));
  }, [r, session, r?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const alerts = useMemo(() => (r ? r.alerts : []), [r, r?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const pins = useMemo<Pin[]>(
    () =>
      alerts
        .filter((a) => a.pos)
        .map((a) => ({
          id: a.id, kind: NUM_TO_KIND[a.kind], lat: a.pos!.lat, lng: a.pos!.lng, note: a.note || undefined,
          at: a.t * 1000, by: toHex(a.author) === session?.authorHex ? 'Ty' : nameOf(a.author), mine: toHex(a.author) === session?.authorHex,
        })),
    [alerts, session, nameOf],
  );

  const alert = useMemo<IncomingAlert | null>(() => {
    const a: AlertRecord | undefined = [...alerts].reverse().find((x) => x.kind >= 2 && toHex(x.author) !== session?.authorHex && !dismissed.has(x.id));
    return a ? { id: a.id, kind: a.kind === 3 ? 'sos' : 'person', by: nameOf(a.author), pos: a.pos, at: a.t * 1000 } : null;
  }, [alerts, dismissed, session, nameOf]);

  const stats = useMemo(() => {
    let sum = 0;
    let n = 0;
    for (const id of ids) {
      const c = cells[id];
      if (c.flag === 'blocked') continue;
      sum += c.pct;
      n++;
    }
    const cellM2 = h3.getHexagonAreaAvg(pkg.res, h3.UNITS.m2);
    return { coveragePct: n ? Math.round(sum / n) : 0, areaHa: ((sum / 100) * cellM2) / 10000 };
  }, [cells, ids, pkg.res]);

  const st = session?.status;
  const sync: SyncInfo = { online: st?.online ?? false, pending: st?.pending ?? 0, lastSyncAt: st?.lastSyncAt ?? null, peers: st?.peers ?? 0, ble };

  const markCell = useCallback((id: string, action: CellAction) => void session?.setManual(id, ACTION_TO_MODE[action]), [session]);

  /** Resolves once the alert is durably stored on this phone (not when it has been delivered). */
  const addPin = useCallback(
    async (kind: PinKind, note?: string): Promise<string> => {
      if (!session) throw new Error('Sesja nie jest gotowa');
      const f = session.lastKnownFix;
      return session.reportAlert(KIND_TO_NUM[kind], note ?? '', f ? { lat: f.lat, lng: f.lng } : null);
    },
    [session],
  );
  const removePin = useCallback((id: string) => void session?.resolveAlert(id), [session]);

  /** Own SOS alerts still active (not resolved). Cancelling resolves them for every phone in the room. */
  const mySos = useMemo(
    () => alerts.filter((a) => a.kind === 3 && toHex(a.author) === session?.authorHex).map((a) => a.id),
    [alerts, session],
  );
  const cancelSos = useCallback(async () => {
    if (!session) throw new Error('Sesja nie jest gotowa');
    for (const id of mySos) await session.resolveAlert(id);
  }, [session, mySos]);
  const dismissAlert = useCallback(() => alert && setDismissed((d) => new Set(d).add(alert.id)), [alert]);

  const trail = useMemo(() => (session ? session.ownTrail.map((p) => ({ lat: p.lat, lng: p.lng })) : []), [session, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  return { ids, cells, members, pins, me, alert, stats, sync, battery, trail, gps, code, markCell, addPin, removePin, dismissAlert, sosActive: mySos.length > 0, cancelSos };
}

export function ago(ts: number, now = Date.now()): string {
  const min = Math.floor((now - ts) / 60000);
  if (min < 1) return 'przed chwilą';
  if (min < 60) return `${min} min temu`;
  return `${Math.floor(min / 60)} h temu`;
}
