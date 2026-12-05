import type { SyncFrame } from './syncEngine'

export type BackendSyncMode = 'REMOTE_API' | 'LOCAL_SIMULATED'

export type BackendSyncResult = {
  ok: boolean
  syncedCount: number
  mode: BackendSyncMode
}

const localInboxMemory = new Map<string, SyncFrame[]>()

function saveToLocalSztabInbox(roomCode: string, frames: SyncFrame[]): void {
  const key = `sztab_server_inbox_${roomCode}`
  let existing: SyncFrame[] = []
  try {
    const stored = localStorage.getItem(key)
    if (stored) {
      const parsed: unknown = JSON.parse(stored)
      if (Array.isArray(parsed)) existing = parsed as SyncFrame[]
    }
    localStorage.setItem(key, JSON.stringify([...existing, ...frames]))
  } catch {
    localInboxMemory.set(key, [...(localInboxMemory.get(key) ?? existing), ...frames])
  }
}

export async function syncFramesWithBackend(params: {
  apiUrl?: string
  roomCode: string
  frames: SyncFrame[]
}): Promise<BackendSyncResult> {
  const { apiUrl, roomCode, frames } = params
  if (apiUrl) {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 3000)
    try {
      const response = await fetch(
        `${apiUrl.replace(/\/+$/, '')}/rooms/${encodeURIComponent(roomCode)}/sync`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ frames }),
          signal: controller.signal,
        },
      )
      if (response.status === 200) {
        return { ok: true, syncedCount: frames.length, mode: 'REMOTE_API' }
      }
    } catch {
      // Przerwane lub niedostępne połączenie przechodzi do lokalnego zrzutu.
    } finally {
      window.clearTimeout(timeout)
    }
  }

  saveToLocalSztabInbox(roomCode, frames)
  await new Promise<void>((resolve) => window.setTimeout(resolve, 350))
  return { ok: true, syncedCount: frames.length, mode: 'LOCAL_SIMULATED' }
}
