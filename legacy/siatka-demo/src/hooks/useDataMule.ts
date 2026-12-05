import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PluginListenerHandle } from '@capacitor/core'
import {
  buildP2PSnapshotFrame,
  CoverageColor,
  createEmptyDataMuleState,
  decodeBase64ToFrame,
  enqueueFrame,
  encodeFrameToBase64,
  generateSimulatedBluetoothPeerFrame,
  getDataMuleTelemetry,
  WarningType,
} from '../lib/syncEngine'
import type { DataMuleState, SyncFrame } from '../lib/syncEngine'
import {
  clearPersistedState,
  getPersistenceBackend,
  loadPersistedState,
  savePersistedState,
} from '../lib/offlineStorage'
import type { PersistenceBackend } from '../lib/offlineStorage'
import { syncFramesWithBackend } from '../lib/apiSyncAdapter'
import type { BackendSyncMode } from '../lib/apiSyncAdapter'
import {
  createInitialBleStatus,
  isNativeBleSupported,
  SiatkaBle,
} from '../lib/bleTransport'
import type {
  BleBroadcastResult,
  BleStatus,
} from '../lib/bleTransport'

export type NetworkMode = 'OFFLINE' | 'LORA_SLOW' | 'GSM_ONLINE'

export type TransmittedLogEntry = {
  id: string
  frame: SyncFrame
  networkMode: Exclude<NetworkMode, 'OFFLINE'>
  transmittedAt: number
  deliveryMode?: BackendSyncMode
}

export type DataMuleActivity = {
  id: string
  frame: SyncFrame
  source: 'P2P' | 'BLE' | 'LOCAL'
}

export type SimulatedBluetoothEncounter = {
  peerId: number
  rssi: number
  distanceMeters: number
  sectorsCount: number
}

export type BleTrafficEntry = {
  id: string
  direction: 'TX' | 'RX'
  peerLabel: string
  byteLength: number
  messageId: number
  frame: SyncFrame
  timestamp: number
  transport?: 'BLE_WRITE' | 'BLE_NOTIFY'
}

export type DataMuleHook = {
  state: DataMuleState
  outboxFrames: SyncFrame[]
  telemetry: ReturnType<typeof getDataMuleTelemetry>
  networkMode: NetworkMode
  setNetworkMode: (mode: NetworkMode) => void
  isHydrated: boolean
  storageBackend: PersistenceBackend
  lastTransmittedLog: TransmittedLogEntry[]
  lastActivity: DataMuleActivity | null
  bleAvailable: boolean
  bleStatus: BleStatus
  bleAutoSync: boolean
  setBleAutoSync: (enabled: boolean) => void
  bleLastError: string | null
  bleTrafficLog: BleTrafficEntry[]
  startBleP2P: () => Promise<void>
  stopBleP2P: () => Promise<void>
  broadcastOutboxOverBle: () => Promise<BleBroadcastResult[]>
  recordSectorVisit: (h3Index: string, color: CoverageColor, isManual?: boolean) => SyncFrame
  triggerEmergencyAlert: (warning: 1 | 2 | 3, lat: number, lng: number, h3Index?: string) => SyncFrame
  receivePeerFrameBase64: (base64: string) => SyncFrame
  simulateBluetoothEncounter: () => SimulatedBluetoothEncounter
  enqueueFrames: (frames: SyncFrame[]) => void
  resetAllData: () => Promise<void>
  flushOutboxNow: () => Promise<BackendSyncMode | null>
}

function frameSignature(frame: SyncFrame): string {
  const deltaKey = frame.deltas
    .map((delta) => `${delta.h3Index}:${delta.color}:${delta.isManual ? 1 : 0}`)
    .join(',')
  return `${frame.userId}_${frame.timestamp}_${frame.warning}_${deltaKey}`
}

function collectFramesForBleSync(userId: number, state: DataMuleState, includeEmptySnapshot: boolean): SyncFrame[] {
  const frames = [...state.outboxFrames]
  const hasOwnSnapshot = frames.some((frame) => frame.userId === userId)
  const hasLocalState = Object.keys(state.sectors).length > 0 || Object.keys(state.alerts).length > 0
  if ((!hasOwnSnapshot && hasLocalState) || (frames.length === 0 && includeEmptySnapshot)) {
    frames.push(buildP2PSnapshotFrame(userId, state))
  }
  return frames.slice(0, 20)
}

