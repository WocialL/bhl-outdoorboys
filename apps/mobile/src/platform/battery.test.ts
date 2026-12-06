import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Battery from 'expo-battery';

const hookState = vi.hoisted(() => ({
  value: null as number | null,
  cleanup: null as (() => void) | null,
}));

vi.mock('react', () => ({
  useState(initial: number | null) {
    return [hookState.value ?? initial, (next: number | null | ((previous: number | null) => number | null)) => {
      hookState.value = typeof next === 'function' ? next(hookState.value) : next;
    }];
  },
  useEffect(effect: () => void | (() => void)) {
    hookState.cleanup = effect() ?? null;
  },
}));

import { useBattery } from './battery';

beforeEach(() => {
  hookState.value = null;
  hookState.cleanup = null;
});

afterEach(() => {
  hookState.cleanup?.();
  hookState.cleanup = null;
  vi.restoreAllMocks();
});

describe('mobile battery level hook', () => {
  it('rounds the initial reading and subsequent updates to percentages', async () => {
    let update: ((event: { batteryLevel: number }) => void) | undefined;
    const remove = vi.fn();
    vi.spyOn(Battery, 'getBatteryLevelAsync').mockResolvedValue(0.579);
    vi.spyOn(Battery, 'addBatteryLevelListener').mockImplementation((listener) => {
      update = listener;
      return { remove };
    });

    expect(useBattery()).toBeNull();
    await vi.waitFor(() => expect(hookState.value).toBe(58));

    update?.({ batteryLevel: 0.244 });
    expect(hookState.value).toBe(24);
    update?.({ batteryLevel: -1 });
    expect(hookState.value).toBe(24);

    hookState.cleanup?.();
    hookState.cleanup = null;
    expect(remove).toHaveBeenCalledOnce();
  });

  it('keeps an unknown level when Expo reports an invalid reading or rejects', async () => {
    vi.spyOn(Battery, 'getBatteryLevelAsync').mockResolvedValueOnce(-1).mockRejectedValueOnce(new Error('unavailable'));
    vi.spyOn(Battery, 'addBatteryLevelListener').mockReturnValue({ remove: vi.fn() });

    expect(useBattery()).toBeNull();
    await Promise.resolve();
    await Promise.resolve();
    expect(hookState.value).toBeNull();

    hookState.cleanup?.();
    hookState.cleanup = null;
    expect(useBattery()).toBeNull();
    await Promise.resolve();
    await Promise.resolve();
    expect(hookState.value).toBeNull();
  });

  it('ignores a pending initial reading after unmount cleanup', async () => {
    let resolveLevel!: (value: number) => void;
    const remove = vi.fn();
    vi.spyOn(Battery, 'getBatteryLevelAsync').mockReturnValue(new Promise((resolve) => { resolveLevel = resolve; }));
    vi.spyOn(Battery, 'addBatteryLevelListener').mockReturnValue({ remove });

    useBattery();
    hookState.cleanup?.();
    hookState.cleanup = null;
    resolveLevel(0.8);
    await Promise.resolve();
    await Promise.resolve();

    expect(hookState.value).toBeNull();
    expect(remove).toHaveBeenCalledOnce();
  });
});
