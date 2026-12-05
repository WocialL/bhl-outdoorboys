export enum WarningType {
  NONE = 0,
  TRACE = 1,
  PERSON = 2,
  SOS = 3,
}

export enum CoverageColor {
  UNVISITED = 0,
  LOW = 1,
  PARTIAL = 2,
  COMPLETE = 3,
}

export type HexDelta = {
  h3Index: string
  color: CoverageColor
  isManual: boolean
  updatedAt: number
}

export type AlertItem = {
  id: string
  userId: number
  type: 1 | 2 | 3
  lat: number
  lng: number
  timestamp: number
}

export type SyncFrame = {
  userId: number
  timestamp: number
  warning: WarningType
  lat?: number
  lng?: number
  deltas: HexDelta[]
}

export type DataMuleState = {
  sectors: Record<string, HexDelta & { lastUpdatedBy: number }>
  alerts: Record<string, AlertItem>
  outboxFrames: SyncFrame[]
}

const MAX_UINT16 = 0xffff
const MAX_UINT32 = 0xffffffff
const HEADER_BYTES = 8
const GPS_BYTES = 8
const DELTA_BYTES = 9
const BLE_NEIGHBOR_CELLS = [
  '8b1f523606b0fff',
  '8b1f523606b6fff',
  '8b1f523606b2fff',
  '8b1f523606b3fff',
  '8b1f523606b1fff',
  '8b1f523606b5fff',
  '8b1f523606b4fff',
]

export function createEmptyDataMuleState(): DataMuleState {
  return { sectors: {}, alerts: {}, outboxFrames: [] }
}

