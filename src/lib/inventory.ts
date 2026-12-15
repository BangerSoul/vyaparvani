import type { EntryItem } from "./schema";
import { IDB_STORES, idbReplaceAll } from "./local-db";

export type StockItem = {
  sku: string;
  label: string;
  quantity: number;
  unit: string;
  lowThreshold: number;
  unitPrice: number;
};

export type BillLine = {
  product: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  lineTotal: number;
};

export type OrderBill = {
  lines: BillLine[];
  total: number;
  pricedCount: number;
  unpricedCount: number;
};

export const STOCK_KEY = "vyaparvani.stock.v1";

export const DEFAULT_STOCK: StockItem[] = [
  { sku: "chawal", label: "chawal (rice)", quantity: 25, unit: "kg", lowThreshold: 8, unitPrice: 58 },
  { sku: "atta", label: "atta (flour)", quantity: 20, unit: "kg", lowThreshold: 6, unitPrice: 44 },
  { sku: "chini", label: "chini (sugar)", quantity: 15, unit: "kg", lowThreshold: 5, unitPrice: 46 },
  { sku: "dal", label: "dal", quantity: 12, unit: "kg", lowThreshold: 4, unitPrice: 140 },
  { sku: "tel", label: "tel (oil)", quantity: 10, unit: "litre", lowThreshold: 3, unitPrice: 165 },
  { sku: "surf", label: "surf", quantity: 4, unit: "packet", lowThreshold: 3, unitPrice: 22 },
  { sku: "sabun", label: "sabun (soap)", quantity: 12, unit: "packet", lowThreshold: 4, unitPrice: 35 },
  { sku: "namak", label: "namak (salt)", quantity: 10, unit: "kg", lowThreshold: 3, unitPrice: 28 },
];

const DEFAULT_PRICE_BY_SKU: Record<string, number> = {
  ...Object.fromEntries(DEFAULT_STOCK.map((s) => [s.sku, s.unitPrice])),
  "basmati chawal": 110,
  "amul butter": 56,
  butter: 56,
  "britannia biscuit": 20,
  britannia: 20,
  biscuit: 20,
  dudh: 64,
  ghee: 620,
  chai: 120,
  maggi: 15,
  agarbatti: 30,
  dove: 55,
  "parle g": 10,
  bread: 45,
};

const KNOWN_DEFAULT_SKUS = new Set(DEFAULT_STOCK.map((s) => s.sku));

const SKU_ALIASES: Record<string, string> = {
  rice: "chawal",
  akki: "chawal",
  arisi: "chawal",
  biyyam: "chawal",
  tandul: "chawal",
  flour: "atta",
  godhi: "atta",
  sugar: "chini",
  sakkare: "chini",
  sakkarai: "chini",
  panchadara: "chini",
  sakhar: "chini",
  bele: "dal",
  paruppu: "dal",
  pappu: "dal",
  oil: "tel",
  enne: "tel",
  ennai: "tel",
  noone: "tel",
  soap: "sabun",
  salt: "namak",
  uppu: "namak",
  milk: "dudh",
  haalu: "dudh",
  paal: "dudh",
  paalu: "dudh",
  tuppa: "ghee",
  biscuits: "biscuit",
};

