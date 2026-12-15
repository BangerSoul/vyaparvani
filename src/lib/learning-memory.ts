import type { EntryItem, LedgerAction, QueryKind } from "./schema";

export type LearningScenarioTag =
  | "manual_edit"
  | "clarify_merge"
  | "voice_correction"
  | "confirmed_pattern"
  | "unlisted_sku"
  | "ask_ai_followup";

export type LearnedAliasEntry = {
  spokenKey: string;
  target: string;
  hits: number;
  scenario: LearningScenarioTag;
  updatedAt: string;
};

export type LearnedScenarioPattern = {
  id: string;
  utteranceKey: string;
  sampleUtterance: string;
  type: "order" | "ledger";
  ledgerAction: LedgerAction;
  billToKhata: boolean;
  party: string;
  items: Array<{ product: string; quantity: number; unit: string }>;
  amount: number | null;
  scenario: LearningScenarioTag;
  hits: number;
  updatedAt: string;
};

export type LearnedAskAiMapping = {
  phraseKey: string;
  sampleQuestion: string;
  resolvedQuestion: string;
  kind: NonNullable<QueryKind> | "action";
  targetParty?: string;
  targetSku?: string;
  hits: number;
  updatedAt: string;
};

export type PartyHabit = {
  partyKey: string;
  party: string;
  preferredBillToKhata: boolean;
  udhaarCount: number;
  cashCount: number;
  updatedAt: string;
};

export type LearningMemorySnapshot = {
  version: 1;
  skuAliases: Record<string, LearnedAliasEntry>;
  partyAliases: Record<string, LearnedAliasEntry>;
  scenarios: LearnedScenarioPattern[];
  askAiMappings: LearnedAskAiMapping[];
  partyHabits: Record<string, PartyHabit>;
  totalLearningEvents: number;
  updatedAt: string;
};

export type CompactLearningHints = {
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
  askAiMappings?: Array<{
    question: string;
    resolvedQuestion: string;
    kind: NonNullable<QueryKind> | "action";
    targetParty?: string;
    targetSku?: string;
  }>;
};

export const LEARNING_STORAGE_KEY = "vv.learning.v1";
const MAX_ALIASES = 120;
const MAX_SCENARIOS = 100;
const MAX_ASK_MAPPINGS = 80;
const MAX_PARTY_HABITS = 100;

const PROTECTED_LEARNING_TOKENS = new Set([
  "kg", "kgs", "kilo", "kilos", "gram", "gm", "packet", "packets", "pkt",
  "dibbi", "dibba", "drib", "kalawa", "peti", "darjan", "litre", "litres", "ltr", "ml",
  "ka", "ki", "ke", "ko", "se", "me", "mein", "men", "pe", "par", "aur", "and",
  "to", "for", "from", "of", "the", "a", "an", "in", "on", "with", "pls", "please",
  "bhej", "bhejo", "bhejdo", "dena", "lena", "likh", "likho", "kar", "karo", "kardo",
  "kijiye", "dijiye", "do", "de", "degi", "dega", "hai", "hain", "tha", "thi", "the",
  "ho", "gaya", "gayi", "gyi", "mila", "mile", "kal", "aaj", "parso", "abhi",
  "udhaar", "udhar", "udri", "wasooli", "vasooli", "jama", "khata", "khaate", "khate",
  "account", "baki", "baaki", "clear", "chukta", "minus", "plus", "kam", "ghata",
  "stock", "rate", "price", "bhav", "bill", "parchi", "cash", "credit", "paid",
  "rupaye", "rupaiya", "rs", "inr", "total", "kitna", "kitni", "kitne", "kya", "kaun",
  "add", "set", "update", "confirm", "cancel", "delete", "undo", "whatsapp",
  "ek", "do", "teen", "chaar", "char", "paanch", "panch", "chhe", "che", "saat",
  "aath", "nau", "das", "sau", "hazaar", "hazar", "aadha", "adha", "paav", "pao",
  "sava", "sawa", "dedh", "dhai", "sadhe", "saadhe",
]);

