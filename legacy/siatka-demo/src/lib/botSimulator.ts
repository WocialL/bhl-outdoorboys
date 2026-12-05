import { latLngToCell } from 'h3-js'
import { CoverageColor, encodeFrameToBase64, WarningType } from './syncEngine'
import type { SyncFrame } from './syncEngine'

export type SimulatedBot = {
  id: number
  callsign: string
  lat: number
  lng: number
  headingRad: number
  currentH3: string
  visitedCount: number
  status: 'SEARCHING' | 'P2P_SYNCING' | 'FOUND_TRACE'
  lastSyncAt: number
}

export type P2PLinkEvent = {
  id: string
  fromBotId: number
  toBotId: number | 'USER'
  fromLat: number
  fromLng: number
  toLat: number
  toLng: number
  sectorsTransferred: number
  bytesTransferred: number
  timestamp: number
}

export type StepBotSwarmParams = {
  bots: SimulatedBot[]
  userPosition?: { lat: number; lng: number }
  currentTimeSec: number
  forceDiscovery?: boolean
}

export type BotSwarmStep = {
  nextBots: SimulatedBot[]
  generatedFrames: SyncFrame[]
  syncLinks: P2PLinkEvent[]
}

const H3_RESOLUTION = 11
const METERS_PER_LATITUDE_DEGREE = 111_320
const MEETING_RADIUS_METERS = 45
const MAX_ACTION_RADIUS_METERS = 600
let swarmStepCount = 0
let swarmOrigin = { lat: 52.318, lng: 20.785 }

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

function metersBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const radians = (degrees: number) => degrees * Math.PI / 180
  const latDelta = radians(b.lat - a.lat)
  const lngDelta = radians(b.lng - a.lng)
  const haversine = Math.sin(latDelta / 2) ** 2
    + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(lngDelta / 2) ** 2
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
}

function bearingTo(from: { lat: number; lng: number }, to: { lat: number; lng: number }): number {
  const radians = (degrees: number) => degrees * Math.PI / 180
  const lat1 = radians(from.lat)
  const lat2 = radians(to.lat)
  const lngDelta = radians(to.lng - from.lng)
  return Math.atan2(
    Math.sin(lngDelta) * Math.cos(lat2),
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lngDelta),
  )
}

function createSectorFrame(bot: SimulatedBot, currentTimeSec: number, warning = WarningType.NONE): SyncFrame {
  return {
    userId: bot.id,
    timestamp: currentTimeSec,
    warning,
    ...(warning > WarningType.NONE ? { lat: bot.lat, lng: bot.lng } : {}),
    deltas: [{
      h3Index: bot.currentH3,
      color: Math.random() < 0.55 ? CoverageColor.LOW : CoverageColor.PARTIAL,
      isManual: false,
      updatedAt: currentTimeSec,
    }],
  }
}

function makeLink(
  fromBot: SimulatedBot,
  toBotId: number | 'USER',
  toPosition: { lat: number; lng: number },
  toH3: string,
  currentTimeSec: number,
): { link: P2PLinkEvent; frame: SyncFrame } {
  const timestamp = Math.floor(currentTimeSec)
  const frame: SyncFrame = {
    userId: fromBot.id,
    timestamp,
    warning: WarningType.NONE,
    deltas: [fromBot.currentH3, toH3].filter((h3Index, index, list) => list.indexOf(h3Index) === index).map((h3Index, index) => ({
      h3Index,
      color: index === 0 ? CoverageColor.PARTIAL : CoverageColor.LOW,
      isManual: false,
      updatedAt: timestamp,
    })),
  }
  const link: P2PLinkEvent = {
    id: `${fromBot.id}_${toBotId}_${timestamp}_${Math.random().toString(36).slice(2, 7)}`,
    fromBotId: fromBot.id,
    toBotId,
    fromLat: fromBot.lat,
    fromLng: fromBot.lng,
    toLat: toPosition.lat,
    toLng: toPosition.lng,
    sectorsTransferred: frame.deltas.length,
    bytesTransferred: encodeFrameToBase64(frame).byteLength,
    timestamp,
  }
  return { link, frame }
}

