import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  Bluetooth,
  Check,
  Clock3,
  Copy,
  Database,
  Download,
  Footprints,
  HardDrive,
  MapPin,
  Pause,
  Play,
  QrCode,
  Radar,
  Radio,
  RadioTower,
  RefreshCw,
  Send,
  ShieldAlert,
  Siren,
  Target,
  UserRound,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react'
import { latLngToCell } from 'h3-js'
import {
  CoverageColor,
  createEmptyDataMuleState,
  decodeBase64ToFrame,
  encodeFrameToBase64,
  enqueueFrame,
  getDataMuleTelemetry,
  receiveP2PFrame,
  WarningType,
} from '../lib/syncEngine'
import type { AlertItem, DataMuleState, SyncFrame } from '../lib/syncEngine'
import { useDataMule } from '../hooks/useDataMule'
import type { NetworkMode } from '../hooks/useDataMule'
import { createBotSwarm, stepBotSwarm } from '../lib/botSimulator'
import type { P2PLinkEvent, SimulatedBot } from '../lib/botSimulator'
import BluetoothP2PPanel from './BluetoothP2PPanel'
import P2PExchangeModal from './P2PExchangeModal'

const KAMPINOS_POINT = { lat: 52.318, lng: 20.785 }
const SAMPLE_CELLS = [
  '8b1f523606b0fff',
  '8b1f523606b6fff',
  '8b1f523606b2fff',
  '8b1f523606b3fff',
  '8b1f523606b1fff',
]

const COVERAGE_STYLE: Record<CoverageColor, { label: string; color: string; border: string }> = {
  [CoverageColor.UNVISITED]: { label: 'Nieodwiedzony', color: '#39f28a', border: '#a7f3d0' },
  [CoverageColor.LOW]: { label: 'Niskie pokrycie', color: '#166534', border: '#4ade80' },
  [CoverageColor.PARTIAL]: { label: 'Ponad połowa', color: '#f97316', border: '#fdba74' },
  [CoverageColor.COMPLETE]: { label: 'Przeszukany w całości', color: '#020617', border: '#94a3b8' },
}

const ALERT_STYLE: Record<AlertItem['type'], { label: string; priority: string; icon: typeof Siren; color: string }> = {
  1: { label: 'Znaleziono ślad', priority: 'P1', icon: Footprints, color: 'text-amber-300' },
  2: { label: 'Znaleziono osobę', priority: 'P0', icon: UserRound, color: 'text-orange-300' },
  3: { label: 'SOS ratownika', priority: 'P0', icon: Siren, color: 'text-red-300' },
}

const formatTime = (timestamp: number) =>
  new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .format(new Date(timestamp * 1000))

