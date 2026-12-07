/**
 * Thin storage adapters for the records: presets in localStorage, receipts and collections in
 * IndexedDB (a small promise wrapper, no library). All checks and rules live in the pure modules;
 * records read back are validated again, so a damaged entry is skipped rather than shown.
 * Nothing here makes a network request.
 */
import {
  CAPS,
  type CollectionRecord,
  LocalLimitError,
  type PresetRecord,
  type ReceiptRecord,
} from './records';
import { checkCollection, checkPreset, checkReceipt } from './validate';

export const PRESETS_KEY = 'docifylab:presets';
export const DB_NAME = 'docifylab';
export const DB_VERSION = 1;
export type StoreName = 'receipts' | 'collections';

const BLOCKED =
  'This browser isn’t letting DocifyLab save on this device (private browsing or a storage setting may block it).';

// ---------------------------------------------------------------- presets (localStorage)

export function loadPresets(storage: Pick<Storage, 'getItem'> = localStorage): PresetRecord[] {
  let raw: string | null;
  try {
    raw = storage.getItem(PRESETS_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.flatMap((p) => {
      const c = checkPreset(p);
      return c.ok ? [c.value] : [];
    });
  } catch {
    return [];
  }
}

export function storePresets(
  list: readonly PresetRecord[],
  storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage,
): void {
  try {
    if (list.length === 0) storage.removeItem(PRESETS_KEY);
    else storage.setItem(PRESETS_KEY, JSON.stringify(list));
  } catch {
    throw new LocalLimitError(BLOCKED);
  }
}

// ---------------------------------------------------------------- IndexedDB

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new LocalLimitError(BLOCKED));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ['receipts', 'collections'] as const) {
        if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab upgrading the database: let it, and reopen next time.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(new LocalLimitError(BLOCKED));
    req.onblocked = () => reject(new LocalLimitError('Close other DocifyLab tabs and try again.'));
  });
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

/** Runs one request in its own transaction; resolves once the transaction has completed. */
async function withStore<T>(
  name: StoreName,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const req = fn(tx.objectStore(name));
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () =>
      reject(
        tx.error?.name === 'QuotaExceededError'
          ? new LocalLimitError('This device is out of storage space for DocifyLab.')
          : (tx.error ?? req.error ?? new Error('Storage request failed')),
      );
  });
}

export const idbAll = (name: StoreName) =>
  withStore<unknown[]>(name, 'readonly', (s) => s.getAll());
export const idbGet = (name: StoreName, id: string) =>
  withStore<unknown>(name, 'readonly', (s) => s.get(id));
export const idbCount = (name: StoreName) => withStore<number>(name, 'readonly', (s) => s.count());
export const idbPut = (name: StoreName, value: unknown) =>
  withStore<IDBValidKey>(name, 'readwrite', (s) => s.put(value));
export const idbDelete = (name: StoreName, id: string) =>
  withStore<undefined>(name, 'readwrite', (s) => s.delete(id));
export const idbClear = (name: StoreName) =>
  withStore<undefined>(name, 'readwrite', (s) => s.clear());

// ---------------------------------------------------------------- receipts and collections

/** Newest first; entries that fail validation are left out. */
export async function listReceipts(): Promise<ReceiptRecord[]> {
  const all = await idbAll('receipts');
  return all
    .flatMap((r) => {
      const c = checkReceipt(r);
      return c.ok ? [c.value] : [];
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function saveReceipt(r: ReceiptRecord): Promise<void> {
  const ok = checkReceipt(r);
  if (!ok.ok) throw new Error(ok.error);
  if (
    (await idbGet('receipts', r.id)) === undefined &&
    (await idbCount('receipts')) >= CAPS.receipts
  )
    throw new LocalLimitError(
      `This device already keeps ${CAPS.receipts.toLocaleString('en')} receipts, the most it can. Delete some on the Saved on this device page first.`,
    );
  await idbPut('receipts', ok.value);
}

/** By name. */
export async function listCollections(): Promise<CollectionRecord[]> {
  const all = await idbAll('collections');
  return all
    .flatMap((r) => {
      const c = checkCollection(r);
      return c.ok ? [c.value] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveCollection(c: CollectionRecord): Promise<void> {
  const ok = checkCollection(c);
  if (!ok.ok) throw new Error(ok.error);
  if (
    (await idbGet('collections', c.id)) === undefined &&
    (await idbCount('collections')) >= CAPS.collections
  )
    throw new LocalLimitError(
      `This device already keeps ${CAPS.collections} collections, the most it can. Delete one on the Saved on this device page first.`,
    );
  await idbPut('collections', ok.value);
}
