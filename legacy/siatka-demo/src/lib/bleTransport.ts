import { Capacitor, registerPlugin } from '@capacitor/core'
import type { Plugin, PluginListenerHandle } from '@capacitor/core'

export type BlePeerRole = 'central' | 'peripheral'
export type BlePeerConnectionState = 'discovered' | 'connecting' | 'connected'

export type BlePeerInfo = {
  peerId: string
  role: BlePeerRole
  state: BlePeerConnectionState
  callsign: string
  rssi?: number
  userId?: number
  mtu?: number
}

export type BleStatus = {
  isRunning: boolean
  isScanning: boolean
  isAdvertising: boolean
  centralState: string
  peripheralState: string
  authorization: string
  localUserId: number
  localCallsign: string
  peers: BlePeerInfo[]
}

export type BleFrameReceivedEvent = {
  base64: string
  byteLength: number
  messageId: number
  fromPeerId: string
  fromUserId?: number
  fromCallsign?: string
  rssi?: number
  transport: 'BLE_WRITE' | 'BLE_NOTIFY'
}

export type BleBroadcastResult = {
  messageId: number
  byteLength: number
  peerCount: number
}

export interface SiatkaBlePlugin extends Plugin {
  start(options?: { userId?: number; callsign?: string }): Promise<BleStatus>
  stop(): Promise<BleStatus>
  setLocalIdentity(options: { userId: number; callsign?: string }): Promise<void>
  broadcastFrame(options: { base64: string }): Promise<BleBroadcastResult>
  sendFrameToPeer(options: { peerId: string; base64: string }): Promise<BleBroadcastResult>
  getStatus(): Promise<BleStatus>
  addListener(eventName: 'stateChanged', listenerFunc: (status: BleStatus) => void): Promise<PluginListenerHandle>
  addListener(eventName: 'peersChanged', listenerFunc: (payload: { peers: BlePeerInfo[] }) => void): Promise<PluginListenerHandle>
  addListener(eventName: 'peerConnected', listenerFunc: (peer: BlePeerInfo) => void): Promise<PluginListenerHandle>
  addListener(eventName: 'frameReceived', listenerFunc: (event: BleFrameReceivedEvent) => void): Promise<PluginListenerHandle>
  addListener(eventName: 'bleError', listenerFunc: (payload: { message: string }) => void): Promise<PluginListenerHandle>
}

export const SiatkaBle = registerPlugin<SiatkaBlePlugin>('SiatkaBle')

export function createInitialBleStatus(localUserId = 1): BleStatus {
  return {
    isRunning: false,
    isScanning: false,
    isAdvertising: false,
    centralState: isNativeBleSupported() ? 'uninitialized' : 'web_unavailable',
    peripheralState: isNativeBleSupported() ? 'uninitialized' : 'web_unavailable',
    authorization: isNativeBleSupported() ? 'not_determined' : 'unavailable',
    localUserId,
    localCallsign: `Ratownik #${localUserId}`,
    peers: [],
  }
}

export function isNativeBleSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios'
}
