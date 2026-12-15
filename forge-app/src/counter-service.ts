import {
  normalizeHeldBillsList,
  type HeldBillSession,
} from "../../src/lib/held-bills";
import {
  DEFAULT_STOCK,
  applyOrderStockDeduction,
  applyOrderStockRollback,
  applyRestock,
  computeOrderBill,
  normalizeSkuKey,
  normalizeStockPhrase,
  parseStockOperation,
  snapshotOrderItems,
  updateSkuPrice,
  type OrderBill,
  type StockItem,
} from "../../src/lib/inventory";
import {
  answerLocalAskAi,
  buildAskAiGroundingContext,
  type AskAiContext,
  type AskAiResult,
} from "../../src/lib/local-ask-ai";
import {
  createEmptyLearningMemory,
  sanitizeLearningMemory,
  selectPromptLearningHints,
  type CompactLearningHints,
  type LearningMemorySnapshot,
} from "../../src/lib/learning-memory";
import {
  mergeLocalClarification,
  parseLocalUtterance,
} from "../../src/lib/local-nlu";
import { computeMtdAndTillDate, type MtdAndTillDateSummary } from "../../src/lib/mtd";
import {
  buildSystemPrompt,
  coerceParsedResponse,
  getIstTodayIso,
  type ParsedEntry,
} from "../../src/lib/schema";
import {
  computePartyBalances,
  findCanonicalPartyName,
  type Entry,
  type PartyKhataSummary,
} from "../../src/lib/store";
import { parseVoiceCommand } from "../../src/lib/voice-commands";
import {
  buildAuditCommentAdf,
  buildLowStockIssuePayload,
  buildOrderIssuePayload,
  extractPartyHintFromIssue,
  type JiraAdapter,
  type JiraIssueSummary,
} from "./jira-adf";

export const DEFAULT_CREDIT_ALERT_THRESHOLD = 25000;
const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_PARSE_MODEL = "openai/gpt-oss-20b";
const VOICE_BUDGET_MS = 2400;

const JSON_RESPONSE_CONTRACT = `Return ONLY a valid JSON object matching:
{
  "entries": [
    {
      "intent": "entry" | "query",
      "queryKind": "party_balance" | "stock_level" | "daily_summary" | "general" | null,
      "language": "hinglish" | "hindi" | "kannada" | "tamil" | "telugu" | "marathi" | "english",
      "billToKhata": boolean,
      "type": "order" | "ledger",
      "ledgerAction": "credit_given" | "payment_received" | null,
      "items": [{ "product": string, "quantity": number, "unit": string }],
      "party": string,
      "dueDate": "YYYY-MM-DD" | "",
      "amount": number | null,
      "confidence": number,
      "missing": string[],
      "clarification": string
    }
  ]
}`;

export type ShopWorkspaceState = {
  shopName: string;
  businessLogoDataUrl?: string;
  upiId?: string;
  shopPhone?: string;
  shopAddress?: string;
  theme?: "light" | "dark";
  heldBills?: HeldBillSession[];
  partyPhones?: Record<string, string>;
  learningMemory?: LearningMemorySnapshot;
  defaultProjectKey: string;
  autoSyncJira: boolean;
  creditAlertThreshold: number;
  entries: Entry[];
  stock: StockItem[];
  jiraLinks: Record<string, string>;
  updatedAt: string;
};

export interface KvsAdapter {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
}

export function stateStorageKey(projectKey?: string): string {
  const clean = (projectKey || "default").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  return `vv:state:${clean || "DEFAULT"}`;
}

function normalizeEntryMode(entry: Entry): Entry {
  return entry.mode === "model" ? entry : { ...entry, mode: "local" };
}

function normalizePartyPhones(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    const val = typeof v === "string" ? v.trim() : "";
    if (key && val) out[key] = val;
  }
  return out;
}

export function createInitialWorkspaceState(projectKey = ""): ShopWorkspaceState {
  return {
    shopName: "Apni Dukaan",
    businessLogoDataUrl: "",
    upiId: "",
    shopPhone: "",
    shopAddress: "",
    theme: "light",
    heldBills: [],
    partyPhones: {},
    learningMemory: createEmptyLearningMemory(),
    defaultProjectKey: projectKey.trim().toUpperCase(),
    autoSyncJira: true,
    creditAlertThreshold: DEFAULT_CREDIT_ALERT_THRESHOLD,
    entries: [],
    stock: DEFAULT_STOCK.map((s) => ({ ...s })),
    jiraLinks: {},
    updatedAt: new Date().toISOString(),
  };
}