function assertIntegerInRange(value: number, min: number, max: number, label: string) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${label} musi być liczbą całkowitą z zakresu ${min}–${max}.`)
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

function base64ToBytes(base64: string): Uint8Array {
  const normalized = base64.replace(/\s/g, '')
  if (!normalized || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
    throw new Error('Niepoprawny zapis Base64.')
  }
  let binary: string
  try {
    binary = atob(normalized)
  } catch {
    throw new Error('Nie można odczytać danych Base64.')
  }
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

function validateH3Index(h3Index: string): bigint {
  if (!/^[0-9a-fA-F]{1,16}$/.test(h3Index)) {
    throw new Error(`Niepoprawny indeks H3: ${h3Index}`)
  }
  const value = BigInt(`0x${h3Index}`)
  if (value > 0xffffffffffffffffn) throw new RangeError('Indeks H3 przekracza 64 bity.')
  return value
}

function normalizedH3Index(value: bigint): string {
  return value.toString(16).padStart(15, '0')
}

export function encodeFrameToBase64(frame: SyncFrame): {
  base64: string
  byteLength: number
  jsonByteLength: number
} {
  assertIntegerInRange(frame.userId, 0, MAX_UINT16, 'ID ratownika')
  assertIntegerInRange(frame.timestamp, 0, MAX_UINT32, 'Znacznik czasu')
  assertIntegerInRange(frame.warning, 0, 3, 'Typ ostrzeżenia')
  if (frame.deltas.length > 255) throw new RangeError('Jedna ramka może zawierać najwyżej 255 sektorów.')

  const hasLatitude = frame.lat !== undefined
  const hasLongitude = frame.lng !== undefined
  if (hasLatitude !== hasLongitude) throw new Error('Współrzędne GPS muszą zawierać jednocześnie szerokość i długość.')
  const hasGps = frame.warning > WarningType.NONE && hasLatitude && hasLongitude
  if (hasGps && (!Number.isFinite(frame.lat) || !Number.isFinite(frame.lng))) {
    throw new Error('Współrzędne GPS muszą być skończonymi liczbami.')
  }
  const headerLength = HEADER_BYTES + (hasGps ? GPS_BYTES : 0)
  const bytes = new Uint8Array(headerLength + frame.deltas.length * DELTA_BYTES)
  const view = new DataView(bytes.buffer)

  view.setUint16(0, frame.userId, false)
  view.setUint8(2, (frame.warning & 0x03) | (hasGps ? 0x04 : 0))
  view.setUint8(3, frame.deltas.length)
  view.setUint32(4, frame.timestamp, false)

  if (hasGps) {
    view.setFloat32(8, frame.lat!, false)
    view.setFloat32(12, frame.lng!, false)
  }

  frame.deltas.forEach((delta, index) => {
    assertIntegerInRange(delta.color, 0, 3, 'Kolor pokrycia')
    const offset = headerLength + index * DELTA_BYTES
    view.setBigUint64(offset, validateH3Index(delta.h3Index), false)
    view.setUint8(offset + 8, (delta.color & 0x03) | (delta.isManual ? 0x04 : 0))
  })

  return {
    base64: bytesToBase64(bytes),
    byteLength: bytes.byteLength,
    jsonByteLength: new TextEncoder().encode(JSON.stringify(frame)).length,
  }
}

export function decodeBase64ToFrame(base64: string): SyncFrame {
  const bytes = base64ToBytes(base64)
  if (bytes.length < HEADER_BYTES) throw new Error('Ramka jest krótsza niż nagłówek protokołu.')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const flags = view.getUint8(2)
  const warning = (flags & 0x03) as WarningType
  const hasGps = (flags & 0x04) !== 0 && warning > WarningType.NONE
  const deltaCount = view.getUint8(3)
  const timestamp = view.getUint32(4, false)
  const headerLength = HEADER_BYTES + (hasGps ? GPS_BYTES : 0)
  const expectedLength = headerLength + deltaCount * DELTA_BYTES
  if (bytes.length !== expectedLength) {
    throw new Error(`Nieprawidłowa długość ramki: oczekiwano ${expectedLength} B, otrzymano ${bytes.length} B.`)
  }

  const frame: SyncFrame = {
    userId: view.getUint16(0, false),
    timestamp,
    warning,
    deltas: [],
  }
  if (hasGps) {
    frame.lat = view.getFloat32(8, false)
    frame.lng = view.getFloat32(12, false)
  }

  for (let index = 0; index < deltaCount; index += 1) {
    const offset = headerLength + index * DELTA_BYTES
    const deltaFlags = view.getUint8(offset + 8)
    frame.deltas.push({
      h3Index: normalizedH3Index(view.getBigUint64(offset, false)),
      color: (deltaFlags & 0x03) as CoverageColor,
      isManual: (deltaFlags & 0x04) !== 0,
      updatedAt: timestamp,
    })
  }
  return frame
}

function compareVersion(
  updatedAt: number,
  userId: number,
  currentUpdatedAt: number,
  currentUserId: number,
): number {
  if (updatedAt !== currentUpdatedAt) return updatedAt - currentUpdatedAt
  return userId - currentUserId
}

export function receiveP2PFrame(state: DataMuleState, frame: SyncFrame): DataMuleState {
  const sectors = { ...state.sectors }
  const alerts = { ...state.alerts }

  for (const delta of frame.deltas) {
    const current = sectors[delta.h3Index]
    const incoming = { ...delta, lastUpdatedBy: frame.userId }
    if (!current) {
      sectors[delta.h3Index] = incoming
      continue
    }

    const version = compareVersion(delta.updatedAt, frame.userId, current.updatedAt, current.lastUpdatedBy)
    if (delta.isManual) {
      if (version > 0) sectors[delta.h3Index] = incoming
      continue
    }

    const newerVersion = version > 0
    sectors[delta.h3Index] = {
      h3Index: delta.h3Index,
      color: Math.max(current.color, delta.color) as CoverageColor,
      isManual: newerVersion ? delta.isManual : current.isManual,
      updatedAt: newerVersion ? delta.updatedAt : current.updatedAt,
      lastUpdatedBy: newerVersion ? frame.userId : current.lastUpdatedBy,
    }
  }

  if (frame.warning > WarningType.NONE) {
    const alertId = `${frame.userId}_${frame.timestamp}`
    if (!alerts[alertId]) {
      alerts[alertId] = {
        id: alertId,
        userId: frame.userId,
        type: frame.warning as AlertItem['type'],
        lat: frame.lat ?? 0,
        lng: frame.lng ?? 0,
        timestamp: frame.timestamp,
      }
    }
  }

  const frameId = `${frame.userId}_${frame.timestamp}_${frame.warning}`
  const alreadyQueued = state.outboxFrames.some((queued) => `${queued.userId}_${queued.timestamp}_${queued.warning}` === frameId)
  const outboxFrames = alreadyQueued ? [...state.outboxFrames] : [...state.outboxFrames, frame]
  outboxFrames.sort((left, right) => right.warning - left.warning || left.timestamp - right.timestamp)

  return { sectors, alerts, outboxFrames }
}

function sortOutbox(frames: SyncFrame[]): SyncFrame[] {
  return frames.sort((left, right) => right.warning - left.warning || left.timestamp - right.timestamp)
}

function mergeCoverageDeltas(frames: SyncFrame[]): HexDelta[] {
  const deltasByIndex = new Map<string, HexDelta>()
  for (const frame of frames) {
    for (const delta of frame.deltas) {
      const current = deltasByIndex.get(delta.h3Index)
      if (!current) {
        deltasByIndex.set(delta.h3Index, { ...delta })
        continue
      }
      const incomingIsNewer = delta.updatedAt > current.updatedAt
      const sameVersion = delta.updatedAt === current.updatedAt
      deltasByIndex.set(delta.h3Index, {
        h3Index: delta.h3Index,
        color: Math.max(current.color, delta.color) as CoverageColor,
        isManual: incomingIsNewer ? delta.isManual : sameVersion ? current.isManual || delta.isManual : current.isManual,
        updatedAt: Math.max(current.updatedAt, delta.updatedAt),
      })
    }
  }
  return [...deltasByIndex.values()].sort((left, right) => left.h3Index.localeCompare(right.h3Index))
}

export function enqueueFrame(state: DataMuleState, frame: SyncFrame): DataMuleState {
  const mergedState = receiveP2PFrame(state, frame)
  if (frame.warning > WarningType.NONE) return { ...mergedState, outboxFrames: sortOutbox(mergedState.outboxFrames) }

  const coverageFrames = [
    ...mergedState.outboxFrames.filter((queued) => queued.warning === WarningType.NONE && queued.userId === frame.userId),
    frame,
  ]
  const compactedFrame: SyncFrame = {
    userId: frame.userId,
    timestamp: Math.max(...coverageFrames.map((queued) => queued.timestamp)),
    warning: WarningType.NONE,
    deltas: mergeCoverageDeltas(coverageFrames),
  }
  const otherFrames = mergedState.outboxFrames.filter(
    (queued) => queued.warning !== WarningType.NONE || queued.userId !== frame.userId,
  )
  return { ...mergedState, outboxFrames: sortOutbox([...otherFrames, compactedFrame]) }
}

export type DataMuleTelemetry = {
  carriedUserIds: number[]
  carriedRescuersCount: number
  queuedFramesCount: number
  totalQueuedBytes: number
  criticalAlertsInQueue: number
}

export function getDataMuleTelemetry(state: DataMuleState): DataMuleTelemetry {
  const carriedUserIds = [...new Set(state.outboxFrames.map((frame) => frame.userId))].sort((left, right) => left - right)
  return {
    carriedUserIds,
    carriedRescuersCount: carriedUserIds.length,
    queuedFramesCount: state.outboxFrames.length,
    totalQueuedBytes: state.outboxFrames.reduce((total, frame) => total + encodeFrameToBase64(frame).byteLength, 0),
    criticalAlertsInQueue: state.outboxFrames.filter((frame) => frame.warning > WarningType.NONE).length,
  }
}

export function buildP2PSnapshotFrame(currentUserId: number, state: DataMuleState): SyncFrame {
  const deltas = Object.values(state.sectors)
    .sort((left, right) => right.updatedAt - left.updatedAt || Number(right.isManual) - Number(left.isManual) || right.color - left.color)
    .slice(0, 40)
    .map(({ h3Index, color, isManual, updatedAt }) => ({ h3Index, color, isManual, updatedAt }))

  const activeAlert = Object.values(state.alerts)
    .sort((left, right) => right.type - left.type || right.timestamp - left.timestamp)[0]
  const timestamp = activeAlert?.timestamp
    ?? Math.floor(Math.max(Date.now() / 1000, ...deltas.map((delta) => delta.updatedAt)))

  return {
    userId: currentUserId,
    timestamp,
    warning: activeAlert?.type ?? WarningType.NONE,
    ...(activeAlert ? { lat: activeAlert.lat, lng: activeAlert.lng } : {}),
    deltas,
  }
}

export function generateSimulatedBluetoothPeerFrame(excludeUserIds: number[]): {
  frame: SyncFrame
  peerId: number
  rssi: number
  distanceMeters: number
} {
  const eligibleUserIds = Array.from({ length: 24 }, (_, index) => index + 2)
    .filter((userId) => !excludeUserIds.includes(userId))
  if (eligibleUserIds.length === 0) throw new Error('Nie ma wolnego ID ratownika do symulacji BLE.')

  const pickIndex = (length: number) => Math.floor(Math.random() * length)
  const peerId = eligibleUserIds[pickIndex(eligibleUserIds.length)]
  const sectorCount = 3 + pickIndex(3)
  const shuffledCells = [...BLE_NEIGHBOR_CELLS].sort(() => Math.random() - 0.5)
  const timestamp = Math.floor(Date.now() / 1000)
  const deltas: HexDelta[] = shuffledCells.slice(0, sectorCount).map((h3Index) => {
    const isManual = Math.random() < 0.18
    const color = isManual
      ? CoverageColor.COMPLETE
      : ([CoverageColor.LOW, CoverageColor.PARTIAL, CoverageColor.COMPLETE][pickIndex(3)] as CoverageColor)
    return { h3Index, color, isManual, updatedAt: timestamp }
  })
  const warning = Math.random() < 0.28 ? WarningType.TRACE : WarningType.NONE
  const lat = 52.318 + (Math.random() - 0.5) * 0.008
  const lng = 20.785 + (Math.random() - 0.5) * 0.012
  const frame: SyncFrame = {
    userId: peerId,
    timestamp,
    warning,
    ...(warning > WarningType.NONE ? { lat, lng } : {}),
    deltas,
  }

  return {
    frame,
    peerId,
    rssi: -58 - pickIndex(19),
    distanceMeters: Math.round((3 + pickIndex(111) / 10) * 10) / 10,
  }
}

export async function flushOutboxToMockServer(state: DataMuleState): Promise<{
  nextState: DataMuleState
  flushedCount: number
}> {
  const flushedCount = state.outboxFrames.length
  await new Promise<void>((resolve) => setTimeout(resolve, 400))
  return {
    nextState: { ...state, outboxFrames: [] },
    flushedCount,
  }
}

export function saveStateToStorage(key: string, state: DataMuleState): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(key, JSON.stringify(state))
  } catch {
    // Pamięć lokalna może być niedostępna w trybie prywatnym albo po wyczerpaniu limitu.
  }
}

export function loadStateFromStorage(key: string): DataMuleState {
  if (typeof localStorage === 'undefined') return createEmptyDataMuleState()
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return createEmptyDataMuleState()
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return createEmptyDataMuleState()
    const candidate = parsed as Partial<DataMuleState>
    const isRecord = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value)
    const sectors = candidate.sectors
    const alerts = candidate.alerts
    const outboxFrames = candidate.outboxFrames
    if (!isRecord(sectors) || !isRecord(alerts) || !Array.isArray(outboxFrames)) {
      return createEmptyDataMuleState()
    }
    return {
      sectors: sectors as DataMuleState['sectors'],
      alerts: alerts as DataMuleState['alerts'],
      outboxFrames: [...outboxFrames].sort(
        (left, right) => right.warning - left.warning || left.timestamp - right.timestamp,
      ),
    }
  } catch {
    return createEmptyDataMuleState()
  }
}
