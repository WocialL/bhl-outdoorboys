import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import jsQR from 'jsqr'
import { AlertTriangle, Camera, Check, Clipboard, Copy, QrCode, ScanLine, Shield, X } from 'lucide-react'
import { buildP2PSnapshotFrame, encodeFrameToBase64 } from '../lib/syncEngine'
import type { DataMuleState, SyncFrame } from '../lib/syncEngine'

type P2PExchangeModalProps = {
  isOpen: boolean
  currentUserId: number
  state: DataMuleState
  carriedRescuersCount: number
  onReceive: (base64: string) => SyncFrame
  onClose: () => void
}

type ReceivedData = { frame: SyncFrame; addedSectors: number }

export default function P2PExchangeModal({
  isOpen,
  currentUserId,
  state,
  carriedRescuersCount,
  onReceive,
  onClose,
}: P2PExchangeModalProps) {
  const [activeTab, setActiveTab] = useState<'send' | 'scan'>('send')
  const [manualBase64, setManualBase64] = useState('')
  const [received, setReceived] = useState<ReceivedData | null>(null)
  const [cameraError, setCameraError] = useState('')
  const [cameraReady, setCameraReady] = useState(false)
  const [copyMessage, setCopyMessage] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const snapshot = useMemo(() => buildP2PSnapshotFrame(currentUserId, state), [currentUserId, state])
  const encoded = useMemo(() => encodeFrameToBase64(snapshot), [snapshot])

  useEffect(() => {
    if (isOpen) return
    setActiveTab('send')
    setManualBase64('')
    setReceived(null)
    setCameraError('')
    setCopyMessage('')
  }, [isOpen])

  const acceptBase64 = useCallback((base64: string): SyncFrame | null => {
    try {
      const frame = onReceive(base64)
      if (typeof navigator.vibrate === 'function') navigator.vibrate(200)
      setReceived({ frame, addedSectors: frame.deltas.length })
      setCameraError('')
      return frame
    } catch (error) {
      setCameraError(error instanceof Error ? error.message : 'Kod nie zawiera prawidłowej ramki SIATKI.')
      return null
    }
  }, [onReceive])

  useEffect(() => {
    if (!isOpen || activeTab !== 'scan' || received) return
    let active = true
    let stream: MediaStream | null = null
    let animationId = 0
    let lastDecodedValue = ''

    const stopCamera = () => {
      active = false
      if (animationId) window.cancelAnimationFrame(animationId)
      stream?.getTracks().forEach((track) => track.stop())
      stream = null
      if (videoRef.current) videoRef.current.srcObject = null
      setCameraReady(false)
    }

    const scanFrame = () => {
      if (!active) return
      const video = videoRef.current
      const canvas = canvasRef.current
      const context = canvas?.getContext('2d', { willReadFrequently: true })
      if (video && canvas && context && video.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) {
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth
          canvas.height = video.videoHeight
        }
        context.drawImage(video, 0, 0, canvas.width, canvas.height)
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
        const result = jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' })
        if (!result) lastDecodedValue = ''
        if (result?.data && result.data !== lastDecodedValue) {
          lastDecodedValue = result.data
          const frame = acceptBase64(result.data)
          if (frame) {
            stopCamera()
            return
          }
        }
      }
      animationId = window.requestAnimationFrame(scanFrame)
    }

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Ta przeglądarka nie udostępnia kamery. Otwórz SIATKĘ przez HTTPS lub localhost albo wklej Base64 ręcznie.')
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        if (!active) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        const video = videoRef.current
        if (!video) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        video.srcObject = stream
        await video.play()
        if (!active) return
        setCameraReady(true)
        animationId = window.requestAnimationFrame(scanFrame)
      } catch (error) {
        stream?.getTracks().forEach((track) => track.stop())
        stream = null
        if (!active) return
        setCameraError(error instanceof Error ? `Nie można uruchomić kamery: ${error.message}` : 'Nie można uruchomić kamery. Sprawdź uprawnienia przeglądarki.')
      }
    }

    setReceived(null)
    setCameraError('')
    setCameraReady(false)
    void startCamera()
    return stopCamera
  }, [activeTab, acceptBase64, isOpen, received])

  if (!isOpen) return null

  async function copySnapshot() {
    try {
      await navigator.clipboard.writeText(encoded.base64)
      setCopyMessage('Skopiowano kod Base64.')
    } catch {
      setCopyMessage('Schowek jest niedostępny. Zaznacz i skopiuj kod poniżej.')
    }
  }

  function receiveManualCode() {
    const frame = acceptBase64(manualBase64.trim())
    if (frame) setManualBase64('')
  }

  const tabButtonClass = (selected: boolean) =>
    `flex min-h-[58px] flex-1 items-center justify-center gap-2 rounded-xl border px-3 text-center text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-cyan-300/40 sm:text-sm ${selected ? 'border-cyan-300/50 bg-cyan-300/10 text-cyan-100' : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'}`

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section role="dialog" aria-modal="true" aria-labelledby="p2p-modal-title" className="my-auto w-full max-w-3xl overflow-hidden rounded-2xl border border-slate-700 bg-slate-950 text-slate-100 shadow-2xl shadow-black/60">
        <header className="flex items-center justify-between border-b border-slate-800 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3"><div className="grid h-10 w-10 place-items-center rounded-xl border border-cyan-300/20 bg-cyan-300/10 text-cyan-200"><QrCode className="h-5 w-5" /></div><div><h2 id="p2p-modal-title" className="font-bold text-white">Wymiana P2P · Tryb samolotowy</h2><p className="text-xs text-slate-400">Telefon do telefonu · bez serwera i internetu</p></div></div>
          <button type="button" onClick={onClose} aria-label="Zamknij okno wymiany" className="grid h-10 w-10 place-items-center rounded-lg border border-slate-800 text-slate-400 transition hover:border-slate-600 hover:text-white"><X className="h-5 w-5" /></button>
        </header>

        <div className="grid grid-cols-2 gap-2 border-b border-slate-800 p-3 sm:px-5">
          <button type="button" className={tabButtonClass(activeTab === 'send')} onClick={() => setActiveTab('send')}><QrCode className="h-4 w-4" /> Pokaż mój QR (Nadaj)</button>
          <button type="button" className={tabButtonClass(activeTab === 'scan')} onClick={() => { setReceived(null); setActiveTab('scan') }}><ScanLine className="h-4 w-4" /> Skanuj QR ratownika (Odbierz)</button>
        </div>

        {activeTab === 'send' ? (
          <div className="grid gap-5 p-4 sm:grid-cols-[minmax(260px,1fr)_minmax(0,1fr)] sm:items-center sm:p-6">
            <div className="flex flex-col items-center">
              <div className="rounded-xl bg-white p-3 shadow-[0_0_35px_rgba(34,211,238,0.12)]">
                <QRCodeSVG value={encoded.base64} size={240} level="M" includeMargin />
              </div>
              <p className="mt-3 text-center text-xs text-slate-400">Podnieś jasność ekranu obu telefonów i ustaw aparaty naprzeciwko siebie.</p>
            </div>
            <div className="space-y-4">
              <div><p className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">Migawka ratownika #{currentUserId}</p><h3 className="mt-1 text-xl font-bold text-white">Gotowa do zeskanowania</h3><p className="mt-1 text-sm leading-relaxed text-slate-400">Ramka zawiera najnowsze sektory oraz najwyższy aktywny alert. Odbiorca dołączy dane do własnego zbioru CRDT.</p></div>
              <div className="grid grid-cols-2 gap-2"><SnapshotMetric label="Sektory H3" value={snapshot.deltas.length.toString()} /><SnapshotMetric label="Długość ramki" value={`${encoded.byteLength} B`} /></div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3"><div className="mb-2 flex items-center justify-between gap-2"><span className="text-xs font-semibold text-slate-300">Kod Base64 do drugiego telefonu</span><button type="button" onClick={copySnapshot} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] font-bold text-slate-300 transition hover:border-cyan-400/50 hover:text-cyan-200"><Copy className="h-3.5 w-3.5" /> Kopiuj</button></div><textarea readOnly value={encoded.base64} rows={3} className="w-full resize-y rounded-lg border border-slate-800 bg-black/40 p-2.5 font-mono text-[10px] leading-relaxed text-cyan-100 outline-none" aria-label="Migawka P2P w Base64" />{copyMessage && <p className="mt-2 text-[11px] text-emerald-300" role="status">{copyMessage}</p>}</div>
              <div className="flex items-start gap-2 rounded-lg border border-emerald-900/60 bg-emerald-950/25 px-3 py-2.5 text-[11px] leading-relaxed text-emerald-100/80"><Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />Migawka jest generowana lokalnie. Żadne dane nie opuszczają ekranu poza skanowanym kodem.</div>
            </div>
          </div>
        ) : (
          <div className="space-y-4 p-4 sm:p-6">
            {received ? (
              <div className="rounded-2xl border border-emerald-400/40 bg-emerald-500/[0.12] p-6 text-center shadow-[0_0_40px_rgba(16,185,129,0.08)]"><div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-400/15 text-emerald-300"><Check className="h-7 w-7" /></div><p className="mt-4 text-[10px] font-black uppercase tracking-[0.22em] text-emerald-300">Synchronizacja zakończona</p><h3 className="mt-1 text-xl font-bold text-white">Odebrano dane od Ratownika #{received.frame.userId}</h3><p className="mt-2 text-sm text-emerald-100/80">Dodano {received.addedSectors} sektorów. Data Mule: niesiesz dane {carriedRescuersCount} {carriedRescuersCount === 1 ? 'osoby' : 'osób'}.</p><button type="button" onClick={() => { setReceived(null); setCameraError('') }} className="mt-5 min-h-11 rounded-xl border border-emerald-300/30 px-4 text-sm font-bold text-emerald-100 transition hover:bg-emerald-300/10">Skanuj kolejnego ratownika</button></div>
            ) : (
              <>
                <div className="relative overflow-hidden rounded-2xl border border-slate-700 bg-black">
                  <video ref={videoRef} playsInline muted autoPlay className={`aspect-video max-h-[54vh] w-full object-cover ${cameraReady ? 'block' : 'hidden'}`} aria-label="Podgląd tylnej kamery do skanowania kodu QR" />
                  {!cameraReady && <div className="flex aspect-video min-h-[210px] flex-col items-center justify-center gap-3 px-5 text-center"><div className="grid h-12 w-12 place-items-center rounded-full border border-cyan-300/20 bg-cyan-300/10 text-cyan-200"><Camera className="h-5 w-5" /></div><p className="text-sm font-semibold text-slate-200">{cameraError ? 'Kamera niedostępna' : 'Uruchamianie tylnej kamery…'}</p><p className="max-w-md text-xs leading-relaxed text-slate-400">{cameraError || 'Zezwól na dostęp do kamery i skieruj ją na kod QR drugiego telefonu.'}</p></div>}
                  {cameraReady && <div className="pointer-events-none absolute inset-[14%] rounded-2xl border-2 border-cyan-300/80 shadow-[0_0_0_999px_rgba(2,6,23,0.14)]"><div className="absolute inset-x-0 top-1/2 h-px animate-pulse bg-cyan-300/80 shadow-[0_0_12px_#67e8f9]" /></div>}
                  <canvas ref={canvasRef} className="hidden" aria-hidden="true" />
                </div>
                {cameraError && <p className="flex items-start gap-2 rounded-lg border border-amber-400/20 bg-amber-400/[0.07] px-3 py-2 text-xs text-amber-100"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{cameraError}</p>}
              </>
            )}

            {!received && <details className="group rounded-xl border border-slate-800 bg-slate-900/60"><summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 text-sm font-semibold text-slate-300"><Clipboard className="h-4 w-4 text-cyan-300" />Brak kamery? Wklej kod Base64 ręcznie<span className="ml-auto text-xs text-slate-500 transition group-open:rotate-180">⌄</span></summary><div className="space-y-2 border-t border-slate-800 p-4"><label htmlFor="manual-p2p-code" className="text-xs text-slate-400">Ramka odebrana od drugiego telefonu</label><textarea id="manual-p2p-code" value={manualBase64} onChange={(event) => setManualBase64(event.target.value)} rows={3} className="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-[11px] text-slate-100 outline-none focus:border-cyan-300" aria-label="Kod Base64 otrzymanej migawki" /><button type="button" onClick={receiveManualCode} disabled={!manualBase64.trim()} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-cyan-300 px-4 text-sm font-black text-slate-950 transition hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-40"><Check className="h-4 w-4" />Odbierz i scal dane</button></div></details>}
          </div>
        )}

        <footer className="flex items-center justify-between gap-3 border-t border-slate-800 px-4 py-3 text-[10px] text-slate-500 sm:px-6"><span className="flex items-center gap-1.5"><Shield className="h-3 w-3 text-emerald-400" />Offline · wymiana optyczna bez zewnętrznego serwera</span><span>{snapshot.deltas.length}/40 sektorów</span></footer>
      </section>
    </div>
  )
}

function SnapshotMetric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2.5"><p className="text-[10px] font-semibold text-slate-500">{label}</p><p className="mt-0.5 font-mono text-lg font-bold text-white">{value}</p></div>
}
