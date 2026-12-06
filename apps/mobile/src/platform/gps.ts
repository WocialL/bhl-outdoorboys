import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import type { Fix } from '@hextrop/core';

const TASK = 'hextrop-gps-track';
let sink: ((fix: Fix) => void) | null = null;
let fgSub: Location.LocationSubscription | null = null;

// Background delivery (screen off / pocket). The task runs in the same JS runtime as the app, so the active session's
// sink is reachable. iOS needs "Always" permission for this; without it we fall back to foreground-only updates.
TaskManager.defineTask(TASK, async ({ data, error }) => {
  if (error || !data) return;
  const { locations } = data as { locations: Location.LocationObject[] };
  for (const l of locations) sink?.({ lat: l.coords.latitude, lng: l.coords.longitude, acc: l.coords.accuracy ?? 99, t: l.timestamp });
});

export type GpsState = 'tracking' | 'foreground-only' | 'denied';

export async function startGps(onFix: (fix: Fix) => void): Promise<GpsState> {
  sink = onFix;
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return 'denied';
  const bg = await Location.requestBackgroundPermissionsAsync().catch(() => ({ status: 'denied' }));
  if (bg.status === 'granted') {
    await Location.startLocationUpdatesAsync(TASK, {
      accuracy: Location.Accuracy.High,
      timeInterval: 10_000, // Android; iOS ignores it
      distanceInterval: 5, // metres: standing still costs no wake-ups
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      activityType: Location.ActivityType.Fitness,
      foregroundService: { notificationTitle: 'Hextrop', notificationBody: 'Zapisywanie pokrycia terenu' },
    });
    return 'tracking';
  }
  fgSub = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.High, timeInterval: 10_000, distanceInterval: 5 },
    (l) => onFix({ lat: l.coords.latitude, lng: l.coords.longitude, acc: l.coords.accuracy ?? 99, t: l.timestamp }),
  );
  return 'foreground-only';
}

export async function stopGps(): Promise<void> {
  sink = null;
  fgSub?.remove();
  fgSub = null;
  if (await Location.hasStartedLocationUpdatesAsync(TASK).catch(() => false)) await Location.stopLocationUpdatesAsync(TASK);
}