export async function loadWorkspaceState(kvs: KvsAdapter, projectKey?: string): Promise<ShopWorkspaceState> {
  const key = stateStorageKey(projectKey);
  const existing = await kvs.get<Partial<ShopWorkspaceState>>(key);
  if (!existing) {
    return createInitialWorkspaceState(projectKey);
  }
  const base = createInitialWorkspaceState(projectKey);
  return {
    ...base,
    ...existing,
    upiId: typeof existing.upiId === "string" ? existing.upiId.trim() : base.upiId,
    shopPhone: typeof existing.shopPhone === "string" ? existing.shopPhone.trim() : base.shopPhone,
    shopAddress: typeof existing.shopAddress === "string" ? existing.shopAddress.trim() : base.shopAddress,
    theme: existing.theme === "dark" ? "dark" : "light",
    heldBills: normalizeHeldBillsList(existing.heldBills),
    partyPhones: normalizePartyPhones(existing.partyPhones),
    learningMemory: existing.learningMemory
      ? sanitizeLearningMemory(existing.learningMemory)
      : base.learningMemory,
    defaultProjectKey: (existing.defaultProjectKey ?? projectKey ?? "").trim().toUpperCase(),
    entries: Array.isArray(existing.entries) ? existing.entries.map(normalizeEntryMode) : base.entries,
    stock: Array.isArray(existing.stock) && existing.stock.length > 0 ? existing.stock : base.stock,
    jiraLinks:
      existing.jiraLinks && typeof existing.jiraLinks === "object"
        ? existing.jiraLinks
        : {},
  };
}

export async function saveWorkspaceState(
  kvs: KvsAdapter,
  state: ShopWorkspaceState,
  projectKey?: string,
): Promise<ShopWorkspaceState> {
  const next: ShopWorkspaceState = {
    ...state,
    upiId: typeof state.upiId === "string" ? state.upiId.trim() : "",
    shopPhone: typeof state.shopPhone === "string" ? state.shopPhone.trim() : "",
    shopAddress: typeof state.shopAddress === "string" ? state.shopAddress.trim() : "",
    theme: state.theme === "dark" ? "dark" : "light",
    heldBills: normalizeHeldBillsList(state.heldBills),
    partyPhones: normalizePartyPhones(state.partyPhones),
    learningMemory: state.learningMemory
      ? sanitizeLearningMemory(state.learningMemory)
      : createEmptyLearningMemory(),
    entries: Array.isArray(state.entries) ? state.entries.map(normalizeEntryMode) : [],
    defaultProjectKey: (state.defaultProjectKey || projectKey || "").trim().toUpperCase(),
    updatedAt: new Date().toISOString(),
  };
  await kvs.set(stateStorageKey(projectKey || next.defaultProjectKey), next);
  return next;
}

export function createSeededSampleWorkspace(projectKey = ""): ShopWorkspaceState {
  const now = Date.now();
  const isoAt = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();
  const base = createInitialWorkspaceState(projectKey);
  base.shopName = "Shree Ganesh Kirana";
  base.upiId = "ganeshkirana@upi";
  base.shopPhone = "9820144120";
  base.shopAddress = "Main Bazaar Road";
  base.partyPhones = {
    "gupta store": "9820144120",
  };
  base.entries = [
    {
      id: "sample-1",
      createdAt: isoAt(120),
      status: "confirmed",
      type: "order",
      ledgerAction: "credit_given",
      items: [{ product: "chawal (rice)", quantity: 5, unit: "kg", unitPrice: 58 }],
      party: "Gupta Store",
      dueDate: "",
      amount: 290,
      amountOrigin: "catalog",
      confidence: 0.94,
      missing: [],
      clarification: "",
      source: "5 kg chawal Gupta Store ko udhaar pe bhej do",
      mode: "local",
      billToKhata: true,
    },
    {
      id: "sample-2",
      createdAt: isoAt(65),
      status: "confirmed",
      type: "ledger",
      ledgerAction: "credit_given",
      items: [],
      party: "Samir Bhai",
      dueDate: "",
      amount: 20000,
      amountOrigin: "entered",
      confidence: 0.96,
      missing: [],
      clarification: "",
      source: "Samir Bhai ka udhaar 20000 likh do",
      mode: "local",
    },
    {
      id: "sample-3",
      createdAt: isoAt(20),
      status: "confirmed",
      type: "ledger",
      ledgerAction: "payment_received",
      items: [],
      party: "Sharma Kirana",
      dueDate: "",
      amount: 500,
      amountOrigin: "entered",
      confidence: 0.95,
      missing: [],
      clarification: "",
      source: "Sharma Kirana se 500 wasooli",
      mode: "local",
    },
  ];
  return base;
}

