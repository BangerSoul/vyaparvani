import { mergeDemoClarification, parseDemoUtterance } from "../../src/lib/demo-parser";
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
import { computeMtdAndTillDate, type MtdAndTillDateSummary } from "../../src/lib/mtd";
import { coerceParsedResponse, type ParsedEntry } from "../../src/lib/schema";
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

export type ShopWorkspaceState = {
  shopName: string;
  businessLogoDataUrl?: string;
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

export function createInitialWorkspaceState(projectKey = ""): ShopWorkspaceState {
  return {
    shopName: "Apni Dukaan",
    businessLogoDataUrl: "",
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
    defaultProjectKey: (existing.defaultProjectKey ?? projectKey ?? "").trim().toUpperCase(),
    entries: Array.isArray(existing.entries) ? existing.entries : base.entries,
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
    defaultProjectKey: (state.defaultProjectKey || projectKey || "").trim().toUpperCase(),
    updatedAt: new Date().toISOString(),
  };
  await kvs.set(stateStorageKey(projectKey || next.defaultProjectKey), next);
  return next;
}

export function createSeededDemoWorkspace(projectKey = ""): ShopWorkspaceState {
  const now = Date.now();
  const isoAt = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();
  const base = createInitialWorkspaceState(projectKey);
  base.shopName = "Shree Ganesh Kirana";
  base.entries = [
    {
      id: "demo-1",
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
      mode: "demo",
      billToKhata: true,
    },
    {
      id: "demo-2",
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
      mode: "demo",
    },
    {
      id: "demo-3",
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
      mode: "demo",
    },
  ];
  return base;
}

/** Finds matching SKU inside stock catalog via shared normalizeSkuKey + substring fallback. */
export function findCatalogStockItem(query: string, stock: StockItem[]): StockItem | undefined {
  const skuKey = normalizeSkuKey(query);
  if (skuKey) {
    const exact = stock.find((s) => s.sku.toLowerCase() === skuKey.toLowerCase());
    if (exact) return exact;
  }
  const lower = query.trim().toLowerCase();
  return stock.find(
    (s) => s.sku.toLowerCase().includes(lower) || s.label.toLowerCase().includes(lower),
  );
}

/** Races optional Groq JSON parse against VOICE_BUDGET_MS, always falling back to deterministic engine. */
export async function parseUtteranceWithBudget(params: {
  utterance: string;
  language?: string;
  existingEntry?: Record<string, unknown>;
  groqApiKey?: string;
  fetchFn?: typeof fetch;
  budgetMs?: number;
}): Promise<{
  parsed: ParsedEntry;
  entries: ParsedEntry[];
  mode: "demo" | "model";
  degraded: boolean;
  parseMs: number;
}> {
  const started = Date.now();
  const clean = params.utterance.trim();

  const deterministicList: ParsedEntry[] = params.existingEntry
    ? [mergeDemoClarification(clean, params.existingEntry as Partial<ParsedEntry>)]
    : parseDemoUtterance(clean);
  const deterministic = deterministicList[0] ?? parseDemoUtterance(clean)[0];

  const key = params.groqApiKey?.trim();
  if (!key || !params.fetchFn) {
    return {
      parsed: deterministic,
      entries: deterministicList,
      mode: "demo",
      degraded: false,
      parseMs: Date.now() - started,
    };
  }

  const budget = params.budgetMs ?? VOICE_BUDGET_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), budget);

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
            content:
              "You extract Indian retail / kirana voice utterances into JSON `{ \"entries\": [...] }` where each item has keys: intent ('entry'|'query'), queryKind ('party_balance'|'stock_level'|'daily_summary'|'general'|null), language, billToKhata (boolean), type ('order'|'ledger'), ledgerAction ('credit_given'|'payment_received'|null), items ([{product,quantity,unit}]), party, dueDate, amount (number|null), confidence (0..1), missing (string[]), clarification (string). Keep party/product spelling clean.",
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
        mode: "demo",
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
        mode: "demo",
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
        mode: "demo",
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
      mode: "demo",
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
  mode: "demo" | "model";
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
    mode,
    billToKhata: parsed.billToKhata,
    balanceFrom: parsed.balanceFrom ?? null,
    balanceTarget: parsed.balanceTarget ?? null,
    parseMs,
    degraded,
  };

  return { entry, bill, balanceBefore, balanceAfter, creditAlert };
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
  const result = await parseUtteranceWithBudget({
    utterance: params.utterance,
    language: params.language,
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
  const { parsed, mode, degraded, parseMs } = await parseUtteranceWithBudget({
    utterance: params.utterance,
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
    const parsedStock = parseDemoUtterance(stockOp.cleanUtterance)[0];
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
