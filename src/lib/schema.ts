import { z } from "zod";

const nullableString = (fallback = "") =>
  z.preprocess((v) => (v === null || v === undefined ? fallback : v), z.string().default(fallback));

export const entryItemSchema = z.object({
  product: z.string().min(1),
  quantity: z.number().nonnegative(),
  unit: nullableString(""),
});

export const ledgerActionSchema = z
  .enum(["credit_given", "payment_received"])
  .nullable()
  .default(null);

export type LedgerAction = z.infer<typeof ledgerActionSchema>;

export const queryKindSchema = z
  .enum(["party_balance", "stock_level", "daily_summary", "general"])
  .nullable()
  .default(null);

export type QueryKind = z.infer<typeof queryKindSchema>;

export const parsedEntrySchema = z.object({
  intent: z.preprocess((v) => (v === null || v === undefined ? "entry" : v), z.enum(["entry", "query"]).default("entry")),
  queryKind: queryKindSchema.catch(null),
  language: nullableString("hinglish"),
  billToKhata: z.preprocess((v) => (v === null || v === undefined ? false : Boolean(v)), z.boolean().default(false)),
  type: z.preprocess(
    (v) => (v === "order" || v === "ledger" ? v : "order"),
    z.enum(["order", "ledger"]).default("order"),
  ),
  ledgerAction: ledgerActionSchema,
  items: z.preprocess((v) => (Array.isArray(v) ? v : []), z.array(entryItemSchema).default([])),
  party: nullableString(""),
  dueDate: nullableString(""),
  amount: z.number().nullable().default(null),
  confidence: z.preprocess(
    (v) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5),
    z.number().min(0).max(1).default(0.5),
  ),
  missing: z.preprocess((v) => (Array.isArray(v) ? v.map(String) : []), z.array(z.string()).default([])),
  clarification: nullableString(""),
  balanceFrom: z.number().nonnegative().nullable().optional(),
  balanceTarget: z.number().nonnegative().nullable().optional(),
});

export type ParsedEntry = z.infer<typeof parsedEntrySchema>;
export type EntryItem = z.infer<typeof entryItemSchema> & { unitPrice?: number };

// One utterance usually yields one entry, but can carry two instructions
// ("...ke liye 5 peti oil add karo, aur Suresh ka 500 udhaar likho").
export const parsedResponseSchema = z.object({
  entries: z.array(parsedEntrySchema).min(1).max(3),
});

const BOGUS_MODEL_PRODUCTS = new Set([
  "unknown", "unclear", "n/a", "na", "none", "item", "product", "bhe", "bhez", "bhezda",
]);
const ALLOWED_TWO_CHAR_PRODUCTS = new Set(["dal", "tel", "oil", "tea", "jam", "gur"]);

function isValidModelProduct(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const p = raw.trim().toLowerCase();
  if (!p || !/[a-z\u0900-\u0cff]/i.test(p)) return false;
  if (/^\d+(\.\d+)?$/.test(p) || BOGUS_MODEL_PRODUCTS.has(p)) return false;
  if (p.length <= 2 && !ALLOWED_TWO_CHAR_PRODUCTS.has(p)) return false;
  return true;
}

/**
 * Strips empty, numeric, or placeholder item names emitted by LLMs on noisy
 * transcripts BEFORE Zod `min(1)` runs, forcing clarification instead of a 502 error.
 */
export function coerceParsedResponse(raw: unknown): { entries: ParsedEntry[] } {
  const obj = raw && typeof raw === "object" ? (raw as { entries?: unknown }) : {};
  const rawEntries = Array.isArray(obj.entries) ? obj.entries : [];

  const precleanedEntries = rawEntries.map((entry) => {
    if (!entry || typeof entry !== "object") return entry;
    const rec = entry as Record<string, unknown>;
    if (!Array.isArray(rec.items)) return rec;

    if (rec.intent === "query") {
      const cleanedQueryItems = rec.items.filter((item) =>
        Boolean(item && typeof item === "object" && isValidModelProduct((item as { product?: unknown }).product)),
      );
      return cleanedQueryItems.length === rec.items.length ? rec : { ...rec, items: cleanedQueryItems };
    }

    let dropped = false;
    const cleanedItems = rec.items.filter((item) => {
      const ok = Boolean(item && typeof item === "object" && isValidModelProduct((item as { product?: unknown }).product));
      if (!ok) dropped = true;
      return ok;
    });

    if (!dropped) return rec;

    const missing = Array.isArray(rec.missing) ? rec.missing.map(String) : [];
    if (!missing.includes("product")) missing.push("product");
    if (rec.type !== "ledger" && cleanedItems.length === 0 && (rec.amount === null || rec.amount === undefined)) {
      if (!missing.includes("items")) missing.push("items");
    }
    const rawConf = typeof rec.confidence === "number" && Number.isFinite(rec.confidence) ? rec.confidence : 0.45;
    const existingClarify = typeof rec.clarification === "string" ? rec.clarification.trim() : "";

    return {
      ...rec,
      items: cleanedItems,
      missing,
      confidence: Math.min(rawConf, 0.45),
      clarification:
        existingClarify ||
        (cleanedItems.length === 0
          ? "Saaman ka naam saaf samajh nahi aaya — kya bhejna hai?"
          : "Ek item saaf samajh nahi aaya — kripya check kijiye."),
    };
  });

  return parsedResponseSchema.parse({ entries: precleanedEntries });
}

