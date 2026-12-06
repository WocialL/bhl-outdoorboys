import { EventSubscription, requireOptionalNativeModule } from 'expo';

export type BleState = 'on' | 'off' | 'idle' | 'unauthorized' | 'unsupported';

export interface BleEvents {
  peerConnected: (e: { peerId: string; role: 'central' | 'peripheral' }) => void;
  peerDisconnected: (e: { peerId: string; reason: string }) => void;
  /** data: one frame, base64 */
  message: (e: { peerId: string; data: string }) => void;
  state: (e: { state: BleState; advertising: boolean; scanning: boolean; peers: number }) => void;
}

interface NativeBle {
  isSupported(): boolean;
  start(serviceUuid: string, localId: string): Promise<void>;
  stop(): Promise<void>;
  send(peerId: string, base64: string): Promise<void>;
  addListener<K extends keyof BleEvents>(event: K, listener: BleEvents[K]): EventSubscription;
}

/** null when the app was built without the native module (e.g. Expo Go): P2P is then simply unavailable. */
export const HextropBle = requireOptionalNativeModule<NativeBle>('HextropBle');