export function createEmptyLearningMemory(): LearningMemorySnapshot {
  return {
    version: 1,
    skuAliases: {},
    partyAliases: {},
    scenarios: [],
    askAiMappings: [],
    partyHabits: {},
    totalLearningEvents: 0,
    updatedAt: new Date(0).toISOString(),
  };
}

export function normalizeLearningKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\u20B9$?!।.,;:'"()\[\]{}\/\\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isLearnableToken(tok: string): boolean {
  const clean = normalizeLearningKey(tok);
  if (!clean || clean.length < 3) return false;
  if (/^\d+(?:\.\d+)?$/.test(clean)) return false;
  if (PROTECTED_LEARNING_TOKENS.has(clean)) return false;
  return true;
}

function tokenizeLearnableWords(raw: string): string[] {
  return normalizeLearningKey(raw)
    .split(" ")
    .map((w) => w.trim())
    .filter(isLearnableToken);
}

function pruneAliasRecord(
  record: Record<string, LearnedAliasEntry>,
): Record<string, LearnedAliasEntry> {
  const entries = Object.entries(record);
  if (entries.length <= MAX_ALIASES) return record;
  entries.sort((a, b) => {
    if (b[1].hits !== a[1].hits) return b[1].hits - a[1].hits;
    return b[1].updatedAt.localeCompare(a[1].updatedAt);
  });
  return Object.fromEntries(entries.slice(0, MAX_ALIASES));
}

function upsertAlias(
  record: Record<string, LearnedAliasEntry>,
  spokenRaw: string,
  targetRaw: string,
  scenario: LearningScenarioTag,
  nowIso: string,
): { next: Record<string, LearnedAliasEntry>; learned: boolean; spokenKey: string } {
  const spokenKey = normalizeLearningKey(spokenRaw);
  const target = targetRaw.trim();
  if (!spokenKey || !target || !isLearnableToken(spokenKey)) {
    return { next: record, learned: false, spokenKey: "" };
  }
  if (spokenKey === normalizeLearningKey(target)) {
    return { next: record, learned: false, spokenKey };
  }
  const existing = record[spokenKey];
  const nextEntry: LearnedAliasEntry = {
    spokenKey,
    target,
    hits: (existing?.hits ?? 0) + 1,
    scenario,
    updatedAt: nowIso,
  };
  const next = pruneAliasRecord({
    ...record,
    [spokenKey]: nextEntry,
  });
  return {
    next,
    learned: !existing || existing.target.toLowerCase() !== target.toLowerCase(),
    spokenKey,
  };
}

