import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Bluetooth,
  BluetoothConnected,
  BluetoothSearching,
  Pause,
  Play,
  Radar,
  Send,
} from 'lucide-react'
import type { BleTrafficEntry, SimulatedBluetoothEncounter } from '../hooks/useDataMule'
import type { BlePeerInfo, BleStatus } from '../lib/bleTransport'

type BluetoothP2PPanelProps = {
  senderId: number
  isHydrated: boolean
  bleAvailable: boolean
  bleStatus: BleStatus
  bleAutoSync: boolean
  onToggleAutoSync: () => void
  bleLastError: string | null
  bleTrafficLog: BleTrafficEntry[]
  onStartBle: () => Promise<void>
  onStopBle: () => Promise<void>
  onBroadcastBle: () => Promise<void>
  onSimulateBleEncounter: () => void
  simulatedEncounter: SimulatedBluetoothEncounter | null
}

const formatTime = (timestamp: number) =>
  new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .format(new Date(timestamp * 1000))

function peerStateBadge(peer: BlePeerInfo) {
  if (peer.state === 'connected') {
    return { label: 'POŁĄCZONO', classes: 'border-emerald-400/30 bg-emerald-400/15 text-emerald-200' }
  }
  if (peer.state === 'connecting') {
    return { label: 'ŁĄCZENIE…', classes: 'border-cyan-400/30 bg-cyan-400/15 text-cyan-200' }
  }
  return { label: 'WYKRYTO', classes: 'border-slate-600 bg-slate-800 text-slate-300' }
}

function radioStateLabel(state: string): string {
  if (state === 'powered_on') return 'Włączone'
  if (state === 'powered_off') return 'Wyłączone'
  if (state === 'unauthorized') return 'Brak zgody'
  if (state === 'unsupported') return 'Nieobsługiwane'
  if (state === 'web_unavailable') return 'Przeglądarka'
  return 'Gotowe'
}