function makeInitialFrame(): SyncFrame {
  const timestamp = Math.floor(Date.now() / 1000)
  return {
    userId: 1,
    timestamp,
    warning: WarningType.NONE,
    deltas: [{ h3Index: SAMPLE_CELLS[0], color: CoverageColor.LOW, isManual: false, updatedAt: timestamp }],
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function queueAppearance(frame: SyncFrame) {
  if (frame.warning === WarningType.SOS) {
    return { label: 'P0 SOS', classes: 'border-red-400/30 bg-red-500/15 text-red-200', animate: true }
  }
  if (frame.warning === WarningType.PERSON) {
    return { label: 'P0 OSOBA', classes: 'border-orange-400/30 bg-orange-500/15 text-orange-200', animate: false }
  }
  if (frame.warning === WarningType.TRACE) {
    return { label: 'P1 ŚLAD', classes: 'border-amber-400/30 bg-amber-500/15 text-amber-200', animate: false }
  }
  return { label: 'P2 SEKTORY', classes: 'border-slate-600 bg-slate-800 text-slate-300', animate: false }
}

export default function SyncTestSandbox() {
  const [senderId, setSenderId] = useState(1)
  const [sectorCursor, setSectorCursor] = useState(1)
  const [draft, setDraft] = useState<SyncFrame>(() => makeInitialFrame())
  const [receiveBase64, setReceiveBase64] = useState('')
  const [notice, setNotice] = useState('Gotowa jest przykładowa ramka sektora Kampinos.')
  const [noticeKind, setNoticeKind] = useState<'info' | 'success' | 'error'>('info')
  const [highlightedSector, setHighlightedSector] = useState('')
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [isP2PModalOpen, setIsP2PModalOpen] = useState(false)
  const [bleEncounter, setBleEncounter] = useState<{ peerId: number; rssi: number; distanceMeters: number; sectorsCount: number } | null>(null)
  const bleToastTimer = useRef<number | null>(null)
  const [bots, setBots] = useState<SimulatedBot[]>(() => createBotSwarm(8, KAMPINOS_POINT.lat, KAMPINOS_POINT.lng))
  const botsRef = useRef(bots)
  const [swarmRunning, setSwarmRunning] = useState(false)
  const [swarmSpeed, setSwarmSpeed] = useState<'1x' | '4x'>('4x')
  const [swarmSteps, setSwarmSteps] = useState(0)
  const [swarmLinks, setSwarmLinks] = useState<P2PLinkEvent[]>([])
  const [autoRegistration, setAutoRegistration] = useState(false)
  const [autoSpeed, setAutoSpeed] = useState<'10s' | '2s'>('10s')
  const autoCursor = useRef(0)
  const mule = useDataMule(senderId)
  const {
    state,
    telemetry,
    networkMode,
    setNetworkMode,
    isHydrated,
    storageBackend,
    lastTransmittedLog,
    bleAvailable,
    bleStatus,
    bleAutoSync,
    setBleAutoSync,
    bleLastError,
    bleTrafficLog,
    startBleP2P,
    stopBleP2P,
    broadcastOutboxOverBle,
  } = mule

  const encoded = useMemo(() => encodeFrameToBase64(draft), [draft])
  const sectors = useMemo(
    () => Object.values(state.sectors).sort((left, right) => left.h3Index.localeCompare(right.h3Index)),
    [state.sectors],
  )
  const alerts = useMemo(
    () => Object.values(state.alerts).sort((left, right) => right.type - left.type || right.timestamp - left.timestamp),
    [state.alerts],
  )
  const savings = encoded.jsonByteLength > 0
    ? Math.max(0, Math.round((1 - encoded.byteLength / encoded.jsonByteLength) * 100))
    : 0

  const receiveForModal = useCallback((base64: string) => {
    const frame = mule.receivePeerFrameBase64(base64)
    if (frame.deltas[0]) {
      setHighlightedSector(frame.deltas[0].h3Index)
      window.setTimeout(() => setHighlightedSector(''), 2600)
    }
    setNotice(`Odebrano dane od Ratownika #${frame.userId}: ${frame.deltas.length} sektorów przez QR.`)
    setNoticeKind('success')
    return frame
  }, [mule.receivePeerFrameBase64])

  useEffect(() => {
    botsRef.current = bots
  }, [bots])

  useEffect(() => {
    if (!autoRegistration || networkMode !== 'OFFLINE' || !isHydrated) return
    const intervalMs = autoSpeed === '2s' ? 2000 : 10_000
    const interval = window.setInterval(() => {
      const step = autoCursor.current++
      const h3Index = SAMPLE_CELLS[step % SAMPLE_CELLS.length]
      const color = step % 2 === 0 ? CoverageColor.LOW : CoverageColor.PARTIAL
      const frame = mule.recordSectorVisit(h3Index, color)
      setDraft(frame)
      setNotice(`Auto-rejestracja GPS: zapisano sektor ${h3Index} do lokalnej kolejki.`)
      setNoticeKind('success')
    }, intervalMs)
    return () => window.clearInterval(interval)
  }, [autoRegistration, autoSpeed, isHydrated, networkMode, mule.recordSectorVisit])

  const queuedScoutsLabel = telemetry.carriedRescuersCount === 1 ? 'ratownika' : 'ratowników'
  const storageLabel = !isHydrated
    ? 'Odczyt danych z IndexedDB…'
    : storageBackend === 'indexedDB'
      ? 'Zapisano w IndexedDB (odporne na F5)'
      : storageBackend === 'localStorage'
        ? 'Zapisano w localStorage (tryb awaryjny)'
        : 'Zapis lokalny niedostępny'

  useEffect(() => () => {
    if (bleToastTimer.current !== null) window.clearTimeout(bleToastTimer.current)
  }, [])

  useEffect(() => {
    if (!swarmRunning || !isHydrated) return
    const interval = window.setInterval(() => {
      const result = stepBotSwarm({
        bots: botsRef.current,
        userPosition: KAMPINOS_POINT,
        currentTimeSec: Math.floor(Date.now() / 1000),
      })
      botsRef.current = result.nextBots
      setBots(result.nextBots)
      setSwarmSteps((steps) => steps + 1)
      mule.enqueueFrames(result.generatedFrames)
      if (result.syncLinks.length) setSwarmLinks((links) => [...result.syncLinks, ...links].slice(0, 10))
    }, swarmSpeed === '4x' ? 2500 : 10_000)
    return () => window.clearInterval(interval)
  }, [isHydrated, mule.enqueueFrames, swarmRunning, swarmSpeed])

  function prepareCoverageFrame(isManual: boolean) {
    const h3Index = SAMPLE_CELLS[sectorCursor % SAMPLE_CELLS.length]
    const color = isManual
      ? CoverageColor.COMPLETE
      : (sectorCursor % 2 === 0 ? CoverageColor.PARTIAL : CoverageColor.LOW)
    const frame = mule.recordSectorVisit(h3Index, color, isManual)
    setSectorCursor((current) => current + 1)
    setDraft(frame)
    setHighlightedSector(h3Index)
    window.setTimeout(() => setHighlightedSector(''), 2600)
    setNotice(`Sektor ${h3Index} zapisano w kolejce. Pokrycie tego ratownika jest kompaktowane.`)
    setNoticeKind('success')
    setTestResult(null)
  }

  function prepareAlert(warning: WarningType.TRACE | WarningType.PERSON | WarningType.SOS) {
    const h3Index = SAMPLE_CELLS[sectorCursor % SAMPLE_CELLS.length]
    const frame = mule.triggerEmergencyAlert(warning, KAMPINOS_POINT.lat, KAMPINOS_POINT.lng, h3Index)
    setDraft(frame)
    setNotice(`${warning === WarningType.SOS ? 'SOS ratownika' : warning === WarningType.PERSON ? 'Znalezienie osoby' : 'Znalezienie śladu'} dodano na początek kolejki priorytetowej.`)
    setNoticeKind('success')
    setTestResult(null)
  }

  function showReceived(frame: SyncFrame, source: string) {
    if (frame.deltas[0]) {
      setHighlightedSector(frame.deltas[0].h3Index)
      window.setTimeout(() => setHighlightedSector(''), 2600)
    }
    setNotice(`${source}: odebrano ramkę ratownika #${frame.userId}, ${frame.deltas.length} sektorów${frame.warning > 0 ? ' i alert' : ''}.`)
    setNoticeKind('success')
  }

  function sendDraft() {
    try {
      const frame = mule.receivePeerFrameBase64(encoded.base64)
      showReceived(frame, 'Spotkanie P2P')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Nie udało się przesłać ramki.')
      setNoticeKind('error')
    }
  }

  function receivePastedFrame() {
    try {
      const frame = mule.receivePeerFrameBase64(receiveBase64)
      showReceived(frame, 'Odbiór Base64')
      setReceiveBase64('')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Nie udało się odczytać ramki.')
      setNoticeKind('error')
    }
  }

  async function copyEncodedFrame() {
    try {
      await navigator.clipboard.writeText(encoded.base64)
      setNotice('Ramka Base64 została skopiowana do schowka.')
      setNoticeKind('success')
    } catch {
      setNotice('Przeglądarka zablokowała schowek. Zaznacz Base64 i skopiuj ręcznie.')
      setNoticeKind('error')
    }
  }

  async function resetData() {
    if (!window.confirm('Usunąć sektory, alerty i wszystkie paczki zapisane lokalnie?')) return
    try {
      await mule.resetAllData()
      setNotice('Lokalny stan SIATKI został wyczyszczony.')
      setNoticeKind('success')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Nie udało się wyczyścić magazynu lokalnego.')
      setNoticeKind('error')
    }
  }

  async function loadDemoScenario() {
    try {
      setSwarmRunning(false)
      await mule.resetAllData()
      setNetworkMode('OFFLINE')
      const demoBots = createBotSwarm(2, KAMPINOS_POINT.lat, KAMPINOS_POINT.lng)
      botsRef.current = demoBots
      setBots(demoBots)
      setSwarmSteps(0)
      setSwarmLinks([])
      setAutoRegistration(false)
      autoCursor.current = 0
      setSectorCursor(1)
      setDraft(makeInitialFrame())
      setReceiveBase64('')
      setHighlightedSector('')
      setBleEncounter(null)
      setTestResult(null)
      setNotice('Scenariusz demo gotowy: pamięć wyczyszczona, 2 patrole, tryb OFFLINE.')
      setNoticeKind('success')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Nie udało się przygotować scenariusza demo.')
      setNoticeKind('error')
    }
  }

  async function broadcastBlePackets() {
    try {
      const results = await broadcastOutboxOverBle()
      if (results.length === 0) {
        setNotice('Brak ramek do wysłania przez BLE.')
        setNoticeKind('info')
        return
      }
      const totalBytes = results.reduce((sum, item) => sum + item.byteLength, 0)
      const maxPeers = Math.max(...results.map((item) => item.peerCount), 0)
      if (maxPeers === 0) {
        setNotice(`Przygotowano ${results.length} paczek (${totalBytes} B), ale żaden drugi iPhone nie jest jeszcze połączony po BLE.`)
        setNoticeKind('info')
        return
      }
      setNotice(`Wysłano przez Bluetooth BLE: ${results.length} ${results.length === 1 ? 'ramkę' : 'ramki'} (${totalBytes} B) do ${maxPeers} ${maxPeers === 1 ? 'iPhone’a' : 'iPhone’ów'}.`)
      setNoticeKind('success')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Nie udało się wysłać ramek przez BLE.')
      setNoticeKind('error')
    }
  }

  function simulateBleEncounter() {
    try {
      const encounter = mule.simulateBluetoothEncounter()
      setBleEncounter(encounter)
      setNotice(`Wykryto Ratownika #${encounter.peerId} • ${encounter.rssi} dBm (~${encounter.distanceMeters.toFixed(1)} m) • Zmergowano ${encounter.sectorsCount} sektorów.`)
      setNoticeKind('success')
      if (bleToastTimer.current !== null) window.clearTimeout(bleToastTimer.current)
      bleToastTimer.current = window.setTimeout(() => setBleEncounter(null), 7000)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Nie udało się zasymulować spotkania BLE.')
      setNoticeKind('error')
    }
  }

  function queueBotFramesThroughBinary(frames: SyncFrame[]) {
    for (const frame of frames) {
      const packet = encodeFrameToBase64(frame)
      mule.receivePeerFrameBase64(packet.base64)
    }
  }

  function forceNearestBotP2P() {
    const activeBots = botsRef.current
    if (activeBots.length === 0) return
    const metersToUser = (bot: SimulatedBot) => Math.hypot(
      (bot.lat - KAMPINOS_POINT.lat) * 111_320,
      (bot.lng - KAMPINOS_POINT.lng) * 111_320 * Math.cos(KAMPINOS_POINT.lat * Math.PI / 180),
    )
    const nearest = [...activeBots].sort((left, right) => metersToUser(left) - metersToUser(right))[0]
    const userH3 = latLngToCell(KAMPINOS_POINT.lat, KAMPINOS_POINT.lng, 11)
    let targetPosition = { lat: KAMPINOS_POINT.lat + 0.00008, lng: KAMPINOS_POINT.lng + 0.00006 }
    for (let distance = 40; distance >= 8; distance -= 2) {
      let foundDifferentCell = false
      for (let direction = 0; direction < 8; direction += 1) {
        const angle = direction * Math.PI / 4
        const candidate = {
          lat: KAMPINOS_POINT.lat + Math.cos(angle) * distance / 111_320,
          lng: KAMPINOS_POINT.lng + Math.sin(angle) * distance / (111_320 * Math.cos(KAMPINOS_POINT.lat * Math.PI / 180)),
        }
        if (latLngToCell(candidate.lat, candidate.lng, 11) !== userH3) {
          targetPosition = candidate
          foundDifferentCell = true
          break
        }
      }
      if (foundDifferentCell) break
    }
    const headingToUser = Math.atan2(
      (KAMPINOS_POINT.lng - targetPosition.lng) * Math.cos(KAMPINOS_POINT.lat * Math.PI / 180),
      KAMPINOS_POINT.lat - targetPosition.lat,
    )
    const approached: SimulatedBot = {
      ...nearest,
      lat: targetPosition.lat,
      lng: targetPosition.lng,
      headingRad: headingToUser,
      currentH3: latLngToCell(targetPosition.lat, targetPosition.lng, 11),
      lastSyncAt: 0,
    }
    const currentTimeSec = Math.floor(Date.now() / 1000)
    const preparedBots = activeBots.map((bot) => bot.id === nearest.id ? approached : { ...bot, lastSyncAt: currentTimeSec })
    const result = stepBotSwarm({ bots: preparedBots, userPosition: KAMPINOS_POINT, currentTimeSec })
    botsRef.current = result.nextBots
    setBots(result.nextBots)
    setSwarmSteps((steps) => steps + 1)
    setSwarmLinks((links) => [...result.syncLinks, ...links].slice(0, 10))
    queueBotFramesThroughBinary(result.generatedFrames)
    const encounter = result.syncLinks.find((link) => link.toBotId === 'USER')
    setNotice(encounter
      ? `${nearest.callsign} nawiązał P2P z użytkownikiem · ${encounter.bytesTransferred} B · zmergowano ${encounter.sectorsTransferred} sektory.`
      : `${nearest.callsign} przeszedł obok pozycji użytkownika; ramki przekazano binarnie do Data Mule.`)
    setNoticeKind('success')
  }

  function forceBotDiscovery() {
    const existingFinder = botsRef.current.find((bot) => bot.status === 'FOUND_TRACE')
    if (existingFinder) {
      const timestamp = Math.floor(Date.now() / 1000)
      queueBotFramesThroughBinary([{
        userId: existingFinder.id,
        timestamp,
        warning: WarningType.TRACE,
        lat: existingFinder.lat,
        lng: existingFinder.lng,
        deltas: [{ h3Index: existingFinder.currentH3, color: CoverageColor.LOW, isManual: false, updatedAt: timestamp }],
      }])
      setNotice(`${existingFinder.callsign} ponownie nadał alert P1: znaleziono ślad.`)
      setNoticeKind('success')
      return
    }
    const result = stepBotSwarm({ bots: botsRef.current, userPosition: KAMPINOS_POINT, currentTimeSec: Math.floor(Date.now() / 1000), forceDiscovery: true })
    botsRef.current = result.nextBots
    setBots(result.nextBots)
    setSwarmSteps((steps) => steps + 1)
    mule.enqueueFrames(result.generatedFrames)
    setNotice('Patrol znalazł ślad. Alert P1 trafił na początek kolejki przed pokryciem terenu.')
    setNoticeKind('success')
  }

  function runRoundtripTest() {
    try {
      const timestamp = 1_780_000_000
      const frame: SyncFrame = {
        userId: 42,
        timestamp,
        warning: WarningType.SOS,
        lat: KAMPINOS_POINT.lat,
        lng: KAMPINOS_POINT.lng,
        deltas: [{ h3Index: SAMPLE_CELLS[0], color: CoverageColor.COMPLETE, isManual: true, updatedAt: timestamp }],
      }
      const packet = encodeFrameToBase64(frame)
      const decoded = decodeBase64ToFrame(packet.base64)
      assert(decoded.userId === frame.userId, 'ID ratownika nie zgadza się po dekodowaniu.')
      assert(decoded.timestamp === frame.timestamp, 'Znacznik czasu nie zgadza się po dekodowaniu.')
      assert(decoded.warning === WarningType.SOS, 'Typ alarmu nie zgadza się po dekodowaniu.')
      assert(decoded.deltas[0]?.h3Index === frame.deltas[0].h3Index, 'Indeks H3 nie zgadza się po dekodowaniu.')
      assert(decoded.deltas[0]?.isManual && decoded.deltas[0].color === CoverageColor.COMPLETE, 'Flagi sektora nie zgadzają się po dekodowaniu.')
      assert(Math.abs((decoded.lat ?? 0) - frame.lat!) < 0.00001, 'Szerokość GPS przekracza tolerancję float32.')

      const autoLow: SyncFrame = { userId: 2, timestamp: timestamp - 2, warning: WarningType.NONE, deltas: [{ h3Index: SAMPLE_CELLS[1], color: CoverageColor.LOW, isManual: false, updatedAt: timestamp - 2 }] }
      const autoHigh: SyncFrame = { userId: 2, timestamp: timestamp - 1, warning: WarningType.NONE, deltas: [{ h3Index: SAMPLE_CELLS[2], color: CoverageColor.PARTIAL, isManual: false, updatedAt: timestamp - 1 }] }
      let merged = createEmptyDataMuleState()
      merged = enqueueFrame(merged, autoLow)
      merged = enqueueFrame(merged, autoHigh)
      assert(merged.outboxFrames.filter((item) => item.userId === 2 && item.warning === 0).length === 1, 'Kompakcja nie połączyła pokrycia jednego ratownika.')
      assert(merged.outboxFrames[0].deltas.length === 2, 'Kompakcja zgubiła sektor.')

      const manual: SyncFrame = { userId: 3, timestamp, warning: WarningType.NONE, deltas: [{ h3Index: SAMPLE_CELLS[1], color: CoverageColor.COMPLETE, isManual: true, updatedAt: timestamp }] }
      const staleManual: SyncFrame = { userId: 2, timestamp: timestamp - 1, warning: WarningType.NONE, deltas: [{ h3Index: SAMPLE_CELLS[1], color: CoverageColor.LOW, isManual: true, updatedAt: timestamp - 1 }] }
      merged = receiveP2PFrame(merged, manual)
      merged = receiveP2PFrame(merged, staleManual)
      assert(merged.sectors[SAMPLE_CELLS[1]].color === CoverageColor.COMPLETE, 'Ręczne potwierdzenie LWW nie wygrało.')
      merged = enqueueFrame(merged, { ...frame, userId: 3, timestamp: timestamp + 1 })
      assert(merged.outboxFrames[0]?.warning === WarningType.SOS, 'SOS nie wyprzedziło sektorów w kolejce.')
      const telemetry = getDataMuleTelemetry(merged)
      assert(telemetry.carriedRescuersCount === 2 && telemetry.criticalAlertsInQueue === 1, 'Telemetria kolejki jest nieprawidłowa.')
      setTestResult({ ok: true, message: `PASS · ${packet.byteLength} B ramki · IndexedDB, kompakcja, LWW, priorytet SOS i telemetria sprawdzone.` })
    } catch (error) {
      setTestResult({ ok: false, message: error instanceof Error ? `FAIL · ${error.message}` : 'FAIL · autotest zakończony błędem.' })
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 pb-[env(safe-area-inset-bottom)] text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800/90 bg-slate-950/90 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1500px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl border border-emerald-400/30 bg-emerald-400/10 text-emerald-300"><Radio className="h-5 w-5" /></div>
            <div><div className="flex items-center gap-2"><h1 className="text-lg font-black tracking-[0.18em] text-white">SIATKA</h1><span className="rounded border border-cyan-400/20 bg-cyan-400/10 px-1.5 py-0.5 text-[9px] font-bold tracking-[0.18em] text-cyan-300">DATA MULE</span></div><p className="text-xs text-slate-400">Łączność terenowa · Offline-first · CRDT</p></div>
          </div>
          <div className="flex items-center gap-2">
            <div className={`hidden items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold sm:flex ${isHydrated && storageBackend === 'indexedDB' ? 'border-emerald-400/20 bg-emerald-400/[0.06] text-emerald-300' : 'border-amber-400/20 bg-amber-400/[0.06] text-amber-200'}`} role="status" aria-live="polite">
              <HardDrive className="h-3.5 w-3.5" /><span>{storageLabel}</span>
            </div>
            <button type="button" onClick={resetData} disabled={!isHydrated} className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-400 transition hover:border-red-400/40 hover:text-red-200 disabled:opacity-40">Wyczyść dane</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1500px] px-4 py-5 sm:px-6 sm:py-7">
        <div className="mb-5 flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
          <div><p className="mb-1 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.22em] text-emerald-300"><Activity className="h-3.5 w-3.5" /> Centrum synchronizacji</p><h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">Test łączności patrolu</h2><p className="mt-1 max-w-2xl text-sm text-slate-400">Ramki binarne, synchronizacja bez konfliktów i kolejka gotowa na przerwy w łączności.</p></div>
          <div className="grid grid-cols-3 gap-2 sm:min-w-[390px]">
            <MetricCard icon={Database} label="Sektory" value={sectors.length.toString()} accent="emerald" />
            <MetricCard icon={AlertTriangle} label="Alerty" value={alerts.length.toString()} accent="amber" />
            <MetricCard icon={Send} label="W kolejce" value={telemetry.queuedFramesCount.toString()} accent="cyan" />
          </div>
        </div>

        <div className={`mb-5 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${noticeKind === 'error' ? 'border-red-500/30 bg-red-500/[0.08] text-red-200' : noticeKind === 'success' ? 'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-200' : 'border-slate-700 bg-slate-900/70 text-slate-300'}`} role="status" aria-live="polite">
          {noticeKind === 'error' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : noticeKind === 'success' ? <Check className="mt-0.5 h-4 w-4 shrink-0" /> : <Activity className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />}{notice}
        </div>

        <section className="mb-5 rounded-2xl border border-cyan-900/60 bg-gradient-to-r from-cyan-950/50 via-slate-900/80 to-emerald-950/30 p-3 sm:p-4">
          <div className="grid gap-2 sm:grid-cols-[1.05fr_1fr]">
            <button type="button" disabled={!isHydrated} onClick={() => setIsP2PModalOpen(true)} className="flex min-h-[58px] items-center justify-center gap-2 rounded-xl bg-cyan-300 px-4 text-sm font-black text-slate-950 shadow-lg shadow-cyan-950/30 transition hover:bg-cyan-200 focus:outline-none focus:ring-4 focus:ring-cyan-300/30 disabled:opacity-40"><QrCode className="h-5 w-5" />Wymiana P2P przez QR (Offline)</button>
            {bleAvailable ? (
              <button type="button" disabled={!isHydrated} onClick={() => { void broadcastBlePackets() }} className="group flex min-h-[58px] items-center justify-center gap-3 rounded-xl border border-emerald-400/35 bg-slate-950/70 px-4 text-sm font-bold text-emerald-100 transition hover:border-emerald-300/70 hover:bg-emerald-950/40 focus:outline-none focus:ring-4 focus:ring-emerald-300/20 disabled:opacity-40"><span className="relative grid h-8 w-8 place-items-center text-emerald-300"><span className="absolute inset-0 animate-ping rounded-full border border-emerald-300/30" /><Radar className="relative h-5 w-5" /></span><Bluetooth className="h-4 w-4 text-cyan-300" />Wyślij przez Bluetooth BLE (P2P)</button>
            ) : (
              <button type="button" disabled={!isHydrated} onClick={simulateBleEncounter} className="group flex min-h-[58px] items-center justify-center gap-3 rounded-xl border border-emerald-400/30 bg-slate-950/70 px-4 text-sm font-bold text-emerald-100 transition hover:border-emerald-300/70 hover:bg-emerald-950/40 focus:outline-none focus:ring-4 focus:ring-emerald-300/20 disabled:opacity-40"><span className="relative grid h-8 w-8 place-items-center text-emerald-300"><span className="absolute inset-0 animate-ping rounded-full border border-emerald-300/30" /><Radar className="relative h-5 w-5" /></span><Bluetooth className="h-4 w-4 text-cyan-300" />Symuluj spotkanie Bluetooth (BLE)</button>
            )}
          </div>
          {bleEncounter && <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.06] px-3 py-2 text-xs text-emerald-100" role="status" aria-live="polite"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-300" /><span className="font-bold">Wykryto Ratownika #{bleEncounter.peerId}</span><span className="font-mono text-emerald-200/80">{bleEncounter.rssi} dBm · ~{bleEncounter.distanceMeters.toFixed(1)} m · Zmergowano {bleEncounter.sectorsCount} sektorów</span><span className="ml-auto text-[10px] text-slate-400">Dane dodane do Data Mule</span></div>}
        </section>

        <BluetoothP2PPanel
          senderId={senderId}
          isHydrated={isHydrated}
          bleAvailable={bleAvailable}
          bleStatus={bleStatus}
          bleAutoSync={bleAutoSync}
          onToggleAutoSync={() => setBleAutoSync(!bleAutoSync)}
          bleLastError={bleLastError}
          bleTrafficLog={bleTrafficLog}
          onStartBle={startBleP2P}
          onStopBle={stopBleP2P}
          onBroadcastBle={broadcastBlePackets}
          onSimulateBleEncounter={simulateBleEncounter}
          simulatedEncounter={bleEncounter}
        />

        <div className="mb-5 grid gap-2 md:grid-cols-3" aria-label="Tryb łączności">
          <NetworkModeButton mode="OFFLINE" current={networkMode} onClick={setNetworkMode} icon={WifiOff} title="OFFLINE" detail="Bufor P2P" accent="slate" />
          <NetworkModeButton mode="LORA_SLOW" current={networkMode} onClick={setNetworkMode} icon={RadioTower} title="MESH LoRa" detail="1 pakiet / 1,5 s" accent="amber" />
          <NetworkModeButton mode="GSM_ONLINE" current={networkMode} onClick={setNetworkMode} icon={Wifi} title="GSM" detail="Zrzut Data Mule · 300 ms" accent="cyan" />
        </div>

        <div className="mb-5 flex flex-col justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:flex-row sm:items-center sm:px-5">
          <div className="flex items-start gap-3"><div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-emerald-400/10 text-emerald-300"><Footprints className="h-4 w-4" /></div><div><h3 className="text-sm font-bold text-white">Auto-rejestracja GPS</h3><p className="mt-0.5 text-xs text-slate-400">Dodaje odwiedzony sektor do bufora wyłącznie w trybie OFFLINE.</p></div></div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-300"><Clock3 className="h-3.5 w-3.5 text-slate-500" /><span>Interwał</span><select value={autoSpeed} onChange={(event) => setAutoSpeed(event.target.value as '10s' | '2s')} className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 outline-none focus:border-emerald-400"><option value="10s">co 10 sekund</option><option value="2s">2 s · test przyspieszony</option></select></label>
            <button type="button" role="switch" aria-checked={autoRegistration} onClick={() => setAutoRegistration((value) => !value)} disabled={!isHydrated} className={`relative inline-flex h-9 min-w-[132px] items-center justify-center gap-2 rounded-full border px-3 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-emerald-400/40 disabled:opacity-40 ${autoRegistration ? 'border-emerald-400/50 bg-emerald-400/15 text-emerald-200' : 'border-slate-700 bg-slate-950 text-slate-400'}`}><span className={`h-2 w-2 rounded-full ${autoRegistration ? 'bg-emerald-300 shadow-[0_0_8px_#34d399]' : 'bg-slate-600'}`} />{autoRegistration ? 'REJESTRACJA WŁ.' : 'REJESTRACJA WYŁ.'}</button>
          </div>
          {autoRegistration && networkMode !== 'OFFLINE' && <p className="basis-full text-xs font-semibold text-amber-300">Wybierz OFFLINE, aby uruchomić automatyczny zapis ruchu.</p>}
        </div>

        <section className="mb-5 overflow-hidden rounded-2xl border border-emerald-900/70 bg-gradient-to-br from-emerald-950/30 via-slate-900/80 to-slate-900/70 shadow-xl shadow-black/20">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-4 sm:px-5">
            <div className="flex items-center gap-3"><div className="grid h-10 w-10 place-items-center rounded-xl border border-emerald-400/25 bg-emerald-400/10 text-emerald-300"><Radar className="h-5 w-5" /></div><div><div className="flex flex-wrap items-center gap-2"><h3 className="font-bold text-white">Symulator Roju</h3><span className="rounded border border-emerald-400/20 bg-emerald-400/[0.06] px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-emerald-200">DEMO 5 MIN</span></div><p className="text-xs text-slate-400">{bots.length} patroli · H3 rezolucja 11 · {swarmSteps} kroków symulacji</p></div></div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setSwarmRunning((running) => !running)} disabled={!isHydrated} className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-xs font-black transition focus:outline-none focus:ring-2 focus:ring-emerald-300/30 disabled:opacity-40 ${swarmRunning ? 'border border-amber-400/30 bg-amber-400/10 text-amber-100 hover:bg-amber-400/15' : 'bg-emerald-400 text-slate-950 hover:bg-emerald-300'}`}>{swarmRunning ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}{swarmRunning ? 'Pauza symulacji' : 'Start symulacji roju'}</button>
              <div className="flex rounded-xl border border-slate-700 bg-slate-950 p-1"><button type="button" onClick={() => setSwarmSpeed('1x')} aria-pressed={swarmSpeed === '1x'} className={`rounded-lg px-2.5 py-1.5 text-[10px] font-bold ${swarmSpeed === '1x' ? 'bg-slate-700 text-white' : 'text-slate-500 hover:text-slate-300'}`}>1x Teren</button><button type="button" onClick={() => setSwarmSpeed('4x')} aria-pressed={swarmSpeed === '4x'} className={`rounded-lg px-2.5 py-1.5 text-[10px] font-bold ${swarmSpeed === '4x' ? 'bg-emerald-400/15 text-emerald-200' : 'text-slate-500 hover:text-slate-300'}`}>4x Demo</button></div>
            </div>
          </div>

          <div className="grid gap-2 border-b border-slate-800 p-3 sm:grid-cols-3 sm:p-4">
            <button type="button" onClick={loadDemoScenario} disabled={!isHydrated} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.07] px-3 text-xs font-bold text-emerald-100 transition hover:border-emerald-300/60 hover:bg-emerald-400/[0.12] disabled:opacity-40"><RefreshCw className="h-4 w-4" />Resetuj test i załaduj scenariusz demo</button>
            <button type="button" onClick={forceNearestBotP2P} disabled={!isHydrated} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-cyan-400/25 bg-cyan-400/[0.07] px-3 text-xs font-bold text-cyan-100 transition hover:border-cyan-300/60 hover:bg-cyan-400/[0.12] disabled:opacity-40"><Target className="h-4 w-4" />Zbliż najbliższego bota do mnie (Wymuś P2P)</button>
            <button type="button" onClick={forceBotDiscovery} disabled={!isHydrated} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] px-3 text-xs font-bold text-amber-100 transition hover:border-amber-300/60 hover:bg-amber-400/[0.12] disabled:opacity-40"><Footprints className="h-4 w-4" />Bot znalazł ślad (Alert P1/P0)</button>
          </div>

          <div className="grid lg:grid-cols-[1.1fr_0.9fr]">
            <div className="border-b border-slate-800 p-4 lg:border-b-0 lg:border-r sm:p-5">
              <div className="mb-3 flex items-center justify-between"><h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">Aktywne patrole</h4><span className="font-mono text-[10px] text-slate-500">IPP 52.3180, 20.7850</span></div>
              <div className="grid max-h-[330px] gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                {bots.map((bot) => <BotRow key={bot.id} bot={bot} />)}
              </div>
            </div>
            <div className="p-4 sm:p-5">
              <div className="mb-3 flex items-center justify-between"><h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">Ostatnie połączenia P2P</h4><span className="font-mono text-[10px] text-slate-500">{swarmLinks.length} ZDARZEŃ</span></div>
              {swarmLinks.length === 0 ? <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 px-3 py-5 text-center text-xs text-slate-500">Łącza pojawią się, gdy patrole zbliżą się do siebie lub do użytkownika.</div> : <div className="max-h-[330px] space-y-2 overflow-y-auto pr-1">{swarmLinks.map((link) => <div key={link.id} className="rounded-xl border border-cyan-900/50 bg-slate-950/60 px-3 py-2.5"><div className="flex items-center gap-2 text-xs font-semibold text-cyan-100"><Radio className="h-3.5 w-3.5 text-cyan-300" /><span>Patrol #{link.fromBotId} ↔ {link.toBotId === 'USER' ? 'Użytkownik' : `Patrol #${link.toBotId}`}</span><span className="ml-auto font-mono text-[10px] text-slate-500">{link.bytesTransferred} B</span></div><p className="mt-1 pl-5 text-[10px] text-slate-400">Zmergowano {link.sectorsTransferred} {link.sectorsTransferred === 1 ? 'sektor' : 'sektory'} · {formatTime(link.timestamp)}</p></div>)}</div>}
            </div>
          </div>
        </section>

        <div className="grid items-start gap-5 xl:grid-cols-[minmax(360px,0.9fr)_minmax(0,1.1fr)]">
          <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 shadow-2xl shadow-black/20">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4"><div className="flex items-center gap-3"><div className="grid h-9 w-9 place-items-center rounded-lg bg-cyan-400/10 text-cyan-300"><Send className="h-4 w-4" /></div><div><h3 className="font-bold text-white">Nadawca</h3><p className="text-xs text-slate-500">Symulacja ratownika i ruchu</p></div></div><span className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[10px] text-slate-400">TX · BIN</span></div>
            <div className="space-y-5 p-5">
              <label className="block"><span className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-400">Tożsamość ratownika</span><span className="relative block"><UserRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" /><select value={senderId} onChange={(event) => setSenderId(Number(event.target.value))} disabled={!isHydrated} className="w-full appearance-none rounded-xl border border-slate-700 bg-slate-950 py-3 pl-10 pr-10 text-sm font-semibold text-slate-100 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/15 disabled:opacity-50"><option value={1}>Ratownik #1 · Ja</option><option value={2}>Ratownik #2</option><option value={3}>Ratownik #3</option><option value={4}>Ratownik #4</option><option value={5}>Ratownik #5</option></select><ArrowDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" /></span></label>

              <div><div className="mb-2 flex items-center justify-between"><span className="text-xs font-bold uppercase tracking-wider text-slate-400">Ruch i zdarzenia</span><span className="font-mono text-[10px] text-slate-600">H3 · RES 11</span></div><div className="grid gap-2">
                <button type="button" disabled={!isHydrated} onClick={() => prepareCoverageFrame(false)} className="group flex min-h-12 items-center gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] px-3 text-left transition hover:border-emerald-400/60 hover:bg-emerald-500/[0.12] focus:outline-none focus:ring-2 focus:ring-emerald-400/50 disabled:opacity-40"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-emerald-400/15 text-emerald-300"><Footprints className="h-4 w-4" /></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-100">Przejdź przez sektor</span><span className="block text-[11px] text-slate-400">Auto · zielony / pomarańczowy · dodaje do kolejki</span></span></button>
                <button type="button" disabled={!isHydrated} onClick={() => prepareCoverageFrame(true)} className="group flex min-h-12 items-center gap-3 rounded-xl border border-slate-600 bg-slate-800/60 px-3 text-left transition hover:border-slate-400 hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-400/50 disabled:opacity-40"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-700 text-slate-200"><ShieldAlert className="h-4 w-4" /></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-100">Oznacz blok 10-piętrowy ręcznie</span><span className="block text-[11px] text-slate-400">Manual · czarny · 100% · dodaje do kolejki</span></span></button>
              </div></div>

              <div><div className="mb-2 flex items-center justify-between"><span className="text-xs font-bold uppercase tracking-wider text-slate-400">Alerty alarmowe</span><span className="text-[10px] font-semibold text-red-300">PRIORYTET P0 / P1</span></div><div className="grid grid-cols-1 gap-2 sm:grid-cols-3"><AlertButton label="ŚLAD" priority="P1" tone="amber" onClick={() => prepareAlert(WarningType.TRACE)} disabled={!isHydrated} /><AlertButton label="OSOBA" priority="P0" tone="orange" onClick={() => prepareAlert(WarningType.PERSON)} disabled={!isHydrated} /><AlertButton label="SOS" priority="P0" tone="red" onClick={() => prepareAlert(WarningType.SOS)} disabled={!isHydrated} /></div></div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3.5"><div className="mb-2 flex items-center justify-between"><div className="flex items-center gap-2 text-xs font-bold text-slate-300"><Database className="h-3.5 w-3.5 text-cyan-300" /> Rozmiar ramki</div><span className="rounded bg-emerald-400/10 px-2 py-1 font-mono text-[10px] font-bold text-emerald-300">−{savings}%</span></div><div className="grid grid-cols-2 gap-2"><div className="rounded-lg bg-slate-900 px-3 py-2"><div className="font-mono text-lg font-bold text-emerald-300">{encoded.byteLength} B</div><div className="text-[10px] text-slate-500">ramka binarna</div></div><div className="rounded-lg bg-slate-900 px-3 py-2"><div className="font-mono text-lg font-bold text-slate-300">{encoded.jsonByteLength} B</div><div className="text-[10px] text-slate-500">równoważny JSON</div></div></div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all" style={{ width: `${Math.min(100, savings)}%` }} /></div></div>

              <div><div className="mb-2 flex items-center justify-between gap-2"><label htmlFor="base64-output" className="text-xs font-bold uppercase tracking-wider text-slate-400">Podgląd ramki Base64</label><button type="button" onClick={copyEncodedFrame} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 transition hover:border-cyan-400/50 hover:text-cyan-200"><Copy className="h-3.5 w-3.5" /> Kopiuj Base64</button></div><textarea id="base64-output" readOnly value={encoded.base64} rows={3} className="w-full resize-y rounded-xl border border-slate-800 bg-black/40 p-3 font-mono text-[11px] leading-relaxed text-cyan-200 outline-none focus:border-cyan-400/50" aria-label="Zakodowana ramka Base64" /></div>

              <button type="button" disabled={!isHydrated} onClick={sendDraft} className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-cyan-400 px-4 text-sm font-black text-slate-950 shadow-lg shadow-cyan-950/30 transition hover:bg-cyan-300 focus:outline-none focus:ring-4 focus:ring-cyan-400/30 disabled:opacity-40"><Radio className="h-4 w-4" /> Wyślij ramkę przez P2P <span className="hidden font-medium text-cyan-950/70 sm:inline">· Symuluj spotkanie Bluetooth</span></button>

              <div className="border-t border-slate-800 pt-4"><label htmlFor="base64-input" className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-400">Odbierz ramkę z drugiego urządzenia</label><textarea id="base64-input" value={receiveBase64} onChange={(event) => setReceiveBase64(event.target.value)} rows={2} className="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-[11px] text-slate-200 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/10" aria-label="Wklej Base64 otrzymanej ramki" /><button type="button" onClick={receivePastedFrame} disabled={!isHydrated || !receiveBase64.trim()} className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/70 px-3 text-sm font-bold text-slate-200 transition hover:border-cyan-400/40 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"><Download className="h-4 w-4" /> Odbierz i rozpakuj ramkę Base64</button></div>
            </div>
          </section>

          <div className="space-y-5">
            <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 shadow-2xl shadow-black/20">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-4"><div className="flex items-center gap-3"><div className="grid h-9 w-9 place-items-center rounded-lg bg-cyan-400/10 text-cyan-300"><RadioTower className="h-4 w-4" /></div><div><h3 className="font-bold text-white">Data Mule · kolejka priorytetów</h3><p className="text-xs text-slate-500">{`Niesiesz paczki od ${telemetry.carriedRescuersCount} ${queuedScoutsLabel} gotowe do zrzutu`}</p></div></div><span className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[10px] text-slate-400">{telemetry.totalQueuedBytes} B W KOLEJCE</span></div>
              <div className="grid grid-cols-2 gap-px bg-slate-800 sm:grid-cols-4"><TelemetryCell label="Ratownicy" value={telemetry.carriedRescuersCount.toString()} /><TelemetryCell label="Ramki" value={telemetry.queuedFramesCount.toString()} /><TelemetryCell label="Alerty krytyczne" value={telemetry.criticalAlertsInQueue.toString()} /><TelemetryCell label="Łączny rozmiar" value={`${telemetry.totalQueuedBytes} B`} /></div>
              <div className="p-4 sm:p-5">
                <div className="mb-3 flex items-center justify-between"><h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">Outbox Priority Queue</h4><span className="text-[10px] text-slate-500">SOS → osoba → ślad → sektory</span></div>
                {state.outboxFrames.length === 0 ? <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 px-4 py-6 text-center"><p className="text-sm font-semibold text-slate-300">Kolejka jest pusta</p><p className="mt-1 text-xs text-slate-500">Zdarzenia dodane offline będą czekać tutaj na połączenie.</p></div> : <div className="max-h-[270px] space-y-2 overflow-y-auto pr-1">{state.outboxFrames.map((frame, index) => {
                  const appearance = queueAppearance(frame)
                  const byteLength = encodeFrameToBase64(frame).byteLength
                  return <article key={`${frame.userId}_${frame.timestamp}_${frame.warning}`} className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${index === 0 ? 'border-cyan-400/25 bg-cyan-400/[0.045]' : 'border-slate-800 bg-slate-950/60'}`}><span className={`min-w-[91px] rounded-md border px-2 py-1 text-center text-[9px] font-black tracking-wide ${appearance.classes} ${appearance.animate ? 'animate-pulse' : ''}`}>{appearance.label}</span><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold text-slate-200">Ratownik #{frame.userId} <span className="text-slate-600">·</span> {frame.deltas.length} {frame.deltas.length === 1 ? 'sektor' : 'sektorów'}</p><p className="mt-0.5 font-mono text-[10px] text-slate-500">{formatTime(frame.timestamp)} · {frame.warning > 0 ? 'alert P0' : `${frame.deltas.length} delt H3`}</p></div><span className="shrink-0 rounded bg-slate-800 px-2 py-1 font-mono text-[10px] font-bold text-slate-300">{byteLength} B</span></article>
                })}</div>}
                <div className="mt-3 flex items-start gap-2 rounded-lg border border-cyan-900/50 bg-cyan-950/20 px-3 py-2 text-[11px] leading-relaxed text-cyan-100/70"><Zap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300" />Alarmy nigdy nie są łączone z pokryciem. LoRa wysyła co 1,5 s wyłącznie ramkę z góry kolejki.</div>
              </div>
            </section>

            <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 shadow-2xl shadow-black/20"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-4"><div className="flex items-center gap-3"><div className="grid h-9 w-9 place-items-center rounded-lg bg-emerald-400/10 text-emerald-300"><MapPin className="h-4 w-4" /></div><div><h3 className="font-bold text-white">Siatka sektorów H3</h3><p className="text-xs text-slate-500">Puszcza Kampinoska · stan zachowany lokalnie</p></div></div><span className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[10px] text-slate-400">{sectors.length} ODEBRANYCH</span></div>
              <div className="relative min-h-[205px] overflow-hidden p-4 sm:p-5"><div className="pointer-events-none absolute inset-0 opacity-[0.16]" style={{ backgroundImage: 'radial-gradient(#64748b 0.7px, transparent 0.7px)', backgroundSize: '18px 18px' }} />{sectors.length === 0 ? <div className="relative flex min-h-[170px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-700/80 bg-slate-950/40 px-4 text-center"><div className="mb-3 grid h-11 w-11 place-items-center rounded-full border border-slate-700 bg-slate-900 text-slate-500"><MapPin className="h-5 w-5" /></div><p className="text-sm font-semibold text-slate-300">Brak odebranych sektorów</p><p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">Wygeneruj ruch lub odbierz ramkę P2P, aby wypełnić siatkę.</p></div> : <div className="relative grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{sectors.map((sector) => <SectorCard key={sector.h3Index} sector={sector} highlighted={highlightedSector === sector.h3Index} />)}</div>}
                <div className="relative mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t border-slate-800 pt-3">{Object.entries(COVERAGE_STYLE).map(([color, style]) => <div key={color} className="flex items-center gap-1.5 text-[10px] text-slate-400"><span className="h-2 w-2 rounded-sm" style={{ backgroundColor: style.color, border: `1px solid ${style.border}` }} />{style.label}</div>)}</div>
              </div>
            </section>

            <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 shadow-2xl shadow-black/20"><div className="flex items-center justify-between border-b border-slate-800 px-5 py-4"><div className="flex items-center gap-3"><div className="grid h-9 w-9 place-items-center rounded-lg bg-red-400/10 text-red-300"><Siren className="h-4 w-4" /></div><div><h3 className="font-bold text-white">Dziennik alertów</h3><p className="text-xs text-slate-500">Priorytety alarmowe · deduplikacja CRDT</p></div></div><span className="rounded-md border border-red-400/20 bg-red-400/[0.06] px-2 py-1 font-mono text-[10px] text-red-200">{alerts.length} ZDARZEŃ</span></div><div className="p-4 sm:p-5">{alerts.length === 0 ? <div className="flex items-center gap-3 rounded-xl border border-dashed border-slate-700 bg-slate-950/40 px-4 py-4"><div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-800 text-slate-500"><AlertTriangle className="h-4 w-4" /></div><div><p className="text-sm font-semibold text-slate-300">Brak alertów</p><p className="text-xs text-slate-500">Alerty P0 i P1 pojawią się po synchronizacji.</p></div></div> : <div className="space-y-2">{alerts.map((alert) => <AlertCard key={alert.id} alert={alert} />)}</div>}</div></section>

            <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 shadow-2xl shadow-black/20"><div className="flex items-center justify-between border-b border-slate-800 px-5 py-4"><div className="flex items-center gap-3"><div className="grid h-9 w-9 place-items-center rounded-lg bg-violet-400/10 text-violet-300"><Activity className="h-4 w-4" /></div><div><h3 className="font-bold text-white">Ostatnio wysłane</h3><p className="text-xs text-slate-500">Paczki przekazane przez LoRa lub GSM</p></div></div><span className="font-mono text-[10px] text-slate-500">{lastTransmittedLog.length} LOGÓW</span></div><div className="p-4 sm:p-5">{lastTransmittedLog.length === 0 ? <p className="rounded-lg bg-slate-950/50 px-3 py-3 text-xs text-slate-500">Przełącz na LoRa lub GSM, aby zobaczyć potwierdzenia wysyłki.</p> : <div className="space-y-2">{[...lastTransmittedLog].reverse().slice(0, 5).map((entry) => <div key={entry.id} className="flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"><Check className="h-3.5 w-3.5 text-emerald-300" /><span className="flex-1 text-xs text-slate-300">{queueAppearance(entry.frame).label} · ratownik #{entry.frame.userId}</span><span className="text-[10px] text-slate-500">{entry.networkMode === 'LORA_SLOW' ? 'LoRa' : 'GSM'} · {formatTime(entry.transmittedAt)}</span></div>)}</div>}</div></section>

            <section className="rounded-2xl border border-cyan-900/60 bg-gradient-to-br from-cyan-950/40 to-slate-900/80 p-4 sm:p-5"><div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-start gap-3"><div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-cyan-400/10 text-cyan-300"><Zap className="h-4 w-4" /></div><div><h3 className="font-bold text-white">Autotest protokołu</h3><p className="mt-0.5 max-w-xl text-xs leading-relaxed text-slate-400">Roundtrip binarny · kompakcja · LWW · SOS na szczycie · telemetria.</p></div></div><button type="button" onClick={runRoundtripTest} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-cyan-400/30 bg-cyan-400/10 px-4 text-xs font-bold text-cyan-100 transition hover:border-cyan-300/70 hover:bg-cyan-400/15 focus:outline-none focus:ring-2 focus:ring-cyan-300/30"><RefreshCw className="h-3.5 w-3.5" /> Uruchom autotest</button></div>{testResult && <div className={`mt-4 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold ${testResult.ok ? 'border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-200' : 'border-red-400/30 bg-red-400/[0.08] text-red-200'}`} role="status"><span className="font-black tracking-wider">{testResult.ok ? 'PASS' : 'FAIL'}</span><span>{testResult.message.replace(/^(PASS|FAIL) · /, '')}</span></div>}</section>
          </div>
        </div>

        <footer className="mt-6 flex flex-col gap-2 border-t border-slate-800 pt-4 text-[10px] text-slate-500 sm:flex-row sm:items-center sm:justify-between"><span className="flex flex-wrap items-center gap-x-4 gap-y-2"><span className="flex items-center gap-1.5"><ShieldAlert className="h-3 w-3 text-emerald-400" /> Dane lokalne · tryb {networkMode}</span><span className="flex items-center gap-1.5"><HardDrive className="h-3 w-3 text-emerald-400" /> {storageLabel}</span></span><span className="font-mono tracking-wide">SIATKA / PROTOKÓŁ P2P / WERSJA 1.1</span></footer>
      </main>
      <P2PExchangeModal isOpen={isP2PModalOpen} currentUserId={senderId} state={state} carriedRescuersCount={telemetry.carriedRescuersCount} onReceive={receiveForModal} onClose={() => setIsP2PModalOpen(false)} />
    </div>
  )
}

function MetricCard({ icon: Icon, label, value, accent }: { icon: typeof Activity; label: string; value: string; accent: 'emerald' | 'amber' | 'cyan' }) {
  const accents = { emerald: 'text-emerald-300 bg-emerald-400/[0.07] border-emerald-400/15', amber: 'text-amber-300 bg-amber-400/[0.07] border-amber-400/15', cyan: 'text-cyan-300 bg-cyan-400/[0.07] border-cyan-400/15' }
  return <div className={`rounded-xl border px-3 py-2.5 ${accents[accent]}`}><div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-400"><Icon className="h-3 w-3" />{label}</div><div className="mt-1 font-mono text-xl font-bold text-white">{value}</div></div>
}

function BotRow({ bot }: { bot: SimulatedBot }) {
  const styles = {
    SEARCHING: { label: 'SZUKA', style: 'border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200' },
    P2P_SYNCING: { label: 'P2P SYNC', style: 'border-cyan-400/25 bg-cyan-400/[0.08] text-cyan-100' },
    FOUND_TRACE: { label: 'ŚLAD', style: 'border-amber-400/30 bg-amber-400/[0.1] text-amber-100' },
  }
  const status = styles[bot.status]
  return <article className="rounded-xl border border-slate-800 bg-slate-950/60 p-3"><div className="flex items-center justify-between gap-2"><span className="text-xs font-bold text-white">{bot.callsign}</span><span className={`rounded border px-1.5 py-0.5 text-[9px] font-black tracking-wide ${status.style}`}>{status.label}</span></div><div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-slate-500"><span title={bot.currentH3} className="max-w-[155px] truncate font-mono text-slate-300">{bot.currentH3}</span><span>{bot.visitedCount} sektorów</span></div><p className="mt-1 font-mono text-[9px] text-slate-600">{bot.lat.toFixed(5)}, {bot.lng.toFixed(5)}</p></article>
}

function TelemetryCell({ label, value }: { label: string; value: string }) {
  return <div className="bg-slate-950/70 px-3 py-2.5 sm:px-4"><div className="text-[10px] font-semibold text-slate-500">{label}</div><div className="mt-0.5 font-mono text-base font-bold text-slate-100">{value}</div></div>
}

function NetworkModeButton({ mode, current, onClick, icon: Icon, title, detail, accent }: { mode: NetworkMode; current: NetworkMode; onClick: (mode: NetworkMode) => void; icon: typeof Wifi; title: string; detail: string; accent: 'slate' | 'amber' | 'cyan' }) {
  const activeColors = { slate: 'border-slate-400/50 bg-slate-800/80 text-slate-100', amber: 'border-amber-400/50 bg-amber-400/[0.09] text-amber-100', cyan: 'border-cyan-400/50 bg-cyan-400/[0.09] text-cyan-100' }
  const isActive = current === mode
  return <button type="button" onClick={() => onClick(mode)} aria-pressed={isActive} className={`flex min-h-[66px] items-center gap-3 rounded-xl border px-4 text-left transition focus:outline-none focus:ring-2 focus:ring-cyan-400/30 ${isActive ? activeColors[accent] : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'}`}><span className={`grid h-9 w-9 place-items-center rounded-lg ${isActive ? 'bg-black/20' : 'bg-slate-800'}`}><Icon className="h-4 w-4" /></span><span><span className="block text-sm font-bold">{title}</span><span className="block text-[11px] opacity-70">{detail}</span></span>{isActive && <span className="ml-auto h-2 w-2 rounded-full bg-emerald-300 shadow-[0_0_8px_#34d399]" />}</button>
}

function AlertButton({ label, priority, tone, onClick, disabled }: { label: string; priority: string; tone: 'amber' | 'orange' | 'red'; onClick: () => void; disabled: boolean }) {
  const tones = { amber: 'border-amber-400/30 bg-amber-400/[0.07] hover:bg-amber-400/[0.14] text-amber-200', orange: 'border-orange-400/30 bg-orange-400/[0.08] hover:bg-orange-400/[0.16] text-orange-200', red: 'border-red-500/40 bg-red-500/[0.1] hover:bg-red-500/[0.18] text-red-200' }
  return <button type="button" onClick={onClick} disabled={disabled} className={`flex min-h-[62px] flex-col items-start justify-center rounded-xl border px-3 text-left transition focus:outline-none focus:ring-2 focus:ring-white/20 disabled:opacity-40 ${tones[tone]}`}><span className="text-[9px] font-black tracking-[0.16em] opacity-70">{priority}</span><span className="mt-0.5 text-xs font-black tracking-wide">{label}</span></button>
}

function SectorCard({ sector, highlighted }: { sector: DataMuleState['sectors'][string]; highlighted: boolean }) {
  const style = COVERAGE_STYLE[sector.color]
  return <article className={`relative min-h-[140px] overflow-hidden rounded-xl border p-3 transition-all duration-300 ${highlighted ? 'scale-[1.025] ring-2 ring-cyan-300 shadow-[0_0_28px_rgba(34,211,238,0.22)]' : 'hover:-translate-y-0.5'}`} style={{ backgroundColor: `${style.color}24`, borderColor: highlighted ? '#67e8f9' : `${style.border}55` }}><div className="absolute -right-4 -top-5 h-20 w-20 opacity-15" style={{ backgroundColor: style.color, clipPath: 'polygon(25% 6%,75% 6%,100% 50%,75% 94%,25% 94%,0 50%)' }} /><div className="relative flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1.5 rounded-md bg-black/25 px-2 py-1 text-[9px] font-bold uppercase tracking-wider" style={{ color: style.border }}><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: style.color, boxShadow: `0 0 8px ${style.color}` }} />{style.label}</span><span className="text-[9px] font-bold text-slate-400">{sector.isManual ? 'MANUAL' : 'AUTO'}</span></div><div className="relative mt-3 font-mono text-[11px] font-semibold tracking-tight text-slate-100">{sector.h3Index}</div><div className="relative mt-2 flex items-center gap-1.5 text-[10px] text-slate-300"><UserRound className="h-3 w-3 text-cyan-300" /> Od: Ratownik #{sector.lastUpdatedBy}</div><div className="relative mt-1 text-[9px] text-slate-500">Aktualizacja {formatTime(sector.updatedAt)}</div></article>
}

function AlertCard({ alert }: { alert: AlertItem }) {
  const config = ALERT_STYLE[alert.type]
  const Icon = config.icon
  return <article className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3"><div className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-800 ${config.color}`}><Icon className="h-4 w-4" /></div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><span className={`rounded px-1.5 py-0.5 text-[9px] font-black ${alert.type === 3 ? 'bg-red-500/15 text-red-300' : alert.type === 2 ? 'bg-orange-500/15 text-orange-300' : 'bg-amber-500/15 text-amber-300'}`}>{config.priority}</span><span className="text-sm font-bold text-slate-100">{config.label}</span><span className="text-[10px] text-slate-500">Ratownik #{alert.userId}</span></div><div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-slate-400"><span>{alert.lat.toFixed(5)}° N, {alert.lng.toFixed(5)}° E</span><span>{formatTime(alert.timestamp)}</span></div></div></article>
}