export function sanitizeLearningMemory(raw: unknown): LearningMemorySnapshot {
  const empty = createEmptyLearningMemory();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const r = raw as Record<string, unknown>;

  const sanitizeAliases = (obj: unknown): Record<string, LearnedAliasEntry> => {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
    const out: Record<string, LearnedAliasEntry> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (!v || typeof v !== "object" || Array.isArray(v)) continue;
      const item = v as Record<string, unknown>;
      const spokenKey = normalizeLearningKey(typeof item.spokenKey === "string" ? item.spokenKey : k);
      const target = typeof item.target === "string" ? item.target.trim().slice(0, 120) : "";
      if (!spokenKey || !target || !isLearnableToken(spokenKey)) continue;
      out[spokenKey] = {
        spokenKey,
        target,
        hits: typeof item.hits === "number" && Number.isFinite(item.hits) && item.hits > 0 ? Math.round(item.hits) : 1,
        scenario:
          typeof item.scenario === "string"
            ? (item.scenario as LearningScenarioTag)
            : "manual_edit",
        updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : new Date().toISOString(),
      };
    }
    return pruneAliasRecord(out);
  };

  const scenarios: LearnedScenarioPattern[] = Array.isArray(r.scenarios)
    ? r.scenarios
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object" && !Array.isArray(s)))
        .map((s) => {
          const sampleUtterance =
            typeof s.sampleUtterance === "string" ? s.sampleUtterance.trim().slice(0, 240) : "";
          const utteranceKey = normalizeLearningKey(
            typeof s.utteranceKey === "string" ? s.utteranceKey : sampleUtterance,
          );
          const party = typeof s.party === "string" ? s.party.trim().slice(0, 120) : "";
          const items = Array.isArray(s.items)
            ? s.items
                .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
                .map((it) => ({
                  product: typeof it.product === "string" ? it.product.trim().slice(0, 100) : "",
                  quantity:
                    typeof it.quantity === "number" && Number.isFinite(it.quantity) && it.quantity >= 0
                      ? it.quantity
                      : 0,
                  unit: typeof it.unit === "string" ? it.unit.slice(0, 24) : "",
                }))
                .filter((it) => it.product.length > 0)
            : [];
          return {
            id: typeof s.id === "string" && s.id.trim() ? s.id.trim() : `lr-${utteranceKey.slice(0, 24)}`,
            utteranceKey,
            sampleUtterance: sampleUtterance || utteranceKey,
            type: (s.type === "ledger" ? "ledger" : "order") as "order" | "ledger",
            ledgerAction: (
              s.ledgerAction === "credit_given" || s.ledgerAction === "payment_received"
                ? s.ledgerAction
                : null
            ) as LedgerAction,
            billToKhata: Boolean(s.billToKhata),
            party,
            items,
            amount: typeof s.amount === "number" && Number.isFinite(s.amount) ? s.amount : null,
            scenario: (
              typeof s.scenario === "string" ? s.scenario : "confirmed_pattern"
            ) as LearningScenarioTag,
            hits:
              typeof s.hits === "number" && Number.isFinite(s.hits) && s.hits > 0
                ? Math.round(s.hits)
                : 1,
            updatedAt: typeof s.updatedAt === "string" ? s.updatedAt : new Date().toISOString(),
          };
        })
        .filter((s) => s.utteranceKey.length >= 3 && (Boolean(s.party) || s.items.length > 0))
        .slice(0, MAX_SCENARIOS)
    : [];

  const askAiMappings: LearnedAskAiMapping[] = Array.isArray(r.askAiMappings)
    ? r.askAiMappings
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object" && !Array.isArray(m)))
        .map((m) => {
          const sampleQuestion =
            typeof m.sampleQuestion === "string" ? m.sampleQuestion.trim().slice(0, 200) : "";
          const phraseKey = normalizeLearningKey(
            typeof m.phraseKey === "string" ? m.phraseKey : sampleQuestion,
          );
          const resolvedQuestion =
            typeof m.resolvedQuestion === "string" ? m.resolvedQuestion.trim().slice(0, 200) : "";
          const kindRaw = typeof m.kind === "string" ? m.kind : "general";
          const kind = (
            ["party_balance", "stock_level", "daily_summary", "general", "action"].includes(kindRaw)
              ? kindRaw
              : "general"
          ) as LearnedAskAiMapping["kind"];
          return {
            phraseKey,
            sampleQuestion: sampleQuestion || phraseKey,
            resolvedQuestion,
            kind,
            ...(typeof m.targetParty === "string" && m.targetParty.trim()
              ? { targetParty: m.targetParty.trim() }
              : {}),
            ...(typeof m.targetSku === "string" && m.targetSku.trim()
              ? { targetSku: m.targetSku.trim() }
              : {}),
            hits:
              typeof m.hits === "number" && Number.isFinite(m.hits) && m.hits > 0
                ? Math.round(m.hits)
                : 1,
            updatedAt: typeof m.updatedAt === "string" ? m.updatedAt : new Date().toISOString(),
          };
        })
        .filter((m) => m.phraseKey.length >= 3 && m.resolvedQuestion.length > 0)
        .slice(0, MAX_ASK_MAPPINGS)
    : [];

  const partyHabits: Record<string, PartyHabit> = {};
  if (r.partyHabits && typeof r.partyHabits === "object" && !Array.isArray(r.partyHabits)) {
    for (const [k, v] of Object.entries(r.partyHabits as Record<string, unknown>).slice(
      0,
      MAX_PARTY_HABITS,
    )) {
      if (!v || typeof v !== "object" || Array.isArray(v)) continue;
      const h = v as Record<string, unknown>;
      const party = typeof h.party === "string" ? h.party.trim() : "";
      const partyKey = normalizeLearningKey(typeof h.partyKey === "string" ? h.partyKey : k);
      if (!partyKey || !party) continue;
      const udhaarCount =
        typeof h.udhaarCount === "number" && Number.isFinite(h.udhaarCount) ? h.udhaarCount : 0;
      const cashCount =
        typeof h.cashCount === "number" && Number.isFinite(h.cashCount) ? h.cashCount : 0;
      partyHabits[partyKey] = {
        partyKey,
        party,
        preferredBillToKhata: udhaarCount > cashCount,
        udhaarCount,
        cashCount,
        updatedAt: typeof h.updatedAt === "string" ? h.updatedAt : new Date().toISOString(),
      };
    }
  }

  return {
    version: 1,
    skuAliases: sanitizeAliases(r.skuAliases),
    partyAliases: sanitizeAliases(r.partyAliases),
    scenarios,
    askAiMappings,
    partyHabits,
    totalLearningEvents:
      typeof r.totalLearningEvents === "number" && Number.isFinite(r.totalLearningEvents)
        ? Math.max(0, Math.round(r.totalLearningEvents))
        : 0,
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : empty.updatedAt,
  };
}

