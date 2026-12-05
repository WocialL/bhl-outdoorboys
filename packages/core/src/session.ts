import { toHex, fromHex } from './bytes';
import { Rng, defaultRng } from './crypto';
import { Fix, RecorderOptions, TrackRecorder, DEFAULT_RECORDER } from './geo';
import { Presence, Vector, signPresence } from './frames';
import { CellId, cellToHex, hexToCell } from './h3bits';
import {
  AlertKind, ManualMode, OP_ALERT, OP_COVER, OP_MANUAL, OP_RESOLVE, Op, alertPayload, coverPayload, manualPayload, resolvePayload, signOp, MAX_COVER_CELLS,
} from './ops';
import { Room, deriveKeys } from './room';
import { Replica } from './state';
import { OpStore, loadStoredOps } from './store';
import { SyncEngine, EngineStatus } from './sync/engine';
import { Transport } from './sync/transport';

export interface SessionOptions {
  store: OpStore;
  nickname: string;
  rng?: Rng;
  now?: () => number; // wall clock, display fields only
  recorder?: Partial<RecorderOptions>;
  bulkDelayMs?: number;
  /** Flush buffered coverage into an op after this many ms or this many cells. */
  coverFlushMs?: number;
  coverFlushCells?: number;
}

/**
 * Everything one device does inside one room: owns the local database (ops), the derived state,
 * GPS-to-cells recording, op creation (identity, seq, Lamport clock) and the sync engine.
 * UI code only talks to this class.
 */
export class RoomSession {
  readonly keys;
  readonly replica: Replica;
  readonly engine: SyncEngine;
  readonly recorder: TrackRecorder;
  private seq = 0;
  private pn = 0;
  private buffer = new Set<CellId>();
  private lastFlush = 0;
  private lastFix: Fix | null = null;
  private trail: { lat: number; lng: number }[] = [];
  private listeners = new Set<() => void>();
  private ackTimer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  private constructor(readonly room: Room, readonly author: Uint8Array, readonly o: SessionOptions, replica: Replica) {
    this.keys = deriveKeys(room);
    this.replica = replica;
    this.recorder = new TrackRecorder({ ...DEFAULT_RECORDER, ...o.recorder });
    this.engine = new SyncEngine(replica, {
      token: this.keys.token,
      now: o.now,
      bulkDelayMs: o.bulkDelayMs,
      onRemoteOps: (ops) => void this.persistAll(ops),
      onServerVector: (v) => this.persistAck(v),
    });
    replica.subscribe(() => this.emit());
    this.engine.subscribe(() => this.emit());
  }

  static async open(room: Room, o: SessionOptions): Promise<RoomSession> {
    const rng = o.rng ?? defaultRng;
    const replica = new Replica(room, deriveKeys(room));
    let authorHex = await o.store.getMeta('author');
    if (!authorHex) {
      authorHex = toHex(rng(8));
      await o.store.setMeta('author', authorHex);
    }
    const author = fromHex(authorHex);
    const stored = await loadStoredOps(o.store);
    replica.addMany(stored, true); // trusted: we verified them when first accepted
    const s = new RoomSession(room, author, o, replica);
    s.seq = stored.filter((op) => toHex(op.author) === authorHex).reduce((m, op) => Math.max(m, op.seq), 0);
    s.pn = Number((await o.store.getMeta('pn')) ?? 0);
    const ack = await o.store.getMeta('ackVec');
    if (ack) s.engine.setKnownServerVector(new Map(Object.entries(JSON.parse(ack) as Record<string, number>)));
    s.lastFlush = (o.now ?? Date.now)();
    return s;
  }

  // ---- lifecycle -----------------------------------------------------------------

  start(transports: Transport[]): void {
    for (const t of transports) this.engine.addTransport(t);
    this.engine.start();
  }

  async stop(): Promise<void> {
    await this.flushCoverage();
    this.engine.stop();
  }

  subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  private emit() {
    this.listeners.forEach((f) => f());
  }

  get authorHex(): string {
    return toHex(this.author);
  }

