import type { StockItem } from "./inventory";
import type { Entry } from "./store";
import type { HeldBillSession } from "./held-bills";
import type { QueuedVoiceNote } from "./local-asr";
import {
  createEmptyLearningMemory,
  LEARNING_STORAGE_KEY,
  sanitizeLearningMemory,
  type LearningMemorySnapshot,
} from "./learning-memory";

export const VYAPARVANI_DB_NAME = "vyaparvani-db";
export const VYAPARVANI_DB_VERSION = 2;

export const IDB_STORES = {
  workspaces: "workspaces",
  entries: "entries",
  inventory: "inventory",
  partyContacts: "partyContacts",
  heldBills: "heldBills",
  voiceQueue: "voiceQueue",
  learningMemory: "learningMemory",
} as const;

export type IdbStoreName = (typeof IDB_STORES)[keyof typeof IDB_STORES];

export const LOCAL_STORAGE_KEYS = {
  entries: "vyaparvani.entries.v1",
  stock: "vyaparvani.stock.v1",
  lang: "vv.lang",
  muted: "vv.muted",
  theme: "vv.theme",
  heldBills: "vv.heldBills.v1",
  shopName: "vyaparvani.shopName.v1",
  shopNameAlias: "vv.shopName.v1",
  partyPhones: "vv.partyPhones.v1",
  learningMemory: LEARNING_STORAGE_KEY,
} as const;

export type LocalWorkspaceRecord = {
  shopId: string;
  shopName: string;
  language: string;
  muted: boolean;
  theme: "light" | "dark";
  upiId?: string;
  shopCode?: string;
  updatedAt: string;
};

export type PartyContactRecord = {
  partyKey: string;
  party: string;
  phone: string;
  updatedAt: string;
};

let dbPromise: Promise<IDBDatabase | null> | null = null;

export function isIndexedDbAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

function safeLsGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeLsSet(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage quota errors
  }
}

