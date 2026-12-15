import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DEFAULT_STOCK, type StockItem } from "./inventory";
import { getRedis } from "./redis";
import { storedEntrySchema, storedStockItemSchema } from "./schema";
import type { Entry } from "./store";

export type StoreBackend = "upstash" | "turso" | "local-sqlite" | "local-json";

type SqliteModule = typeof import("node:sqlite");
type SqliteDatabaseSync = InstanceType<SqliteModule["DatabaseSync"]>;

export class StoreBackendWriteError extends Error {
  constructor(
    readonly backend: StoreBackend,
    readonly localBackup: LocalBackupResult,
    options?: ErrorOptions,
  ) {
    super(`Failed to write shop snapshot to ${backend}`, options);
    this.name = "StoreBackendWriteError";
  }
}

export class StaleSnapshotWriteError extends Error {
  constructor(readonly currentRevision: number) {
    super("A newer shop snapshot is already stored");
    this.name = "StaleSnapshotWriteError";
  }
}

export type LocalBackupResult = {
  stored: boolean;
  mode: "sqlite" | "file" | "memory" | "unavailable";
};

export type ShopSnapshot = {
  shopId: string;
  shopName: string;
  language?: string;
  entries: Entry[];
  stock: StockItem[];
  updatedAt: string;
  revision: number;
  /** Per-shop write token stored on server & validated on PUT only; stripped from GET responses. */
  writeToken?: string;
};

const STORE_DIR = path.join(
  process.env.VYAPARVANI_DATA_DIR || os.tmpdir(),
  "vyaparvani-store",
);

const READ_CACHE_TTL_MS = 1500;
const MAX_READ_CACHE_ENTRIES = 256;

export type LoadedSnapshotResult = {
  backend: StoreBackend;
  snapshot: ShopSnapshot;
  source: "upstash" | "turso" | "local-sqlite" | "local-json" | "local-fallback" | "default";
  cloudReadFailed: boolean;
};

type CachedSnapshotEntry = {
  expiresAt: number;
  value: LoadedSnapshotResult;
};

const g = globalThis as typeof globalThis & {
  __vyaparvaniMemStore?: Map<string, ShopSnapshot>;
  __vyaparvaniReadCache?: Map<string, CachedSnapshotEntry>;
  __vyaparvaniInFlightReads?: Map<string, Promise<LoadedSnapshotResult>>;
  __vyaparvaniSqliteDb?: { dir: string; db: SqliteDatabaseSync };
  __vyaparvaniSqliteFailed?: boolean;
};
function getMemStore(): Map<string, ShopSnapshot> {
  if (!g.__vyaparvaniMemStore) {
    g.__vyaparvaniMemStore = new Map<string, ShopSnapshot>();
  }
  return g.__vyaparvaniMemStore;
}
function getReadCache(): Map<string, CachedSnapshotEntry> {
  if (!g.__vyaparvaniReadCache) {
    g.__vyaparvaniReadCache = new Map<string, CachedSnapshotEntry>();
  }
  return g.__vyaparvaniReadCache;
}
function getInFlightReads(): Map<string, Promise<LoadedSnapshotResult>> {
  if (!g.__vyaparvaniInFlightReads) {
    g.__vyaparvaniInFlightReads = new Map<string, Promise<LoadedSnapshotResult>>();
  }
  return g.__vyaparvaniInFlightReads;
}

function cacheLoadedSnapshot(shopId: string, value: LoadedSnapshotResult) {
  if (value.cloudReadFailed) return;
  const cache = getReadCache();
  if (cache.size >= MAX_READ_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(shopId, { expiresAt: Date.now() + READ_CACHE_TTL_MS, value });
}

export function sanitizeShopId(raw: string | null | undefined): string {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 32);
  return cleaned || "DEMO";
}