/** Builds the full Kirana system prompt with IST date context, glossary, live party balances, and SKUs. */
export function buildCounterSystemPrompt(params: {
  knownParties?: string[];
  knownSkus?: string[];
  entries?: Entry[];
  languageHint?: string;
  learned?: CompactLearningHints;
}): string {
  const balances = params.entries ? computePartyBalances(params.entries) : [];
  const balanceByKey = new Map(balances.map((b) => [b.partyKey, b]));
  const partyList: Array<{ party: string; netBalance?: number }> = [];
  const seen = new Set<string>();

  for (const raw of params.knownParties ?? []) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const bal = balanceByKey.get(key);
    partyList.push({
      party: bal?.party || clean,
      ...(bal ? { netBalance: bal.netBalance } : {}),
    });
  }
  for (const bal of balances) {
    if (seen.has(bal.partyKey)) continue;
    seen.add(bal.partyKey);
    partyList.push({ party: bal.party, netBalance: bal.netBalance });
  }

  return buildSystemPrompt(getIstTodayIso(), {
    languageHint: params.languageHint,
    knownParties: partyList.length > 0 ? partyList : undefined,
    knownSkus: params.knownSkus && params.knownSkus.length > 0 ? params.knownSkus : undefined,
    ...(params.learned ? { learned: params.learned } : {}),
  });
}

function derivePartyAndSkuContext(state?: ShopWorkspaceState, utterance = "") {
  if (!state) return { knownParties: undefined, knownSkus: undefined, entries: undefined, learned: undefined };
  const knownParties = Array.from(
    new Set(state.entries.map((e) => e.party.trim()).filter(Boolean)),
  );
  const knownSkus = state.stock.map((s) => s.sku);
  const learned = state.learningMemory
    ? selectPromptLearningHints(state.learningMemory, utterance)
    : undefined;
  return { knownParties, knownSkus, entries: state.entries, learned };
}

/** Finds matching SKU inside stock catalog via shared normalizeSkuKey + substring fallback. */
export function findCatalogStockItem(query: string, stock: StockItem[]): StockItem | undefined {
  const skuKey = normalizeSkuKey(query, stock);
  if (skuKey) {
    const exact = stock.find((s) => s.sku.toLowerCase() === skuKey.toLowerCase());
    if (exact) return exact;
  }
  const lower = query.trim().toLowerCase();
  return stock.find(
    (s) => s.sku.toLowerCase().includes(lower) || s.label.toLowerCase().includes(lower),
  );
}

/** Races optional cloud JSON parse against VOICE_BUDGET_MS, always falling back to local-nlu engine. */
export async function parseUtteranceWithBudget(params: {
  utterance: string;
  language?: string;
  existingEntry?: Record<string, unknown>;
  knownParties?: string[];
  knownSkus?: string[];
  entries?: Entry[];
  learned?: CompactLearningHints;
  groqApiKey?: string;
  fetchFn?: typeof fetch;
  budgetMs?: number;
}): Promise<{
  parsed: ParsedEntry;
  entries: ParsedEntry[];
  mode: "local" | "model";
  degraded: boolean;
  parseMs: number;
}> {
  const started = Date.now();
  const clean = params.utterance.trim();
  const nluContext = {
    knownSkus: params.knownSkus,
    knownParties: params.knownParties,
    languageHint: params.language,
    ...(params.learned ? { learned: params.learned } : {}),
  };

  const deterministicList: ParsedEntry[] = params.existingEntry
    ? [mergeLocalClarification(clean, params.existingEntry as Partial<ParsedEntry>, nluContext)]
    : parseLocalUtterance(clean, nluContext);
  const deterministic = deterministicList[0] ?? parseLocalUtterance(clean, nluContext)[0];

  const key = params.groqApiKey?.trim();
  if (!key || !params.fetchFn) {
    return {
      parsed: deterministic,
      entries: deterministicList,
      mode: "local",
      degraded: false,
      parseMs: Date.now() - started,
    };
  }

  const budget = params.budgetMs ?? VOICE_BUDGET_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), budget);

  const systemPrompt = `${buildCounterSystemPrompt({
    knownParties: params.knownParties,
    knownSkus: params.knownSkus,
    entries: params.entries,
    languageHint: params.language,
    learned: params.learned,
  })}\n\n${JSON_RESPONSE_CONTRACT}`;

  try {
    const res = await params.fetchFn(GROQ_CHAT_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: GROQ_PARSE_MODEL,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: systemPrompt,
          },
          {
            role: "user",
            content: params.language
              ? `[language hint: ${params.language}] ${clean}`
              : clean,
          },
        ],
      }),
    });

    clearTimeout(timer);
    if (!res.ok) {
      return {
        parsed: deterministic,
        entries: deterministicList,
        mode: "local",
        degraded: true,
        parseMs: Date.now() - started,
      };
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawJson = data.choices?.[0]?.message?.content;
    if (!rawJson) {
      return {
        parsed: deterministic,
        entries: deterministicList,
        mode: "local",
        degraded: true,
        parseMs: Date.now() - started,
      };
    }
    const decoded = JSON.parse(rawJson) as Record<string, unknown>;
    const normalizedPayload = Array.isArray(decoded?.entries) ? decoded : { entries: [decoded] };
    const coerced = coerceParsedResponse(normalizedPayload);
    if (coerced.entries.length === 0) {
      return {
        parsed: deterministic,
        entries: deterministicList,
        mode: "local",
        degraded: true,
        parseMs: Date.now() - started,
      };
    }
    const primary = coerced.entries[0] ?? deterministic;
    return {
      parsed: primary,
      entries: coerced.entries,
      mode: "model",
      degraded: false,
      parseMs: Date.now() - started,
    };
  } catch {
    clearTimeout(timer);
    return {
      parsed: deterministic,
      entries: deterministicList,
      mode: "local",
      degraded: true,
      parseMs: Date.now() - started,
    };
  }
}

