import { Op, decodeOp } from './ops';

/**
 * Durable local database. Implementations: MemoryStore (tests, bots), SQLite (apps/mobile).
 * `putOp` MUST resolve only after the data is durable: a device never forgets an op it has used or sent.
 */
export interface OpStore {
  loadOps(): Promise<Uint8Array[]>;
  putOp(raw: Uint8Array): Promise<void>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
}

export class MemoryStore implements OpStore {
  ops: Uint8Array[] = [];
  meta = new Map<string, string>();
  async loadOps() {
    return this.ops.map((raw) => raw.slice());
  }
  async putOp(raw: Uint8Array) {
    this.ops.push(raw.slice());
  }
  async getMeta(k: string) {
    return this.meta.get(k) ?? null;
  }
  async setMeta(k: string, v: string) {
    this.meta.set(k, v);
  }
}

export async function loadStoredOps(store: OpStore): Promise<Op[]> {
  const out: Op[] = [];
  for (const raw of await store.loadOps()) {
    try {
      out.push(decodeOp(raw));
    } catch {
      /* skip corrupt row */
    }
  }
  return out;
}
