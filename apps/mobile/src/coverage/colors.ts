import type { CellState } from '../state/types';

export type HexStyle = { fill: string; stroke: string; width: number; dash?: number[] };

// Skala pokrycia z use case'ów: 0% jaskrawy zielony (opacity 0.2), 1-49% ciemny zielony,
// 50-99% pomarańczowy, 100% czarny. Dodatkowo: teren niedostępny (szary) i „do sprawdzenia” (fioletowa ramka).
export function cellStyle(c: CellState): HexStyle {
  if (c.flag === 'blocked') {
    return { fill: 'rgba(120,130,138,0.55)', stroke: '#5E6A72', width: 1.5, dash: [4, 4] };
  }
  let base: HexStyle;
  if (c.pct >= 100) base = { fill: 'rgba(16,24,32,0.78)', stroke: '#101820', width: 1 };
  else if (c.pct >= 50) base = { fill: 'rgba(255,138,0,0.6)', stroke: '#E67700', width: 1 };
  else if (c.pct >= 1) base = { fill: 'rgba(27,127,75,0.55)', stroke: '#1B7F4B', width: 1 };
  else base = { fill: 'rgba(0,230,118,0.2)', stroke: 'rgba(0,200,100,0.55)', width: 1 };
  if (c.flag === 'recheck') return { ...base, stroke: '#7C3AED', width: 2.5, dash: [6, 4] };
  return base;
}

export const LEGEND: { label: string; swatch: string; border?: string }[] = [
  { label: '0%, nieodwiedzone', swatch: '#00E676' },
  { label: '1-49%, sprawdzone pobieżnie', swatch: '#1B7F4B' },
  { label: '50-99%, sprawdzone w ponad połowie', swatch: '#FF8A00' },
  { label: '100%, całkowicie przeszukane', swatch: '#101820' },
  { label: 'Wymaga ponownego sprawdzenia', swatch: '#FFFFFF', border: '#7C3AED' },
  { label: 'Teren niedostępny', swatch: '#78828A' },
];
