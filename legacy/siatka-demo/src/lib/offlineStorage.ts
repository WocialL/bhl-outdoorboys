import { createEmptyDataMuleState } from './syncEngine'
import type { DataMuleState } from './syncEngine'

const DATABASE_NAME = 'siatka_roj_db'
const DATABASE_VERSION = 1
const STORE_NAME = 'grid_state'
const STORAGE_KEY = 'active_room_state'
const LEGACY_STORAGE_KEYS = ['siatka-sync-data-mule-v1']

export type PersistenceBackend = 'indexedDB' | 'localStorage' | 'memory'

let databaseRequest: Promise<IDBDatabase> | null = null
let activeBackend: PersistenceBackend = 'memory'

export function getPersistenceBackend(): PersistenceBackend {
  return activeBackend
}

function openDatabase(): Promise<IDBDatabase> {
  if (databaseRequest) return databaseRequest
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB nie jest dostępne w tej przeglądarce.'))

  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME)
    }
    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => {
        database.close()
        databaseRequest = null
      }
      resolve(database)
    }
    request.onerror = () => reject(request.error ?? new Error('Nie udało się otworzyć IndexedDB.'))
    request.onblocked = () => reject(new Error('Otwarcie IndexedDB zostało zablokowane przez inną kartę.'))
  }).catch((error: unknown) => {
    databaseRequest = null
    throw error
  })
  databaseRequest = opening
  return opening
}

function readFromIndexedDB(): Promise<unknown> {
  return openDatabase().then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly')
    const request = transaction.objectStore(STORE_NAME).get(STORAGE_KEY)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Nie udało się odczytać danych z IndexedDB.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('Odczyt IndexedDB został przerwany.'))
  }))
}

function writeToIndexedDB(state: DataMuleState): Promise<void> {
  return openDatabase().then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).put(state, STORAGE_KEY)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Nie udało się zapisać danych w IndexedDB.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('Zapis IndexedDB został przerwany.'))
  }))
}

function deleteFromIndexedDB(): Promise<void> {
  return openDatabase().then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).delete(STORAGE_KEY)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Nie udało się wyczyścić IndexedDB.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('Czyszczenie IndexedDB zostało przerwane.'))
  }))
}

function isDataMuleState(value: unknown): value is DataMuleState {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<DataMuleState>
  return Boolean(
    candidate.sectors && typeof candidate.sectors === 'object' && !Array.isArray(candidate.sectors)
    && candidate.alerts && typeof candidate.alerts === 'object' && !Array.isArray(candidate.alerts)
    && Array.isArray(candidate.outboxFrames),
  )
}

function readFromLocalStorage(): DataMuleState | null {
  if (typeof localStorage === 'undefined') return null
  for (const key of [STORAGE_KEY, ...LEGACY_STORAGE_KEYS]) {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) continue
      const parsed: unknown = JSON.parse(raw)
      if (isDataMuleState(parsed)) return parsed
    } catch {
      continue
    }
  }
  return null
}

function writeToLocalStorage(state: DataMuleState): void {
  if (typeof localStorage === 'undefined') throw new Error('localStorage nie jest dostępny.')
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  activeBackend = 'localStorage'
}

export async function loadPersistedState(): Promise<DataMuleState> {
  try {
    const saved = await readFromIndexedDB()
    activeBackend = 'indexedDB'
    if (isDataMuleState(saved)) return saved

    const legacy = readFromLocalStorage()
    if (legacy) {
      try {
        await writeToIndexedDB(legacy)
        activeBackend = 'indexedDB'
      } catch {
        activeBackend = 'localStorage'
      }
      return legacy
    }
    return createEmptyDataMuleState()
  } catch {
    const fallback = readFromLocalStorage()
    activeBackend = fallback ? 'localStorage' : 'memory'
    return fallback ?? createEmptyDataMuleState()
  }
}

export async function savePersistedState(state: DataMuleState): Promise<void> {
  try {
    await writeToIndexedDB(state)
    activeBackend = 'indexedDB'
    return
  } catch {
    try {
      writeToLocalStorage(state)
    } catch {
      activeBackend = 'memory'
      throw new Error('Nie udało się zapisać danych ani w IndexedDB, ani w localStorage.')
    }
  }
}

export async function clearPersistedState(): Promise<void> {
  let indexedDBCleared = false
  let localStorageCleared = false
  try {
    await deleteFromIndexedDB()
    indexedDBCleared = true
  } catch {
    indexedDBCleared = false
  }

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(STORAGE_KEY)
      for (const key of LEGACY_STORAGE_KEYS) localStorage.removeItem(key)
      localStorageCleared = true
    } catch {
      localStorageCleared = false
    }
  }

  activeBackend = indexedDBCleared ? 'indexedDB' : localStorageCleared ? 'localStorage' : 'memory'
  if (!indexedDBCleared && !localStorageCleared) {
    throw new Error('Nie udało się wyczyścić danych z IndexedDB ani localStorage.')
  }
}
