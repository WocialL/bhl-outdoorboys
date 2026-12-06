export async function getBatteryLevelAsync() {
  return -1;
}

export function addBatteryLevelListener(_listener: (event: { batteryLevel: number }) => void) {
  return { remove() {} };
}
