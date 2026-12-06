import { toHex } from '../bytes';
import { Frame, K_ERROR, K_HELLO, K_OPS, K_PRESENCE, K_SYNC, K_VECTOR, Presence, Vector, decodeFrame, encodeFrame } from '../frames';
import { Op, idOf, opClass } from '../ops';
import { Replica } from '../state';
import { Link, Timer, Transport, TransportHandlers } from './transport';

export interface EngineStatus {
  online: boolean; // at least one server link is up and has answered
  links: number;
  peers: number; // nearby devices connected directly (BLE), whether or not any server is reachable
  pending: number; // ops not yet known to be held by a server
  lastSyncAt: number | null; // local receive time of the last frame from a server (display only)
  lastError: string | null;
}

export interface EngineOptions {
  /** Access token derived from the room secret (sent in HELLO to servers). */
  token: Uint8Array;
  now?: () => number;
  /** Called for every op accepted from a remote link; the session persists it. */
  onRemoteOps?: (ops: Op[]) => void;
  /** Called when the server's vector advances (persist to survive restarts). */
  onServerVector?: (v: Vector) => void;
  bulkDelayMs?: number;
}

interface LinkState {
  link: Link;
  transport: Transport;
  ready: boolean;
  peerVec: Vector;
  sent: Set<string>; // op ids already queued on this connection
  q: [Uint8Array[], Uint8Array[]]; // [urgent, rest]
  pumping: boolean;
}

/**
 * Transport-agnostic sync logic: version-vector exchange, priority-ordered sending, acknowledgements.
 * Knows nothing about HTTP, WebSocket or BLE; only about Links that carry opaque frames.
 */
export class SyncEngine {
  private links = new Map<string, LinkState>();
  private transports: Transport[] = [];
  private listeners = new Set<() => void>();
  private serverVec: Vector = new Map();
  private bulkTimer: Timer | null = null;
  private lastSyncAt: number | null = null;
  private lastError: string | null = null;
  /** ids of ops the server is known to hold beyond its contiguous vector (it sent them to us). */
  private serverHas = new Set<string>();
  private pendingMemo: { v: number; sv: number; n: number } | null = null;
  private serverVecVersion = 0;
  private ownPresence: Presence | null = null;
  readonly rid: Uint8Array;

  constructor(private readonly replica: Replica, private readonly o: EngineOptions) {
    this.rid = replica.room.rid;
  }

  setKnownServerVector(v: Vector) {
    this.serverVec = new Map(v);
  }

  addTransport(t: Transport): void {
    this.transports.push(t);
  }

  start(): void {
    for (const t of this.transports) {
      const handlers: TransportHandlers = {
        linkUp: (l) => this.linkUp(l, t),
        linkDown: (l) => this.linkDown(l),
        frame: (l, b) => this.onFrame(l, b),
      };
      t.onPoll = () => {
        for (const ls of this.links.values()) if (ls.transport === t) this.poll(ls);
      };
      t.start(handlers);
    }
  }

  stop(): void {
    if (this.bulkTimer) clearTimeout(this.bulkTimer);
    for (const t of this.transports) t.stop();
    this.links.clear();
    this.emit();
  }

  subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  private emit() {
    this.listeners.forEach((f) => f());
  }

  status(): EngineStatus {
    const online = [...this.links.values()].some((l) => l.link.kind === 'server' && l.ready);
    return {
      online,
      links: this.links.size,
      peers: [...this.links.values()].filter((l) => l.link.kind === 'peer').length,
      pending: this.pendingCount(),
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
    };
  }

  private pendingCount(): number {
    const m = this.pendingMemo;
    if (m && m.v === this.replica.version && m.sv === this.serverVecVersion) return m.n;
    let n = 0;
    for (const op of this.replica.ops.values()) if (op.seq > (this.serverVec.get(toHex(op.author)) ?? 0) && !this.serverHas.has(idOf(op))) n++;
    this.pendingMemo = { v: this.replica.version, sv: this.serverVecVersion, n };
    return n;
  }

