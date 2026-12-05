// Rdzeń logiki pokrycia, niezależny od mapy. Tę samą logikę przeniesiecie do aplikacji mobilnej.

/** Zbiór tylko rosnący (G-Set CRDT): scalanie to suma zbiorów, więc nie ma konfliktów. */
export class CoverageSet {
  readonly cells = new Set<string>();
  constructor(public readonly deviceId: string) {}

  add(cell: string): void {
    this.cells.add(cell);
  }

  /** Scala cudze komórki. Operacja jest idempotentna i przemienna. Zwraca liczbę nowych komórek. */
  merge(other: Iterable<string>): number {
    let added = 0;
    for (const c of other) {
      if (!this.cells.has(c)) {
        this.cells.add(c);
        added++;
      }
    }
    return added;
  }

  get size(): number {
    return this.cells.size;
  }

  clear(): void {
    this.cells.clear();
  }
}

const toBig = (id: string): bigint => BigInt('0x' + id);
const toId = (b: bigint): string => b.toString(16).padStart(15, '0');

/** Kodowanie do przesyłania: posortowane indeksy H3, różnice (delta) zapisane jako varint. */
export function encodeCells(cells: Iterable<string>): Uint8Array {
  const sorted = [...cells].map(toBig).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const out: number[] = [];
  let prev = 0n;
  for (const v of sorted) {
    let d = v - prev;
    prev = v;
    while (d >= 0x80n) {
      out.push(Number(d & 0x7fn) | 0x80);
      d >>= 7n;
    }
    out.push(Number(d));
  }
  return Uint8Array.from(out);
}

export function decodeCells(buf: Uint8Array): string[] {
  const res: string[] = [];
  let prev = 0n;
  let cur = 0n;
  let shift = 0n;
  for (const b of buf) {
    cur |= BigInt(b & 0x7f) << shift;
    if (b & 0x80) {
      shift += 7n;
    } else {
      prev += cur;
      res.push(toId(prev));
      cur = 0n;
      shift = 0n;
    }
  }
  return res;
}
