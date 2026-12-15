import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DEFAULT_STOCK } from "../../src/lib/inventory";
import { computeConfirmedOrderValue } from "../../src/lib/mtd";
import { answerLocalAskAi } from "../../src/lib/local-ask-ai";
import {
  createEmptyLearningMemory,
  learnAskAiResolution,
  learnFromEntryCorrection,
  selectPromptLearningHints,
} from "../../src/lib/learning-memory";
import type { Entry } from "../../src/lib/store";
import {
  buildCounterSystemPrompt,
  createSeededSampleWorkspace,
  executeAskAiAction,
  executeCheckSkuStockAction,
  executeCreateJiraOrderAction,
  executeGetPartyContextAction,
  executeParseAction,
  executeRecordWasooliOrRestockAction,
  extractPartyHintFromIssue,
  loadWorkspaceState,
  parseUtteranceWithBudget,
  removeEntryWithRollback,
  saveWorkspaceState,
  stateStorageKey,
  type KvsAdapter,
} from "../src/counter-service";
import type { JiraAdapter, JiraIssueSummary } from "../src/jira-adf";

function createMemoryKvs(): KvsAdapter {
  const store = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return store.get(key) as T | undefined;
    },
    async set<T>(key: string, value: T) {
      store.set(key, structuredClone(value));
    },
  };
}

function createMockJira(): {
  adapter: JiraAdapter;
  createdPayloads: Array<Record<string, unknown>>;
  comments: Array<{ issueKey: string; adfBody: Record<string, unknown> }>;
} {
  const createdPayloads: Array<Record<string, unknown>> = [];
  const comments: Array<{ issueKey: string; adfBody: Record<string, unknown> }> = [];
  const issues: JiraIssueSummary[] = [];

  const adapter: JiraAdapter = {
    async createIssue(payload) {
      createdPayloads.push(payload);
      const key = `OPS-${101 + createdPayloads.length - 1}`;
      const fields = (payload.fields || {}) as { summary?: string; labels?: string[] };
      issues.unshift({
        key,
        summary: fields.summary || key,
        status: "To Do",
        created: new Date().toISOString(),
        labels: fields.labels || [],
      });
      return { key, id: String(1000 + createdPayloads.length) };
    },
    async addComment(issueKey, adfBody) {
      comments.push({ issueKey, adfBody });
    },
    async getIssue(issueKey) {
      return issues.find((i) => i.key === issueKey) || null;
    },
    async searchPartyIssues(party) {
      const lower = party.toLowerCase();
      return issues.filter((i) => i.summary.toLowerCase().includes(lower));
    },
  };

  return { adapter, createdPayloads, comments };
}

test("manifest.yml declares required Forge, Jira, Rovo Agent, and Rovo MCP modules", () => {
  const candidateA = path.resolve(process.cwd(), "manifest.yml");
  const candidateB = path.resolve(process.cwd(), "forge-app/manifest.yml");
  const manifestPath = fs.existsSync(candidateA) ? candidateA : candidateB;
  const manifest = fs.readFileSync(manifestPath, "utf8");
  for (const required of [
    "jira:projectPage",
    "jira:issuePanel",
    "rovo:agent",
    "rovo:mcp",
    "parse-distributor-utterance",
    "get-party-khata-context",
    "check-sku-stock",
    "create-jira-order",
    "record-wasooli-or-restock",
    "storage:app",
    "read:jira-work",
    "write:jira-work",
  ]) {
    assert(manifest.includes(required), `manifest.yml missing required entry: ${required}`);
  }
});