export function resolvePartyMetrics(
  entries: Entry[],
  partyInput: string,
  stock: StockItem[],
): {
  canonicalParty: string;
  khata: PartyKhataSummary | undefined;
  mtd: MtdAndTillDateSummary;
} {
  const existingNames = Array.from(
    new Set(entries.map((e) => e.party.trim()).filter(Boolean)),
  );
  const canonical = findCanonicalPartyName(partyInput, existingNames) || partyInput.trim();
  const partyList = computePartyBalances(entries);
  const khata = partyList.find((p) => p.party.toLowerCase() === canonical.toLowerCase());
  const mtd = computeMtdAndTillDate(entries, stock, partyList);
  return { canonicalParty: canonical, khata, mtd };
}

export function buildEntryFromParsed(params: {
  parsed: ParsedEntry;
  source: string;
  mode: "local" | "model";
  parseMs: number;
  degraded: boolean;
  state: ShopWorkspaceState;
}): {
  entry: Entry;
  bill: OrderBill;
  balanceBefore: number;
  balanceAfter: number;
  creditAlert: string;
} {
  const { parsed, source, mode, parseMs, degraded, state } = params;
  const existingNames = Array.from(
    new Set(state.entries.map((e) => e.party.trim()).filter(Boolean)),
  );
  const canonicalParty = parsed.party
    ? findCanonicalPartyName(parsed.party, existingNames) || parsed.party
    : "";

  const normalizedItems = snapshotOrderItems(
    parsed.items.map((item) => ({
      ...item,
      product: normalizeStockPhrase(item.product),
    })),
    state.stock,
  );

  const bill = computeOrderBill(normalizedItems, state.stock);
  let effectiveAmount = parsed.amount;
  let ledgerAction = parsed.ledgerAction;
  let amountOrigin: "entered" | "catalog" | undefined =
    effectiveAmount !== null ? "entered" : undefined;

  if (parsed.type === "order" && effectiveAmount === null && bill.total > 0) {
    effectiveAmount = bill.total;
    amountOrigin = "catalog";
  }

  let balanceBefore = 0;
  let balanceAfter = 0;
  if (canonicalParty) {
    const existing = resolvePartyMetrics(state.entries, canonicalParty, state.stock).khata;
    balanceBefore = existing?.netBalance ?? 0;
  }

  if (
    parsed.balanceTarget !== null &&
    parsed.balanceTarget !== undefined &&
    canonicalParty
  ) {
    const startBal =
      parsed.balanceFrom !== null && parsed.balanceFrom !== undefined
        ? parsed.balanceFrom
        : balanceBefore;
    const diff = startBal - parsed.balanceTarget;
    if (diff > 0) {
      ledgerAction = "payment_received";
      effectiveAmount = diff;
    } else if (diff < 0) {
      ledgerAction = "credit_given";
      effectiveAmount = Math.abs(diff);
    } else {
      effectiveAmount = 0;
    }
    amountOrigin = "entered";
  }

  const addsCredit =
    ledgerAction === "credit_given" || (parsed.type === "order" && Boolean(parsed.billToKhata));
  const amountDelta = effectiveAmount ?? 0;
  if (addsCredit) {
    balanceAfter = balanceBefore + amountDelta;
  } else if (ledgerAction === "payment_received") {
    balanceAfter = Math.max(0, balanceBefore - amountDelta);
  } else {
    balanceAfter = balanceBefore;
  }

  let creditAlert = "";
  if (addsCredit && balanceAfter >= state.creditAlertThreshold) {
    creditAlert = `${canonicalParty || "Customer"} net udhaar reaches Rs.${balanceAfter} (threshold Rs.${state.creditAlertThreshold}). Confirm approval before dispatching on credit.`;
  }

  const entry: Entry = {
    id: `vv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    status: "confirmed",
    type: parsed.type,
    ledgerAction,
    items: normalizedItems,
    party: canonicalParty,
    dueDate: parsed.dueDate,
    amount: effectiveAmount,
    amountOrigin,
    confidence: parsed.confidence,
    missing: parsed.missing,
    clarification: parsed.clarification,
    source,
    mode: mode === "model" ? "model" : "local",
    billToKhata: parsed.billToKhata,
    balanceFrom: parsed.balanceFrom ?? null,
    balanceTarget: parsed.balanceTarget ?? null,
    parseMs,
    degraded,
  };

  return { entry, bill, balanceBefore, balanceAfter, creditAlert };
}

/** Answers counter questions and resolves UI actions via Local RAG + optional cloud synthesis. */
export async function executeAskAiAction(params: {
  kvs: KvsAdapter;
  question: string;
  projectKey?: string;
  languageHint?: string;
  context?: Partial<AskAiContext>;
  groqApiKey?: string;
  fetchFn?: typeof fetch;
  budgetMs?: number;
}): Promise<AskAiResult> {
  const cleanQuestion = params.question.trim();
  const state = await loadWorkspaceState(params.kvs, params.projectKey);
  const askContext: AskAiContext = {
    entries: Array.isArray(params.context?.entries) ? params.context.entries : state.entries,
    stock: Array.isArray(params.context?.stock) && params.context.stock.length > 0
      ? params.context.stock
      : state.stock,
    heldBills: Array.isArray(params.context?.heldBills)
      ? params.context.heldBills
      : state.heldBills ?? [],
    languageHint: params.languageHint ?? params.context?.languageHint,
    todayIst: params.context?.todayIst ?? getIstTodayIso(),
    ...(state.learningMemory || params.context?.learned
      ? {
          learned:
            params.context?.learned ??
            selectPromptLearningHints(state.learningMemory, cleanQuestion),
        }
      : {}),
  };

  const localResult = answerLocalAskAi(cleanQuestion, askContext);
  const key = params.groqApiKey?.trim();
  if (localResult.kind === "action" || !cleanQuestion || !key || !params.fetchFn) {
    return localResult;
  }

  const budget = params.budgetMs ?? VOICE_BUDGET_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), budget);

  try {
    const groundingJson = buildAskAiGroundingContext(cleanQuestion, askContext);
    const systemPrompt = `You are VyaparVani's Kirana Counter Assistant. Answer crisply (1-3 short sentences, natural Hinglish or ${askContext.languageHint || "hinglish"}) using ONLY the verified facts in GroundedContext JSON. Keep all numbers consistent with deterministicBaseline.`;
    const res = await params.fetchFn(GROQ_CHAT_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: GROQ_PARSE_MODEL,
        temperature: 0.1,
        max_tokens: 220,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `GroundedContext:\n${groundingJson}\n\nShopkeeper question: ${cleanQuestion}` },
        ],
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return localResult;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const answer = (data.choices?.[0]?.message?.content ?? "").trim();
    if (!answer) return localResult;
    return {
      ...localResult,
      answer,
      mode: "model",
      provider: "groq",
    };
  } catch {
    clearTimeout(timer);
    return localResult;
  }
}

