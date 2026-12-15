import { computeOrderBill, type StockItem } from "./inventory";
import { getIstDate } from "./schema";
import type { Entry, PartyKhataSummary } from "./store";

export type CustomerMtdRow = {
  partyKey: string;
  party: string;
  billingMtd: number;
  udhaarMtd: number;
  wasooliMtd: number;
  netBaki: number;
  mtdEntries: number;
};

export type MtdAndTillDateSummary = {
  monthKey: string;
  monthLabel: string;
  salesBilledTillDate: number;
  creditTillDate: number;
  wasooliTillDate: number;
  billingMtd: number;
  udhaarMtd: number;
  wasooliMtd: number;
  customers: CustomerMtdRow[];
};

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function entryIstDate(createdAt: string): string {
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return "";
  return getIstDate(0, d);
}

function formatMonthLabel(monthKey: string): string {
  const m = Number(monthKey.slice(5, 7));
  if (!Number.isFinite(m) || m < 1 || m > 12) return monthKey;
  return MONTH_NAMES[m - 1];
}

export function formatMtdMonthLabel(date: Date = new Date()): string {
  const monthKey = getIstDate(0, date).slice(0, 7);
  return formatMonthLabel(monthKey);
}

export function computeConfirmedOrderValue(entry: Entry, stock: StockItem[]): number {
  if (entry.type !== "order") return 0;
  // Price-denominated cash orders (e.g. "50 rupaye ka tel") enter amount directly with quantity=1 and empty unit.
  const isEnteredPriceOrder =
    entry.amount !== null &&
    entry.amount > 0 &&
    entry.ledgerAction === null &&
    entry.amountOrigin !== "catalog" &&
    entry.items.length === 1 &&
    entry.items[0].quantity === 1 &&
    !entry.items[0].unit.trim();
  if (isEnteredPriceOrder) {
    return entry.amount!;
  }
  if (entry.items.length > 0) {
    const computed = computeOrderBill(entry.items, stock).total;
    if (computed > 0) return computed;
  }
  // Never fall back to udhaar/wasooli amount on orders with unpriced items if amount was a ledger balance.
  if (entry.ledgerAction === null && entry.amount !== null && entry.amount > 0) {
    return entry.amount;
  }
  return entry.amountOrigin === "catalog" && entry.amount !== null && entry.amount > 0 ? entry.amount : 0;
}

export function computeMtdAndTillDate(
  entries: Entry[],
  stock: StockItem[],
  partyBalances: PartyKhataSummary[],
  todayIst = getIstDate(0),
): MtdAndTillDateSummary {
  const monthKey = todayIst.slice(0, 7);
  const monthLabel = formatMonthLabel(monthKey);

  let salesBilledTillDate = 0;
  let creditTillDate = 0;
  let wasooliTillDate = 0;
  let billingMtd = 0;
  let udhaarMtd = 0;
  let wasooliMtd = 0;

  const balanceByKey = new Map(partyBalances.map((p) => [p.partyKey, p]));
  const mtdByCustomer = new Map<string, CustomerMtdRow>();

  const ensureCustomer = (rawParty: string): CustomerMtdRow | null => {
    const clean = rawParty.trim();
    if (!clean) return null;
    const key = clean.toLowerCase();
    const existing = mtdByCustomer.get(key);
    if (existing) return existing;
    const balRow = balanceByKey.get(key);
    const row: CustomerMtdRow = {
      partyKey: key,
      party: balRow?.party || clean,
      billingMtd: 0,
      udhaarMtd: 0,
      wasooliMtd: 0,
      netBaki: balRow?.netBalance ?? 0,
      mtdEntries: 0,
    };
    mtdByCustomer.set(key, row);
    return row;
  };

  for (const e of entries) {
    if (e.status !== "confirmed") continue;
    const istDate = entryIstDate(e.createdAt);
    const inMtd = istDate.startsWith(monthKey);

    const orderVal = computeConfirmedOrderValue(e, stock);
    const creditVal = e.ledgerAction === "credit_given" && e.amount ? e.amount : 0;
    const wasooliVal = e.ledgerAction === "payment_received" && e.amount ? e.amount : 0;

    salesBilledTillDate += orderVal;
    creditTillDate += creditVal;
    wasooliTillDate += wasooliVal;

    if (inMtd) {
      billingMtd += orderVal;
      udhaarMtd += creditVal;
      wasooliMtd += wasooliVal;

      const row = ensureCustomer(e.party || "");
      if (row) {
        row.billingMtd += orderVal;
        row.udhaarMtd += creditVal;
        row.wasooliMtd += wasooliVal;
        row.mtdEntries += 1;
      }
    }
  }

  for (const p of partyBalances) {
    ensureCustomer(p.party);
  }

  const customers = Array.from(mtdByCustomer.values()).sort((a, b) => {
    if (b.netBaki !== a.netBaki) return b.netBaki - a.netBaki;
    if (b.billingMtd !== a.billingMtd) return b.billingMtd - a.billingMtd;
    return a.party.localeCompare(b.party);
  });

  return {
    monthKey,
    monthLabel,
    salesBilledTillDate,
    creditTillDate,
    wasooliTillDate,
    billingMtd,
    udhaarMtd,
    wasooliMtd,
    customers,
  };
}
