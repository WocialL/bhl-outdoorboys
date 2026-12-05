import { cmpBytes, toHex } from './bytes';
import { Presence, Vector, verifyPresence } from './frames';
import { CHILDREN_PER_DISPLAY_CELL, DISPLAY_RES, cellToHex, parentOf } from './h3bits';
import { OP_ALERT, OP_COVER, OP_MANUAL, OP_RESOLVE, AlertKind, ManualMode, Op, idOf, opClass, parseOp, verifyOp, opKey } from './ops';
import { Room, RoomKeys } from './room';

export interface AlertRecord {
  id: string; // "authorHex:seq"
  author: Uint8Array;
  seq: number;
  lc: number;
  kind: AlertKind;
  pos: { lat: number; lng: number } | null;
  t: number; // sender wall clock, display only
  note: string;
}

export interface ManualEntry {
  mode: ManualMode;
  lc: number;
  author: Uint8Array;
  seq: number;
}

export type CellFlag = 'none' | 'recheck' | 'blocked';
export interface CellView {
  n: number; // covered res-12 children
  pct: number; // derived, never stored or sent
  flag: CellFlag;
}

export type AddResult = 'new' | 'dup' | 'replaced' | 'invalid';

/** Canonical, order-independent snapshot used by tests and shared vectors. */
export interface CanonicalState {
  cover: string[];
  manual: { cell: string; mode: number; lc: number; author: string }[];
  alerts: string[];
  resolved: string[];
}

/**
 * A replica holds the set of ops and the state derived from it.
 * All updates are commutative/idempotent, so the result depends only on the SET of ops (see PROTOCOL.md section 5).
 */
export class Replica {
  readonly ops = new Map<string, Op>();
  readonly presence = new Map<string, Presence>();
  /** hex(res-12 cell) */
  cover = new Set<string>();
  /** hex(res-11 cell) -> number of covered children */
  private childCount = new Map<string, number>();
  manual = new Map<string, ManualEntry>();
  private alertsAll = new Map<string, AlertRecord>();
  resolved = new Set<string>();
  /** author hex -> seqs held (for contiguity) */
  private upTo = new Map<string, number>();
  private held = new Map<string, Set<number>>();
  maxLc = 0;
  version = 0;
  private listeners = new Set<() => void>();

  constructor(readonly room: Room, readonly keys: RoomKeys) {}

  subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  private bump() {
    this.version++;
    this.listeners.forEach((f) => f());
  }

  /** Add a (possibly foreign) op. Verifies the tag unless `trusted`. */
  add(op: Op, trusted = false): AddResult {
    if (!trusted && !verifyOp(this.keys, this.room.rid, op)) return 'invalid';
    const id = idOf(op);
    const old = this.ops.get(id);
    if (old) {
      if (cmpBytes(op.raw, old.raw) < 0) {
        this.ops.set(id, op);
        this.rebuild();
        this.bump();
        return 'replaced';
      }
      return 'dup';
    }
    this.ops.set(id, op);
    this.track(op);
    this.apply(op);
    this.bump();
    return 'new';
  }

  addMany(ops: Iterable<Op>, trusted = false): number {
    let n = 0;
    const before = this.listeners;
    this.listeners = new Set(); // coalesce notifications
    try {
      for (const op of ops) if (this.add(op, trusted) === 'new') n++;
    } finally {
      this.listeners = before;
    }
    if (n) this.listeners.forEach((f) => f());
    return n;
  }

  private track(op: Op) {
    const a = toHex(op.author);
    let set = this.held.get(a);
    if (!set) this.held.set(a, (set = new Set()));
    set.add(op.seq);
    let u = this.upTo.get(a) ?? 0;
    while (set.has(u + 1)) {
      u++;
      set.delete(u); // contiguous prefix no longer needs tracking
    }
    this.upTo.set(a, u);
    if (op.lc > this.maxLc) this.maxLc = op.lc;
  }