  get status(): EngineStatus {
    return this.engine.status();
  }

  /** Trail of this device's own accepted fixes since the session opened. Local only, never transmitted. */
  get ownTrail(): readonly { lat: number; lng: number }[] {
    return this.trail;
  }

  get lastKnownFix(): Fix | null {
    return this.lastFix;
  }

  // ---- op creation ---------------------------------------------------------------

  private persistAll(ops: Op[]): Promise<void> {
    return Promise.all(ops.map((op) => this.o.store.putOp(op.raw))).then(() => undefined);
  }

  private persistAck(v: Vector) {
    if (this.ackTimer) return;
    this.ackTimer = setTimeout(() => {
      this.ackTimer = null;
      void this.o.store.setMeta('ackVec', JSON.stringify(Object.fromEntries(v)));
    }, 2000);
  }

  /** Serialised so seq numbers are allocated, persisted and applied in order even under concurrent calls. */
  private createOp(type: number, payload: Uint8Array): Promise<Op> {
    const run = async () => {
      const seq = this.seq + 1;
      const op = signOp(this.keys, this.room.rid, { author: this.author, seq, lc: this.replica.nextLc(), type, payload });
      await this.o.store.putOp(op.raw); // durable before it exists anywhere else
      this.seq = seq;
      this.replica.add(op, true);
      this.engine.notifyLocalOp(op);
      return op;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  async reportAlert(kind: AlertKind, note: string, pos: { lat: number; lng: number } | null): Promise<string> {
    const op = await this.createOp(OP_ALERT, alertPayload({ kind, pos, t: Math.floor(this.now() / 1000), note: note.slice(0, 140) }));
    return `${toHex(op.author)}:${op.seq}`;
  }

  async resolveAlert(id: string): Promise<void> {
    const [a, s] = id.split(':');
    await this.createOp(OP_RESOLVE, resolvePayload(fromHex(a), Number(s)));
  }

  async setManual(cell11Hex: string, mode: ManualMode): Promise<void> {
    await this.createOp(OP_MANUAL, manualPayload(hexToCell(cell11Hex), mode));
  }

  // ---- GPS -----------------------------------------------------------------------

  /** Feed a GPS fix. Cells are derived locally; only new cells become ops. */
  async recordFix(fix: Fix): Promise<void> {
    this.lastFix = fix;
    if (fix.acc <= (this.o.recorder?.maxAccuracyM ?? DEFAULT_RECORDER.maxAccuracyM)) {
      this.trail.push({ lat: fix.lat, lng: fix.lng });
      if (this.trail.length > 5000) this.trail.splice(0, this.trail.length - 5000);
    }
    for (const c of this.recorder.ingest(fix)) if (!this.replica.cover.has(cellToHex(c))) this.buffer.add(c);
    const flushMs = this.o.coverFlushMs ?? 10_000;
    if (this.buffer.size >= (this.o.coverFlushCells ?? 30) || (this.buffer.size > 0 && this.now() - this.lastFlush >= flushMs)) await this.flushCoverage();
    this.emit();
  }

  /** Turn buffered cells into COVER ops (<= 1000 cells each). */
  async flushCoverage(): Promise<void> {
    const cells = [...this.buffer].filter((c) => !this.replica.cover.has(cellToHex(c)));
    this.buffer.clear();
    this.lastFlush = this.now();
    for (let i = 0; i < cells.length; i += MAX_COVER_CELLS) await this.createOp(OP_COVER, coverPayload(cells.slice(i, i + MAX_COVER_CELLS)));
  }

  /** Publish presence (call at most about once a minute). */
  async publishPresence(fix: Fix): Promise<void> {
    this.pn += 1;
    await this.o.store.setMeta('pn', String(this.pn));
    const p: Presence = signPresence(this.keys, this.room.rid, {
      author: this.author, pn: this.pn, lat: fix.lat, lng: fix.lng, acc: fix.acc, t: Math.floor(this.now() / 1000), nick: this.o.nickname.slice(0, 16),
    });
    this.replica.addPresence(p, true);
    this.engine.setPresence(p);
  }
}
