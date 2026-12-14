import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  executeCheckSkuStockAction,
  executeCreateJiraOrderAction,
  executeGetPartyContextAction,
  executeParseAction,
  executeRecordWasooliOrRestockAction,
  extractPartyHintFromIssue,
  loadWorkspaceState,
  parseUtteranceWithBudget,
  removeEntryWithRollback,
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
  assert.equal(offline.mode, "demo");
  assert.equal(offline.degraded, false);
  assert.equal(offline.parsed.party, "Gupta Store");
  assert.equal(offline.parsed.items[0]?.product, "chawal (rice)");
  assert.equal(offline.parsed.items[0]?.quantity, 5);

  const tamil = await parseUtteranceWithBudget({
    utterance: "சர்மா ஸ்டோர் 4 கிலோ பருப்பு அனுப்புங்க",
  });
  assert.equal(tamil.parsed.items[0]?.quantity, 4);
  assert.equal(tamil.parsed.items[0]?.product, "dal");

  const healthyGroq = await parseUtteranceWithBudget({
    utterance: "2 kg chini Verma ji ko",
    groqApiKey: "gsk_test_dummy",
    fetchFn: (async () =>
      ({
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
      }) as Response) as typeof fetch,
  });
  assert.equal(healthyGroq.mode, "model");
  assert.equal(healthyGroq.degraded, false);
  assert.equal(healthyGroq.parsed.party, "Verma Ji");

  const timedOutGroq = await parseUtteranceWithBudget({
    utterance: "5 kg chawal Gupta Store ko bhej do",
    groqApiKey: "gsk_test_dummy",
    budgetMs: 25,
    fetchFn: ((_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("Aborted")));
      })) as typeof fetch,
  });
  assert.equal(timedOutGroq.mode, "demo");
  assert.equal(timedOutGroq.degraded, true);
  assert.equal(timedOutGroq.parsed.party, "Gupta Store");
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