// Shapes persisted by /api/store and rendered by the counter.
// Deliberately tolerant of legacy rows (nulls, missing optional flags) but
// strict about container types: an entry whose `items` was a string used to
// reach the counter and crash a view.
const MAX_STORED_ITEMS = 50;
const MAX_STORED_MISSING = 10;

type StoredItem = { product: string; quantity: number; unit: string; unitPrice?: number };

function coerceStoredItem(raw: unknown): StoredItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const product = typeof item.product === "string" ? item.product.trim().slice(0, 120) : "";
  if (!product) return null;
  const quantity =
    typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity >= 0
      ? item.quantity
      : 0;
  const unitPrice =
    typeof item.unitPrice === "number" && Number.isFinite(item.unitPrice) && item.unitPrice >= 0
      ? item.unitPrice
      : undefined;
  return {
    product,
    quantity,
    unit: typeof item.unit === "string" ? item.unit.slice(0, 24) : "",
    ...(unitPrice !== undefined ? { unitPrice } : {}),
  };
}

const storedItemSchema = entryItemSchema.extend({
  unitPrice: z.number().nonnegative().optional(),
});

const storedDeductionSchema = z.object({
  sku: z.string().min(1).max(60),
  quantity: z.number().nonnegative(),
});

function coerceStoredDeduction(raw: unknown): { sku: string; quantity: number } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const d = raw as Record<string, unknown>;
  const sku = typeof d.sku === "string" ? d.sku.trim().slice(0, 60) : "";
  if (!sku) return null;
  const quantity =
    typeof d.quantity === "number" && Number.isFinite(d.quantity) && d.quantity >= 0
      ? d.quantity
      : 0;
  return { sku, quantity };
}

const finiteOrUndefined = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

const optionalBoolean = () =>
  z.preprocess((v) => (typeof v === "boolean" ? v : undefined), z.boolean().optional());

const nonNegativeOrZero = (v: unknown): number => {
  const n = finiteOrUndefined(v);
  return n === undefined ? 0 : Math.max(0, n);
};

/** Items of a stored entry: non-array or malformed containers collapse to []. */
export const storedItemsSchema = z.preprocess(
  (v) =>
    (Array.isArray(v) ? v : [])
      .slice(0, MAX_STORED_ITEMS)
      .map(coerceStoredItem)
      .filter((it): it is StoredItem => it !== null),
  z.array(storedItemSchema),
);

export type EntryMode = "local" | "model";