export default function BluetoothP2PPanel({
  senderId,
  isHydrated,
  bleAvailable,
  bleStatus,
  bleAutoSync,
  onToggleAutoSync,
  bleLastError,
  bleTrafficLog,
  onStartBle,
  onStopBle,
  onBroadcastBle,
  onSimulateBleEncounter,
  simulatedEncounter,
}: BluetoothP2PPanelProps) {
  const connectedPeers = bleStatus.peers.filter((peer) => peer.state === 'connected')

  return (
    <section className="mb-5 overflow-hidden rounded-2xl border border-cyan-500/30 bg-gradient-to-br from-slate-900/95 via-slate-900/80 to-cyan-950/35 shadow-xl shadow-black/20">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-4 sm:px-5">
        <div className="flex items-center gap-3">
          <div className={`grid h-10 w-10 place-items-center rounded-xl border ${bleStatus.isRunning ? 'border-cyan-400/40 bg-cyan-400/15 text-cyan-200' : 'border-slate-700 bg-slate-900 text-slate-300'}`}>
            {connectedPeers.length > 0 ? (
              <BluetoothConnected className="h-5 w-5" />
            ) : bleStatus.isRunning ? (
              <BluetoothSearching className="h-5 w-5 animate-pulse" />
            ) : (
              <Bluetooth className="h-5 w-5" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-bold text-white">Bluetooth P2P (iPhone ↔ iPhone)</h3>
              <span className={`rounded border px-1.5 py-0.5 text-[9px] font-black tracking-wider ${bleAvailable ? 'border-emerald-400/30 bg-emerald-400/15 text-emerald-200' : 'border-amber-400/30 bg-amber-400/10 text-amber-200'}`}>
                {bleAvailable ? 'COREBLUETOOTH · NATYWNY' : 'WEB · SYMULACJA'}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              {bleAvailable
                ? `Dual-role Central + Peripheral · Tożsamość lokalna: Ratownik #${senderId}`
                : 'Natywne łączenie iPhone’ów działa po uruchomieniu aplikacji iOS z folderu ios/App w Xcode.'}
            </p>
          </div>
        </div>

        {bleAvailable && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!isHydrated}
              onClick={() => { void (bleStatus.isRunning ? onStopBle() : onStartBle()) }}
              className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 text-xs font-black transition disabled:opacity-40 ${bleStatus.isRunning ? 'border border-amber-400/30 bg-amber-400/10 text-amber-100 hover:bg-amber-400/20' : 'bg-cyan-400 text-slate-950 hover:bg-cyan-300'}`}
            >
              {bleStatus.isRunning ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              {bleStatus.isRunning ? 'Zatrzymaj BLE' : 'Uruchom BLE P2P'}
            </button>
            <button
              type="button"
              disabled={!isHydrated}
              onClick={() => { void onBroadcastBle() }}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-400/15 px-3.5 text-xs font-bold text-emerald-100 transition hover:bg-emerald-400/25 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              Wyślij paczki przez BLE
            </button>
          </div>
        )}
      </div>

      {bleAvailable ? (
        <div className="space-y-4 p-4 sm:p-5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatusTile label="Radio BLE" value={radioStateLabel(bleStatus.centralState)} active={bleStatus.centralState === 'powered_on'} />
            <StatusTile label="Rozgłaszanie" value={bleStatus.isAdvertising ? 'Aktywne' : 'Wyłączone'} active={bleStatus.isAdvertising} />
            <StatusTile label="Skanowanie" value={bleStatus.isScanning ? 'Szuka iPhone’ów' : 'Wstrzymane'} active={bleStatus.isScanning} />
            <StatusTile label="Połączone" value={`${connectedPeers.length} / ${bleStatus.peers.length}`} active={connectedPeers.length > 0} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
            <div>
              <p className="text-xs font-semibold text-slate-200">Automatyczna wymiana po połączeniu i przy każdej zmianie</p>
              <p className="text-[11px] text-slate-400">Nowe sektory, alerty SOS i paczki Data Mule trafiają od razu do pobliskich iPhone’ów.</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={bleAutoSync}
              onClick={onToggleAutoSync}
              className={`inline-flex h-9 items-center gap-2 rounded-full border px-3 text-xs font-bold transition ${bleAutoSync ? 'border-emerald-400/50 bg-emerald-400/15 text-emerald-200' : 'border-slate-700 bg-slate-900 text-slate-400'}`}
            >
              <span className={`h-2 w-2 rounded-full ${bleAutoSync ? 'bg-emerald-300' : 'bg-slate-600'}`} />
              {bleAutoSync ? 'AUTO-SYNC WŁ.' : 'RĘCZNY'}
            </button>
          </div>

          {bleLastError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-200" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{bleLastError}</span>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">Pobliskie iPhone’y (BLE)</h4>
                <span className="font-mono text-[10px] text-slate-500">{bleStatus.peers.length} URZĄDZEŃ</span>
              </div>
              {bleStatus.peers.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-800 px-3 py-4 text-center text-xs text-slate-500">
                  {bleStatus.isRunning ? 'Skanowanie… Uruchom aplikację SIATKA na drugim iPhone’ie obok.' : 'Uruchom BLE P2P, aby wykryć sąsiednie iPhone’y.'}
                </p>
              ) : (
                <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
                  {bleStatus.peers.map((peer) => {
                    const badge = peerStateBadge(peer)
                    return (
                      <div key={peer.peerId} className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-white">{peer.callsign}</p>
                          <p className="font-mono text-[10px] text-slate-400">
                            {peer.role === 'central' ? 'Połączenie wychodzące' : 'Połączenie przychodzące'}
                            {peer.rssi !== undefined ? ` · ${peer.rssi} dBm` : ''}
                          </p>
                        </div>
                        <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-black tracking-wide ${badge.classes}`}>
                          {badge.label}
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">Pakiety BLE (TX / RX)</h4>
                <span className="font-mono text-[10px] text-slate-500">{bleTrafficLog.length} ZDARZEŃ</span>
              </div>
              {bleTrafficLog.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-800 px-3 py-4 text-center text-xs text-slate-500">
                  Po połączeniu dwóch iPhone’ów pojawi się tu historia wysłanych i odebranych ramek binarnych.
                </p>
              ) : (
                <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
                  {bleTrafficLog.map((entry) => (
                    <div key={entry.id} className="flex items-center gap-2.5 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs">
                      {entry.direction === 'TX' ? (
                        <ArrowUpRight className="h-4 w-4 shrink-0 text-cyan-300" />
                      ) : (
                        <ArrowDownLeft className="h-4 w-4 shrink-0 text-emerald-300" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-slate-100">
                          {entry.direction === 'TX' ? `Wysłano do: ${entry.peerLabel}` : `Odebrano od: ${entry.peerLabel}`}
                        </p>
                        <p className="font-mono text-[10px] text-slate-400">
                          {entry.frame.deltas.length} sektorów{entry.frame.warning > 0 ? ' + alert' : ''} · {formatTime(entry.timestamp)}
                        </p>
                      </div>
                      <span className="shrink-0 rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-200">
                        {entry.byteLength} B
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs leading-relaxed text-slate-400">
              W przeglądarce desktopowej/Safari Web Bluetooth nie obsługuje połączeń telefon ↔ telefon. Natywny moduł <span className="font-mono text-cyan-300">SiatkaBle</span> (CoreBluetooth) uruchomi się automatycznie po otwarciu <span className="font-mono text-slate-200">ios/App/App.xcodeproj</span> w Xcode i wgraniu aplikacji na dwa iPhone’y.
            </p>
            <button
              type="button"
              disabled={!isHydrated}
              onClick={onSimulateBleEncounter}
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-emerald-400/30 bg-slate-950/80 px-4 text-xs font-bold text-emerald-100 transition hover:border-emerald-300/70 hover:bg-emerald-950/40 disabled:opacity-40"
            >
              <Radar className="h-4 w-4 text-emerald-300" />
              Symuluj spotkanie BLE (podgląd web)
            </button>
          </div>
          {simulatedEncounter && (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.06] px-3 py-2 text-xs text-emerald-100" role="status" aria-live="polite">
              <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-300" />
              <span className="font-bold">Wykryto Ratownika #{simulatedEncounter.peerId}</span>
              <span className="font-mono text-emerald-200/80">
                {simulatedEncounter.rssi} dBm · ~{simulatedEncounter.distanceMeters.toFixed(1)} m · Zmergowano {simulatedEncounter.sectorsCount} sektorów
              </span>
              <span className="ml-auto text-[10px] text-slate-400">Dane dodane do Data Mule</span>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function StatusTile({ label, value, active }: { label: string; value: string; active: boolean }) {
  return (
    <div className={`rounded-xl border px-3 py-2 ${active ? 'border-emerald-400/25 bg-emerald-400/[0.07]' : 'border-slate-800 bg-slate-950/70'}`}>
      <p className="text-[10px] font-semibold text-slate-400">{label}</p>
      <p className={`mt-0.5 truncate font-mono text-xs font-bold ${active ? 'text-emerald-200' : 'text-slate-300'}`}>{value}</p>
    </div>
  )
}