  // ---- local events -----------------------------------------------------------------

  /** A local op was created and stored. Urgent ops go out immediately in their own frame; bulk is batched. */
  notifyLocalOp(op: Op): void {
    if (opClass(op.type) === 0) {
      for (const ls of this.links.values()) this.enqueueOps(ls, [op]);
    } else {
      this.scheduleBulk();
    }
    this.emit();
  }

  setPresence(p: Presence): void {
    this.ownPresence = p;
    const f = encodeFrame({ kind: K_PRESENCE, rid: this.rid, items: [p] });
    for (const ls of this.links.values()) this.enqueueFrame(ls, f, 0);
  }

  /** Ask every link to reconcile now (e.g. app came to foreground). */
  syncNow(): void {
    for (const ls of this.links.values()) this.poll(ls);
  }

  // ---- links ------------------------------------------------------------------------

  private linkUp(link: Link, transport: Transport) {
    const ls: LinkState = { link, transport, ready: false, peerVec: new Map(), sent: new Set(), q: [[], []], pumping: false };
    this.links.set(link.id, ls);
    this.poll(ls);
    this.emit();
  }

  private linkDown(link: Link) {
    this.links.delete(link.id);
    this.emit();
  }

  private poll(ls: LinkState) {
    const hello: Frame =
      ls.link.kind === 'server'
        ? { kind: K_HELLO, rid: this.rid, token: this.o.token, vector: this.replica.vector() }
        : { kind: K_SYNC, rid: this.rid, vector: this.replica.vector(), ops: [] };
    this.enqueueFrame(ls, encodeFrame(hello), 0);
    // request/response links learn about others' presence by sending ours (possibly an empty list)
    if (ls.transport.onPoll) this.enqueueFrame(ls, encodeFrame({ kind: K_PRESENCE, rid: this.rid, items: this.ownPresence ? [this.ownPresence] : [] }), 0);
    // a nearby phone learns where everyone we know of is, not only us
    if (ls.link.kind === 'peer' && this.replica.presence.size) {
      this.enqueueFrame(ls, encodeFrame({ kind: K_PRESENCE, rid: this.rid, items: [...this.replica.presence.values()].slice(0, 200) }), 0);
    }
  }

  private onFrame(link: Link, bytes: Uint8Array) {
    const ls = this.links.get(link.id);
    if (!ls) return;
    let f: Frame | null;
    try {
      f = decodeFrame(bytes);
    } catch {
      return; // malformed or unknown version: ignore (transport stays up)
    }
    if (!f || toHex(f.rid) !== toHex(this.rid)) return;
    if (link.kind === 'server') {
      this.lastSyncAt = (this.o.now ?? Date.now)();
      if (f.kind === K_SYNC || f.kind === K_OPS) for (const o of f.ops) this.serverHas.add(idOf(o));
    }
    switch (f.kind) {
      case K_SYNC:
        this.ingest(ls, f.ops);
        this.learnVector(ls, f.vector);
        ls.ready = true;
        this.pushBeyond(ls);
        break;
      case K_OPS:
        this.ingest(ls, f.ops);
        break;
      case K_VECTOR:
        this.learnVector(ls, f.vector);
        ls.ready = true;
        break;
      case K_PRESENCE:
        this.relayPresence(ls, f.items.filter((p) => this.replica.addPresence(p)));
        break;
      case K_HELLO: // a peer (not a server) asking us for what it lacks
        this.learnVector(ls, f.vector);
        ls.ready = true;
        this.pushBeyond(ls);
        break;
      case K_ERROR:
        this.lastError = `server error ${f.code}: ${f.msg}`;
        break;
    }
    this.emit();
  }

