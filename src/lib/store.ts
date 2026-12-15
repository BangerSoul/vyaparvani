import type { ParsedEntry, EntryItem, LedgerAction } from "./schema";
import type { StockDeduction, StockItem } from "./inventory";
import { IDB_STORES, idbReplaceAll } from "./local-db";

export type EntryMode = "local" | "model";

export type Entry = {
  id: string;
  createdAt: string;
  status: "draft" | "confirmed";
  type: "order" | "ledger";
  ledgerAction: LedgerAction;
  items: EntryItem[];
  party: string;
  dueDate: string;
  amount: number | null;
  /** Whether a monetary amount was spoken/typed or computed from the SKU rate card. */
  amountOrigin?: "entered" | "catalog";
  confidence: number;
  missing: string[];
  clarification: string;
  source: string; // original utterance
  /** Runtime always normalizes legacy "demo" to "local"; "demo" remains in the union only until Slices C/D update callers. */
  mode: "local" | "model" | "demo";
  stockDeducted?: boolean;
  stockDeductions?: StockDeduction[];
  edited?: boolean;
  billToKhata?: boolean;
  balanceFrom?: number | null;
  balanceTarget?: number | null;
  parseMs?: number;
  degraded?: boolean;
};

const HONORIFIC_CANON = new Map([
  ["bhaiya", "bhai"],
  ["bhaiyya", "bhai"],
  ["bhay", "bhai"],
  ["bhai", "bhai"],
  ["ji", "ji"],
  ["anna", "anna"],
  ["garu", "garu"],
]);

const SHOP_SUFFIX_SET = new Set([
  "store", "kirana", "shop", "traders", "trader", "mart", "bhandar", "agency",
  "dukaan", "dukan", "bazar", "dairy", "bakery",
]);

function normalizePhoneticWord(raw: string): string {
  const clean = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!clean) return "";
  if (HONORIFIC_CANON.has(clean)) return HONORIFIC_CANON.get(clean)!;
  return clean
    .replace(/ee|ei|ie|ea|iy/g, "i")
    .replace(/oo|ou|uu/g, "u")
    .replace(/aa/g, "a")
    .replace(/ph/g, "f")
    .replace(/bh/g, "b")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/dh/g, "d")
    .replace(/th/g, "t")
    .replace(/sh/g, "s")
    .replace(/z/g, "j")
    .replace(/w/g, "v")
    .replace(/(.)\1+/g, "$1");
}

function consonantSkeleton(word: string): string {
  const w = normalizePhoneticWord(word);
  if (w.length <= 2) return w;
  return w[0] + w.slice(1).replace(/[aeiou]/g, "");
}

function levenshtein1(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      edits++;
      if (edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else {
        i++;
        j++;
      }
    }
  }
  if (i < a.length || j < b.length) edits++;
  return edits <= 1;
}

/**
 * Resolves minor spelling/transliteration drift ("Sameer Bhai" / "Simir Bhai" -> existing
 * "Samir Bhai") without merging genuinely distinct party names or shop suffixes.
 */