export function getSqliteDb(): SqliteDatabaseSync | null {
  if (g.__vyaparvaniSqliteFailed) return null;
  if (g.__vyaparvaniSqliteDb && g.__vyaparvaniSqliteDb.dir === STORE_DIR) {
    return g.__vyaparvaniSqliteDb.db;
  }
  try {
    const sqlite = process.getBuiltinModule?.("node:sqlite") as SqliteModule | undefined;
    if (!sqlite?.DatabaseSync) {
      g.__vyaparvaniSqliteFailed = true;
      return null;
    }
    fsSync.mkdirSync(STORE_DIR, { recursive: true });
    const dbPath = path.join(STORE_DIR, "vyaparvani.sqlite");
    const db = new sqlite.DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS shop_snapshots (
        shop_id TEXT PRIMARY KEY,
        shop_name TEXT NOT NULL,
        language TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        write_token TEXT,
        entries_json TEXT NOT NULL,
        stock_json TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        shop_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        revision INTEGER NOT NULL,
        entry_count INTEGER NOT NULL,
        stock_count INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_events_shop_id ON audit_events(shop_id, id DESC);
    `);
    g.__vyaparvaniSqliteDb = { dir: STORE_DIR, db };
    return db;
  } catch {
    g.__vyaparvaniSqliteFailed = true;
    return null;
  }
}

export function getStoreBackendName(): StoreBackend {
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    return "upstash";
  }
  if (process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN) {
    return "turso";
  }
  if (getSqliteDb()) {
    return "local-sqlite";
  }
  return "local-json";
}

export function createDefaultSnapshot(shopId: string): ShopSnapshot {
  return {
    shopId,
    shopName: "Apni Dukaan",
    language: "hinglish",
    entries: [],
    stock: DEFAULT_STOCK.map((s) => ({ ...s })),
    updatedAt: new Date().toISOString(),
    revision: 0,
  };
}

const MAX_STORED_ENTRIES = 500;
const MAX_STORED_STOCK = 200;

// Every snapshot coming from a client PUT or from a storage backend goes through
// these two sanitizers. Schema failures drop the row instead of persisting a
// shape that the counter cannot render (a string `items` field used to 500 views).
export function sanitizeStoredEntries(raw: unknown): Entry[] {
  if (!Array.isArray(raw)) return [];
  const out: Entry[] = [];
  raw.slice(0, MAX_STORED_ENTRIES).forEach((row, index) => {
    const parsed = storedEntrySchema.safeParse(row);
    if (!parsed.success) return;
    const { id, createdAt, ...rest } = parsed.data;
    out.push({
      ...rest,
      id: id || `stored-${index}`,
      createdAt: createdAt || new Date().toISOString(),
    });
  });
  return out;
}

export function sanitizeStoredStock(raw: unknown): StockItem[] {
  if (!Array.isArray(raw)) return [];
  const out: StockItem[] = [];
  for (const row of raw.slice(0, MAX_STORED_STOCK)) {
    const parsed = storedStockItemSchema.safeParse(row);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

function normalizeSnapshot(raw: unknown, fallbackShopId: string): ShopSnapshot {
  const rec = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const shopId = sanitizeShopId(typeof rec.shopId === "string" ? rec.shopId : fallbackShopId);
  const shopName =
    typeof rec.shopName === "string" && rec.shopName.trim()
      ? rec.shopName.trim().slice(0, 60)
      : "Apni Dukaan";
  const language =
    typeof rec.language === "string" && rec.language.trim()
      ? rec.language.trim().slice(0, 24)
      : "hinglish";
  const writeToken =
    typeof rec.writeToken === "string" && rec.writeToken.trim()
      ? rec.writeToken.trim().slice(0, 80)
      : undefined;
  const entries = sanitizeStoredEntries(rec.entries);
  const validStock = sanitizeStoredStock(rec.stock);
  const stock =
    validStock.length > 0 ? validStock : DEFAULT_STOCK.map((s) => ({ ...s }));
  const updatedAt =
    typeof rec.updatedAt === "string" && rec.updatedAt.trim()
      ? rec.updatedAt
      : new Date().toISOString();
  const revision =
    typeof rec.revision === "number" && Number.isSafeInteger(rec.revision) && rec.revision >= 0
      ? rec.revision
      : 0;
  return {
    shopId,
    shopName,
    language,
    entries,
    stock,
    updatedAt,
    revision,
    ...(writeToken ? { writeToken } : {}),
  };
}

export function toPublicSnapshot(snap: ShopSnapshot): Omit<ShopSnapshot, "writeToken"> {
  const { writeToken: _omit, ...pub } = snap;
  void _omit;
  return pub;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 3500,
): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export function getRedisKeyPrefix(): string {
  const explicit = process.env.VYAPARVANI_REDIS_PREFIX?.trim();
  if (explicit) return explicit;
  return process.env.VERCEL_ENV === "preview" ? "vyaparvani:preview:shop:" : "vyaparvani:shop:";
}

function redisShopKey(shopId: string): string {
  return `${getRedisKeyPrefix()}${shopId}`;
}

async function readUpstash(shopId: string): Promise<ShopSnapshot | null> {
  const redis = getRedis();
  if (!redis) return null;
  const snapshot = await redis.get<unknown>(redisShopKey(shopId));
  return snapshot ? normalizeSnapshot(snapshot, shopId) : null;
}

async function writeUpstash(snapshot: ShopSnapshot): Promise<void> {
  const redis = getRedis();
  if (!redis) throw new Error("Upstash is configured but the Redis client is unavailable");
  const key = redisShopKey(snapshot.shopId);
  const ttlSeconds = process.env.VERCEL_ENV === "preview" ? 60 * 60 * 24 : 60 * 60 * 24 * 14;
  const script = `
    local current = redis.call('GET', KEYS[1])
    if current then
      local ok, decoded = pcall(cjson.decode, current)
      local currentRevision = 0
      if ok then currentRevision = tonumber(decoded.revision) or 0 end
      if tonumber(ARGV[1]) <= currentRevision then return currentRevision end
    end
    redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
    return tonumber(ARGV[1])
  `;
  const writtenRevision: unknown = await redis.eval(script, [key], [
    String(snapshot.revision),
    JSON.stringify(snapshot),
    String(ttlSeconds),
  ]);
  if (Number(writtenRevision) !== snapshot.revision) {
    throw new StaleSnapshotWriteError(Number(writtenRevision) || 0);
  }
}

function getTursoHttpUrl(): string {
  return process.env.TURSO_DATABASE_URL!.replace(/^libsql:\/\//i, "https://").replace(/\/$/, "");
}

async function tursoPipeline(requests: unknown[]): Promise<Response> {
  return fetchWithTimeout(`${getTursoHttpUrl()}/v2/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.TURSO_AUTH_TOKEN!}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ requests }),
  });
}

