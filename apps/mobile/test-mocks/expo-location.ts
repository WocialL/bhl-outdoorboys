export const Accuracy = { Balanced: 'balanced', High: 'high' };
export const ActivityType = { Fitness: 'fitness' };

export async function requestForegroundPermissionsAsync() {
  return { status: 'denied' };
}

export async function requestBackgroundPermissionsAsync() {
  return { status: 'denied' };
}

export async function startLocationUpdatesAsync(_task: string, _options: Record<string, unknown>) {}
export async function watchPositionAsync(_options: Record<string, unknown>, _listener: (location: unknown) => void) {
  return { remove() {} };
}
export async function hasStartedLocationUpdatesAsync(_task: string) {
  return false;
}
export async function stopLocationUpdatesAsync(_task: string) {}
export async function getLastKnownPositionAsync(_options?: Record<string, unknown>) {
  return null;
}
export async function getCurrentPositionAsync(_options?: Record<string, unknown>) {
  return { coords: { latitude: 0, longitude: 0 } };
}