export function loadLearningMemory(): LearningMemorySnapshot {
  if (typeof window === "undefined") return createEmptyLearningMemory();
  try {
    const raw = window.localStorage.getItem(LEARNING_STORAGE_KEY);
    if (!raw) return createEmptyLearningMemory();
    return sanitizeLearningMemory(JSON.parse(raw));
  } catch {
    return createEmptyLearningMemory();
  }
}

export function saveLearningMemory(snapshot: LearningMemorySnapshot): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LEARNING_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore storage quota errors
  }
}

function upsertScenarioPattern(
  scenarios: LearnedScenarioPattern[],
  candidate: Omit<LearnedScenarioPattern, "id" | "hits" | "updatedAt">,
  nowIso: string,
): LearnedScenarioPattern[] {
  if (!candidate.utteranceKey || candidate.utteranceKey.length < 3) return scenarios;
  const idx = scenarios.findIndex((s) => s.utteranceKey === candidate.utteranceKey);
  if (idx >= 0) {
    const updated = [...scenarios];
    updated[idx] = {
      ...candidate,
      id: updated[idx].id,
      hits: updated[idx].hits + 1,
      updatedAt: nowIso,
    };
    return updated;
  }
  const next: LearnedScenarioPattern = {
    ...candidate,
    id: `lr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    hits: 1,
    updatedAt: nowIso,
  };
  return [next, ...scenarios].slice(0, MAX_SCENARIOS);
}

export function learnFromEntryCorrection(
  memory: LearningMemorySnapshot,
  params: {
    sourceUtterance: string;
    originalParty: string;
    originalItems: EntryItem[];
    correctedType: "order" | "ledger";
    correctedLedgerAction: LedgerAction;
    correctedBillToKhata?: boolean;
    correctedParty: string;
    correctedItems: EntryItem[];
    correctedAmount: number | null;
    scenario: LearningScenarioTag;
  },
): { nextMemory: LearningMemorySnapshot; learnedSummary: string } {
  const nowIso = new Date().toISOString();
  let skuAliases = memory.skuAliases;
  let partyAliases = memory.partyAliases;
  let scenarios = memory.scenarios;
  const partyHabits = { ...memory.partyHabits };
  const learnedNotes: string[] = [];

  const origParty = params.originalParty.trim();
  const nextParty = params.correctedParty.trim();
  if (origParty && nextParty && origParty.toLowerCase() !== nextParty.toLowerCase()) {
    const res = upsertAlias(partyAliases, origParty, nextParty, params.scenario, nowIso);
    partyAliases = res.next;
    if (res.learned) {
      learnedNotes.push(`'${origParty}' -> '${nextParty}'`);
    }
  }

  // Learn item / SKU aliases when original extracted product was edited or missing from noisy speech.
  const partyTokens = new Set(tokenizeLearnableWords(nextParty));
  for (let i = 0; i < params.correctedItems.length; i++) {
    const corrProd = params.correctedItems[i]?.product?.trim();
    if (!corrProd) continue;
    const origProd = params.originalItems[i]?.product?.trim() ?? "";
    if (origProd && origProd.toLowerCase() !== corrProd.toLowerCase()) {
      const res = upsertAlias(skuAliases, origProd, corrProd, params.scenario, nowIso);
      skuAliases = res.next;
      if (res.learned) {
        learnedNotes.push(`'${origProd}' -> '${corrProd}'`);
      }
    }
  }

  // If original draft had zero items (e.g. unknown colloquial word missed by parser)
  // and shopkeeper supplied one item in edit/clarify, capture the unknown source token as an SKU alias.
  if (params.originalItems.length === 0 && params.correctedItems.length === 1) {
    const corrProd = params.correctedItems[0].product.trim();
    const corrNorm = normalizeLearningKey(corrProd);
    const sourceWords = tokenizeLearnableWords(params.sourceUtterance).filter(
      (w) => !partyTokens.has(w) && w !== corrNorm && !corrNorm.includes(w),
    );
    if (sourceWords.length === 1 && sourceWords[0].length >= 3) {
      const res = upsertAlias(skuAliases, sourceWords[0], corrProd, params.scenario, nowIso);
      skuAliases = res.next;
      if (res.learned) {
        learnedNotes.push(`'${sourceWords[0]}' -> '${corrProd}'`);
      }
    }
  }

  // Record full scenario pattern from initial utterance fragment (before " — " or " ↳ " clarification trail)
  const baseUtterance = params.sourceUtterance.split(/\s+(?:—|↳)\s+/)[0].trim();
  const utteranceKey = normalizeLearningKey(baseUtterance);
  const billToKhata = Boolean(
    params.correctedBillToKhata ||
      (params.correctedType === "order" && params.correctedLedgerAction === "credit_given"),
  );
  if (utteranceKey && (nextParty || params.correctedItems.length > 0)) {
    scenarios = upsertScenarioPattern(
      scenarios,
      {
        utteranceKey,
        sampleUtterance: baseUtterance.slice(0, 240),
        type: params.correctedType,
        ledgerAction: params.correctedLedgerAction,
        billToKhata,
        party: nextParty,
        items: params.correctedItems.map((it) => ({
          product: it.product,
          quantity: it.quantity,
          unit: it.unit,
        })),
        amount: params.correctedAmount,
        scenario: params.scenario,
      },
      nowIso,
    );
  }

  // Update party credit/cash preference when clearly known
  if (nextParty) {
    const pKey = normalizeLearningKey(nextParty);
    if (pKey) {
      const prevHabit = partyHabits[pKey] ?? {
        partyKey: pKey,
        party: nextParty,
        preferredBillToKhata: false,
        udhaarCount: 0,
        cashCount: 0,
        updatedAt: nowIso,
      };
      const isCredit = params.correctedType === "ledger"
        ? params.correctedLedgerAction === "credit_given"
        : billToKhata;
      const udhaarCount = prevHabit.udhaarCount + (isCredit ? 1 : 0);
      const cashCount = prevHabit.cashCount + (!isCredit && params.correctedType === "order" ? 1 : 0);
      partyHabits[pKey] = {
        partyKey: pKey,
        party: nextParty,
        preferredBillToKhata: udhaarCount > cashCount,
        udhaarCount,
        cashCount,
        updatedAt: nowIso,
      };
    }
  }

  const nextMemory: LearningMemorySnapshot = {
    version: 1,
    skuAliases,
    partyAliases,
    scenarios,
    askAiMappings: memory.askAiMappings,
    partyHabits,
    totalLearningEvents: memory.totalLearningEvents + 1,
    updatedAt: nowIso,
  };

  const learnedSummary =
    learnedNotes.length > 0
      ? `Yaad kar liya: aage se ${learnedNotes[0]} apne aap samjhoonga.`
      : "";

  return { nextMemory, learnedSummary };
}

export function learnFromConfirmedEntry(
  memory: LearningMemorySnapshot,
  entry: {
    source: string;
    type: "order" | "ledger";
    ledgerAction: LedgerAction;
    billToKhata?: boolean;
    party: string;
    items: EntryItem[];
    amount: number | null;
    edited?: boolean;
  },
): LearningMemorySnapshot {
  const nowIso = new Date().toISOString();
  const baseUtterance = entry.source.split(/\s+(?:—|↳)\s+/)[0].trim();
  const utteranceKey = normalizeLearningKey(baseUtterance);
  const billToKhata = Boolean(
    entry.billToKhata || (entry.type === "order" && entry.ledgerAction === "credit_given"),
  );

  let scenarios = memory.scenarios;
  if (utteranceKey && (entry.party.trim() || entry.items.length > 0)) {
    scenarios = upsertScenarioPattern(
      scenarios,
      {
        utteranceKey,
        sampleUtterance: baseUtterance.slice(0, 240),
        type: entry.type,
        ledgerAction: entry.ledgerAction,
        billToKhata,
        party: entry.party.trim(),
        items: entry.items.map((it) => ({
          product: it.product,
          quantity: it.quantity,
          unit: it.unit,
        })),
        amount: entry.amount,
        scenario: entry.edited ? "manual_edit" : "confirmed_pattern",
      },
      nowIso,
    );
  }

  const partyHabits = { ...memory.partyHabits };
  const nextParty = entry.party.trim();
  if (nextParty) {
    const pKey = normalizeLearningKey(nextParty);
    if (pKey) {
      const prev = partyHabits[pKey] ?? {
        partyKey: pKey,
        party: nextParty,
        preferredBillToKhata: false,
        udhaarCount: 0,
        cashCount: 0,
        updatedAt: nowIso,
      };
      const isCredit = entry.type === "order" && billToKhata;
      const isCash = entry.type === "order" && !billToKhata;
      const udhaarCount = prev.udhaarCount + (isCredit ? 1 : 0);
      const cashCount = prev.cashCount + (isCash ? 1 : 0);
      partyHabits[pKey] = {
        partyKey: pKey,
        party: nextParty,
        preferredBillToKhata: udhaarCount > cashCount,
        udhaarCount,
        cashCount,
        updatedAt: nowIso,
      };
    }
  }

  return {
    ...memory,
    scenarios,
    partyHabits,
    totalLearningEvents: memory.totalLearningEvents + 1,
    updatedAt: nowIso,
  };
}

export function learnFromCustomSku(
  memory: LearningMemorySnapshot,
  skuLabel: string,
  spokenOrigin?: string,
): LearningMemorySnapshot {
  const nowIso = new Date().toISOString();
  let skuAliases = memory.skuAliases;
  if (spokenOrigin && spokenOrigin.trim()) {
    skuAliases = upsertAlias(skuAliases, spokenOrigin, skuLabel, "unlisted_sku", nowIso).next;
  }
  const cleanLabel = normalizeLearningKey(skuLabel);
  if (cleanLabel && isLearnableToken(cleanLabel)) {
    skuAliases = upsertAlias(skuAliases, cleanLabel, skuLabel.trim(), "unlisted_sku", nowIso).next;
  }
  return {
    ...memory,
    skuAliases,
    totalLearningEvents: memory.totalLearningEvents + 1,
    updatedAt: nowIso,
  };
}

export function learnAskAiResolution(
  memory: LearningMemorySnapshot,
  params: {
    unclearQuestion: string;
    resolvedQuestion: string;
    kind: NonNullable<QueryKind> | "action";
    targetParty?: string;
    targetSku?: string;
  },
): { nextMemory: LearningMemorySnapshot; learnedSummary: string } {
  const phraseKey = normalizeLearningKey(params.unclearQuestion);
  const resolved = params.resolvedQuestion.trim();
  if (!phraseKey || !resolved || phraseKey === normalizeLearningKey(resolved)) {
    return { nextMemory: memory, learnedSummary: "" };
  }
  const nowIso = new Date().toISOString();
  const idx = memory.askAiMappings.findIndex((m) => m.phraseKey === phraseKey);
  const nextList = [...memory.askAiMappings];
  if (idx >= 0) {
    nextList[idx] = {
      ...nextList[idx],
      resolvedQuestion: resolved,
      kind: params.kind,
      ...(params.targetParty ? { targetParty: params.targetParty } : {}),
      ...(params.targetSku ? { targetSku: params.targetSku } : {}),
      hits: nextList[idx].hits + 1,
      updatedAt: nowIso,
    };
  } else {
    nextList.unshift({
      phraseKey,
      sampleQuestion: params.unclearQuestion.trim().slice(0, 200),
      resolvedQuestion: resolved,
      kind: params.kind,
      ...(params.targetParty ? { targetParty: params.targetParty } : {}),
      ...(params.targetSku ? { targetSku: params.targetSku } : {}),
      hits: 1,
      updatedAt: nowIso,
    });
  }
  return {
    nextMemory: {
      ...memory,
      askAiMappings: nextList.slice(0, MAX_ASK_MAPPINGS),
      totalLearningEvents: memory.totalLearningEvents + 1,
      updatedAt: nowIso,
    },
    learnedSummary: `Samajh gaya — aage se '${params.unclearQuestion.trim()}' par seedha jawaab doonga.`,
  };
}

export function lookupLearnedAskAiMapping(
  question: string,
  hints?: CompactLearningHints,
): NonNullable<CompactLearningHints["askAiMappings"]>[number] | null {
  const mappings = hints?.askAiMappings;
  if (!mappings || mappings.length === 0) return null;
  const key = normalizeLearningKey(question);
  if (!key) return null;
  return (
    mappings.find((m) => normalizeLearningKey(m.question) === key) ?? null
  );
}

export function selectPromptLearningHints(
  memory: LearningMemorySnapshot | CompactLearningHints | undefined,
  utterance: string,
): CompactLearningHints {
  if (!memory) return {};
  const tokens = new Set(normalizeLearningKey(utterance).split(" ").filter(Boolean));

  if ("version" in memory) {
    const scoreOverlap = (text: string, hits: number) => {
      const words = normalizeLearningKey(text).split(" ").filter(Boolean);
      const shared = words.filter((w) => tokens.has(w)).length;
      return shared * 10 + Math.min(5, hits);
    };

    const skuAliases = Object.values(memory.skuAliases)
      .sort((a, b) => scoreOverlap(b.spokenKey, b.hits) - scoreOverlap(a.spokenKey, a.hits))
      .slice(0, 18)
      .map((a) => ({ spoken: a.spokenKey, target: a.target, hits: a.hits }));

    const partyAliases = Object.values(memory.partyAliases)
      .sort((a, b) => scoreOverlap(b.spokenKey, b.hits) - scoreOverlap(a.spokenKey, a.hits))
      .slice(0, 18)
      .map((a) => ({ spoken: a.spokenKey, target: a.target, hits: a.hits }));

    const scenarios = [...memory.scenarios]
      .sort(
        (a, b) =>
          scoreOverlap(b.utteranceKey, b.hits) - scoreOverlap(a.utteranceKey, a.hits),
      )
      .slice(0, 12)
      .map((s) => ({
        utterance: s.sampleUtterance,
        type: s.type,
        ledgerAction: s.ledgerAction,
        billToKhata: s.billToKhata,
        party: s.party,
        items: s.items,
        amount: s.amount,
        hits: s.hits,
      }));

    const askAiMappings = memory.askAiMappings.slice(0, 12).map((m) => ({
      question: m.sampleQuestion,
      resolvedQuestion: m.resolvedQuestion,
      kind: m.kind,
      ...(m.targetParty ? { targetParty: m.targetParty } : {}),
      ...(m.targetSku ? { targetSku: m.targetSku } : {}),
    }));

    return {
      ...(skuAliases.length > 0 ? { skuAliases } : {}),
      ...(partyAliases.length > 0 ? { partyAliases } : {}),
      ...(scenarios.length > 0 ? { scenarios } : {}),
      ...(askAiMappings.length > 0 ? { askAiMappings } : {}),
    };
  }

  return memory;
}

export function getLearningSummaryStats(memory: LearningMemorySnapshot) {
  return {
    skuAliasCount: Object.keys(memory.skuAliases).length,
    partyAliasCount: Object.keys(memory.partyAliases).length,
    scenarioCount: memory.scenarios.length,
    askAiCount: memory.askAiMappings.length,
    partyHabitCount: Object.keys(memory.partyHabits).length,
    totalPatterns:
      Object.keys(memory.skuAliases).length +
      Object.keys(memory.partyAliases).length +
      memory.scenarios.length +
      memory.askAiMappings.length,
    totalLearningEvents: memory.totalLearningEvents,
  };
}