async function readTurso(shopId: string): Promise<ShopSnapshot | null> {
  const res = await tursoPipeline([
    {
      type: "execute",
      stmt: {
        sql: "CREATE TABLE IF NOT EXISTS shop_snapshots (shop_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)",
      },
    },
    {
      type: "execute",
      stmt: {
        sql: "SELECT payload FROM shop_snapshots WHERE shop_id = ?",
        args: [{ type: "text", value: shopId }],
      },
    },
    { type: "close" },
  ]);
  if (!res.ok) throw new Error(`Turso read failed with HTTP ${res.status}`);
  const data = (await res.json()) as {
    results?: Array<{
      type?: string;
      error?: string;
      response?: { result?: { rows?: Array<Array<{ value?: string }>> } };
    }>;
  };
  if (data.results?.some((item) => item.type === "error" || item.error)) {
    throw new Error("Turso read was rejected by the database");
  }
  const payload = data.results?.[1]?.response?.result?.rows?.[0]?.[0]?.value;
  if (!payload) return null;
  return normalizeSnapshot(JSON.parse(payload), shopId);
}

async function writeTurso(snapshot: ShopSnapshot): Promise<void> {
  const res = await tursoPipeline([
    {
      type: "execute",
      stmt: {
        sql: "CREATE TABLE IF NOT EXISTS shop_snapshots (shop_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)",
      },
    },
    {
      type: "execute",
      stmt: {
        sql: `INSERT INTO shop_snapshots (shop_id, payload, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(shop_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
          WHERE COALESCE(CAST(json_extract(excluded.payload, '$.revision') AS INTEGER), 0) >
            COALESCE(CAST(json_extract(shop_snapshots.payload, '$.revision') AS INTEGER), 0)`,
        args: [
          { type: "text", value: snapshot.shopId },
          { type: "text", value: JSON.stringify(snapshot) },
          { type: "text", value: snapshot.updatedAt },
        ],
      },
    },
    {
      type: "execute",
      stmt: {
        sql: "SELECT payload FROM shop_snapshots WHERE shop_id = ?",
        args: [{ type: "text", value: snapshot.shopId }],
      },
    },
    { type: "close" },
  ]);
  if (!res.ok) throw new Error(`Turso write failed with HTTP ${res.status}`);
  const body = (await res.json()) as {
    results?: Array<{
      type?: string;
      error?: string;
      response?: { result?: { rows?: Array<Array<{ value?: string }>> } };
    }>;
  };
  const failed = body.results?.find((result) => result.type === "error" || result.error);
  if (failed) throw new Error("Turso write was rejected by the database");
  const currentPayload = body.results?.[2]?.response?.result?.rows?.[0]?.[0]?.value;
  if (currentPayload) {
    const current = normalizeSnapshot(JSON.parse(currentPayload), snapshot.shopId);
    if (current.revision !== snapshot.revision) throw new StaleSnapshotWriteError(current.revision);
  }
}