export function openVyaparVaniDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(VYAPARVANI_DB_NAME, VYAPARVANI_DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORES.workspaces)) {
          db.createObjectStore(IDB_STORES.workspaces, { keyPath: "shopId" });
        }
        if (!db.objectStoreNames.contains(IDB_STORES.entries)) {
          const store = db.createObjectStore(IDB_STORES.entries, { keyPath: "id" });
          store.createIndex("by_createdAt", "createdAt", { unique: false });
          store.createIndex("by_party", "party", { unique: false });
        }
        if (!db.objectStoreNames.contains(IDB_STORES.inventory)) {
          db.createObjectStore(IDB_STORES.inventory, { keyPath: "sku" });
        }
        if (!db.objectStoreNames.contains(IDB_STORES.partyContacts)) {
          db.createObjectStore(IDB_STORES.partyContacts, { keyPath: "partyKey" });
        }
        if (!db.objectStoreNames.contains(IDB_STORES.heldBills)) {
          const store = db.createObjectStore(IDB_STORES.heldBills, { keyPath: "id" });
          store.createIndex("by_updatedAt", "updatedAt", { unique: false });
        }
        if (!db.objectStoreNames.contains(IDB_STORES.voiceQueue)) {
          const store = db.createObjectStore(IDB_STORES.voiceQueue, { keyPath: "id" });
          store.createIndex("by_createdAt", "createdAt", { unique: false });
        }
        if (!db.objectStoreNames.contains(IDB_STORES.learningMemory)) {
          db.createObjectStore(IDB_STORES.learningMemory, { keyPath: "shopId" });
        }
      };

      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          dbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };

      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export async function idbGetAll<T>(storeName: IdbStoreName): Promise<T[]> {
  const db = await openVyaparVaniDb();
  if (!db) return [];
  return new Promise<T[]>((resolve) => {
    try {
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function idbGet<T>(storeName: IdbStoreName, key: IDBValidKey): Promise<T | null> {
  const db = await openVyaparVaniDb();
  if (!db) return null;
  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbPut<T>(storeName: IdbStoreName, record: T): Promise<boolean> {
  const db = await openVyaparVaniDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbDelete(storeName: IdbStoreName, key: IDBValidKey): Promise<boolean> {
  const db = await openVyaparVaniDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbReplaceAll<T>(storeName: IdbStoreName, records: readonly T[]): Promise<boolean> {
  const db = await openVyaparVaniDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      store.clear();
      for (const rec of records) {
        store.put(rec);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbClearStore(storeName: IdbStoreName): Promise<boolean> {
  return idbReplaceAll(storeName, []);
}

export async function syncEntriesToLocalDb(entries: Entry[]): Promise<void> {
  safeLsSet(LOCAL_STORAGE_KEYS.entries, JSON.stringify(entries));
  await idbReplaceAll(IDB_STORES.entries, entries);
}

export async function loadEntriesFromLocalDb(): Promise<Entry[]> {
  const lsRaw = safeLsGet(LOCAL_STORAGE_KEYS.entries);
  if (lsRaw) {
    try {
      const parsed = JSON.parse(lsRaw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as Entry[];
      }
    } catch {
      // fall through to IDB recovery
    }
  }
  const rows = await idbGetAll<Entry>(IDB_STORES.entries);
  rows.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  if (rows.length > 0 && !lsRaw) {
    safeLsSet(LOCAL_STORAGE_KEYS.entries, JSON.stringify(rows));
  }
  return rows;
}

export async function syncInventoryToLocalDb(stock: StockItem[]): Promise<void> {
  safeLsSet(LOCAL_STORAGE_KEYS.stock, JSON.stringify(stock));
  await idbReplaceAll(IDB_STORES.inventory, stock);
}

export async function loadInventoryFromLocalDb(): Promise<StockItem[]> {
  const lsRaw = safeLsGet(LOCAL_STORAGE_KEYS.stock);
  if (lsRaw) {
    try {
      const parsed = JSON.parse(lsRaw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as StockItem[];
      }
    } catch {
      // fall through to IDB recovery
    }
  }
  const rows = await idbGetAll<StockItem>(IDB_STORES.inventory);
  if (rows.length > 0 && !lsRaw) {
    safeLsSet(LOCAL_STORAGE_KEYS.stock, JSON.stringify(rows));
  }
  return rows;
}

export async function syncPartyPhonesToLocalDb(phones: Record<string, string>): Promise<void> {
  safeLsSet(LOCAL_STORAGE_KEYS.partyPhones, JSON.stringify(phones));
  const now = new Date().toISOString();
  const records: PartyContactRecord[] = Object.entries(phones)
    .filter(([, phone]) => Boolean(phone && phone.trim()))
    .map(([key, phone]) => ({
      partyKey: key.trim().toLowerCase(),
      party: key.trim(),
      phone: phone.trim(),
      updatedAt: now,
    }));
  await idbReplaceAll(IDB_STORES.partyContacts, records);
}

export async function loadPartyPhonesFromLocalDb(): Promise<Record<string, string>> {
  const lsRaw = safeLsGet(LOCAL_STORAGE_KEYS.partyPhones);
  if (lsRaw) {
    try {
      const parsed = JSON.parse(lsRaw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, string>;
      }
    } catch {
      // fall through to IDB recovery
    }
  }
  const rows = await idbGetAll<PartyContactRecord>(IDB_STORES.partyContacts);
  const map: Record<string, string> = {};
  for (const r of rows) {
    if (r.partyKey && r.phone) map[r.partyKey] = r.phone;
  }
  if (Object.keys(map).length > 0 && !lsRaw) {
    safeLsSet(LOCAL_STORAGE_KEYS.partyPhones, JSON.stringify(map));
  }
  return map;
}

export async function syncHeldBillsToLocalDb(bills: HeldBillSession[]): Promise<void> {
  safeLsSet(LOCAL_STORAGE_KEYS.heldBills, JSON.stringify(bills));
  await idbReplaceAll(IDB_STORES.heldBills, bills);
}

export async function loadHeldBillsFromLocalDb(): Promise<HeldBillSession[]> {
  const lsRaw = safeLsGet(LOCAL_STORAGE_KEYS.heldBills);
  if (lsRaw) {
    try {
      const parsed = JSON.parse(lsRaw);
      if (Array.isArray(parsed)) {
        return parsed as HeldBillSession[];
      }
    } catch {
      // fall through to IDB
    }
  }
  const rows = await idbGetAll<HeldBillSession>(IDB_STORES.heldBills);
  rows.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  if (rows.length > 0 && !lsRaw) {
    safeLsSet(LOCAL_STORAGE_KEYS.heldBills, JSON.stringify(rows));
  }
  return rows;
}

export async function syncWorkspaceSettingsToLocalDb(settings: LocalWorkspaceRecord): Promise<void> {
  safeLsSet(LOCAL_STORAGE_KEYS.lang, settings.language);
  safeLsSet(LOCAL_STORAGE_KEYS.muted, settings.muted ? "true" : "false");
  safeLsSet(LOCAL_STORAGE_KEYS.theme, settings.theme);
  safeLsSet(LOCAL_STORAGE_KEYS.shopName, settings.shopName);
  safeLsSet(LOCAL_STORAGE_KEYS.shopNameAlias, settings.shopName);
  await idbPut(IDB_STORES.workspaces, settings);
}

export async function loadWorkspaceSettingsFromLocalDb(
  shopId = "default",
): Promise<LocalWorkspaceRecord | null> {
  const lsShopName =
    safeLsGet(LOCAL_STORAGE_KEYS.shopName) || safeLsGet(LOCAL_STORAGE_KEYS.shopNameAlias);
  const lsLang = safeLsGet(LOCAL_STORAGE_KEYS.lang);
  const lsMuted = safeLsGet(LOCAL_STORAGE_KEYS.muted);
  const lsTheme = safeLsGet(LOCAL_STORAGE_KEYS.theme);

  const idbRec = await idbGet<LocalWorkspaceRecord>(IDB_STORES.workspaces, shopId);
  if (!idbRec && !lsShopName && !lsLang && !lsMuted && !lsTheme) {
    return null;
  }

  return {
    shopId,
    shopName: lsShopName || idbRec?.shopName || "Apni Dukaan",
    language: lsLang || idbRec?.language || "hinglish",
    muted:
      lsMuted !== null
        ? lsMuted === "true" || lsMuted === "1"
        : Boolean(idbRec?.muted),
    theme:
      lsTheme === "dark" || lsTheme === "light"
        ? lsTheme
        : idbRec?.theme === "dark"
          ? "dark"
          : "light",
    ...(idbRec?.upiId ? { upiId: idbRec.upiId } : {}),
    ...(idbRec?.shopCode ? { shopCode: idbRec.shopCode } : {}),
    updatedAt: idbRec?.updatedAt || new Date().toISOString(),
  };
}

export async function syncLearningMemoryToLocalDb(
  memory: LearningMemorySnapshot,
  shopId = "default",
): Promise<void> {
  safeLsSet(LOCAL_STORAGE_KEYS.learningMemory, JSON.stringify(memory));
  await idbPut(IDB_STORES.learningMemory, { shopId, ...memory });
}

export async function loadLearningMemoryFromLocalDb(
  shopId = "default",
): Promise<LearningMemorySnapshot> {
  const lsRaw = safeLsGet(LOCAL_STORAGE_KEYS.learningMemory);
  if (lsRaw) {
    try {
      const parsed = sanitizeLearningMemory(JSON.parse(lsRaw));
      if (
        parsed.totalLearningEvents > 0 ||
        Object.keys(parsed.skuAliases).length > 0 ||
        Object.keys(parsed.partyAliases).length > 0 ||
        parsed.scenarios.length > 0 ||
        parsed.askAiMappings.length > 0
      ) {
        return parsed;
      }
    } catch {
      // fall through to IDB recovery
    }
  }
  const idbRec = await idbGet<LearningMemorySnapshot & { shopId?: string }>(
    IDB_STORES.learningMemory,
    shopId,
  );
  if (idbRec) {
    const clean = sanitizeLearningMemory(idbRec);
    if (!lsRaw) safeLsSet(LOCAL_STORAGE_KEYS.learningMemory, JSON.stringify(clean));
    return clean;
  }
  return createEmptyLearningMemory();
}

export async function hydrateAllFromLocalDb(shopId = "default"): Promise<{
  entries: Entry[];
  stock: StockItem[];
  partyPhones: Record<string, string>;
  heldBills: HeldBillSession[];
  workspace: LocalWorkspaceRecord | null;
  learningMemory: LearningMemorySnapshot;
  voiceQueueCount: number;
}> {
  const [entries, stock, partyPhones, heldBills, workspace, learningMemory, voiceQueue] =
    await Promise.all([
      loadEntriesFromLocalDb(),
      loadInventoryFromLocalDb(),
      loadPartyPhonesFromLocalDb(),
      loadHeldBillsFromLocalDb(),
      loadWorkspaceSettingsFromLocalDb(shopId),
      loadLearningMemoryFromLocalDb(shopId),
      idbGetAll<QueuedVoiceNote>(IDB_STORES.voiceQueue),
    ]);
  return {
    entries,
    stock,
    partyPhones,
    heldBills,
    workspace,
    learningMemory,
    voiceQueueCount: voiceQueue.length,
  };
}

export async function getLocalDbDiagnostics(): Promise<{
  indexedDbSupported: boolean;
  dbName: string;
  stores: Record<IdbStoreName, number>;
}> {
  const supported = isIndexedDbAvailable();
  if (!supported) {
    return {
      indexedDbSupported: false,
      dbName: VYAPARVANI_DB_NAME,
      stores: {
        workspaces: 0,
        entries: 0,
        inventory: 0,
        partyContacts: 0,
        heldBills: 0,
        voiceQueue: 0,
        learningMemory: 0,
      },
    };
  }
  const [workspaces, entries, inventory, partyContacts, heldBills, voiceQueue, learningMemory] =
    await Promise.all([
      idbGetAll(IDB_STORES.workspaces),
      idbGetAll(IDB_STORES.entries),
      idbGetAll(IDB_STORES.inventory),
      idbGetAll(IDB_STORES.partyContacts),
      idbGetAll(IDB_STORES.heldBills),
      idbGetAll(IDB_STORES.voiceQueue),
      idbGetAll(IDB_STORES.learningMemory),
    ]);
  return {
    indexedDbSupported: true,
    dbName: VYAPARVANI_DB_NAME,
    stores: {
      workspaces: workspaces.length,
      entries: entries.length,
      inventory: inventory.length,
      partyContacts: partyContacts.length,
      heldBills: heldBills.length,
      voiceQueue: voiceQueue.length,
      learningMemory: learningMemory.length,
    },
  };
}
