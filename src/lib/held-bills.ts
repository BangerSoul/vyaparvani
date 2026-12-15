import { computeOrderBill, DEFAULT_STOCK, type StockItem } from "./inventory";
import { syncHeldBillsToLocalDb } from "./local-db";
import type { EntryItem } from "./schema";

export const HELD_BILLS_KEY = "vv.heldBills.v1";
export const MAX_HELD_BILLS = 5;

export type HeldBillSession = {
  id: string;
  label: string;
  party: string;
  items: EntryItem[];
  draftText: string;
  entryId?: string;
  amount: number | null;
  billToKhata?: boolean;
  totalEstimate: number;
  updatedAt: string;
};

function newHeldId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `hb-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `hb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function computeHeldBillEstimate(
  items: EntryItem[],
  amount: number | null,
  stock: readonly StockItem[] = DEFAULT_STOCK,
): number {
  if (items.length > 0) {
    const computed = computeOrderBill(items, [...stock]).total;
    if (computed > 0) return computed;
  }
  return typeof amount === "number" && Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
}

function normalizeHeldBill(raw: unknown): HeldBillSession | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : newHeldId();
  const party = typeof r.party === "string" ? r.party.trim().slice(0, 120) : "";
  const draftText = typeof r.draftText === "string" ? r.draftText.slice(0, 500) : "";
  const items: EntryItem[] = Array.isArray(r.items)
    ? r.items
        .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
        .map((it) => ({
          product: typeof it.product === "string" ? it.product.trim() : "",
          quantity:
            typeof it.quantity === "number" && Number.isFinite(it.quantity) && it.quantity >= 0
              ? it.quantity
              : 0,
          unit: typeof it.unit === "string" ? it.unit : "",
          ...(typeof it.unitPrice === "number" && Number.isFinite(it.unitPrice) && it.unitPrice >= 0
            ? { unitPrice: it.unitPrice }
            : {}),
        }))
        .filter((it) => it.product.length > 0)
    : [];
  const amount =
    typeof r.amount === "number" && Number.isFinite(r.amount) && r.amount >= 0 ? r.amount : null;
  const totalEstimate =
    typeof r.totalEstimate === "number" && Number.isFinite(r.totalEstimate) && r.totalEstimate >= 0
      ? Math.round(r.totalEstimate)
      : computeHeldBillEstimate(items, amount);
  const label =
    typeof r.label === "string" && r.label.trim()
      ? r.label.trim().slice(0, 60)
      : party || (draftText ? draftText.slice(0, 24) : "Walk-in Bill");
  const updatedAt =
    typeof r.updatedAt === "string" && r.updatedAt.trim()
      ? r.updatedAt
      : new Date().toISOString();

  return {
    id,
    label,
    party,
    items,
    draftText,
    ...(typeof r.entryId === "string" && r.entryId.trim() ? { entryId: r.entryId.trim() } : {}),
    amount,
    ...(typeof r.billToKhata === "boolean" ? { billToKhata: r.billToKhata } : {}),
    totalEstimate,
    updatedAt,
  };
}

export function normalizeHeldBillsList(raw: unknown): HeldBillSession[] {
  if (!Array.isArray(raw)) return [];
  const out: HeldBillSession[] = [];
  for (const item of raw) {
    const normalized = normalizeHeldBill(item);
    if (normalized) out.push(normalized);
    if (out.length >= MAX_HELD_BILLS) break;
  }
  return out;
}

export function loadHeldBills(): HeldBillSession[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(HELD_BILLS_KEY);
    if (!raw) return [];
    return normalizeHeldBillsList(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveHeldBills(bills: HeldBillSession[]): boolean {
  const capped = bills.slice(0, MAX_HELD_BILLS);
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(HELD_BILLS_KEY, JSON.stringify(capped));
    void syncHeldBillsToLocalDb(capped);
    return true;
  } catch {
    return false;
  }
}

export function createHeldBillSession(
  input: {
    id?: string;
    label?: string;
    party?: string;
    items?: EntryItem[];
    draftText?: string;
    entryId?: string;
    amount?: number | null;
    billToKhata?: boolean;
  },
  stock: readonly StockItem[] = DEFAULT_STOCK,
): HeldBillSession {
  const party = (input.party ?? "").trim();
  const items = Array.isArray(input.items) ? input.items.map((it) => ({ ...it })) : [];
  const draftText = (input.draftText ?? "").trim();
  const amount =
    typeof input.amount === "number" && Number.isFinite(input.amount) && input.amount >= 0
      ? input.amount
      : null;
  const totalEstimate = computeHeldBillEstimate(items, amount, stock);
  const label =
    (input.label ?? "").trim() ||
    party ||
    (draftText ? draftText.slice(0, 24) : "Walk-in Bill");
  return {
    id: input.id?.trim() || newHeldId(),
    label,
    party,
    items,
    draftText,
    ...(input.entryId ? { entryId: input.entryId } : {}),
    amount,
    ...(input.billToKhata !== undefined ? { billToKhata: input.billToKhata } : {}),
    totalEstimate,
    updatedAt: new Date().toISOString(),
  };
}

export function holdBillSession(
  bills: HeldBillSession[],
  session: HeldBillSession,
  opts?: { replaceOldest?: boolean },
): {
  bills: HeldBillSession[];
  held: HeldBillSession;
  evicted?: HeldBillSession;
  ok: boolean;
  error?: string;
} {
  const existingIdx = bills.findIndex(
    (b) =>
      b.id === session.id ||
      (session.entryId && b.entryId && b.entryId === session.entryId),
  );
  if (existingIdx >= 0) {
    const updated: HeldBillSession = {
      ...session,
      id: bills[existingIdx].id,
      updatedAt: new Date().toISOString(),
    };
    const next = [updated, ...bills.filter((_, idx) => idx !== existingIdx)].slice(0, MAX_HELD_BILLS);
    return { bills: next, held: updated, ok: true };
  }

  if (bills.length >= MAX_HELD_BILLS) {
    if (!opts?.replaceOldest) {
      return {
        bills,
        held: session,
        ok: false,
        error: `Maximum ${MAX_HELD_BILLS} held bills reached — close or resume one first.`,
      };
    }
    const sorted = [...bills].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const evicted = sorted[sorted.length - 1];
    const kept = sorted.slice(0, MAX_HELD_BILLS - 1);
    return { bills: [session, ...kept], held: session, evicted, ok: true };
  }

  return { bills: [session, ...bills], held: session, ok: true };
}

export function resumeHeldBill(
  bills: HeldBillSession[],
  id: string,
): { resumed: HeldBillSession | null; remaining: HeldBillSession[] } {
  const idx = bills.findIndex((b) => b.id === id);
  if (idx < 0) return { resumed: null, remaining: bills };
  return {
    resumed: bills[idx],
    remaining: [...bills.slice(0, idx), ...bills.slice(idx + 1)],
  };
}

export function removeHeldBill(bills: HeldBillSession[], id: string): HeldBillSession[] {
  return bills.filter((b) => b.id !== id);
}

export function formatHeldBillPillLabel(bill: HeldBillSession): string {
  const name = bill.party.trim() || bill.label.trim() || "Walk-in";
  if (bill.totalEstimate > 0) {
    return `${name} • ₹${bill.totalEstimate.toLocaleString("en-IN")}`;
  }
  if (bill.items.length > 0) {
    return `${name} • ${bill.items.length} item${bill.items.length === 1 ? "" : "s"}`;
  }
  return name;
}