/** Rovo/MCP Action 1: Parse multilingual retail/distributor utterance with full stock & Khata context. */
export async function executeParseAction(params: {
  kvs: KvsAdapter;
  jira?: JiraAdapter;
  utterance: string;
  language?: string;
  projectKey?: string;
  groqApiKey?: string;
  fetchFn?: typeof fetch;
}) {
  const state = await loadWorkspaceState(params.kvs, params.projectKey);
  const ctx = derivePartyAndSkuContext(state, params.utterance);
  const result = await parseUtteranceWithBudget({
    utterance: params.utterance,
    language: params.language,
    knownParties: ctx.knownParties,
    knownSkus: ctx.knownSkus,
    entries: ctx.entries,
    learned: ctx.learned,
    groqApiKey: params.groqApiKey,
    fetchFn: params.fetchFn,
  });

  if (result.parsed.intent === "query") {
    const existingNames = Array.from(new Set(state.entries.map((e) => e.party.trim()).filter(Boolean)));
    const queryParty = result.parsed.party
      ? findCanonicalPartyName(result.parsed.party, existingNames) || result.parsed.party
      : "";
    const metrics = queryParty
      ? resolvePartyMetrics(state.entries, queryParty, state.stock)
      : null;
    const skuMatch = result.parsed.items[0]
      ? findCatalogStockItem(result.parsed.items[0].product, state.stock)
      : undefined;
    return {
      ok: true,
      intent: "query" as const,
      queryKind: result.parsed.queryKind,
      mode: result.mode,
      parseMs: result.parseMs,
      parsed: result.parsed,
      partyContext: metrics?.khata ?? null,
      stockMatch: skuMatch ?? null,
    };
  }

  const built = buildEntryFromParsed({
    parsed: result.parsed,
    source: params.utterance,
    mode: result.mode,
    parseMs: result.parseMs,
    degraded: result.degraded,
    state,
  });

  return {
    ok: true,
    intent: "entry" as const,
    mode: result.mode,
    parseMs: result.parseMs,
    parsed: result.parsed,
    bill: built.bill,
    partyBalanceBefore: built.balanceBefore,
    projectedPartyBalance: built.balanceAfter,
    creditAlert: built.creditAlert || null,
    needsClarification: result.parsed.missing.length > 0 || result.parsed.confidence < 0.7,
  };
}

