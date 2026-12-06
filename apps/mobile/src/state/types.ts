export type LatLng = { lat: number; lng: number };

export type CellFlag = 'none' | 'recheck' | 'blocked';
// Derived from the set of covered sub-cells; never stored or sent (see docs/PROTOCOL.md section 5).
export type CellState = { pct: number; flag: CellFlag };
export type CellAction = 'done' | 'recheck' | 'blocked' | 'clear';

export type Member = { id: string; name: string; lat: number; lng: number; seenAt: number };

export type PinKind = 'trace' | 'person' | 'sos';
export type Pin = { id: string; kind: PinKind; lat: number; lng: number; note?: string; at: number; by: string; mine: boolean };

/** What a QR / join code resolves to. `invite` is the authoritative, self-contained room description. */
export type RoomPackage = { invite: string; code: string | null; name: string; ipp: LatLng; ringK: number; res: number };

export type IncomingAlert = { id: string; kind: 'sos' | 'person'; by: string; pos: LatLng | null; at: number };

export type SyncInfo = {
  online: boolean;
  pending: number;
  lastSyncAt: number | null;
  /** Phones of this room connected directly over Bluetooth (sync works between them without internet). */
  peers: number;
  /** null: this build has no Bluetooth transport. */
  ble: 'on' | 'off' | 'idle' | 'unauthorized' | 'unsupported' | null;
};

export type GpsStatus = 'starting' | 'tracking' | 'foreground-only' | 'denied';