function cleanSkuWords(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function isDefaultStockSku(sku: string): boolean {
  return KNOWN_DEFAULT_SKUS.has(sku.trim().toLowerCase());
}

export function normalizeSkuKey(product: string, stock?: readonly StockItem[]): string {
  const cleaned = cleanSkuWords(product);
  if (cleaned.length === 0) return "";
  const cleanedJoined = cleaned.join(" ");

  // 1. Match catalog SKU or label first so multi-word custom SKUs (e.g. "Tata Salt") never
  // collide on cleaned[0] or single-word default aliases ("salt" -> "namak").
  if (stock && stock.length > 0) {
    const rawLower = product.trim().toLowerCase();
    for (const s of stock) {
      const skuLower = s.sku.trim().toLowerCase();
      const labelLower = s.label.trim().toLowerCase();
      const labelCleaned = cleanSkuWords(s.label).join(" ");
      if (
        skuLower === rawLower ||
        skuLower === cleanedJoined ||
        labelLower === rawLower ||
        (labelCleaned && labelCleaned === cleanedJoined)
      ) {
        return s.sku;
      }
    }
    // Check contiguous multi-word spans (longest first) against catalog SKUs/labels
    for (let len = Math.min(4, cleaned.length); len >= 2; len--) {
      for (let start = 0; start <= cleaned.length - len; start++) {
        const phrase = cleaned.slice(start, start + len).join(" ");
        for (const s of stock) {
          const skuLower = s.sku.trim().toLowerCase();
          const labelCleaned = cleanSkuWords(s.label).join(" ");
          if (skuLower === phrase || (labelCleaned && labelCleaned === phrase)) {
            return s.sku;
          }
        }
      }
    }
  }

  // 2. Match known default SKUs & pan-India regional aliases
  for (let i = 0; i < cleaned.length - 1; i++) {
    const pair = `${cleaned[i]} ${cleaned[i + 1]}`;
    if (KNOWN_DEFAULT_SKUS.has(pair)) return pair;
    if (SKU_ALIASES[pair]) return SKU_ALIASES[pair];
  }
  for (const tok of cleaned) {
    if (KNOWN_DEFAULT_SKUS.has(tok)) return tok;
    if (SKU_ALIASES[tok]) return SKU_ALIASES[tok];
  }

  // 3. Preserve multi-word custom SKU identity instead of collapsing to cleaned[0]
  return cleanedJoined;
}

export function findCatalogStockItem(query: string, stock: readonly StockItem[]): StockItem | undefined {
  const rawTrim = query.trim();
  if (!rawTrim) return undefined;
  const skuKey = normalizeSkuKey(rawTrim, stock);
  const lower = rawTrim.toLowerCase();
  return (
    stock.find(
      (s) =>
        s.sku === skuKey ||
        s.sku.toLowerCase() === lower ||
        s.label.toLowerCase() === lower,
    ) ??
    stock.find(
      (s) =>
        s.label.toLowerCase().includes(lower) ||
        s.sku.toLowerCase().includes(lower),
    )
  );
}

export function loadStock(): StockItem[] {
  if (typeof window === "undefined") return DEFAULT_STOCK.map((s) => ({ ...s }));
  try {
    const raw = localStorage.getItem(STOCK_KEY);
    if (!raw) return DEFAULT_STOCK.map((s) => ({ ...s }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return DEFAULT_STOCK.map((s) => ({ ...s }));
    }
    return parsed
      .filter((item) => item && typeof item.sku === "string")
      .map((item) => {
        const sku = String(item.sku);
        const unitPrice = Number.isFinite(Number(item.unitPrice))
          ? Math.max(0, Number(item.unitPrice))
          : (DEFAULT_PRICE_BY_SKU[sku] ?? 0);
        return {
          sku,
          label: typeof item.label === "string" && item.label ? item.label : sku,
          quantity: Number.isFinite(Number(item.quantity)) ? Math.max(0, Number(item.quantity)) : 0,
          unit: typeof item.unit === "string" ? item.unit : "",
          lowThreshold: Number.isFinite(Number(item.lowThreshold))
            ? Math.max(0, Number(item.lowThreshold))
            : 3,
          unitPrice,
        };
      });
  } catch {
    return DEFAULT_STOCK.map((s) => ({ ...s }));
  }
}

export function saveStock(items: StockItem[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STOCK_KEY, JSON.stringify(items));
    void idbReplaceAll(IDB_STORES.inventory, items);
  } catch {
    // best-effort local persistence
  }
}

export function getLowStockItems(stock: StockItem[]): StockItem[] {
  return stock.filter((s) => s.quantity <= s.lowThreshold);
}

export type StockDeduction = {
  sku: string;
  quantity: number;
};

export function applyOrderStockDeduction(
  stock: StockItem[],
  items: EntryItem[],
): {
  nextStock: StockItem[];
  deducted: Array<{ sku: string; label: string; quantity: number; remaining: number; unit: string }>;
  actualDeductions: StockDeduction[];
  lowStock: StockItem[];
} {
  const nextStock = stock.map((s) => ({ ...s }));
  const deducted: Array<{
    sku: string;
    label: string;
    quantity: number;
    remaining: number;
    unit: string;
  }> = [];
  const actualBySku = new Map<string, number>();

  for (const it of items) {
    if (!Number.isFinite(it.quantity) || it.quantity <= 0) continue;
    const skuKey = normalizeSkuKey(it.product, nextStock);
    if (!skuKey) continue;
    const match = nextStock.find((s) => s.sku === skuKey);
    if (!match) continue;
    const prevQty = match.quantity;
    const nextQty = Math.max(0, Number((prevQty - it.quantity).toFixed(3)));
    const actual = Math.max(0, Number((prevQty - nextQty).toFixed(3)));
    match.quantity = nextQty;
    if (actual > 0) {
      actualBySku.set(match.sku, Number(((actualBySku.get(match.sku) ?? 0) + actual).toFixed(3)));
    }
    deducted.push({
      sku: match.sku,
      label: match.label,
      quantity: it.quantity,
      remaining: match.quantity,
      unit: match.unit || it.unit,
    });
  }

  const actualDeductions = Array.from(actualBySku.entries()).map(([sku, quantity]) => ({
    sku,
    quantity,
  }));

  return {
    nextStock,
    deducted,
    actualDeductions,
    lowStock: getLowStockItems(nextStock),
  };
}

export function applyOrderStockRollback(
  stock: StockItem[],
  items: EntryItem[],
  recordedDeductions?: StockDeduction[],
): {
  nextStock: StockItem[];
  restored: StockDeduction[];
} {
  const nextStock = stock.map((s) => ({ ...s }));
  const restoredBySku = new Map<string, number>();

  if (recordedDeductions && recordedDeductions.length > 0) {
    for (const d of recordedDeductions) {
      if (!Number.isFinite(d.quantity) || d.quantity <= 0) continue;
      const match = nextStock.find((s) => s.sku === d.sku);
      if (!match) continue;
      match.quantity = Number((match.quantity + d.quantity).toFixed(3));
      restoredBySku.set(match.sku, Number(((restoredBySku.get(match.sku) ?? 0) + d.quantity).toFixed(3)));
    }
  } else {
    for (const it of items) {
      if (!Number.isFinite(it.quantity) || it.quantity <= 0) continue;
      const skuKey = normalizeSkuKey(it.product, nextStock);
      if (!skuKey) continue;
      const match = nextStock.find((s) => s.sku === skuKey);
      if (!match) continue;
      match.quantity = Number((match.quantity + it.quantity).toFixed(3));
      restoredBySku.set(match.sku, Number(((restoredBySku.get(match.sku) ?? 0) + it.quantity).toFixed(3)));
    }
  }

  return {
    nextStock,
    restored: Array.from(restoredBySku.entries()).map(([sku, quantity]) => ({ sku, quantity })),
  };
}

export function snapshotOrderItems(items: EntryItem[], stock: StockItem[]): EntryItem[] {
  return items.map((it) => {
    const existing =
      typeof it.unitPrice === "number" && Number.isFinite(it.unitPrice) && it.unitPrice > 0
        ? it.unitPrice
        : undefined;
    const resolved = existing ?? resolveUnitPrice(it.product, stock);
    return resolved > 0
      ? { product: it.product, quantity: it.quantity, unit: it.unit, unitPrice: resolved }
      : { product: it.product, quantity: it.quantity, unit: it.unit };
  });
}

export type StockOperation = {
  mode: "add" | "set";
  cleanUtterance: string;
};

const STOCK_DIGIT_MAP: Record<string, string> = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
  "೦": "0", "೧": "1", "೨": "2", "೩": "3", "೪": "4",
  "೫": "5", "೬": "6", "೭": "7", "೮": "8", "೯": "9",
  "౦": "0", "౧": "1", "౨": "2", "౩": "3", "౪": "4",
  "౫": "5", "౬": "6", "౭": "7", "౮": "8", "౯": "9",
};

