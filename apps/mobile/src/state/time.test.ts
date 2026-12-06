import { describe, expect, it } from 'vitest';
import { ago } from './time';

describe('mobile relative time labels', () => {
  const now = 1_700_000_000_000;

  it('uses the recent label for timestamps less than one minute old or in the future', () => {
    expect(ago(now - 59_999, now)).toBe('przed chwilą');
    expect(ago(now + 60_000, now)).toBe('przed chwilą');
  });

  it('shows minutes below one hour and whole hours afterwards', () => {
    expect(ago(now - 60_000, now)).toBe('1 min temu');
    expect(ago(now - 59 * 60_000, now)).toBe('59 min temu');
    expect(ago(now - 60 * 60_000, now)).toBe('1 h temu');
    expect(ago(now - 125 * 60_000, now)).toBe('2 h temu');
  });
});
