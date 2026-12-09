import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DEFAULT_STOCK, type StockItem } from "./inventory";
import { storedEntrySchema, storedStockItemSchema } from "./schema";
import type { Entry } from "./store";

export type StoreBackend = "upstash" | "turso" | "local-json";

export type ShopSnapshot = {
  shopId: string;
  shopName: string;
  language?: string;
  entries: Entry[];
  stock: StockItem[];
  updatedAt: string;
  /** Per-shop write token stored on server & validated on PUT only; stripped from GET responses. */
  writeToken?: string;
};

const STORE_DIR = path.join(
  process.env.VYAPARVANI_DATA_DIR || os.tmpdir(),
  "vyaparvani-store",
);

const g = globalThis as typeof globalThis & {
  __vyaparvaniMemStore?: Map<string, ShopSnapshot>;
};
function getMemStore(): Map<string, ShopSnapshot> {
  if (!g.__vyaparvaniMemStore) {
    g.__vyaparvaniMemStore = new Map<string, ShopSnapshot>();
  }
  return g.__vyaparvaniMemStore;
}

export function sanitizeShopId(raw: string | null | undefined): string {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 32);
  return cleaned || "DEMO";
}

export function getStoreBackendName(): StoreBackend {
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    return "upstash";
  }
  if (process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN) {
    return "turso";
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
  };
}

const MAX_STORED_ENTRIES = 500;
const MAX_STORED_STOCK = 200;

// Every snapshot coming from a client PUT or from a storage backend goes through
// these two sanitizers. Schema failures drop the row instead of persisting a
// shape that /live cannot render (a string `items` field used to 500 the page).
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
  return {
    shopId,
    shopName,
    language,
    entries,
    stock,
    updatedAt,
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

async function readUpstash(shopId: string): Promise<ShopSnapshot | null> {
  const base = process.env.UPSTASH_REDIS_REST_URL!.replace(/\/$/, "");
  const token = process.env.UPSTASH_REDIS_REST_TOKEN!;
  const key = encodeURIComponent(`vyaparvani:shop:${shopId}`);
  const res = await fetchWithTimeout(`${base}/get/${key}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { result?: string | null };
  if (!body.result) return null;
  return normalizeSnapshot(JSON.parse(body.result), shopId);
}

async function writeUpstash(snapshot: ShopSnapshot): Promise<void> {
  const base = process.env.UPSTASH_REDIS_REST_URL!.replace(/\/$/, "");
  const token = process.env.UPSTASH_REDIS_REST_TOKEN!;
  const key = `vyaparvani:shop:${snapshot.shopId}`;
  await fetchWithTimeout(base, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(["SET", key, JSON.stringify(snapshot), "EX", 60 * 60 * 24 * 14]),
  });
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
  if (!res.ok) return null;
  const data = (await res.json()) as {
    results?: Array<{
      response?: { result?: { rows?: Array<Array<{ value?: string }>> } };
    }>;
  };
  const payload = data.results?.[1]?.response?.result?.rows?.[0]?.[0]?.value;
  if (!payload) return null;
  return normalizeSnapshot(JSON.parse(payload), shopId);
}

async function writeTurso(snapshot: ShopSnapshot): Promise<void> {
  await tursoPipeline([
    {
      type: "execute",
      stmt: {
        sql: "CREATE TABLE IF NOT EXISTS shop_snapshots (shop_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)",
      },
    },
    {
      type: "execute",
      stmt: {
        sql: "INSERT OR REPLACE INTO shop_snapshots (shop_id, payload, updated_at) VALUES (?, ?, ?)",
        args: [
          { type: "text", value: snapshot.shopId },
          { type: "text", value: JSON.stringify(snapshot) },
          { type: "text", value: snapshot.updatedAt },
        ],
      },
    },
    { type: "close" },
  ]);
}

async function readLocalJson(shopId: string): Promise<ShopSnapshot | null> {
  const filePath = path.join(STORE_DIR, `${shopId}.json`);
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const snap = normalizeSnapshot(JSON.parse(raw), shopId);
    getMemStore().set(shopId, snap);
    return snap;
  } catch {
    return getMemStore().get(shopId) ?? null;
  }
}

async function writeLocalJson(snapshot: ShopSnapshot): Promise<void> {
  getMemStore().set(snapshot.shopId, snapshot);
  try {
    await fs.mkdir(STORE_DIR, { recursive: true });
    const filePath = path.join(STORE_DIR, `${snapshot.shopId}.json`);
    await fs.writeFile(filePath, JSON.stringify(snapshot), "utf8");
  } catch {
    // fallback safely to in-memory map if filesystem is read-only
  }
}

export async function loadShopSnapshot(rawShopId: string | null | undefined): Promise<{
  backend: StoreBackend;
  snapshot: ShopSnapshot;
}> {
  const shopId = sanitizeShopId(rawShopId);
  const backend = getStoreBackendName();

  try {
    if (backend === "upstash") {
      const snap = await readUpstash(shopId);
      if (snap) return { backend, snapshot: snap };
    } else if (backend === "turso") {
      const snap = await readTurso(shopId);
      if (snap) return { backend, snapshot: snap };
    }
  } catch {
    // fall through cleanly to local fallback
  }

  const local = await readLocalJson(shopId);
  return { backend, snapshot: local ?? createDefaultSnapshot(shopId) };
}

export async function saveShopSnapshot(input: {
  shopId?: string;
  shopName?: string;
  language?: string;
  writeToken?: string;
  entries?: Entry[];
  stock?: StockItem[];
}): Promise<{ backend: StoreBackend; snapshot: ShopSnapshot }> {
  const snapshot = normalizeSnapshot(
    {
      ...input,
      updatedAt: new Date().toISOString(),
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

  try {
    if (backend === "upstash") {
      await writeUpstash(snapshot);
    } else if (backend === "turso") {
      await writeTurso(snapshot);
    }
  } catch {
    // preserve local backup regardless of remote error
  }
  await writeLocalJson(snapshot);
  return { backend, snapshot };
}