/** Rovo/MCP Action 2: Inspect customer Khata balance, MTD exposure, and Jira ticket context. */
export async function executeGetPartyContextAction(params: {
  kvs: KvsAdapter;
  jira?: JiraAdapter;
  party: string;
  projectKey?: string;
}) {
  const state = await loadWorkspaceState(params.kvs, params.projectKey);
  const { canonicalParty, khata, mtd } = resolvePartyMetrics(
    state.entries,
    params.party,
    state.stock,
  );

  const mtdRow = mtd.customers.find(
    (c) => c.party.toLowerCase() === canonicalParty.toLowerCase(),
  );
  const recentEntries = state.entries
    .filter((e) => e.party.toLowerCase() === canonicalParty.toLowerCase())
    .slice(0, 8);

  let jiraIssues: JiraIssueSummary[] = [];
  if (params.jira) {
    jiraIssues = await params.jira.searchPartyIssues(
      canonicalParty,
      params.projectKey || state.defaultProjectKey || undefined,
    );
  }

  return {
    ok: true,
    party: canonicalParty,
    hasLedgerHistory: Boolean(khata),
    netBalance: khata?.netBalance ?? 0,
    creditTotal: khata?.creditTotal ?? 0,
    paidTotal: khata?.paidTotal ?? 0,
    entryCount: khata?.entryCount ?? 0,
    mtdSummary: mtdRow ?? null,
    creditAlertThreshold: state.creditAlertThreshold,
    exceedsCreditAlert: (khata?.netBalance ?? 0) >= state.creditAlertThreshold,
    recentEntries,
    jiraIssues,
  };
}

/** Rovo/MCP Action 3: Inspect SKU stock quantities, unit rate card & low-stock alerts. */
export async function executeCheckSkuStockAction(params: {
  kvs: KvsAdapter;
  sku?: string;
  projectKey?: string;
}) {
  const state = await loadWorkspaceState(params.kvs, params.projectKey);
  const lowSkus = state.stock.filter((s) => s.quantity <= s.lowThreshold);

  if (params.sku && params.sku.trim()) {
    const match = findCatalogStockItem(params.sku.trim(), state.stock);
    return {
      ok: true,
      found: Boolean(match),
      requestedSku: params.sku.trim(),
      item: match ?? null,
      lowStockCount: lowSkus.length,
      availableSkus: state.stock.map((s) => ({
        sku: s.sku,
        label: s.label,
        quantity: s.quantity,
        unit: s.unit,
        unitPrice: s.unitPrice,
      })),
    };
  }

  return {
    ok: true,
    found: true,
    totalSkus: state.stock.length,
    lowStockCount: lowSkus.length,
    lowSkus,
    stock: state.stock,
  };
}

