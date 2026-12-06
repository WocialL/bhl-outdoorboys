import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Location from 'expo-location';
import { registeredTasks } from '../../test-mocks/expo-task-manager';
import { startGps, stopGps } from './gps';

const TASK = 'hextrop-gps-track';

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(Location, 'requestForegroundPermissionsAsync').mockResolvedValue({ status: 'granted' } as never);
  vi.spyOn(Location, 'requestBackgroundPermissionsAsync').mockResolvedValue({ status: 'denied' } as never);
  vi.spyOn(Location, 'hasStartedLocationUpdatesAsync').mockResolvedValue(false);
  vi.spyOn(Location, 'watchPositionAsync');
});

afterEach(async () => {
  await stopGps();
  vi.restoreAllMocks();
});

describe('mobile GPS permissions and lifecycle', () => {
  it('denies tracking when foreground location permission is refused', async () => {
    vi.spyOn(Location, 'requestForegroundPermissionsAsync').mockResolvedValue({ status: 'denied' } as never);
    const callback = vi.fn();

    await expect(startGps(callback)).resolves.toBe('denied');
    expect(Location.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
    expect(Location.watchPositionAsync).not.toHaveBeenCalled();
  });

  it('falls back to foreground updates when background permission is unavailable', async () => {
    let update: ((location: never) => void) | undefined;
    const remove = vi.fn();
    vi.spyOn(Location, 'watchPositionAsync').mockImplementation(async (_options: never, listener: never) => {
      update = listener as (location: never) => void;
      return { remove } as never;
    });
    const onFix = vi.fn();

    await expect(startGps(onFix)).resolves.toBe('foreground-only');
    update?.({ coords: { latitude: 52.3, longitude: 20.56, accuracy: null }, timestamp: 123 } as never);
    expect(onFix).toHaveBeenCalledWith({ lat: 52.3, lng: 20.56, acc: 99, t: 123 });

    await stopGps();
    expect(remove).toHaveBeenCalledOnce();
    expect(Location.hasStartedLocationUpdatesAsync).toHaveBeenCalledWith(TASK);
  });

  it('uses background tasks when allowed and ignores task errors or empty payloads', async () => {
    vi.spyOn(Location, 'requestBackgroundPermissionsAsync').mockResolvedValue({ status: 'granted' } as never);
    const start = vi.spyOn(Location, 'startLocationUpdatesAsync').mockResolvedValue(undefined as never);
    const stop = vi.spyOn(Location, 'stopLocationUpdatesAsync').mockResolvedValue(undefined as never);
    vi.spyOn(Location, 'hasStartedLocationUpdatesAsync').mockResolvedValue(true);
    const onFix = vi.fn();

    await expect(startGps(onFix)).resolves.toBe('tracking');
    expect(start).toHaveBeenCalledWith(TASK, expect.objectContaining({ timeInterval: 10_000, distanceInterval: 5 }));

    const task = registeredTasks.get(TASK);
    expect(task).toBeTypeOf('function');
    await task?.({ error: new Error('task error'), data: { locations: [] } });
    await task?.({ data: null });
    await task?.({ data: { locations: [{ coords: { latitude: 52.3, longitude: 20.56, accuracy: 3 }, timestamp: 456 }] } });
    expect(onFix).toHaveBeenCalledOnce();
    expect(onFix).toHaveBeenCalledWith({ lat: 52.3, lng: 20.56, acc: 3, t: 456 });

    await stopGps();
    expect(stop).toHaveBeenCalledWith(TASK);
  });
});