export function normalizeStockPhrase(raw: string): string {
  let s = raw
    .replace(/[०-९೦-೯౦-౯]/g, (d) => STOCK_DIGIT_MAP[d] ?? d)
    .replace(/[।॥]/g, " ")
    .replace(/स्टॉक/g, " stock ")
    .replace(/स्टोर\s*के/g, " store k ")
    .replace(/स्టాక్|స్టాకు|నిల్వ/g, " stock ")
    .replace(/ಸ್ಟಾಕ್/g, " stock ")
    .replace(/कर\s*दो|करदो/g, " kar do ")
    .replace(/करो/g, " karo ")
    .replace(/रख\s*दो/g, " rakh do ")
    .replace(/बढ़ाओ|बढ़ाओ/g, " badhao ")
    .replace(/डाल\s*दो|डालो/g, " daal do ")
    .replace(/में/g, " mein ")
    .replace(/से/g, " se ")
    .replace(/का/g, " ka ")
    .replace(/की/g, " ki ")
    .replace(/के/g, " ke ")
    .replace(/చేయి|చేయండి/g, " cheyi ")
    .replace(/మాಡಿ/g, " madi ")
    .replace(/ಮಾಡಿ/g, " madi ")
    .replace(/ಸೇರಿಸಿ/g, " serisi ")
    .replace(/ಕಡಿಮೆ/g, " kam ")
    .replace(/తీసేయి|తగ్గించు/g, " kam ")
    .replace(/కిలో|किलो/g, " kg ")
    .replace(/\s+/g, " ")
    .trim();

  // Repair Whisper phonetic "store k" / "stork" -> "stock" ONLY when phrased as
  // "<item> ka store k <qty> ... kar do/set" without any customer delivery cues.
  const hasCustomerDeliveryCues =
    /\b(?:bhej|bhejo|bhejna|भेज|भेजो|deliver|dispatch|kalisi|anuppunga|pampandi|pathva|ko|liye|ge|ku|la)\b/i.test(
      s,
    );
  if (!hasCustomerDeliveryCues && /\b(?:store\s*k|stork)\b/i.test(s)) {
    const looksLikeStockSet =
      /\b(?:ka|ki|ke)\s+(?:store\s*k|stork)\b/i.test(s) &&
      /\d/.test(s) &&
      /\b(?:kar\s*do|kardo|karo|set|rakh\s*do|rakho|update)\b/i.test(s);
    if (looksLikeStockSet) {
      s = s.replace(/\b(?:store\s*k|stork)\b/gi, "stock");
    }
  }
  return s.replace(/\s+/g, " ").trim();
}