  private apply(op: Op) {
    const p = parseOp(op);
    if (!p) return; // unknown or malformed: stored and relayed, no effect
    switch (p.type) {
      case OP_COVER:
        for (const c of p.cells) {
          const h = cellToHex(c);
          if (this.cover.has(h)) continue;
          this.cover.add(h);
          const parent = cellToHex(parentOf(c, DISPLAY_RES));
          this.childCount.set(parent, (this.childCount.get(parent) ?? 0) + 1);
        }
        break;
      case OP_MANUAL: {
        const h = cellToHex(p.cell);
        const cur = this.manual.get(h);
        if (!cur || cmpOrder(op.lc, op.author, op.seq, cur.lc, cur.author, cur.seq) > 0) this.manual.set(h, { mode: p.mode, lc: op.lc, author: op.author, seq: op.seq });
        break;
      }
      case OP_ALERT: {
        const id = idOf(op);
        this.alertsAll.set(id, { id, author: op.author, seq: op.seq, lc: op.lc, kind: p.kind, pos: p.pos, t: p.t, note: p.note });
        break;
      }
      case OP_RESOLVE:
        this.resolved.add(opKey(p.author, p.seq));
        break;
    }
  }

  private rebuild() {
    this.cover = new Set();
    this.childCount = new Map();
    this.manual = new Map();
    this.alertsAll = new Map();
    this.resolved = new Set();
    this.upTo = new Map();
    this.held = new Map();
    this.maxLc = 0;
    for (const op of this.ops.values()) {
      this.track(op);
      this.apply(op);
    }
  }

  // ---- presence (ephemeral, LWW by pn) ----

  addPresence(p: Presence, trusted = false): boolean {
    if (!trusted && !verifyPresence(this.keys, this.room.rid, p)) return false;
    const a = toHex(p.author);
    const cur = this.presence.get(a);
    if (cur && cur.pn >= p.pn) return false;
    this.presence.set(a, p);
    this.bump();
    return true;
  }

  // ---- version vectors ----

  vector(): Vector {
    return new Map(this.upTo);
  }

  /** Ops the peer (described by `peer`) lacks, most urgent first. */
  opsBeyond(peer: Vector): Op[] {
    const out: Op[] = [];
    for (const op of this.ops.values()) if (op.seq > (peer.get(toHex(op.author)) ?? 0)) out.push(op);
    return sortForSend(out);
  }

  countBeyond(peer: Vector): number {
    let n = 0;
    for (const op of this.ops.values()) if (op.seq > (peer.get(toHex(op.author)) ?? 0)) n++;
    return n;
  }

  nextLc(): number {
    return this.maxLc + 1;
  }

  // ---- derived views ----

  get alerts(): AlertRecord[] {
    const out: AlertRecord[] = [];
    for (const a of this.alertsAll.values()) if (!this.resolved.has(a.id)) out.push(a);
    return out.sort((x, y) => x.lc - y.lc || cmpBytes(x.author, y.author) || x.seq - y.seq);
  }

  cellView(cell11Hex: string): CellView {
    const n = this.childCount.get(cell11Hex) ?? 0;
    const auto = Math.floor((100 * n) / CHILDREN_PER_DISPLAY_CELL);
    const m = this.manual.get(cell11Hex);
    switch (m?.mode) {
      case 1:
        return { n, pct: 100, flag: 'none' };
      case 2:
        return { n, pct: Math.min(auto, 99), flag: 'recheck' };
      case 3:
        return { n, pct: auto, flag: 'blocked' };
      default:
        return { n, pct: auto, flag: 'none' };
    }
  }

  /** res-11 cells that have any coverage or manual entry. */
  touchedCells(): string[] {
    const s = new Set<string>(this.childCount.keys());
    for (const [k, v] of this.manual) if (v.mode !== 0) s.add(k);
    return [...s];
  }

  canonical(): CanonicalState {
    return {
      cover: [...this.cover].sort(),
      manual: [...this.manual.entries()]
        .filter(([, v]) => v.mode !== 0)
        .map(([cell, v]) => ({ cell, mode: v.mode, lc: v.lc, author: toHex(v.author) }))
        .sort((a, b) => (a.cell < b.cell ? -1 : 1)),
      alerts: this.alerts.map((a) => a.id).sort(),
      resolved: [...this.resolved].sort(),
    };
  }
}

/** Total order over ops: (lc, author bytes, seq). seq only matters for a misbehaving author reusing an lc. */
function cmpOrder(lc1: number, a1: Uint8Array, s1: number, lc2: number, a2: Uint8Array, s2: number): number {
  if (lc1 !== lc2) return lc1 < lc2 ? -1 : 1;
  const c = cmpBytes(a1, a2);
  return c !== 0 ? c : s1 === s2 ? 0 : s1 < s2 ? -1 : 1;
}

export function sortForSend(ops: Op[]): Op[] {
  return ops.sort((a, b) => opClass(a.type) - opClass(b.type) || cmpBytes(a.author, b.author) || a.seq - b.seq);
}
