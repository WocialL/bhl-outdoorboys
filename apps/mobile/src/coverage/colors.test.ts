import { describe, expect, it } from 'vitest';
import { cellStyle, LEGEND } from './colors';

describe('mobile coverage colors', () => {
  it.each([
    [{ pct: 0, flag: 'none' }, 'rgba(0,230,118,0.2)', 'rgba(0,200,100,0.55)'],
    [{ pct: 1, flag: 'none' }, 'rgba(27,127,75,0.55)', '#1B7F4B'],
    [{ pct: 50, flag: 'none' }, 'rgba(255,138,0,0.6)', '#E67700'],
    [{ pct: 100, flag: 'none' }, 'rgba(16,24,32,0.78)', '#101820'],
  ] as const)('maps %o to the expected fill and border', (cell, fill, stroke) => {
    expect(cellStyle(cell)).toMatchObject({ fill, stroke, width: 1 });
  });

  it('keeps blocked terrain grey and dashed at any coverage percentage', () => {
    expect(cellStyle({ pct: 100, flag: 'blocked' })).toEqual({
      fill: 'rgba(120,130,138,0.55)',
      stroke: '#5E6A72',
      width: 1.5,
      dash: [4, 4],
    });
  });

  it('adds a purple dashed border for cells that need rechecking', () => {
    expect(cellStyle({ pct: 60, flag: 'recheck' })).toMatchObject({
      fill: 'rgba(255,138,0,0.6)',
      stroke: '#7C3AED',
      width: 2.5,
      dash: [6, 4],
    });
  });

  it('exposes a legend entry for each coverage and availability state', () => {
    expect(LEGEND).toHaveLength(6);
    expect(LEGEND.map(({ label }) => label)).toContain('Teren niedostępny');
    expect(LEGEND.find(({ label }) => label === 'Wymaga ponownego sprawdzenia')?.border).toBe('#7C3AED');
  });
});
