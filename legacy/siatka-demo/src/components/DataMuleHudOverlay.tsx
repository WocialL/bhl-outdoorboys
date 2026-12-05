import { useCallback, useEffect, useRef, useState } from 'react'
import { Bluetooth, Check, Radio, RadioTower, Siren, Wifi, WifiOff, X } from 'lucide-react'
import { useDataMule } from '../hooks/useDataMule'
import type { NetworkMode } from '../hooks/useDataMule'
import type { DataMuleState, SyncFrame } from '../lib/syncEngine'
import P2PExchangeModal from './P2PExchangeModal'

type DataMuleHudOverlayProps = {
  roomCode: string
  currentUserId: number
  onStateChange?: (state: DataMuleState) => void
}

const networkModes: NetworkMode[] = ['OFFLINE', 'LORA_SLOW', 'GSM_ONLINE']
const networkLabels: Record<NetworkMode, string> = {
  OFFLINE: 'OFFLINE',
  LORA_SLOW: 'MESH LoRa',
  GSM_ONLINE: 'GSM 1 kreska',
}
const networkStyles: Record<NetworkMode, string> = {
  OFFLINE: 'border-amber-400/30 bg-amber-400/10 text-amber-100',
  LORA_SLOW: 'border-sky-400/30 bg-sky-400/10 text-sky-100',
  GSM_ONLINE: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-100',
}

function activityMessage(frame: SyncFrame, source: 'P2P' | 'BLE' | 'LOCAL'): string {
  if (frame.warning === 3) return `SOS ratownika #${frame.userId} — alert odebrany.`
  if (frame.warning === 2) return `Znaleziono osobę — alert od ratownika #${frame.userId}.`
  if (frame.warning === 1) return `Znaleziono ślad — alert od ratownika #${frame.userId}.`
  if (source === 'P2P') return `Odebrano paczkę P2P od ratownika #${frame.userId} (${frame.deltas.length} sektorów).`
  if (source === 'BLE') return `Zsynchronizowano patrol Bluetooth #${frame.userId}.`
  return `Zapisano ${frame.deltas.length} sektorów lokalnie.`
}

export default function DataMuleHudOverlay({ roomCode, currentUserId, onStateChange }: DataMuleHudOverlayProps) {
  const mule = useDataMule(currentUserId, roomCode)
  const [isQrOpen, setIsQrOpen] = useState(false)
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number | null>(null)

  useEffect(() => onStateChange?.(mule.state), [mule.state, onStateChange])

  useEffect(() => {
    if (!mule.lastActivity) return
    setToast(activityMessage(mule.lastActivity.frame, mule.lastActivity.source))
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 4000)
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    }
  }, [mule.lastActivity])

  useEffect(() => () => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
  }, [])

  const cycleNetwork = useCallback(() => {
    const index = networkModes.indexOf(mule.networkMode)
    mule.setNetworkMode(networkModes[(index + 1) % networkModes.length])
  }, [mule.networkMode, mule.setNetworkMode])

  const receiveFrame = useCallback((base64: string) => mule.receivePeerFrameBase64(base64), [mule.receivePeerFrameBase64])
  const connectedBlePeers = mule.bleStatus.peers.filter((peer) => peer.state === 'connected').length
  const networkIcon = mule.networkMode === 'OFFLINE' ? WifiOff : mule.networkMode === 'LORA_SLOW' ? RadioTower : Wifi
  const NetworkIcon = networkIcon

  return <>
    <div className="relative z-[800] flex flex-wrap items-center gap-2 rounded-2xl border border-slate-700/80 bg-slate-950/95 p-2.5 text-slate-100 shadow-xl shadow-black/30 backdrop-blur-md" aria-label="Panel łączności Data Mule">
      <button type="button" onClick={cycleNetwork} title="Zmień tryb łączności" className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 text-xs font-black tracking-wide transition hover:brightness-125 focus:outline-none focus:ring-2 focus:ring-white/30 ${networkStyles[mule.networkMode]}`}>
        <NetworkIcon className="h-4 w-4" />{networkLabels[mule.networkMode]}
      </button>
      <button type="button" onClick={() => { if (mule.networkMode === 'GSM_ONLINE') void mule.flushOutboxNow() }} disabled={mule.networkMode !== 'GSM_ONLINE' || mule.telemetry.queuedFramesCount === 0} title={mule.networkMode === 'GSM_ONLINE' ? 'Zrzuć kolejkę do Sztabu' : 'Przełącz na GSM, aby zrzucić paczki'} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-bold text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-100 disabled:cursor-not-allowed disabled:opacity-50">
        <Radio className="h-4 w-4 text-cyan-300" />Data Mule: {mule.telemetry.carriedRescuersCount} {mule.telemetry.carriedRescuersCount === 1 ? 'ratownik' : 'ratowników'} ({mule.telemetry.totalQueuedBytes} B)
        {mule.networkMode === 'GSM_ONLINE' && <span className="text-[10px] text-emerald-300">ZRZUĆ</span>}
      </button>
      <button type="button" onClick={() => setIsQrOpen(true)} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-cyan-400 px-3.5 text-xs font-black text-slate-950 transition hover:bg-cyan-300 focus:outline-none focus:ring-2 focus:ring-cyan-200/50"><Radio className="h-4 w-4" />P2P QR</button>
      {mule.bleAvailable && (
        <button
          type="button"
          onClick={() => { if (mule.bleStatus.isRunning) void mule.broadcastOutboxOverBle(); else void mule.startBleP2P() }}
          className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 text-xs font-bold transition ${mule.bleStatus.isRunning ? 'border-emerald-400/40 bg-emerald-400/15 text-emerald-100' : 'border-slate-700 bg-slate-900 text-slate-300'}`}
        >
          <Bluetooth className="h-4 w-4" />
          {mule.bleStatus.isRunning ? `BLE P2P: ${connectedBlePeers}` : 'Start BLE'}
        </button>
      )}
      <span className="ml-auto flex items-center gap-1.5 px-2 text-[10px] font-semibold text-slate-500"><Check className="h-3.5 w-3.5 text-emerald-400" />{mule.isHydrated ? 'Zapis lokalny aktywny' : 'Odczyt danych…'}</span>
      {toast && <div role="status" className="absolute bottom-full left-0 mb-2 flex max-w-[min(95vw,440px)] items-start gap-2 rounded-xl border border-emerald-400/30 bg-slate-900 px-3 py-2.5 text-xs font-semibold text-emerald-100 shadow-xl"><Siren className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" /><span className="flex-1">{toast}</span><button type="button" onClick={() => setToast('')} aria-label="Zamknij powiadomienie"><X className="h-3.5 w-3.5 text-slate-400" /></button></div>}
    </div>
    <P2PExchangeModal isOpen={isQrOpen} currentUserId={currentUserId} state={mule.state} carriedRescuersCount={mule.telemetry.carriedRescuersCount} onReceive={receiveFrame} onClose={() => setIsQrOpen(false)} />
  </>
}
