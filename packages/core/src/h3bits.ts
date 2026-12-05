// H3 index helpers implemented with bit arithmetic only, so Go/Swift/Kotlin can mirror them without an H3 library.
// Layout (64 bits): [0 reserved][4 mode][3 reserved][4 res][7 base cell][15 x 3-bit digits].

export const LEAF_RES = 12; // cells carried in COVER ops
export const DISPLAY_RES = 11; // cells shown in the UI and used for manual overrides
export const CHILDREN_PER_DISPLAY_CELL = 7;

export type CellId = bigint;

export function cellRes(c: CellId): number {
  return Number((c >> 52n) & 0xfn);
}

export function isValidCell(c: CellId, res: number): boolean {
  if (c < 0n || c >= 1n << 64n) return false;
  if ((c >> 63n) !== 0n) return false;
  if (((c >> 59n) & 0xfn) !== 1n) return false;
  if (((c >> 56n) & 0x7n) !== 0n) return false;
  if (Number((c >> 52n) & 0xfn) !== res) return false;
  if (Number((c >> 45n) & 0x7fn) > 121) return false;
  for (let r = 1; r <= 15; r++) {
    const d = Number((c >> BigInt(3 * (15 - r))) & 7n);
    if (r <= res ? d > 6 : d !== 7) return false;
  }
  return true;
}

/** Parent at a coarser resolution (res < cellRes(c)). */
export function parentOf(c: CellId, res: number): CellId {
  const cleared = c & ~(0xfn << 52n);
  const withRes = cleared | (BigInt(res) << 52n);
  return withRes | ((1n << BigInt(3 * (15 - res))) - 1n);
}

export const cellToHex = (c: CellId): string => c.toString(16).padStart(15, '0');
export const hexToCell = (h: string): CellId => BigInt('0x' + h);