export function useDataMule(currentUserId: number, roomCode = 'default'): DataMuleHook {
  const [state, setState] = useState<DataMuleState>(() => createEmptyDataMuleState())
  const [isHydrated, setIsHydrated] = useState(false)
  const [networkMode, setNetworkMode] = useState<NetworkMode>('OFFLINE')
  const [storageBackend, setStorageBackend] = useState<PersistenceBackend>(() => getPersistenceBackend())
  const [lastTransmittedLog, setLastTransmittedLog] = useState<TransmittedLogEntry[]>([])
  const [lastActivity, setLastActivity] = useState<DataMuleActivity | null>(null)
  const bleAvailable = useMemo(() => isNativeBleSupported(), [])
  const [bleStatus, setBleStatus] = useState<BleStatus>(() => createInitialBleStatus(currentUserId))
  const [bleAutoSync, setBleAutoSync] = useState(true)
  const [bleLastError, setBleLastError] = useState<string | null>(null)
  const [bleTrafficLog, setBleTrafficLog] = useState<BleTrafficEntry[]>([])
  const stateRef = useRef(state)
  const currentUserIdRef = useRef(currentUserId)
  const bleStatusRef = useRef(bleStatus)
  const bleAutoSyncRef = useRef(bleAutoSync)
  const sentSignaturesByPeerRef = useRef<Map<string, Set<string>>>(new Map())
  const autoStartedBleRef = useRef(false)
  const timestampCursor = useRef(Math.floor(Date.now() / 1000) - 1)
  const skipNextPersist = useRef(false)
  const isFlushingRef = useRef(false)

  currentUserIdRef.current = currentUserId
  bleStatusRef.current = bleStatus
  bleAutoSyncRef.current = bleAutoSync

  const announceActivity = useCallback((frame: SyncFrame, source: DataMuleActivity['source']) => {
    setLastActivity({ id: `${Date.now()}_${Math.random().toString(36).slice(2)}`, frame, source })
  }, [])

  const commitState = useCallback((update: (current: DataMuleState) => DataMuleState) => {
    const next = update(stateRef.current)
    stateRef.current = next
    setState(next)
  }, [])

  const nextTimestamp = useCallback(() => {
    timestampCursor.current = Math.max(Math.floor(Date.now() / 1000), timestampCursor.current + 1)
    return timestampCursor.current
  }, [])

  useEffect(() => {
    let active = true
    loadPersistedState().then((saved) => {
      if (!active) return
      stateRef.current = saved
      setState(saved)
      setStorageBackend(getPersistenceBackend())
      setIsHydrated(true)
    }).catch(() => {
      if (!active) return
      const empty = createEmptyDataMuleState()
      stateRef.current = empty
      setState(empty)
      setStorageBackend('memory')
      setIsHydrated(true)
    })
    return () => { active = false }
  }, [])

  const pushBleTraffic = useCallback((entry: BleTrafficEntry) => {
    setBleTrafficLog((entries) => [entry, ...entries].slice(0, 25))
  }, [])

  const markSentToPeer = useCallback((peerId: string, signature: string) => {
    let set = sentSignaturesByPeerRef.current.get(peerId)
    if (!set) {
      set = new Set<string>()
      sentSignaturesByPeerRef.current.set(peerId, set)
    }
    set.add(signature)
  }, [])

  const broadcastSingleFrameIfConnected = useCallback(async (frame: SyncFrame) => {
    if (!bleAvailable || !bleAutoSyncRef.current || !bleStatusRef.current.isRunning) return
    const connectedPeers = bleStatusRef.current.peers.filter((peer) => peer.state === 'connected')
    if (connectedPeers.length === 0) return
    try {
      const encoded = encodeFrameToBase64(frame)
      const result = await SiatkaBle.broadcastFrame({ base64: encoded.base64 })
      if (result.peerCount > 0) {
        const signature = frameSignature(frame)
        for (const peer of connectedPeers) markSentToPeer(peer.peerId, signature)
        pushBleTraffic({
          id: `tx_${result.messageId}_${Date.now()}`,
          direction: 'TX',
          peerLabel: `${result.peerCount} ${result.peerCount === 1 ? 'iPhone' : 'iPhone’y'}`,
          byteLength: result.byteLength,
          messageId: result.messageId,
          frame,
          timestamp: Math.floor(Date.now() / 1000),
        })
      }
      setBleLastError(null)
    } catch (error) {
      setBleLastError(error instanceof Error ? error.message : 'Błąd wysyłki ramki przez BLE.')
    }
  }, [bleAvailable, markSentToPeer, pushBleTraffic])

  const startBleP2P = useCallback(async () => {
    if (!bleAvailable) return
    try {
      setBleLastError(null)
      const status = await SiatkaBle.start({
        userId: currentUserIdRef.current,
        callsign: `Ratownik #${currentUserIdRef.current}`,
      })
      bleStatusRef.current = status
      setBleStatus(status)
    } catch (error) {
      setBleLastError(error instanceof Error ? error.message : 'Nie udało się uruchomić Bluetooth BLE.')
    }
  }, [bleAvailable])

  const stopBleP2P = useCallback(async () => {
    if (!bleAvailable) return
    try {
      const status = await SiatkaBle.stop()
      sentSignaturesByPeerRef.current.clear()
      bleStatusRef.current = status
      setBleStatus(status)
      setBleLastError(null)
    } catch (error) {
      setBleLastError(error instanceof Error ? error.message : 'Nie udało się zatrzymać Bluetooth BLE.')
    }
  }, [bleAvailable])

  const broadcastOutboxOverBle = useCallback(async (): Promise<BleBroadcastResult[]> => {
    if (!bleAvailable) return []
    if (!bleStatusRef.current.isRunning) await startBleP2P()
    const frames = collectFramesForBleSync(currentUserIdRef.current, stateRef.current, true)
    const results: BleBroadcastResult[] = []
    for (const frame of frames) {
      try {
        const encoded = encodeFrameToBase64(frame)
        const result = await SiatkaBle.broadcastFrame({ base64: encoded.base64 })
        results.push(result)
        const signature = frameSignature(frame)
        for (const peer of bleStatusRef.current.peers) {
          if (peer.state === 'connected') markSentToPeer(peer.peerId, signature)
        }
        pushBleTraffic({
          id: `tx_${result.messageId}_${Math.random().toString(36).slice(2, 6)}`,
          direction: 'TX',
          peerLabel: result.peerCount > 0 ? `${result.peerCount} ${result.peerCount === 1 ? 'iPhone' : 'iPhone’y'}` : 'Brak połączonych',
          byteLength: result.byteLength,
          messageId: result.messageId,
          frame,
          timestamp: Math.floor(Date.now() / 1000),
        })
        setBleLastError(null)
      } catch (error) {
        setBleLastError(error instanceof Error ? error.message : 'Nie udało się wysłać paczki przez BLE.')
      }
    }
    return results
  }, [bleAvailable, markSentToPeer, pushBleTraffic, startBleP2P])

  useEffect(() => {
    if (!bleAvailable) return
    let active = true
    const handles: PluginListenerHandle[] = []

    const register = async () => {
      const add = async (promise: Promise<PluginListenerHandle>) => {
        const handle = await promise
        if (active) handles.push(handle)
        else void handle.remove()
      }

      await add(SiatkaBle.addListener('stateChanged', (status) => {
        if (!active) return
        bleStatusRef.current = status
        setBleStatus(status)
      }))

      await add(SiatkaBle.addListener('peersChanged', ({ peers }) => {
        if (!active) return
        setBleStatus((previous) => {
          const next = { ...previous, peers }
          bleStatusRef.current = next
          return next
        })
      }))

      await add(SiatkaBle.addListener('peerConnected', async (peer) => {
        if (!active || !bleAutoSyncRef.current) return
        const frames = collectFramesForBleSync(currentUserIdRef.current, stateRef.current, false)
        const sentSet = sentSignaturesByPeerRef.current.get(peer.peerId) ?? new Set<string>()
        for (const frame of frames) {
          const signature = frameSignature(frame)
          if (sentSet.has(signature)) continue
          try {
            const encoded = encodeFrameToBase64(frame)
            const result = await SiatkaBle.sendFrameToPeer({ peerId: peer.peerId, base64: encoded.base64 })
            markSentToPeer(peer.peerId, signature)
            pushBleTraffic({
              id: `tx_${result.messageId}_${peer.peerId}`,
              direction: 'TX',
              peerLabel: peer.callsign || peer.peerId.slice(0, 8),
              byteLength: result.byteLength,
              messageId: result.messageId,
              frame,
              timestamp: Math.floor(Date.now() / 1000),
            })
          } catch (error) {
            setBleLastError(error instanceof Error ? error.message : 'Błąd automatycznej synchronizacji BLE.')
          }
        }
      }))

      await add(SiatkaBle.addListener('frameReceived', (event) => {
        if (!active) return
        try {
          const frame = decodeBase64ToFrame(event.base64)
          markSentToPeer(event.fromPeerId, frameSignature(frame))
          commitState((current) => enqueueFrame(current, frame))
          announceActivity(frame, 'BLE')
          pushBleTraffic({
            id: `rx_${event.messageId}_${event.fromPeerId}`,
            direction: 'RX',
            peerLabel: event.fromCallsign ?? `Ratownik #${frame.userId}`,
            byteLength: event.byteLength,
            messageId: event.messageId,
            frame,
            timestamp: Math.floor(Date.now() / 1000),
            transport: event.transport,
          })
          setBleLastError(null)
        } catch (error) {
          setBleLastError(error instanceof Error ? error.message : 'Odebrano uszkodzoną ramkę BLE.')
        }
      }))

      await add(SiatkaBle.addListener('bleError', ({ message }) => {
        if (!active) return
        setBleLastError(message)
      }))

      try {
        const currentStatus = await SiatkaBle.getStatus()
        if (active) {
          bleStatusRef.current = currentStatus
          setBleStatus(currentStatus)
        }
      } catch {
        // Ignore initial status errors before start.
      }
    }

    void register()
    return () => {
      active = false
      for (const handle of handles) void handle.remove()
    }
  }, [announceActivity, bleAvailable, commitState, markSentToPeer, pushBleTraffic])

  useEffect(() => {
    if (!bleAvailable || !isHydrated || autoStartedBleRef.current || !bleAutoSync) return
    autoStartedBleRef.current = true
    void startBleP2P()
  }, [bleAutoSync, bleAvailable, isHydrated, startBleP2P])

  useEffect(() => {
    if (!bleAvailable || !bleStatusRef.current.isRunning) return
    void SiatkaBle.setLocalIdentity({
      userId: currentUserId,
      callsign: `Ratownik #${currentUserId}`,
    }).catch(() => undefined)
  }, [bleAvailable, currentUserId])

  useEffect(() => {
    if (!isHydrated) return
    if (skipNextPersist.current) {
      skipNextPersist.current = false
      return
    }
    savePersistedState(state).then(() => {
      setStorageBackend(getPersistenceBackend())
    }).catch(() => {
      setStorageBackend('memory')
    })
  }, [state, isHydrated])

  useEffect(() => {
    if (!isHydrated || networkMode !== 'LORA_SLOW') return
    const interval = window.setInterval(() => {
      const current = stateRef.current
      const frame = current.outboxFrames[0]
      if (!frame) return
      const nextState = { ...current, outboxFrames: current.outboxFrames.slice(1) }
      stateRef.current = nextState
      setState(nextState)
      setLastTransmittedLog((entries) => [...entries, {
        id: `${frame.userId}_${frame.timestamp}_${frame.warning}_lora`,
        frame,
        networkMode: 'LORA_SLOW' as const,
        transmittedAt: Math.floor(Date.now() / 1000),
      }].slice(-30))
    }, 1500)
    return () => window.clearInterval(interval)
  }, [networkMode, isHydrated])

  const flushOutboxNow = useCallback(async (): Promise<BackendSyncMode | null> => {
    if (isFlushingRef.current) return null
    const transmittedFrames = stateRef.current.outboxFrames
    if (transmittedFrames.length === 0) return null
    isFlushingRef.current = true
    try {
      const result = await syncFramesWithBackend({
        apiUrl: import.meta.env.VITE_API_URL,
        roomCode,
        frames: transmittedFrames,
      })
      if (!result.ok) return null
      const identities = new Set(transmittedFrames.map((frame) => `${frame.userId}_${frame.timestamp}_${frame.warning}`))
      const current = stateRef.current
      const remaining = current.outboxFrames.filter((frame) => !identities.has(`${frame.userId}_${frame.timestamp}_${frame.warning}`))
      const nextState = { ...current, outboxFrames: remaining }
      stateRef.current = nextState
      setState(nextState)
      const transmittedAt = Math.floor(Date.now() / 1000)
      setLastTransmittedLog((entries) => [
        ...entries,
        ...transmittedFrames.map((frame) => ({
          id: `${frame.userId}_${frame.timestamp}_${frame.warning}_gsm_${transmittedAt}`,
          frame,
          networkMode: 'GSM_ONLINE' as const,
          transmittedAt,
          deliveryMode: result.mode,
        })),
      ].slice(-30))
      return result.mode
    } finally {
      isFlushingRef.current = false
    }
  }, [roomCode])

  useEffect(() => {
    if (!isHydrated || networkMode !== 'GSM_ONLINE' || state.outboxFrames.length === 0) return
    const timer = window.setTimeout(() => { void flushOutboxNow() }, 300)
    return () => window.clearTimeout(timer)
  }, [flushOutboxNow, networkMode, isHydrated, state.outboxFrames])

  const recordSectorVisit = useCallback((h3Index: string, color: CoverageColor, isManual = false) => {
    const timestamp = nextTimestamp()
    const frame: SyncFrame = {
      userId: currentUserId,
      timestamp,
      warning: WarningType.NONE,
      deltas: [{ h3Index, color, isManual, updatedAt: timestamp }],
    }
    commitState((current) => enqueueFrame(current, frame))
    void broadcastSingleFrameIfConnected(frame)
    return frame
  }, [broadcastSingleFrameIfConnected, commitState, currentUserId, nextTimestamp])

  const triggerEmergencyAlert = useCallback((warning: 1 | 2 | 3, lat: number, lng: number, h3Index?: string) => {
    const timestamp = nextTimestamp()
    const frame: SyncFrame = {
      userId: currentUserId,
      timestamp,
      warning: warning as WarningType,
      lat,
      lng,
      deltas: h3Index ? [{
        h3Index,
        color: CoverageColor.LOW,
        isManual: false,
        updatedAt: timestamp,
      }] : [],
    }
    commitState((current) => enqueueFrame(current, frame))
    announceActivity(frame, 'LOCAL')
    void broadcastSingleFrameIfConnected(frame)
    return frame
  }, [announceActivity, broadcastSingleFrameIfConnected, commitState, currentUserId, nextTimestamp])

  const receivePeerFrameBase64 = useCallback((base64: string) => {
    const frame = decodeBase64ToFrame(base64)
    commitState((current) => enqueueFrame(current, frame))
    announceActivity(frame, 'P2P')
    void broadcastSingleFrameIfConnected(frame)
    return frame
  }, [announceActivity, broadcastSingleFrameIfConnected, commitState])

  const simulateBluetoothEncounter = useCallback((): SimulatedBluetoothEncounter => {
    const current = stateRef.current
    const knownUserIds = [
      currentUserId,
      ...current.outboxFrames.map((frame) => frame.userId),
      ...Object.values(current.sectors).map((sector) => sector.lastUpdatedBy),
      ...Object.values(current.alerts).map((alert) => alert.userId),
    ]
    const generated = generateSimulatedBluetoothPeerFrame(knownUserIds)
    const packet = encodeFrameToBase64(generated.frame)
    const decoded = decodeBase64ToFrame(packet.base64)
    commitState((latest) => enqueueFrame(latest, decoded))
    announceActivity(decoded, 'BLE')
    return {
      peerId: generated.peerId,
      rssi: generated.rssi,
      distanceMeters: generated.distanceMeters,
      sectorsCount: decoded.deltas.length,
    }
  }, [announceActivity, commitState, currentUserId])

  const enqueueFrames = useCallback((frames: SyncFrame[]) => {
    if (frames.length === 0) return
    commitState((current) => frames.reduce((next, frame) => enqueueFrame(next, frame), current))
  }, [commitState])

  const resetAllData = useCallback(async () => {
    let clearError: unknown
    try {
      await clearPersistedState()
    } catch (error) {
      clearError = error
    }
    const empty = createEmptyDataMuleState()
    skipNextPersist.current = true
    sentSignaturesByPeerRef.current.clear()
    stateRef.current = empty
    setState(empty)
    setLastTransmittedLog([])
    setBleTrafficLog([])
    setStorageBackend(getPersistenceBackend())
    if (clearError) throw clearError
  }, [])

  const telemetry = useMemo(() => getDataMuleTelemetry(state), [state])
  return {
    state,
    outboxFrames: state.outboxFrames,
    telemetry,
    networkMode,
    setNetworkMode,
    isHydrated,
    storageBackend,
    lastTransmittedLog,
    lastActivity,
    bleAvailable,
    bleStatus,
    bleAutoSync,
    setBleAutoSync,
    bleLastError,
    bleTrafficLog,
    startBleP2P,
    stopBleP2P,
    broadcastOutboxOverBle,
    recordSectorVisit,
    triggerEmergencyAlert,
    receivePeerFrameBase64,
    simulateBluetoothEncounter,
    enqueueFrames,
    resetAllData,
    flushOutboxNow,
  }
}
