export let stateValues: unknown[] = [];
let stateCursor = 0;
export const effects: (() => unknown)[] = [];

export function beginRender(seed: unknown[] = []) {
  stateValues = seed.slice();
  stateCursor = 0;
  effects.length = 0;
}

export function rerender() {
  stateCursor = 0;
  effects.length = 0;
}

export function useState<T>(initial: T): [T, (next: T | ((previous: T) => T)) => void] {
  const index = stateCursor++;
  if (!(index in stateValues)) stateValues[index] = initial;
  return [stateValues[index] as T, (next) => {
    stateValues[index] = typeof next === 'function' ? (next as (previous: T) => T)(stateValues[index] as T) : next;
  }];
}

export function useMemo<T>(factory: () => T, _deps?: unknown[]): T {
  return factory();
}

export function useCallback<T extends (...args: any[]) => any>(callback: T, _deps?: unknown[]): T {
  return callback;
}

export function useRef<T>(current: T) {
  return { current };
}

export function useEffect(effect: () => unknown, _deps?: unknown[]) {
  effects.push(effect);
}