export function stripStockBoilerplate(utterance: string, mode: "add" | "set" = "add"): string {
  let s = normalizeStockPhrase(utterance);
  if (mode === "set") {
    // Strip "<prevQty> [unit] se" before "<newQty>" in updates like "25 kg se 200 kg kar do"
    s = s.replace(
      /\b\d+(?:\.\d+)?\s*(?:kgs?|kilos?|packets?|pkt|litres?|ltr|l|unit)?\s+se\s+(?=\d)/gi,
      " ",
    );
  }
  return s
    .replace(/\b(?:restock|inventory\s*me(?:in)?|stock\s*me(?:in)?|stock\s*lo|stock\s*ge)\b/gi, " ")
    .replace(/\b(?:stock|inventory)\b/gi, " ")
    .replace(
      /\b(?:add\s+karo|add\s+kar\s+do|add|daal\s*do|daalo|dalo|bhar\s*do|bharo|badhao|plus\s*karo|plus\s*cheyi|jodo|serisi|haaki|set\s*karo|set\s*kar\s*do|set|rakh\s*do|rakho|update\s*karo|update|kar\s*do|kardo|karo|cheyi|madi)\b/gi,
      " ",
    )
    .replace(/\b(?:ka|ki|ke|ko)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseStockOperation(utterance: string): StockOperation | null {
  const s = normalizeStockPhrase(utterance);
  if (!s) return null;

  // Queries about remaining stock go to Voice Q&A rather than mutating stock.
  if (
    /[?]$/.test(s) ||
    /\b(?:kitna|kitni|kitne|eshtu|evvalavu|entha|kitti|batao|bataiye|bacha|bache|remaining|check|status)\b/i.test(
      s,
    )
  ) {
    return null;
  }

  // Reject customer orders / dispatches addressed to a party.
  if (/\b(?:stock|inventory)\s*me(?:in)?\s+se\b/i.test(s)) return null;
  if (
    /\b(?:bhej|bhejo|bhejna|deliver|dispatch|kalisi|anuppunga|pampandi|pathva|udhaar|udhar|credit|wasooli|khata)\b/i.test(
      s,
    )
  ) {
    return null;
  }
  if (/\bstock\s+(?:store|kirana|shop|traders|trader|mart|bhandar|agency)\b/i.test(s)) return null;
  if (/\b(?:store|kirana|shop|traders|trader|mart|bhandar|agency)\s+(?:ko|ke\s+liye|ki|ku|ge|la)\b/i.test(s)) {
    return null;
  }

  const hasAddVerb = /\b(?:restock|add|daal\s*do|daal|daalo|dalo|bhar\s*do|bhar|bharo|badhao|plus|jodo|serisi|haaki|kalupu)\b/i.test(
    s,
  );
  const hasSetVerb = /\b(?:kar\s*do|kardo|set|rakh\s*do|rakho|update|karo|cheyi|madi)\b/i.test(s);
  const hasStockLocation = /\b(?:stock|inventory)\s*(?:mein|me|lo|ge)\b/i.test(s);

  if (/\brestock\b/i.test(s) || (/\b(?:stock|inventory)\b/i.test(s) && hasAddVerb)) {
    return { mode: "add", cleanUtterance: stripStockBoilerplate(s, "add") };
  }
  if (hasStockLocation && !/\b(?:kar\s*do|kardo|set|rakh\s*do|rakho|update)\b/i.test(s)) {
    return { mode: "add", cleanUtterance: stripStockBoilerplate(s, "add") };
  }
  if (/\b(?:stock|inventory)\b/i.test(s) && hasSetVerb && /\d/.test(s)) {
    return { mode: "set", cleanUtterance: stripStockBoilerplate(s, "set") };
  }
  return null;
}

export function parseRestockIntent(utterance: string): boolean {
  return parseStockOperation(utterance) !== null;
}

export function stripRestockBoilerplate(utterance: string): string {
  const op = parseStockOperation(utterance);
  return op ? op.cleanUtterance : stripStockBoilerplate(utterance, "add");
}

export function applyRestock(
  stock: StockItem[],
  items: EntryItem[],
  mode: "add" | "set" = "add",
): {
  nextStock: StockItem[];
  updated: Array<{
    sku: string;
    label: string;
    added: number;
    prevQuantity: number;
    quantity: number;
    unit: string;
    mode: "add" | "set";
  }>;
} {
  const nextStock = stock.map((s) => ({ ...s }));
  const updated: Array<{
    sku: string;
    label: string;
    added: number;
    prevQuantity: number;
    quantity: number;
    unit: string;
    mode: "add" | "set";
  }> = [];

  for (const it of items) {
    if (!Number.isFinite(it.quantity) || (mode === "add" ? it.quantity <= 0 : it.quantity < 0)) {
      continue;
    }
    const skuKey = normalizeSkuKey(it.product, nextStock);
    if (!skuKey) continue;
    const existing = nextStock.find((s) => s.sku === skuKey);
    if (existing) {
      const prevQuantity = existing.quantity;
      existing.quantity =
        mode === "set"
          ? Number(it.quantity.toFixed(3))
          : Number((existing.quantity + it.quantity).toFixed(3));
      updated.push({
        sku: existing.sku,
        label: existing.label,
        added: it.quantity,
        prevQuantity,
        quantity: existing.quantity,
        unit: existing.unit || it.unit,
        mode,
      });
    } else {
      const created: StockItem = {
        sku: skuKey,
        label: it.product.trim() || skuKey,
        quantity: Number(it.quantity.toFixed(3)),
        unit: it.unit.trim() || "unit",
        lowThreshold: Math.max(2, Math.round(it.quantity * 0.25)),
        unitPrice: DEFAULT_PRICE_BY_SKU[skuKey] ?? 0,
      };
      nextStock.push(created);
      updated.push({
        sku: created.sku,
        label: created.label,
        added: it.quantity,
        prevQuantity: 0,
        quantity: created.quantity,
        unit: created.unit,
        mode,
      });
    }
  }

  return { nextStock, updated };
}

type StockLookup = {
  bySkuLower: Map<string, number>;
  byLabelLower: Map<string, number>;
  byNormalizedKey: Map<string, number>;
};

const STOCK_LOOKUP_CACHE = new WeakMap<StockItem[], StockLookup>();

function getStockLookup(stock: StockItem[]): StockLookup {
  const cached = STOCK_LOOKUP_CACHE.get(stock);
  if (cached) return cached;

  const bySkuLower = new Map<string, number>();
  const byLabelLower = new Map<string, number>();
  const byNormalizedKey = new Map<string, number>();

  for (const s of stock) {
    if (!Number.isFinite(s.unitPrice) || s.unitPrice <= 0) continue;
    const skuLower = s.sku.toLowerCase();
    const labelLower = s.label.trim().toLowerCase();
    if (!bySkuLower.has(skuLower)) bySkuLower.set(skuLower, s.unitPrice);
    if (labelLower && !byLabelLower.has(labelLower)) byLabelLower.set(labelLower, s.unitPrice);
    if (!byNormalizedKey.has(s.sku)) byNormalizedKey.set(s.sku, s.unitPrice);
  }

  const built = { bySkuLower, byLabelLower, byNormalizedKey };
  STOCK_LOOKUP_CACHE.set(stock, built);
  return built;
}

export function resolveUnitPrice(product: string, stock: StockItem[]): number {
  const rawLower = product.trim().toLowerCase();
  const lookup = getStockLookup(stock);
  const exactLabel = lookup.byLabelLower.get(rawLower);
  if (exactLabel !== undefined) return exactLabel;

  const cleaned = product
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const directCleaned = lookup.bySkuLower.get(cleaned);
  if (directCleaned !== undefined) return directCleaned;

  const skuKey = normalizeSkuKey(product, stock);
  const bySkuKey = lookup.byNormalizedKey.get(skuKey);
  if (bySkuKey !== undefined) return bySkuKey;

  return DEFAULT_PRICE_BY_SKU[cleaned] ?? DEFAULT_PRICE_BY_SKU[skuKey] ?? 0;
}

export function computeOrderBill(items: EntryItem[], stock: StockItem[]): OrderBill {
  let total = 0;
  let pricedCount = 0;
  let unpricedCount = 0;
  const lines: BillLine[] = items.map((it) => {
    const snapPrice =
      typeof it.unitPrice === "number" && Number.isFinite(it.unitPrice) && it.unitPrice > 0
        ? it.unitPrice
        : undefined;
    const unitPrice = snapPrice ?? resolveUnitPrice(it.product, stock);
    const qty = Number.isFinite(it.quantity) && it.quantity > 0 ? it.quantity : 0;
    const lineTotal = unitPrice > 0 && qty > 0 ? Math.round(qty * unitPrice) : 0;
    if (lineTotal > 0) {
      pricedCount += 1;
      total += lineTotal;
    } else if (qty > 0) {
      unpricedCount += 1;
    }
    return {
      product: it.product,
      quantity: it.quantity,
      unit: it.unit,
      unitPrice,
      lineTotal,
    };
  });
  return { lines, total, pricedCount, unpricedCount };
}

export function updateSkuPrice(stock: StockItem[], sku: string, unitPrice: number): StockItem[] {
  const cleanPrice = Number.isFinite(unitPrice) && unitPrice >= 0 ? Math.round(unitPrice) : 0;
  return stock.map((s) => (s.sku === sku ? { ...s, unitPrice: cleanPrice } : s));
}

export function adjustSkuQuantity(stock: StockItem[], sku: string, delta: number): StockItem[] {
  if (!Number.isFinite(delta) || delta === 0) return stock;
  const targetKey = normalizeSkuKey(sku, stock);
  return stock.map((s) =>
    s.sku === sku || s.sku === targetKey
      ? { ...s, quantity: Math.max(0, Number((s.quantity + delta).toFixed(3))) }
      : s,
  );
}

export function decrementSkuQuantity(stock: StockItem[], sku: string, amount = 1): StockItem[] {
  const step = Number.isFinite(amount) && amount > 0 ? amount : 1;
  return adjustSkuQuantity(stock, sku, -step);
}

export function updateSkuLowThreshold(
  stock: StockItem[],
  sku: string,
  lowThreshold: number,
): StockItem[] {
  const cleanThreshold =
    Number.isFinite(lowThreshold) && lowThreshold >= 0 ? Math.round(lowThreshold) : 0;
  const targetKey = normalizeSkuKey(sku, stock);
  return stock.map((s) =>
    s.sku === sku || s.sku === targetKey ? { ...s, lowThreshold: cleanThreshold } : s,
  );
}

export function removeSkuItem(stock: StockItem[], sku: string): { nextStock: StockItem[]; removed: StockItem | null } {
  const targetKey = normalizeSkuKey(sku, stock);
  const idx = stock.findIndex(
    (s) => s.sku.toLowerCase() === sku.trim().toLowerCase() || s.sku === targetKey,
  );
  if (idx < 0) return { nextStock: stock, removed: null };
  return {
    nextStock: [...stock.slice(0, idx), ...stock.slice(idx + 1)],
    removed: stock[idx],
  };
}

export function removeCustomSku(
  stock: StockItem[],
  sku: string,
): { nextStock: StockItem[]; removed: StockItem | null } {
  const targetKey = normalizeSkuKey(sku, stock);
  const idx = stock.findIndex(
    (s) => s.sku.toLowerCase() === sku.trim().toLowerCase() || s.sku === targetKey,
  );
  if (idx < 0 || isDefaultStockSku(stock[idx].sku)) {
    return { nextStock: stock, removed: null };
  }
  return {
    nextStock: [...stock.slice(0, idx), ...stock.slice(idx + 1)],
    removed: stock[idx],
  };
}

export function addCustomSku(
  stock: StockItem[],
  input: {
    label: string;
    quantity: number;
    unit: string;
    unitPrice: number;
    lowThreshold?: number;
  },
): StockItem[] {
  const rawLabel = input.label.trim();
  if (!rawLabel) return stock;
  const sku = rawLabel.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() || rawLabel.toLowerCase();
  const qty = Number.isFinite(input.quantity) && input.quantity >= 0 ? Number(input.quantity) : 0;
  const price = Number.isFinite(input.unitPrice) && input.unitPrice >= 0 ? Math.round(input.unitPrice) : 0;
  const unit = input.unit.trim() || "unit";
  const threshold =
    input.lowThreshold !== undefined && Number.isFinite(input.lowThreshold)
      ? Math.max(1, Math.round(input.lowThreshold))
      : Math.max(2, Math.round(qty * 0.25));

  const idx = stock.findIndex((s) => s.sku === sku || s.label.toLowerCase() === rawLabel.toLowerCase());
  if (idx >= 0) {
    return stock.map((s, i) =>
      i === idx
        ? {
            ...s,
            quantity: Number((s.quantity + qty).toFixed(3)),
            unitPrice: price > 0 ? price : s.unitPrice,
            unit: unit || s.unit,
          }
        : s,
    );
  }
  return [
    ...stock,
    {
      sku,
      label: rawLabel,
      quantity: qty,
      unit,
      lowThreshold: threshold,
      unitPrice: price,
    },
  ];
}

export function buildReorderWhatsAppUrl(lowStock: StockItem[]): string {
  const list = lowStock
    .map((s) => `${s.sku} (${s.quantity} ${s.unit} bacha)`.trim())
    .join(", ");
  const msg = lowStock.length
    ? `Namaste distributor ji, kirana stock reorder bhejna hai: ${list}. Kripya rate aur delivery time bataiye. — VyaparVani`
    : "Namaste distributor ji, kirana stock status check kar rahe hain. — VyaparVani";
  return `https://wa.me/?text=${encodeURIComponent(msg)}`;
}
