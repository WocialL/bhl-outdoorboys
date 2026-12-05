import { cellToLatLng, gridDisk, latLngToCell } from 'h3-js';
import { CellId, DISPLAY_RES, LEAF_RES, hexToCell } from './h3bits';

export interface Fix {
  lat: number;
  lng: number;
  acc: number; // metres
  t: number; // ms; any monotonic-ish local clock, used only to bound gaps and speed, never sent
}

export interface RecorderOptions {
  /** Cells whose centre lies within this distance of the walked line count as seen (default 10 m). */
  visibilityRadiusM: number;
  /** Fixes worse than this are ignored (default 30 m). */
  maxAccuracyM: number;
  /** Do not connect two fixes further apart in time than this (device was off / tunnel / vehicle). */
  maxGapMs: number;
  /** Do not connect fixes implying faster movement than this (GPS jump or vehicle). */
  maxSpeedMps: number;
  /** Interpolation step along the line. */
  stepM: number;
}

export const DEFAULT_RECORDER: RecorderOptions = { visibilityRadiusM: 10, maxAccuracyM: 30, maxGapMs: 90_000, maxSpeedMps: 6, stepM: 5 };

const R_EARTH = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const x = rad(bLng - aLng) * Math.cos(rad((aLat + bLat) / 2));
  const y = rad(bLat - aLat);
  return Math.sqrt(x * x + y * y) * R_EARTH;
}

/**
 * Turns a stream of GPS fixes into the set of res-12 H3 cells that were within visibility range.
 * One fix per ~10 s is ~14 m apart for a walker, so we interpolate between consecutive fixes and mark every
 * cell near the line instead of only the cell under each sample. Raw positions are never retained or sent.
 */
export class TrackRecorder {
  private last: Fix | null = null;
  constructor(private readonly opt: RecorderOptions = DEFAULT_RECORDER) {}

  reset(): void {
    this.last = null;
  }

  /** Returns every cell near the new segment (callers dedupe against known coverage). */
  ingest(fix: Fix): CellId[] {
    const o = this.opt;
    if (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lng) || Math.abs(fix.lat) > 90 || Math.abs(fix.lng) > 180) return [];
    if (!(fix.acc >= 0) || fix.acc > o.maxAccuracyM) return [];
    const prev = this.last;
    this.last = fix;
    const pts: [number, number][] = [[fix.lat, fix.lng]];
    if (prev) {
      const dt = fix.t - prev.t;
      const d = distanceM(prev.lat, prev.lng, fix.lat, fix.lng);
      if (dt > 0 && dt <= o.maxGapMs && d / (dt / 1000) <= o.maxSpeedMps) {
        const n = Math.max(1, Math.ceil(d / o.stepM));
        for (let i = 0; i < n; i++) {
          const f = i / n;
          pts.push([prev.lat + (fix.lat - prev.lat) * f, prev.lng + (fix.lng - prev.lng) * f]);
        }
      }
    }
    const out = new Set<string>();
    for (const [lat, lng] of pts) {
      const center = latLngToCell(lat, lng, LEAF_RES);
      for (const c of gridDisk(center, 1)) {
        if (out.has(c)) continue;
        const [cl, cg] = cellToLatLng(c);
        if (c === center || distanceM(lat, lng, cl, cg) <= o.visibilityRadiusM) out.add(c);
      }
    }
    return [...out].map(hexToCell);
  }
}

export const displayCellOf = (lat: number, lng: number): string => latLngToCell(lat, lng, DISPLAY_RES);