export function findCanonicalPartyName(
  rawParty: string,
  existingNames: readonly string[],
): string {
  const trimmed = rawParty.trim().replace(/\s+/g, " ");
  if (!trimmed || existingNames.length === 0) return trimmed;

  const lower = trimmed.toLowerCase();
  for (const existing of existingNames) {
    if (existing.trim().toLowerCase() === lower) return existing.trim();
  }

  const partsA = lower.split(" ").filter(Boolean);
  for (const existing of existingNames) {
    const candidate = existing.trim();
    const partsB = candidate.toLowerCase().split(" ").filter(Boolean);
    if (partsA.length !== partsB.length || partsA.length === 0) continue;

    let allMatch = true;
    for (let k = 0; k < partsA.length; k++) {
      const a = partsA[k];
      const b = partsB[k];
      if (a === b) continue;
      if (SHOP_SUFFIX_SET.has(a) || SHOP_SUFFIX_SET.has(b)) {
        if (a !== b) {
          allMatch = false;
          break;
        }
        continue;
      }
      const normA = normalizePhoneticWord(a);
      const normB = normalizePhoneticWord(b);
      if (normA === normB) continue;
      const skA = consonantSkeleton(a);
      const skB = consonantSkeleton(b);
      const sameInitial = normA[0] === normB[0];
      const skelMatch = skA.length >= 3 && skA === skB && sameInitial;
      const nearMatch =
        normA.length >= 4 && normB.length >= 4 && sameInitial && levenshtein1(normA, normB);
      if (!skelMatch && !nearMatch) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return candidate;
  }

  return trimmed;
}

export function toDraft(
  parsed: ParsedEntry,
  source: string,
  mode: "local" | "model" | "demo",
): Entry {
  const normalizedMode: EntryMode = mode === "model" ? "model" : "local";
  return {
    id: newId(),
    createdAt: new Date().toISOString(),
    status: "draft",
    type: parsed.type,
    ledgerAction:
      parsed.ledgerAction ??
      (parsed.billToKhata ? "credit_given" : parsed.type === "ledger" ? "credit_given" : null),
    items: parsed.items,
    party: parsed.party,
    dueDate: parsed.dueDate,
    amount: parsed.amount,
    ...(parsed.amount !== null ? { amountOrigin: "entered" as const } : {}),
    confidence: parsed.confidence,
    missing: Array.isArray(parsed.missing) ? parsed.missing : [],
    clarification: parsed.clarification,
    source,
    mode: normalizedMode,
    ...(parsed.billToKhata ? { billToKhata: true } : {}),
    ...(parsed.balanceFrom !== undefined ? { balanceFrom: parsed.balanceFrom } : {}),
    ...(parsed.balanceTarget !== undefined ? { balanceTarget: parsed.balanceTarget } : {}),
  };
}

export function buildWasooliEntry(party: string, amount: number): Entry {
  return {
    id: newId(),
    createdAt: new Date().toISOString(),
    status: "confirmed",
    type: "ledger",
    ledgerAction: "payment_received",
    items: [],
    party: party.trim(),
    dueDate: "",
    amount,
    amountOrigin: "entered",
    confidence: 1,
    missing: [],
    clarification: "",
    source: `${party.trim()} se ₹${amount} wasooli record`,
    mode: "local",
  };
}

export type PartyKhataSummary = {
  partyKey: string;
  party: string;
  creditTotal: number;
  paidTotal: number;
  netBalance: number;
  entryCount: number;
  lastUpdated: string;
};

export function computePartyBalances(entries: Entry[]): PartyKhataSummary[] {
  const byParty = new Map<string, PartyKhataSummary>();
  for (const e of entries) {
    if (e.status !== "confirmed") continue;
    const partyName = (e.party || "").trim();
    if (!partyName) continue;
    if (e.amount === null || !Number.isFinite(e.amount) || e.amount <= 0) continue;
    if (e.type !== "ledger" && e.ledgerAction === null) continue;

    const key = partyName.toLowerCase();
    const acc = byParty.get(key) ?? {
      partyKey: key,
      party: partyName,
      creditTotal: 0,
      paidTotal: 0,
      netBalance: 0,
      entryCount: 0,
      lastUpdated: e.createdAt,
    };

    const action = e.ledgerAction ?? "credit_given";
    if (action === "payment_received") {
      acc.paidTotal += e.amount;
    } else {
      acc.creditTotal += e.amount;
    }
    acc.netBalance = acc.creditTotal - acc.paidTotal;
    acc.entryCount += 1;
    if (e.createdAt > acc.lastUpdated) {
      acc.lastUpdated = e.createdAt;
      acc.party = partyName;
    }
    byParty.set(key, acc);
  }

  return Array.from(byParty.values()).sort((a, b) => {
    if (b.netBalance !== a.netBalance) return b.netBalance - a.netBalance;
    return b.lastUpdated.localeCompare(a.lastUpdated);
  });
}

const KEY = "vyaparvani.entries.v1";

function newId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface StorageAdapter {
  load(): Entry[];
  save(entries: Entry[]): boolean | void;
  exportJson?(entries?: Entry[]): string;
  importJson?(raw: string): Entry[];
}

function normalizeEntry(raw: unknown): Entry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  const type: "order" | "ledger" = e.type === "ledger" ? "ledger" : "order";
  const status: "draft" | "confirmed" = e.status === "confirmed" ? "confirmed" : "draft";
  const ledgerAction: LedgerAction =
    e.ledgerAction === "credit_given" || e.ledgerAction === "payment_received"
      ? e.ledgerAction
      : type === "ledger"
        ? "credit_given"
        : null;

  const items: EntryItem[] = Array.isArray(e.items)
    ? e.items
        .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
        .map((it) => ({
          product: typeof it.product === "string" ? it.product : "",
          quantity:
            typeof it.quantity === "number" && Number.isFinite(it.quantity) && it.quantity >= 0
              ? it.quantity
              : 0,
          unit: typeof it.unit === "string" ? it.unit : "",
          ...(typeof it.unitPrice === "number" && Number.isFinite(it.unitPrice) && it.unitPrice >= 0
            ? { unitPrice: it.unitPrice }
            : {}),
        }))
        .filter((it) => it.product.trim().length > 0)
    : [];

  const stockDeductions: StockDeduction[] | undefined = Array.isArray(e.stockDeductions)
    ? e.stockDeductions
        .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === "object"))
        .map((d) => ({
          sku: typeof d.sku === "string" ? d.sku.trim() : "",
          quantity:
            typeof d.quantity === "number" && Number.isFinite(d.quantity) && d.quantity >= 0
              ? d.quantity
              : 0,
        }))
        .filter((d) => d.sku.length > 0 && d.quantity > 0)
    : undefined;

  return {
    id: typeof e.id === "string" && e.id.trim() ? e.id : newId(),
    createdAt:
      typeof e.createdAt === "string" && e.createdAt.trim()
        ? e.createdAt
        : new Date().toISOString(),
    status,
    type,
    ledgerAction,
    items,
    party: typeof e.party === "string" ? e.party : "",
    dueDate: typeof e.dueDate === "string" ? e.dueDate : "",
    amount: typeof e.amount === "number" && Number.isFinite(e.amount) ? e.amount : null,
    ...(e.amountOrigin === "catalog" || e.amountOrigin === "entered"
      ? { amountOrigin: e.amountOrigin }
      : {}),
    confidence:
      typeof e.confidence === "number" && Number.isFinite(e.confidence)
        ? Math.min(1, Math.max(0, e.confidence))
        : 0.5,
    missing: Array.isArray(e.missing)
      ? e.missing.filter((m): m is string => typeof m === "string")
      : [],
    clarification: typeof e.clarification === "string" ? e.clarification : "",
    source: typeof e.source === "string" ? e.source : "",
    mode: e.mode === "model" ? "model" : "local",
    ...(typeof e.stockDeducted === "boolean" ? { stockDeducted: e.stockDeducted } : {}),
    ...(stockDeductions && stockDeductions.length > 0 ? { stockDeductions } : {}),
    ...(typeof e.edited === "boolean" ? { edited: e.edited } : {}),
    ...(typeof e.billToKhata === "boolean" ? { billToKhata: e.billToKhata } : {}),
    ...(typeof e.balanceFrom === "number" && Number.isFinite(e.balanceFrom)
      ? { balanceFrom: e.balanceFrom }
      : {}),
    ...(typeof e.balanceTarget === "number" && Number.isFinite(e.balanceTarget)
      ? { balanceTarget: e.balanceTarget }
      : {}),
    ...(typeof e.parseMs === "number" && Number.isFinite(e.parseMs) ? { parseMs: e.parseMs } : {}),
    ...(typeof e.degraded === "boolean" ? { degraded: e.degraded } : {}),
  };
}