/** Rovo/MCP Action 4: Confirm order / Udhaar in KVS, deduct stock, and create a tracked Jira issue. */
export async function executeCreateJiraOrderAction(params: {
  kvs: KvsAdapter;
  jira: JiraAdapter;
  utterance: string;
  projectKey: string;
  issueType?: string;
  groqApiKey?: string;
  fetchFn?: typeof fetch;
}) {
  const cleanProject = params.projectKey.trim().toUpperCase();
  if (!cleanProject) {
    return { ok: false, error: "projectKey is required to create a Jira order issue." };
  }

  const state = await loadWorkspaceState(params.kvs, cleanProject);
  const ctx = derivePartyAndSkuContext(state);
  const { parsed, mode, degraded, parseMs } = await parseUtteranceWithBudget({
    utterance: params.utterance,
    knownParties: ctx.knownParties,
    knownSkus: ctx.knownSkus,
    entries: ctx.entries,
    groqApiKey: params.groqApiKey,
    fetchFn: params.fetchFn,
  });

  if (parsed.intent === "query") {
    return {
      ok: false,
      needsClarification: true,
      clarification: "Yeh question lag raha hai — order ya udhaar bolkar Jira issue banaiye.",
      parsed,
    };
  }

  if (parsed.missing.length > 0 || (!parsed.party && parsed.type === "ledger")) {
    return {
      ok: false,
      needsClarification: true,
      clarification:
        parsed.clarification || "Customer name, item quantity, ya rupee amount clear nahi hai.",
      parsed,
    };
  }

  const built = buildEntryFromParsed({
    parsed,
    source: params.utterance,
    mode,
    parseMs,
    degraded,
    state,
  });

  let nextStock = state.stock;
  let lowStockWarnings = state.stock.filter((s) => s.quantity <= s.lowThreshold);
  if (built.entry.type === "order" && built.entry.items.length > 0) {
    const deduction = applyOrderStockDeduction(state.stock, built.entry.items);
    nextStock = deduction.nextStock;
    lowStockWarnings = deduction.lowStock;
    built.entry.stockDeducted = deduction.actualDeductions.length > 0;
    built.entry.stockDeductions = deduction.actualDeductions;
  }

  const payload = buildOrderIssuePayload({
    projectKey: cleanProject,
    issueType: params.issueType || "Task",
    entry: built.entry,
    bill: built.bill,
    shopName: state.shopName,
    partyBalanceBefore: built.balanceBefore,
    partyBalanceAfter: built.balanceAfter,
    creditAlert: built.creditAlert,
  });

  const created = await params.jira.createIssue(payload);
  const nextState: ShopWorkspaceState = {
    ...state,
    defaultProjectKey: cleanProject,
    entries: [built.entry, ...state.entries],
    stock: nextStock,
    jiraLinks: {
      ...state.jiraLinks,
      [built.entry.id]: created.key,
    },
  };
  await saveWorkspaceState(kvsAdapter(params.kvs), nextState, cleanProject);

  return {
    ok: true,
    issueKey: created.key,
    entry: built.entry,
    bill: built.bill,
    partyBalanceBefore: built.balanceBefore,
    partyBalanceAfter: built.balanceAfter,
    creditAlert: built.creditAlert || null,
    lowStockWarnings,
  };
}

function kvsAdapter(k: KvsAdapter): KvsAdapter {
  return k;
}

