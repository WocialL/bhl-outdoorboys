export { useDataMule } from './hooks/useDataMule'
export type {
  BleTrafficEntry,
  DataMuleActivity,
  DataMuleHook,
  NetworkMode,
  SimulatedBluetoothEncounter,
  TransmittedLogEntry,
} from './hooks/useDataMule'

export { default as DataMuleHudOverlay } from './components/DataMuleHudOverlay'
export { default as P2PExchangeModal } from './components/P2PExchangeModal'
export { default as SyncTestSandbox } from './components/SyncTestSandbox'

export {
  buildP2PSnapshotFrame,
  decodeBase64ToFrame,
  encodeFrameToBase64,
  enqueueFrame,
  generateSimulatedBluetoothPeerFrame,
  getDataMuleTelemetry,
  receiveP2PFrame,
} from './lib/syncEngine'
export { CoverageColor, WarningType } from './lib/syncEngine'
export type { AlertItem, DataMuleState, HexDelta, SyncFrame } from './lib/syncEngine'

export { createBotSwarm, stepBotSwarm } from './lib/botSimulator'
export type { P2PLinkEvent, SimulatedBot } from './lib/botSimulator'

export { syncFramesWithBackend } from './lib/apiSyncAdapter'
export type { BackendSyncMode, BackendSyncResult } from './lib/apiSyncAdapter'

export {
  createInitialBleStatus,
  isNativeBleSupported,
  SiatkaBle,
} from './lib/bleTransport'
export type {
  BleBroadcastResult,
  BleFrameReceivedEvent,
  BlePeerConnectionState,
  BlePeerInfo,
  BlePeerRole,
  BleStatus,
  SiatkaBlePlugin,
} from './lib/bleTransport'
