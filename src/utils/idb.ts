const DB_NAME = "ezdub"
const DB_VERSION = 1
const MEDIA = "media"
const TAKES = "takes"
const META = "meta"

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB unavailable"))
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(MEDIA)) db.createObjectStore(MEDIA)
        if (!db.objectStoreNames.contains(TAKES)) db.createObjectStore(TAKES)
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }
  return dbPromise
}

function runTx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode)
        const req = fn(t.objectStore(store))
        req.onsuccess = () => resolve(req.result as T)
        req.onerror = () => reject(req.error)
      })
  )
}

function clearStore(store: string): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const t = db.transaction(store, "readwrite")
        const req = t.objectStore(store).clear()
        req.onsuccess = () => resolve()
        req.onerror = () => reject(req.error)
      })
  )
}

export function idbPutMedia(key: string, blob: Blob): Promise<void> {
  return runTx(MEDIA, "readwrite", (s) => s.put(blob, key)).then(() => undefined)
}

export function idbGetMedia(key: string): Promise<Blob | undefined> {
  return runTx<Blob | undefined>(MEDIA, "readonly", (s) => s.get(key))
}

export function idbPutTake(clipId: string, blob: Blob): Promise<void> {
  return runTx(TAKES, "readwrite", (s) => s.put(blob, clipId)).then(() => undefined)
}

export function idbDeleteTake(clipId: string): Promise<void> {
  return runTx(TAKES, "readwrite", (s) => s.delete(clipId)).then(() => undefined)
}

export function idbGetTakeKeys(): Promise<string[]> {
  return runTx<IDBValidKey[]>(TAKES, "readonly", (s) => s.getAllKeys()).then((keys) =>
    keys.map(String)
  )
}

export function idbGetAllTakes(): Promise<{ id: string; blob: Blob }[]> {
  return openDb().then(
    (db) =>
      new Promise<{ id: string; blob: Blob }[]>((resolve, reject) => {
        const t = db.transaction(TAKES, "readonly")
        const out: { id: string; blob: Blob }[] = []
        const req = t.objectStore(TAKES).openCursor()
        req.onsuccess = () => {
          const cur = req.result
          if (cur) {
            out.push({ id: String(cur.key), blob: cur.value as Blob })
            cur.continue()
          } else {
            resolve(out)
          }
        }
        req.onerror = () => reject(req.error)
      })
  )
}

export function idbPutProject(project: unknown): Promise<void> {
  return runTx(META, "readwrite", (s) => s.put(project, "project")).then(() => undefined)
}

export function idbGetProject<T>(): Promise<T | undefined> {
  return runTx<T | undefined>(META, "readonly", (s) => s.get("project"))
}

export function idbClearTakes(): Promise<void> {
  return clearStore(TAKES)
}

export async function idbClearAll(): Promise<void> {
  await Promise.all([clearStore(MEDIA), clearStore(TAKES), clearStore(META)])
}