test("parseUtteranceWithBudget works zero-key across Hinglish, Kannada & Tamil and degrades cleanly on timeout", async () => {
  const offline = await parseUtteranceWithBudget({
    utterance: "Gupta store ge 5 kg akki kalisi",
  });
  assert.equal(offline.mode, "local");
  assert.equal(offline.degraded, false);
  assert.equal(offline.parsed.party, "Gupta Store");
  assert.equal(offline.parsed.items[0]?.product, "chawal (rice)");
  assert.equal(offline.parsed.items[0]?.quantity, 5);

  const tamil = await parseUtteranceWithBudget({
    utterance: "சர்மா ஸ்டோர் 4 கிலோ பருப்பு அனுப்புங்க",
  });
  assert.equal(tamil.parsed.items[0]?.quantity, 4);
  assert.equal(tamil.parsed.items[0]?.product, "dal");

  let capturedSystemPrompt = "";
  const healthyCloud = await parseUtteranceWithBudget({
    utterance: "2 kg chini Verma ji ko",
    language: "hinglish",
    knownParties: ["Verma Ji"],
    knownSkus: ["chini", "chawal"],
    groqApiKey: "gsk_test_dummy",
    fetchFn: (async (_url, init) => {
      const payload = JSON.parse(String(init?.body || "{}")) as {
        messages?: Array<{ role?: string; content?: string }>;
      };
      capturedSystemPrompt = payload.messages?.[0]?.content || "";
      return {
        ok: true,
        async json() {
          return {
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    entries: [
                      {
                        intent: "entry",
                        queryKind: null,
                        language: "hinglish",
                        billToKhata: false,
                        type: "order",
                        ledgerAction: null,
                        items: [{ product: "chini (sugar)", quantity: 2, unit: "kg" }],
                        party: "Verma Ji",
                        dueDate: "",
                        amount: null,
                        confidence: 0.95,
                        missing: [],
                        clarification: "",
                      },
                    ],
                  }),
                },
              },
            ],
          };
        },
      } as Response;
    }) as typeof fetch,
  });
  assert.equal(healthyCloud.mode, "model");
  assert.equal(healthyCloud.degraded, false);
  assert.equal(healthyCloud.parsed.party, "Verma Ji");
  assert(capturedSystemPrompt.includes("IST"), "System prompt must include IST date context");
  assert(capturedSystemPrompt.includes("Verma Ji"), "System prompt must include known party context");
  assert(capturedSystemPrompt.includes("chini"), "System prompt must include known SKU context");

  const timedOutCloud = await parseUtteranceWithBudget({
    utterance: "5 kg chawal Gupta Store ko bhej do",
    groqApiKey: "gsk_test_dummy",
    budgetMs: 25,
    fetchFn: ((_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("Aborted")));
      })) as typeof fetch,
  });
  assert.equal(timedOutCloud.mode, "local");
  assert.equal(timedOutCloud.degraded, true);
  assert.equal(timedOutCloud.parsed.party, "Gupta Store");
});