/** Rovo/MCP Action 5: Record Wasooli payment or stock update in KVS and audit-comment Jira issue. */
export async function executeRecordWasooliOrRestockAction(params: {
  kvs: KvsAdapter;
  jira?: JiraAdapter;
  utterance: string;
  issueKey?: string;
  projectKey?: string;
  groqApiKey?: string;
  fetchFn?: typeof fetch;
}) {
  const state = await loadWorkspaceState(params.kvs, params.projectKey);
  const knownSkus = state.stock.map((s) => s.sku);
  const knownParties = Array.from(new Set(state.entries.map((e) => e.party.trim()).filter(Boolean)));
  const voiceCmd = parseVoiceCommand(params.utterance, { knownSkus });

  if (voiceCmd?.kind === "update_price") {
    const targetSku = findCatalogStockItem(voiceCmd.product, state.stock);
    if (!targetSku) {
      return { ok: false, error: `SKU '${voiceCmd.product}' catalog mein nahi mila.` };
    }
    const nextStock = updateSkuPrice(state.stock, targetSku.sku, voiceCmd.price);
    await saveWorkspaceState(params.kvs, { ...state, stock: nextStock }, params.projectKey);
    const updatedItem = findCatalogStockItem(targetSku.sku, nextStock);
    if (params.issueKey && params.jira) {
      await params.jira.addComment(
        params.issueKey,
        buildAuditCommentAdf({
          heading: `Rate Card Updated: ${targetSku.label}`,
          details: [
            `New Rate: Rs.${voiceCmd.price}/${targetSku.unit}`,
            `Command: "${params.utterance}"`,
          ],
          shopName: state.shopName,
        }),
      );
    }
    return {
      ok: true,
      kind: "rate_update" as const,
      updatedSku: updatedItem ?? null,
      jiraIssueCommented: params.issueKey || null,
    };
  }

  const stockOp = parseStockOperation(params.utterance);
  if (stockOp) {
    const parsedStock = parseLocalUtterance(stockOp.cleanUtterance, { knownSkus })[0];
    if (parsedStock && parsedStock.items.length > 0) {
      const { nextStock, updated } = applyRestock(state.stock, parsedStock.items, stockOp.mode);
      if (updated.length > 0) {
        const message = updated
          .map((u) =>
            u.mode === "set"
              ? `${u.label}: ${u.prevQuantity} -> ${u.quantity} ${u.unit}`
              : `${u.label}: +${u.added} ${u.unit} (total ${u.quantity} ${u.unit})`,
          )
          .join("; ");
        await saveWorkspaceState(params.kvs, { ...state, stock: nextStock }, params.projectKey);
        if (params.issueKey && params.jira) {
          await params.jira.addComment(
            params.issueKey,
            buildAuditCommentAdf({
              heading: `Stock Adjusted: ${updated[0].sku}`,
              details: [message, `Command: "${params.utterance}"`],
              shopName: state.shopName,
            }),
          );
        }
        return {
          ok: true,
          kind: "stock_update" as const,
          sku: updated[0].sku,
          message,
          updatedItem: findCatalogStockItem(updated[0].sku, nextStock) ?? null,
          jiraIssueCommented: params.issueKey || null,
        };
      }
    }
  }

  const { parsed, mode, degraded, parseMs } = await parseUtteranceWithBudget({
    utterance: params.utterance,
    knownParties,
    knownSkus,
    entries: state.entries,
    groqApiKey: params.groqApiKey,
    fetchFn: params.fetchFn,
  });

  if (parsed.missing.length > 0 || (parsed.type === "ledger" && !parsed.party)) {
    return {
      ok: false,
      needsClarification: true,
      clarification:
        parsed.clarification || "Party naam aur amount clear bolen (e.g. 'Sharma Kirana se 500 wasooli').",
      parsed,
    };
  }

  const built = buildEntryFromParsed({
    parsed,
    source: params.utterance,
    mode,
    parseMs,
    degraded,
    state,
  });

  const nextLinks = { ...state.jiraLinks };
  if (params.issueKey) {
    nextLinks[built.entry.id] = params.issueKey.trim().toUpperCase();
  }

  await saveWorkspaceState(
    params.kvs,
    {
      ...state,
      entries: [built.entry, ...state.entries],
      jiraLinks: nextLinks,
    },
    params.projectKey,
  );

  if (params.issueKey && params.jira) {
    const label =
      built.entry.ledgerAction === "payment_received" ? "Wasooli Payment Logged" : "Khata Entry Logged";
    await params.jira.addComment(
      params.issueKey,
      buildAuditCommentAdf({
        heading: `${label}: ${built.entry.party}`,
        details: [
          `Amount: Rs.${built.entry.amount ?? 0}`,
          `Previous Balance: Rs.${built.balanceBefore} -> Updated Balance: Rs.${built.balanceAfter}`,
          `Utterance: "${params.utterance}"`,
        ],
        shopName: state.shopName,
      }),
    );
  }

  return {
    ok: true,
    kind: "ledger_update" as const,
    entry: built.entry,
    partyBalanceBefore: built.balanceBefore,
    partyBalanceAfter: built.balanceAfter,
    jiraIssueCommented: params.issueKey || null,
  };
}

/** Resolver helper: delete an entry and restore stock cleanly if it had deducted stock. */
export function removeEntryWithRollback(state: ShopWorkspaceState, entryId: string): ShopWorkspaceState {
  const target = state.entries.find((e) => e.id === entryId);
  if (!target) return state;
  const nextStock =
    target.stockDeducted && target.stockDeductions?.length
      ? applyOrderStockRollback(state.stock, target.items, target.stockDeductions).nextStock
      : state.stock;
  const nextLinks = { ...state.jiraLinks };
  delete nextLinks[entryId];
  return {
    ...state,
    entries: state.entries.filter((e) => e.id !== entryId),
    stock: nextStock,
    jiraLinks: nextLinks,
  };
}

/** Exports clean helper to build low-stock procurement Jira issue payloads from current KVS state. */
export function buildLowStockTaskForProject(state: ShopWorkspaceState, projectKey: string) {
  const lowSkus = state.stock.filter((s) => s.quantity <= s.lowThreshold);
  if (lowSkus.length === 0) return null;
  return buildLowStockIssuePayload({
    projectKey,
    shopName: state.shopName,
    lowSkus,
  });
}

export { extractPartyHintFromIssue };