export function createBotSwarm(count: number, originLat: number, originLng: number): SimulatedBot[] {
  if (!Number.isInteger(count) || count < 0) throw new RangeError('Liczba patroli musi być nieujemną liczbą całkowitą.')
  swarmStepCount = 0
  swarmOrigin = { lat: originLat, lng: originLng }
  const bots: SimulatedBot[] = []
  for (let index = 0; index < count; index += 1) {
    const id = 101 + index
    const headingRad = (index / Math.max(count, 1)) * Math.PI * 2 + randomBetween(-0.2, 0.2)
    const distanceMeters = randomBetween(80, 250)
    const lat = originLat + Math.cos(headingRad) * distanceMeters / METERS_PER_LATITUDE_DEGREE
    const lng = originLng + Math.sin(headingRad) * distanceMeters / (METERS_PER_LATITUDE_DEGREE * Math.cos(originLat * Math.PI / 180))
    bots.push({
      id,
      callsign: `Patrol #${id}`,
      lat,
      lng,
      headingRad,
      currentH3: latLngToCell(lat, lng, H3_RESOLUTION),
      visitedCount: 0,
      status: 'SEARCHING',
      lastSyncAt: 0,
    })
  }
  return bots
}

export function stepBotSwarm({ bots, userPosition, currentTimeSec, forceDiscovery = false }: StepBotSwarmParams): BotSwarmStep {
  if (!Number.isFinite(currentTimeSec) || currentTimeSec < 0 || currentTimeSec > 0xffffffff) {
    throw new RangeError('Czas symulacji musi mieścić się w zakresie znacznika uint32.')
  }
  if (bots.length === 0) return { nextBots: [], generatedFrames: [], syncLinks: [] }

  swarmStepCount += 1
  const nextBots: SimulatedBot[] = bots.map((bot) => {
    const originDistance = metersBetween(bot, swarmOrigin)
    const headingRad = originDistance > MAX_ACTION_RADIUS_METERS
      ? bearingTo(bot, swarmOrigin)
      : bot.headingRad + randomBetween(-0.22, 0.22)
    const distanceMeters = randomBetween(12, 18)
    const lat = bot.lat + Math.cos(headingRad) * distanceMeters / METERS_PER_LATITUDE_DEGREE
    const lng = bot.lng + Math.sin(headingRad) * distanceMeters / (METERS_PER_LATITUDE_DEGREE * Math.cos(bot.lat * Math.PI / 180))
    const currentH3 = latLngToCell(lat, lng, H3_RESOLUTION)
    return {
      ...bot,
      lat,
      lng,
      headingRad,
      currentH3,
      visitedCount: bot.visitedCount + (currentH3 !== bot.currentH3 ? 1 : 0),
      status: bot.status === 'FOUND_TRACE' ? 'FOUND_TRACE' as const : 'SEARCHING' as const,
    }
  })

  const generatedFrames: SyncFrame[] = []
  const syncLinks: P2PLinkEvent[] = []
  for (const bot of nextBots) {
    const previous = bots.find((candidate) => candidate.id === bot.id)
    if (previous && previous.currentH3 !== bot.currentH3) generatedFrames.push(createSectorFrame(bot, currentTimeSec))
  }

  for (let firstIndex = 0; firstIndex < nextBots.length; firstIndex += 1) {
    const first = nextBots[firstIndex]
    for (let secondIndex = firstIndex + 1; secondIndex < nextBots.length; secondIndex += 1) {
      const second = nextBots[secondIndex]
      if (metersBetween(first, second) >= MEETING_RADIUS_METERS) continue
      if (currentTimeSec - Math.max(first.lastSyncAt, second.lastSyncAt) < 5) continue
      first.status = first.status === 'FOUND_TRACE' ? first.status : 'P2P_SYNCING'
      second.status = second.status === 'FOUND_TRACE' ? second.status : 'P2P_SYNCING'
      first.lastSyncAt = currentTimeSec
      second.lastSyncAt = currentTimeSec
      const { link, frame } = makeLink(first, second.id, second, second.currentH3, currentTimeSec)
      syncLinks.push(link)
      generatedFrames.push(frame)
    }
  }

  if (userPosition) {
    for (const bot of nextBots) {
      if (metersBetween(bot, userPosition) >= MEETING_RADIUS_METERS) continue
      if (currentTimeSec - bot.lastSyncAt < 5) continue
      bot.status = bot.status === 'FOUND_TRACE' ? bot.status : 'P2P_SYNCING'
      bot.lastSyncAt = currentTimeSec
      const userH3 = latLngToCell(userPosition.lat, userPosition.lng, H3_RESOLUTION)
      const { link, frame } = makeLink(bot, 'USER', userPosition, userH3, currentTimeSec)
      syncLinks.push(link)
      generatedFrames.push(frame)
    }
  }

  const alreadyFound = nextBots.some((bot) => bot.status === 'FOUND_TRACE')
  if (!alreadyFound && (forceDiscovery || swarmStepCount >= 15)) {
    const discoveryBot = nextBots[Math.floor(Math.random() * nextBots.length)]
    discoveryBot.status = 'FOUND_TRACE'
    generatedFrames.push(createSectorFrame(discoveryBot, currentTimeSec, WarningType.TRACE))
  }

  return { nextBots, generatedFrames, syncLinks }
}