test("Rovo & MCP lifecycle: create Jira order, deduct stock, warn credit threshold, log Wasooli comment, and rollback", async () => {
  const kvs = createMemoryKvs();
  const mockJira = createMockJira();

  // 1. Parse action previews rate-card bill & balance before saving
  const preview = await executeParseAction({
    kvs,
    jira: mockJira.adapter,
    utterance: "5 kg chawal Gupta Store ko udhaar pe bhej do",
    projectKey: "OPS",
  });
  assert.equal(preview.ok, true);
  assert.equal(preview.intent, "entry");
  assert.equal(preview.bill?.total, 290);
  assert.equal(preview.projectedPartyBalance, 290);

  // 2. Create Jira order -> saves KVS entry, deducts 5 kg chawal (25 -> 20), creates OPS-101 with ADF doc
  const created = await executeCreateJiraOrderAction({
    kvs,
    jira: mockJira.adapter,
    utterance: "5 kg chawal Gupta Store ko udhaar pe bhej do",
    projectKey: "OPS",
  });
  assert.equal(created.ok, true);
  assert.equal(created.issueKey, "OPS-101");
  assert.equal(created.partyBalanceAfter, 290);
  const firstFields = mockJira.createdPayloads[0].fields as { description: { type: string; version: number } };
  assert.equal(firstFields.description.type, "doc");
  assert.equal(firstFields.description.version, 1);

  const stockAfterOrder = await executeCheckSkuStockAction({ kvs, sku: "chawal", projectKey: "OPS" });
  assert.equal(stockAfterOrder.item?.quantity, 20);

  // 3. Large Udhaar triggers creditAlertThreshold (>= 25,000)
  const heavyCredit = await executeCreateJiraOrderAction({
    kvs,
    jira: mockJira.adapter,
    utterance: "Samir Bhai ka udhaar 26000 likh do",
    projectKey: "OPS",
  });
  assert.equal(heavyCredit.ok, true);
  assert(heavyCredit.creditAlert?.includes("Samir Bhai"), "Expected credit alert warning on >= 25000 udhaar");

  // 4. Incomplete order stops for clarification instead of creating bogus Jira issue
  const incomplete = await executeCreateJiraOrderAction({
    kvs,
    jira: mockJira.adapter,
    utterance: "udhaar likh do",
    projectKey: "OPS",
  });
  assert.equal(incomplete.ok, false);
  assert.equal(incomplete.needsClarification, true);
  assert.equal(mockJira.createdPayloads.length, 2);

  // 5. Record Wasooli on OPS-101 -> updates balance (290 -> 90) & adds Jira audit comment
  const wasooli = await executeRecordWasooliOrRestockAction({
    kvs,
    jira: mockJira.adapter,
    utterance: "Gupta Store se 200 wasooli",
    issueKey: "OPS-101",
    projectKey: "OPS",
  });
  assert.equal(wasooli.ok, true);
  assert.equal(wasooli.partyBalanceAfter, 90);
  assert.equal(mockJira.comments.length, 1);
  assert.equal(mockJira.comments[0].issueKey, "OPS-101");

  // 6. Query Party Khata Context + Jira tickets via phonetic canonical name ("Sameer Bhai" -> "Samir Bhai")
  const partyCtx = await executeGetPartyContextAction({
    kvs,
    jira: mockJira.adapter,
    party: "Sameer Bhai",
    projectKey: "OPS",
  });
  assert.equal(partyCtx.party, "Samir Bhai");
  assert.equal(partyCtx.netBalance, 26000);
  assert.equal(partyCtx.exceedsCreditAlert, true);
  assert.equal(partyCtx.jiraIssues.length, 1);

  // 7. Stock update + rate update via Rovo action
  const stockSet = await executeRecordWasooliOrRestockAction({
    kvs,
    jira: mockJira.adapter,
    utterance: "chawal ka stock 45 kg kar do",
    issueKey: "OPS-101",
    projectKey: "OPS",
  });
  assert.equal(stockSet.ok, true);
  assert.equal(stockSet.updatedItem?.quantity, 45);

  // 8. Delete order restores deducted stock cleanly & extractPartyHintFromIssue parses summary
  const loaded = await loadWorkspaceState(kvs, "OPS");
  const rolledBack = removeEntryWithRollback(loaded, created.entry!.id);
  const rolledChawal = rolledBack.stock.find((s) => s.sku === "chawal");
  assert.equal(rolledChawal?.quantity, 50);
  assert.equal(
    extractPartyHintFromIssue({
      summary: "[VyaparVani] Gupta Store — Order · Rs.290",
      labels: ["vyaparvani", "party-gupta-store"],
    }),
    "Gupta Store",
  );
  assert.equal(
    extractPartyHintFromIssue({
      summary: "Gupta Store - Kirana Order",
      labels: [],
    }),
    "Gupta Store",
  );
});