function readLocalSqlite(shopId: string): ShopSnapshot | null {
  const db = getSqliteDb();
  if (!db) return null;
  try {
    const row = db
      .prepare("SELECT payload FROM shop_snapshots WHERE shop_id = ?")
      .get(shopId) as { payload?: unknown } | undefined;
    if (!row || typeof row.payload !== "string") return null;
    const snap = normalizeSnapshot(JSON.parse(row.payload), shopId);
    const memorySnapshot = getMemStore().get(shopId) ?? null;
    const freshest =
      memorySnapshot && memorySnapshot.revision > snap.revision ? memorySnapshot : snap;
    getMemStore().set(shopId, freshest);
    return freshest;
  } catch {
    return null;
  }
}

function writeLocalSqlite(
  snapshot: ShopSnapshot,
  opts: { throwOnStale?: boolean } = {},
): LocalBackupResult | null {
  const db = getSqliteDb();
  if (!db) return null;
  const throwOnStale = opts.throwOnStale ?? false;

  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      const existing = db
        .prepare("SELECT revision FROM shop_snapshots WHERE shop_id = ?")
        .get(snapshot.shopId) as { revision?: unknown } | undefined;
      const currentRevision =
        existing && typeof existing.revision === "number" ? existing.revision : 0;

      if (existing && snapshot.revision <= currentRevision) {
        db.exec("ROLLBACK");
        if (throwOnStale) {
          throw new StaleSnapshotWriteError(currentRevision);
        }
        return { stored: true, mode: "sqlite" };
      }

      const payloadJson = JSON.stringify(snapshot);
      const entriesJson = JSON.stringify(snapshot.entries);
      const stockJson = JSON.stringify(snapshot.stock);

      db.prepare(
        `INSERT INTO shop_snapshots (
          shop_id, shop_name, language, revision, updated_at, write_token, entries_json, stock_json, payload
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(shop_id) DO UPDATE SET
          shop_name = excluded.shop_name,
          language = excluded.language,
          revision = excluded.revision,
          updated_at = excluded.updated_at,
          write_token = excluded.write_token,
          entries_json = excluded.entries_json,
          stock_json = excluded.stock_json,
          payload = excluded.payload`,
      ).run(
        snapshot.shopId,
        snapshot.shopName,
        snapshot.language ?? "hinglish",
        snapshot.revision,
        snapshot.updatedAt,
        snapshot.writeToken ?? null,
        entriesJson,
        stockJson,
        payloadJson,
      );

      db.prepare(
        `INSERT INTO audit_events (
          shop_id, event_type, revision, entry_count, stock_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        snapshot.shopId,
        existing ? "snapshot_update" : "snapshot_create",
        snapshot.revision,
        snapshot.entries.length,
        snapshot.stock.length,
        snapshot.updatedAt,
      );

      db.exec("COMMIT");
      getMemStore().set(snapshot.shopId, snapshot);
      return { stored: true, mode: "sqlite" };
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore rollback cleanup failure
      }
      if (err instanceof StaleSnapshotWriteError) throw err;
      return null;
    }
  } catch (err) {
    if (err instanceof StaleSnapshotWriteError) throw err;
    return null;
  }
}

async function readLocalJson(shopId: string): Promise<ShopSnapshot | null> {
  const filePath = path.join(STORE_DIR, `${shopId}.json`);
  const memorySnapshot = getMemStore().get(shopId) ?? null;
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const snap = normalizeSnapshot(JSON.parse(raw), shopId);
    const freshest = memorySnapshot && memorySnapshot.revision > snap.revision ? memorySnapshot : snap;
    getMemStore().set(shopId, freshest);
    return freshest;
  } catch {
    return memorySnapshot;
  }
}

const localWriteTails = new Map<string, Promise<void>>();

async function writeLocalJson(snapshot: ShopSnapshot): Promise<LocalBackupResult> {
  const previous = localWriteTails.get(snapshot.shopId) ?? Promise.resolve();
  let result: LocalBackupResult = { stored: false, mode: "unavailable" };
  const task = previous.then(async () => {
    const current = await readLocalJson(snapshot.shopId);
    if (current && current.revision > snapshot.revision) {
      result = { stored: true, mode: "file" };
      return;
    }
    getMemStore().set(snapshot.shopId, snapshot);
    try {
      await fs.mkdir(STORE_DIR, { recursive: true });
      const filePath = path.join(STORE_DIR, `${snapshot.shopId}.json`);
      await fs.writeFile(filePath, JSON.stringify(snapshot), "utf8");
      result = { stored: true, mode: "file" };
    } catch {
      result = { stored: true, mode: "memory" };
    }
  });
  const tail = task.then(() => undefined, () => undefined);
  localWriteTails.set(snapshot.shopId, tail);
  try {
    await task;
    return result;
  } finally {
    if (localWriteTails.get(snapshot.shopId) === tail) localWriteTails.delete(snapshot.shopId);
  }
}

async function writeLocalPersistence(
  snapshot: ShopSnapshot,
  opts: { throwOnStale?: boolean } = {},
): Promise<LocalBackupResult> {
  const sqliteResult = writeLocalSqlite(snapshot, opts);
  if (sqliteResult) return sqliteResult;
  return writeLocalJson(snapshot);
}

async function fetchFreshShopSnapshot(shopId: string): Promise<LoadedSnapshotResult> {
  const backend = getStoreBackendName();
  let cloudReadFailed = false;

  try {
    if (backend === "upstash") {
      const snap = await readUpstash(shopId);
      if (snap) return { backend, snapshot: snap, source: "upstash", cloudReadFailed: false };
    } else if (backend === "turso") {
      const snap = await readTurso(shopId);
      if (snap) return { backend, snapshot: snap, source: "turso", cloudReadFailed: false };
    }
  } catch {
    cloudReadFailed = backend !== "local-json" && backend !== "local-sqlite";
  }

  const sqliteSnap = readLocalSqlite(shopId);
  if (sqliteSnap) {
    return {
      backend,
      snapshot: sqliteSnap,
      source: cloudReadFailed ? "local-fallback" : "local-sqlite",
      cloudReadFailed,
    };
  }

  const local = await readLocalJson(shopId);
  return {
    backend,
    snapshot: local ?? createDefaultSnapshot(shopId),
    source: local ? (cloudReadFailed ? "local-fallback" : "local-json") : "default",
    cloudReadFailed,
  };
}

export async function loadShopSnapshot(
  rawShopId: string | null | undefined,
  options?: { bypassCache?: boolean },
): Promise<LoadedSnapshotResult> {
  const shopId = sanitizeShopId(rawShopId);
  if (options?.bypassCache) {
    return fetchFreshShopSnapshot(shopId);
  }

  const cache = getReadCache();
  const cached = cache.get(shopId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const inFlight = getInFlightReads();
  const pending = inFlight.get(shopId);
  if (pending) {
    return pending;
  }

  const promise = fetchFreshShopSnapshot(shopId)
    .then((result) => {
      cacheLoadedSnapshot(shopId, result);
      return result;
    })
    .finally(() => {
      if (inFlight.get(shopId) === promise) {
        inFlight.delete(shopId);
      }
    });
  inFlight.set(shopId, promise);
  return promise;
}

export async function saveShopSnapshot(input: {
  shopId?: string;
  shopName?: string;
  language?: string;
  writeToken?: string;
  revision?: number;
  entries?: Entry[];
  stock?: StockItem[];
}): Promise<{
  backend: StoreBackend;
  snapshot: ShopSnapshot;
  durableSync: boolean;
  localBackup: LocalBackupResult;
}> {
  const snapshot = normalizeSnapshot(
    {
      ...input,
      updatedAt: new Date().toISOString(),
      revision:
        typeof input.revision === "number" && Number.isSafeInteger(input.revision) && input.revision > 0
          ? input.revision
          : Date.now(),
    },
    sanitizeShopId(input.shopId),
  );
  const submittedEntries = Array.isArray(input.entries) ? input.entries.length : 0;
  if (submittedEntries > snapshot.entries.length) {
    // A typed client should never trigger this; log the count (never row data)
    // so a shape regression is visible instead of silently disappearing.
    console.warn(
      JSON.stringify({
        event: "store_entries_dropped",
        shopId: snapshot.shopId,
        submitted: submittedEntries,
        stored: snapshot.entries.length,
      }),
    );
  }
  const backend = getStoreBackendName();
  const isCloud = backend === "upstash" || backend === "turso";

  getReadCache().delete(snapshot.shopId);
  getInFlightReads().delete(snapshot.shopId);
  let localBackup: LocalBackupResult;
  try {
    if (backend === "upstash") {
      await writeUpstash(snapshot);
    } else if (backend === "turso") {
      await writeTurso(snapshot);
    }
  } catch (error) {
    if (error instanceof StaleSnapshotWriteError) throw error;
    // Keep a local backup, but never report a failed cloud write as a success.
    localBackup = await writeLocalPersistence(snapshot, { throwOnStale: false });
    getReadCache().delete(snapshot.shopId);
    throw new StoreBackendWriteError(backend, localBackup, { cause: error });
  }
  localBackup = await writeLocalPersistence(snapshot, { throwOnStale: !isCloud });
  const stored: LoadedSnapshotResult = {
    backend,
    snapshot,
    source: backend,
    cloudReadFailed: false,
  };
  cacheLoadedSnapshot(snapshot.shopId, stored);
  return { backend, snapshot, durableSync: isCloud, localBackup };
}