  /**
   * Store ops from `from` and pass the new ones on to every other link (store-and-forward): a phone that
   * hears a nearby phone over BLE forwards its ops to the server or to other nearby phones, so ops hop
   * across devices. Duplicates die out because each link remembers what it already got.
   */
  private ingest(from: LinkState, ops: Op[]) {
    for (const o of ops) from.sent.add(idOf(o)); // the sender has what it just sent us: never echo it back
    const fresh: Op[] = [];
    for (const op of ops) if (this.replica.add(op) === 'new') fresh.push(op);
    if (!fresh.length) return;
    this.o.onRemoteOps?.(fresh);
    const urgent = fresh.filter((o) => opClass(o.type) === 0);
    if (urgent.length) for (const ls of this.links.values()) if (ls !== from && ls.ready) this.enqueueOps(ls, urgent);
    if (urgent.length < fresh.length) this.scheduleBulk();
  }

  /** Newer presence records go on to the other links (a phone without internet still shows up via a neighbour). */
  private relayPresence(from: LinkState, items: Presence[]) {
    if (!items.length) return;
    const f = encodeFrame({ kind: K_PRESENCE, rid: this.rid, items });
    for (const ls of this.links.values()) if (ls !== from && ls.ready) this.enqueueFrame(ls, f, 0);
  }

  private learnVector(ls: LinkState, v: Vector) {
    for (const [a, n] of v) if (n > (ls.peerVec.get(a) ?? 0)) ls.peerVec.set(a, n);
    if (ls.link.kind === 'server') {
      let changed = false;
      for (const [a, n] of v) if (n > (this.serverVec.get(a) ?? 0)) {
        this.serverVec.set(a, n);
        changed = true;
      }
      if (changed) this.serverVecVersion++;
      if (changed) this.o.onServerVector?.(new Map(this.serverVec));
    }
  }

  // ---- sending ----------------------------------------------------------------------

  private scheduleBulk() {
    if (this.bulkTimer) return;
    this.bulkTimer = setTimeout(() => {
      this.bulkTimer = null;
      for (const ls of this.links.values()) if (ls.ready) this.pushBeyond(ls);
    }, this.o.bulkDelayMs ?? 400);
  }

  private pushBeyond(ls: LinkState) {
    this.enqueueOps(ls, this.replica.opsBeyond(ls.peerVec));
  }

  private enqueueOps(ls: LinkState, ops: Op[]) {
    const fresh = ops.filter((o) => !ls.sent.has(idOf(o)));
    if (!fresh.length) return;
    const budget = Math.max(1024, Math.min(ls.link.maxFrame, 48 * 1024) - 32);
    for (const cls of [0, 1] as const) {
      const group = fresh.filter((o) => (opClass(o.type) === 0 ? 0 : 1) === cls);
      let batch: Op[] = [];
      let size = 0;
      const flush = () => {
        if (!batch.length) return;
        this.enqueueFrame(ls, encodeFrame({ kind: K_OPS, rid: this.rid, ops: batch }), cls);
        batch = [];
        size = 0;
      };
      for (const o of group) {
        if (size + o.raw.length > budget) flush();
        batch.push(o);
        size += o.raw.length;
        ls.sent.add(idOf(o));
      }
      flush();
    }
  }

  private enqueueFrame(ls: LinkState, frame: Uint8Array, cls: 0 | 1) {
    ls.q[cls].push(frame);
    void this.pump(ls);
  }

  private async pump(ls: LinkState) {
    if (ls.pumping) return;
    ls.pumping = true;
    try {
      for (;;) {
        const frame = ls.q[0].shift() ?? ls.q[1].shift(); // urgent frames always overtake queued bulk
        if (!frame) break;
        try {
          await ls.link.send(frame);
        } catch (e) {
          this.lastError = e instanceof Error ? e.message : String(e);
          ls.q = [[], []];
          ls.sent.clear(); // forget what we thought was sent; the next HELLO re-derives it from vectors
          ls.ready = false;
          break;
        }
      }
    } finally {
      ls.pumping = false;
      this.emit();
    }
  }
}