export const storedEntrySchema = z.object({
  id: nullableString("").transform((v) => v.trim().slice(0, 80)),
  createdAt: nullableString(""),
  status: z.preprocess(
    (v) => (v === "confirmed" || v === "draft" ? v : undefined),
    z.enum(["draft", "confirmed"]).default("draft"),
  ),
  type: z.preprocess(
    (v) => (v === "ledger" || v === "order" ? v : undefined),
    z.enum(["order", "ledger"]).default("order"),
  ),
  ledgerAction: z.preprocess(
    (v) => (v === "credit_given" || v === "payment_received" ? v : null),
    ledgerActionSchema,
  ),
  items: storedItemsSchema,
  party: nullableString("").transform((v) => v.trim().slice(0, 120)),
  dueDate: nullableString("").transform((v) => v.trim().slice(0, 10)),
  amount: z.preprocess(
    (v) => {
      const n = finiteOrUndefined(v);
      return n === undefined ? null : Math.min(1_000_000_000, Math.max(0, n));
    },
    z.number().nullable().default(null),
  ),
  amountOrigin: z.enum(["entered", "catalog"]).optional(),
  confidence: z.preprocess((v) => {
    const n = finiteOrUndefined(v);
    return n === undefined ? 0.5 : Math.min(1, Math.max(0, n));
  }, z.number().min(0).max(1).default(0.5)),
  missing: z.preprocess(
    (v) =>
      (Array.isArray(v) ? v : [])
        .filter((m): m is string => typeof m === "string")
        .slice(0, MAX_STORED_MISSING),
    z.array(z.string()).default([]),
  ),
  clarification: nullableString("").transform((v) => v.slice(0, 240)),
  source: nullableString("").transform((v) => v.slice(0, 500)),
  // Normalize any legacy "demo" string in incoming/stored records cleanly to "local".
  mode: z.preprocess(
    (v) => (v === "model" ? "model" : v === "local" || v === "demo" ? "local" : undefined),
    z.enum(["local", "model"]).default("local"),
  ),
  stockDeducted: optionalBoolean(),
  stockDeductions: z.preprocess(
    (v) =>
      Array.isArray(v)
        ? v
            .slice(0, MAX_STORED_ITEMS)
            .map(coerceStoredDeduction)
            .filter((d): d is { sku: string; quantity: number } => d !== null)
        : undefined,
    z.array(storedDeductionSchema).optional(),
  ),
  edited: optionalBoolean(),
  billToKhata: optionalBoolean(),
  balanceFrom: z.preprocess(finiteOrUndefined, z.number().nonnegative().optional()),
  balanceTarget: z.preprocess(finiteOrUndefined, z.number().nonnegative().optional()),
  parseMs: z.preprocess(finiteOrUndefined, z.number().optional()),
  degraded: optionalBoolean(),
});

export const storedStockItemSchema = z.object({
  sku: z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, 60) : ""), z.string().min(1)),
  label: nullableString("").transform((v) => v.trim().slice(0, 120)),
  quantity: z.preprocess(nonNegativeOrZero, z.number().nonnegative().default(0)),
  unit: nullableString("").transform((v) => v.slice(0, 24)),
  lowThreshold: z.preprocess(
    (v) => finiteOrUndefined(v) ?? 3,
    z.number().nonnegative().default(3),
  ),
  unitPrice: z.preprocess(nonNegativeOrZero, z.number().nonnegative().default(0)),
});

// Trade glossary used in the model prompt and mirrored by the local NLU engine.
export const GLOSSARY = `
Units and trade terms (Hinglish / Hindi / Indian regional):
- kg, kgs, kilo = kilogram
- packet, packets, pkt = packet
- dibbi, dibba = box
- drib, dibi = small tin/case (local trade unit)
- kalawa = small bundle (local trade unit)
- peti = case/carton
- darjan = dozen
Hinglish & regional numerals: ek/ondu/okati/onnu=1, do/eradu/rendu=2, teen/mooru/moodu/moonu=3, chaar/naalku/naalugu/naalu=4, paanch/aidu/anju=5, chhe/aaru=6, saat/elu/edu=7, aath/entu/enimidi=8, nau/ombattu/tommidi=9, das/hattu/padi=10, bees/ippattu/iravai=20, sau/nooru/vandha=100, hazaar/saavira/veyyi=1000.
Common products across India:
- chawal / akki (Kannada) / arisi (Tamil) / biyyam (Telugu) / tandul (Marathi) -> "chawal (rice)"
- atta / godhi / pindi -> "atta (flour)"
- chini / sugar / sakkare / sakkarai / panchadara / chakkera / sakhar -> "chini (sugar)"
- dal / bele / paruppu / pappu -> "dal"
- tel / oil / enne / ennai / noone -> "tel (oil)"
- namak / uppu -> "namak (salt)"
- dudh / milk / haalu / paal / paalu -> "dudh (milk)"
- ghee / tuppa / neyyi -> "ghee"
- chai, dove, surf, sabun, maggi, biscuit, bread, butter.
Ledger terms: udhaar, udhar, udri, khata, khata lo (Telugu), account, credit, appu (Telugu), saala (Kannada), baki, lena, dena, jama, wasooli (collection), plus/plus cheyi/serisi (add credit), minus/kam/ghata/teeseyi/tagginchu/kadi (subtract payment).
Honorifics & party words: "bhai", "bhaiya", "ji", "anna", "garu", "ko bhej do", "ke liye", "ge kalisi" / "ge kodi" (Kannada), "ku anuppunga" (Tamil), "ki pampandi" / "lo" (Telugu), "la pathva" (Marathi), store names like "Gupta store", "Sharma kirana", "Khizar Anna", "Samir Bhai".
`.trim();

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function getIstDate(daysAhead = 0, now: Date = new Date()): string {
  const dayMs = 24 * 60 * 60 * 1000;
  return new Date(now.getTime() + IST_OFFSET_MS + daysAhead * dayMs).toISOString().slice(0, 10);
}