function normalizeEntries(list: unknown[]): Entry[] {
  const out: Entry[] = [];
  for (const item of list) {
    const normalized = normalizeEntry(item);
    if (normalized) out.push(normalized);
  }
  return out;
}

export function exportEntriesJson(entries: Entry[]): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      entries,
    },
    null,
    2,
  );
}

export function importEntriesJson(raw: string): Entry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Invalid JSON backup");
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === "object" &&
        Array.isArray((parsed as { entries?: unknown }).entries)
      ? (parsed as { entries: unknown[] }).entries
      : null;
  if (!list) {
    throw new Error("Backup JSON must be an Entry[] or { version: 1, entries: Entry[] }");
  }
  return normalizeEntries(list);
}

export class LocalStorageAdapter implements StorageAdapter {
  constructor(private readonly storageKey = KEY) {}

  load(): Entry[] {
    if (typeof window === "undefined") return [];
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return [];
      const list: unknown = JSON.parse(raw);
      if (!Array.isArray(list)) return [];
      return normalizeEntries(list);
    } catch {
      return [];
    }
  }

  save(entries: Entry[]): boolean {
    if (typeof window === "undefined") return false;
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(entries));
      void idbReplaceAll(IDB_STORES.entries, entries);
      return true;
    } catch (err: unknown) {
      console.warn("Failed to save entries to localStorage:", err);
      return false;
    }
  }

  exportJson(entries?: Entry[]): string {
    return exportEntriesJson(entries ?? this.load());
  }

  importJson(raw: string): Entry[] {
    return importEntriesJson(raw);
  }
}

export const defaultStorageAdapter = new LocalStorageAdapter();

export function loadEntries(): Entry[] {
  return defaultStorageAdapter.load();
}

export function saveEntries(entries: Entry[]): boolean {
  return defaultStorageAdapter.save(entries);
}
