import { useEffect, useState } from 'react';
import * as Battery from 'expo-battery';

/** Real battery level in percent, or null while unknown. */
export function useBattery(): number | null {
  const [level, setLevel] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    Battery.getBatteryLevelAsync().then((l) => alive && l >= 0 && setLevel(Math.round(l * 100))).catch(() => {});
    const sub = Battery.addBatteryLevelListener(({ batteryLevel }) => batteryLevel >= 0 && setLevel(Math.round(batteryLevel * 100)));
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return level;
}