/** Formats an ISO timestamp deterministically as DD/MM/YYYY in IST (matches SSR & browser identically). */
export function formatIstDateLabel(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + IST_OFFSET_MS);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

/** Formats an ISO timestamp deterministically as hh:mm am/pm in IST (matches SSR & browser identically). */
export function formatIstTimeLabel(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + IST_OFFSET_MS);
  const h24 = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  const h12 = String(h24 % 12 || 12).padStart(2, "0");
  return `${h12}:${m} ${h24 >= 12 ? "pm" : "am"}`;
}

export function getIstTodayIso(now: Date = new Date()): string {
  return getIstDate(0, now);
}

export type PromptLearnedHints = {
  skuAliases?: Array<{ spoken: string; target: string; hits?: number }>;
  partyAliases?: Array<{ spoken: string; target: string; hits?: number }>;
  scenarios?: Array<{
    utterance: string;
    type: "order" | "ledger";
    ledgerAction: LedgerAction;
    billToKhata?: boolean;
    party: string;
    items: Array<{ product: string; quantity: number; unit: string }>;
    amount: number | null;
    hits?: number;
  }>;
};

export type PromptContext = {
  languageHint?: string;
  knownParties?: Array<{ party: string; netBalance?: number }>;
  knownSkus?: string[];
  learned?: PromptLearnedHints;
};