test("sample store seeding, legacy state normalization, prompt construction, and Ask AI local RAG", async () => {
  const kvs = createMemoryKvs();
  const sample = createSeededSampleWorkspace("OPS");
  assert.equal(sample.shopName, "Shree Ganesh Kirana");
  assert.equal(sample.entries.length, 3);
  assert(sample.entries.every((e) => e.mode === "local"), "Sample entries must use local mode");
  assert.equal(sample.theme, "light");
  assert.deepEqual(sample.heldBills, []);
  await saveWorkspaceState(kvs, sample, "OPS");

  // Prompt construction includes IST date, glossary, live party balances, and SKUs
  const prompt = buildCounterSystemPrompt({
    knownParties: ["Gupta Store", "Samir Bhai"],
    knownSkus: sample.stock.map((s) => s.sku),
    entries: sample.entries,
    languageHint: "hinglish",
  });
  assert(prompt.includes("IST (Asia/Kolkata)"), "Prompt must include IST context");
  assert(prompt.includes("chawal (rice)"), "Prompt must include kirana glossary");
  assert(prompt.includes("Samir Bhai (bal ₹20000)"), "Prompt must include live party net balances");
  assert(prompt.includes("chawal"), "Prompt must include shop SKUs");

  // Ask AI local RAG works offline with 0 API keys
  const stockAns = await executeAskAiAction({
    kvs,
    projectKey: "OPS",
    question: "Chawal kitna baki hai?",
  });
  assert.equal(stockAns.mode, "local");
  assert(stockAns.answer.includes("25 kg bacha hai"));

  const debtorsAns = await executeAskAiAction({
    kvs,
    projectKey: "OPS",
    question: "top debtors",
  });
  assert(debtorsAns.answer.includes("Samir Bhai"));

  const actionAns = await executeAskAiAction({
    kvs,
    projectKey: "OPS",
    question: "open khata",
  });
  assert.equal(actionAns.kind, "action");
  assert.deepEqual(actionAns.action, { type: "switch_tab", tab: "khata" });

  // Legacy "demo" snapshot missing optional fields loads safely with backwards-compatible defaults
  await kvs.set(stateStorageKey("LEG"), {
    shopName: "Legacy Kirana",
    defaultProjectKey: "LEG",
    autoSyncJira: false,
    creditAlertThreshold: 15000,
    entries: [
      {
        ...sample.entries[0],
        mode: "demo",
      },
    ],
    stock: DEFAULT_STOCK,
    jiraLinks: {},
    updatedAt: new Date().toISOString(),
  });
  const migrated = await loadWorkspaceState(kvs, "LEG");
  assert.equal(migrated.entries[0]?.mode, "local");
  assert.equal(migrated.theme, "light");
  assert.equal(migrated.upiId, "");
  assert.equal(migrated.shopPhone, "");
  assert.equal(migrated.shopAddress, "");
  assert.deepEqual(migrated.heldBills, []);
  assert.deepEqual(migrated.partyPhones, {});
});

test("computeConfirmedOrderValue excludes udhaar from billed sales and counts price-only orders", () => {
  const base: Omit<Entry, "id" | "type" | "ledgerAction" | "items" | "amount" | "amountOrigin"> = {
    createdAt: new Date().toISOString(),
    status: "confirmed",
    party: "Gupta Store",
    dueDate: "",
    confidence: 0.95,
    missing: [],
    clarification: "",
    source: "test",
    mode: "local",
  };

  // 1. Pure udhaar ledger entry is excluded (0)
  const pureUdhaar: Entry = {
    ...base,
    id: "u1",
    type: "ledger",
    ledgerAction: "credit_given",
    items: [],
    amount: 20000,
    amountOrigin: "entered",
  };
  assert.equal(computeConfirmedOrderValue(pureUdhaar, DEFAULT_STOCK), 0);

  // 2. Unpriced order carrying a ledger udhaar amount is excluded (0)
  const unpricedCreditOrder: Entry = {
    ...base,
    id: "u2",
    type: "order",
    ledgerAction: "credit_given",
    items: [{ product: "special masala", quantity: 1, unit: "kg" }],
    amount: 1200,
    amountOrigin: "entered",
    billToKhata: true,
  };
  assert.equal(computeConfirmedOrderValue(unpricedCreditOrder, DEFAULT_STOCK), 0);

  // 3. Pure Wasooli entry is excluded (0)
  const wasooli: Entry = {
    ...base,
    id: "w1",
    type: "ledger",
    ledgerAction: "payment_received",
    items: [],
    amount: 500,
    amountOrigin: "entered",
  };
  assert.equal(computeConfirmedOrderValue(wasooli, DEFAULT_STOCK), 0);

  // 4. Price-only cash order ("50 rupaye ka tel") counts properly
  const priceOnlyOrder: Entry = {
    ...base,
    id: "p1",
    type: "order",
    ledgerAction: null,
    items: [{ product: "tel (oil)", quantity: 1, unit: "" }],
    amount: 50,
    amountOrigin: "entered",
  };
  assert.equal(computeConfirmedOrderValue(priceOnlyOrder, DEFAULT_STOCK), 50);

  // 5. Catalog-priced order counts from SKU rate card
  const catalogOrder: Entry = {
    ...base,
    id: "c1",
    type: "order",
    ledgerAction: null,
    items: [{ product: "chawal (rice)", quantity: 5, unit: "kg", unitPrice: 58 }],
    amount: 290,
    amountOrigin: "catalog",
  };
  assert.equal(computeConfirmedOrderValue(catalogOrder, DEFAULT_STOCK), 290);
});