export function buildSystemPrompt(
  istTodayIso: string = getIstTodayIso(),
  context?: PromptContext,
): string {
  const ctxLines: string[] = [];
  if (context?.languageHint) {
    ctxLines.push(`Active UI counter language: ${context.languageHint} (speaker may still code-mix English/Hindi/regional terms).`);
  }
  if (context?.knownParties && context.knownParties.length > 0) {
    const partySummary = context.knownParties
      .slice(0, 25)
      .map((p) =>
        typeof p.netBalance === "number" && p.netBalance !== 0
          ? `${p.party} (bal ₹${p.netBalance})`
          : p.party,
      )
      .join(", ");
    ctxLines.push(
      `Existing Khata parties in shop: ${partySummary}. Match phonetic/transliteration variants (e.g. Sameer/Simir/समीर -> existing canonical spelling) instead of creating duplicate spellings.`,
    );
  }
  if (context?.knownSkus && context.knownSkus.length > 0) {
    ctxLines.push(`Shop stock SKUs: ${context.knownSkus.slice(0, 30).join(", ")}.`);
  }
  if (context?.learned?.skuAliases && context.learned.skuAliases.length > 0) {
    ctxLines.push(
      `Learned product aliases (prefer these mappings): ${context.learned.skuAliases
        .slice(0, 8)
        .map((a) => `"${a.spoken}"->"${a.target}"`)
        .join(", ")}.`,
    );
  }
  if (context?.learned?.partyAliases && context.learned.partyAliases.length > 0) {
    ctxLines.push(
      `Learned customer nicknames: ${context.learned.partyAliases
        .slice(0, 8)
        .map((a) => `"${a.spoken}"->"${a.target}"`)
        .join(", ")}.`,
    );
  }
  if (context?.learned?.scenarios && context.learned.scenarios.length > 0) {
    ctxLines.push(
      `Learned shop scenarios: ${context.learned.scenarios
        .slice(0, 4)
        .map(
          (s) =>
            `"${s.utterance}"=>${s.type}${s.party ? `(${s.party})` : ""}${s.items.length > 0 ? `[${s.items.map((it) => `${it.quantity}${it.unit} ${it.product}`).join(",")}]` : s.amount ? `[₹${s.amount}]` : ""}`,
        )
        .join("; ")}.`,
    );
  }
  const ctxSection = ctxLines.length > 0 ? `\nShop context:\n- ${ctxLines.join("\n- ")}\n` : "";

  return `You extract structured retail entries OR voice queries from spoken-style Hinglish, Hindi (Devanagari), Kannada, Tamil, Telugu, or Marathi utterances by Indian small-shop owners.
Today's date in IST (Asia/Kolkata) is ${istTodayIso}.${ctxSection}
Each result is either:
- intent "entry": type "order" (goods to send/deliver) or "ledger" (credit/udhaar/collection), OR
- intent "query": shopkeeper asking about live khata balance/history, stock level, or today's sales summary. Rules for queryKind:
  - "stock_level": if asking total stock ("total stocks kitne hain?" -> items: []), stock availability for a listed OR unlisted product ("chawal kitna baki/bacha hai?", "kya poha hai?", "Sakkare stock eshtu baki?" -> items: [{ product, quantity: 0, unit: "" }]). NEVER label a product stock question like "chawal kitna baki hai?" as party_balance.
  - "party_balance": if asking a person/store's balance or what they took so far ("Gupta store ka kitna baki hai?", "Ramesh ne ab tak kya liya?", "Gupta store balance eshtu?"). Set party to the customer name.
  - "daily_summary": if asking aaj ki total sale/hisaab/kamai. Set confidence >= 0.85.
Usually an utterance is one entry; if it clearly contains two separate instructions (for example an order for one party and udhaar for another person), return both entries in spoken order. Never split a single instruction into multiple entries.
Rules:
- Use the glossary of local units and regional product equivalents provided (map regional product names like akki/arisi/biyyam/tandul -> "chawal (rice)", sakkare/sakkarai/panchadara/sakhar -> "chini (sugar)", etc.).
- Preserve Indian honorifics in party names when spoken (e.g. "समीर भाय" -> "Samir Bhai", "Khizar anna" -> "Khizar Anna").
- Never invent a quantity, product or party that is not in the utterance. If a quantity is missing for an item, include the item with quantity 0 and list "quantity" or "items" in "missing". Never output bare numbers, prepositions, or placeholder strings like "unknown"/"4"/"bhe" as product names; omit noisy fragments and ask clarification with confidence < 0.6.
- Per-unit rate phrases on an order (e.g. "kilo ₹25 mein", "₹25/kg", "25 rupaye per kilo") are NOT udhaar/credit and should NOT set "amount" or "ledgerAction" unless an explicit total or udhaar is stated.
- For ledger entries, require a party/customer name; if missing, list "party" in "missing".
- Ledger increment vs subtraction vs balance reset ("kar do"):
  1) Additive phrases ("<party> k khata me 7000", "khata lo 10000 plus cheyi", "udhaar likh do"): type "ledger", ledgerAction "credit_given", amount = stated amount, do NOT set balanceTarget.
  2) Subtraction phrases ("account me se 7000 minus kardo", "udhaar kam karo", "teeseyi", "tagginchu", "wasooli/jama/chukta"): type "ledger", ledgerAction "payment_received", amount = stated amount, do NOT set balanceTarget.
  3) Explicit range change ("<party> ka udhaar <A> se <B> kar do", e.g. "49,000 se 20,000 kar do"): set balanceFrom = A, balanceTarget = B; if B < A emit ledgerAction "payment_received" and amount = A - B (29000); if B > A emit ledgerAction "credit_given" and amount = B - A.
  4) Explicit target balance override ("<party> ka udhaar <B> kar do" where party ALREADY has a non-zero existing balance): set balanceTarget = B and emit the net difference vs existing balance (credit_given if B > existing, payment_received if B < existing). If party has 0 balance or is new, emit credit_given with amount = B.
- billToKhata: set to true when an order explicitly asks to record/add the billed amount to the party's khata (e.g. "5 kg chawal Gupta store ko udhaar pe bhej do" or "khate mein likh do"), else false.
- language: tag detected input language ("hinglish", "hindi", "kannada", "tamil", "telugu", "marathi", or "english"). Note Marathi Devanagari markers like "ला", "पाठवा", "तांदूळ", "साखर" -> "marathi"; Telugu phrases like "khata lo", "plus cheyi", "pampandi", "anna" -> "telugu"; Kannada phrases like "serisi", "maadi", "akki", "kalisi" -> "kannada".
- Transliterate customer/store names into Title Case Latin script (e.g. "ಗುಪ್ತಾ ಸ್ಟೋರ್"/"गुप्ता स्टोर" -> "Gupta Store", "शर्मा स्टोर" -> "Sharma Store", "ఖిజార్ అన్న" -> "Khizar Anna") so voice entries in multiple Indian languages merge under one party Khata.
- Always set "type" to "order" or "ledger" (for intent "query", use "ledger" for party_balance or "order" otherwise, never null).
- Set confidence below 0.6 when any word is ambiguous, a quantity is missing, or the party is unclear (unless intent is "query").
- When confidence is below 0.6, write one short Hinglish clarifying question in "clarification" (e.g. "Kitne kg chawal bhejne hain?").
- dueDate: ISO YYYY-MM-DD resolved from Today (${istTodayIso} IST) if a relative date like "aaj"/"ivattu"/"today" (+0d), "kal"/"naale"/"tomorrow" (+1d), or "parso" (+2d) is stated, else "".
- If an existing draft entry JSON is provided along with a clarification reply, merge the reply into the existing draft in place, clear resolved fields from "missing", and update confidence/clarification accordingly.
Glossary:
${GLOSSARY}`;
}

export const SYSTEM_PROMPT = buildSystemPrompt();