test("self-learning memory adapts Local NLU, Groq prompts, and Ask AI clarity across scenarios", async () => {
  // 1. Manual SKU alias learning + Cloud LLM prompt injection + Local NLU adaptation
  let mem = createEmptyLearningMemory();
  const corrected = learnFromEntryCorrection(mem, {
    sourceUtterance: "2 kg shawal Gupta Store ko bhej do",
    originalParty: "Gupta Store",
    originalItems: [{ product: "shawal", quantity: 2, unit: "kg" }],
    correctedType: "order",
    correctedLedgerAction: null,
    correctedParty: "Gupta Store",
    correctedItems: [{ product: "chawal (rice)", quantity: 2, unit: "kg" }],
    correctedAmount: null,
    scenario: "manual_edit",
  });
  mem = corrected.nextMemory;
  assert(corrected.learnedSummary.includes("shawal"), "Must return human-readable learning note");

  const hints = selectPromptLearningHints(mem, "3 kg shawal Verma Store ko");
  const localAdapted = await parseUtteranceWithBudget({
    utterance: "3 kg shawal Verma Store ko bhej do",
    learned: hints,
  });
  assert.equal(localAdapted.parsed.items[0]?.product, "chawal (rice)");
  assert.equal(localAdapted.parsed.items[0]?.quantity, 3);

  let promptSent = "";
  await parseUtteranceWithBudget({
    utterance: "3 kg shawal Verma Store ko bhej do",
    learned: hints,
    groqApiKey: "gsk_dummy",
    fetchFn: (async (_url, init) => {
      const body = JSON.parse(String(init?.body || "{}")) as {
        messages?: Array<{ role: string; content: string }>;
      };
      promptSent = body.messages?.[0]?.content || "";
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({ entries: localAdapted.entries }) } }],
        }),
      } as Response;
    }) as typeof fetch,
  });
  assert(promptSent.includes("shawal"), "Cloud system prompt must inject learned aliases");

  // 2. Ask AI clarification & follow-up self-learning
  const unclear = answerLocalAskAi("xyzblabla", { entries: [], stock: DEFAULT_STOCK, learned: hints });
  assert.equal(unclear.needsClarification, true);
  assert(unclear.answer.includes("samajh nahi aaya"));

  const learnedAsk = learnAskAiResolution(mem, {
    unclearQuestion: "xyzblabla",
    resolvedQuestion: "Chawal kitna bacha hai?",
    kind: "stock_level",
    targetSku: "chawal",
  });
  const askHints = selectPromptLearningHints(learnedAsk.nextMemory, "xyzblabla");
  const resolvedAsk = answerLocalAskAi("xyzblabla", {
    entries: [],
    stock: DEFAULT_STOCK,
    learned: askHints,
  });
  assert.equal(resolvedAsk.learnedMatch, true);
  assert(resolvedAsk.answer.includes("25 kg bacha hai"));
});
