import Resolver from "@forge/resolver";
import api, { route } from "@forge/api";
import { kvs } from "@forge/kvs";
import {
  buildLowStockTaskForProject,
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
  resolvePartyMetrics,
  saveWorkspaceState,
  type ShopWorkspaceState,
} from "./counter-service";
import {
  buildAuditCommentAdf,
  buildOrderIssuePayload,
  escapeJqlText,
  type JiraAdapter,
  type JiraIssueSummary,
} from "./jira-adf";
import {
  applyOrderStockDeduction,
  applyOrderStockRollback,
  computeOrderBill,
  snapshotOrderItems,
} from "../../src/lib/inventory";
import {
  selectPromptLearningHints,
  type CompactLearningHints,
} from "../../src/lib/learning-memory";
import type { AskAiContext } from "../../src/lib/local-ask-ai";
import type { Entry } from "../../src/lib/store";

type ActionPayload = Record<string, unknown> & {
  context?: {
    cloudId?: string;
    moduleKey?: string;
    jira?: {
      projectKey?: string;
      issueKey?: string;
      issueId?: string;
    };
  };
};

function str(val: unknown): string {
  return typeof val === "string" ? val : "";
}

function createForgeJiraAdapter(): JiraAdapter {
  const requestJson = async (res: Awaited<ReturnType<ReturnType<typeof api.asUser>["requestJira"]>>) => {
    const text = await res.text();
    let parsed: unknown = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }
    if (!res.ok) {
      throw new Error(`Jira API ${res.status}: ${typeof parsed === "object" ? JSON.stringify(parsed) : text}`);
    }
    return parsed as Record<string, unknown>;
  };

  return {
    async createIssue(payload) {
      const res = await api.asUser().requestJira(route`/rest/api/3/issue`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await requestJson(res);
      return { key: String(data.key || ""), id: data.id ? String(data.id) : undefined };
    },

    async addComment(issueKey, adfBody) {
      const key = issueKey.trim().toUpperCase();
      const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/comment`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ body: adfBody }),
      });
      await requestJson(res);
    },

    async getIssue(issueKey) {
      const key = issueKey.trim().toUpperCase();
      const res = await api.asUser().requestJira(
        route`/rest/api/3/issue/${key}?fields=summary,status,created,labels`,
        {
          method: "GET",
          headers: { Accept: "application/json" },
        },
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        key?: string;
        fields?: {
          summary?: string;
          status?: { name?: string };
          created?: string;
          labels?: string[];
        };
      };
      if (!data?.key) return null;
      return {
        key: data.key,
        summary: data.fields?.summary || "",
        status: data.fields?.status?.name || "",
        created: data.fields?.created || "",
        labels: Array.isArray(data.fields?.labels) ? data.fields.labels : [],
      };
    },

    async searchPartyIssues(party, projectKey) {
      const term = escapeJqlText(party);
      const clauses = [`text ~ "${term}"`];
      if (projectKey?.trim()) {
        clauses.unshift(`project = "${escapeJqlText(projectKey.trim().toUpperCase())}"`);
      }
      const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          jql: `${clauses.join(" AND ")} ORDER BY created DESC`,
          maxResults: 8,
          fields: ["summary", "status", "created", "labels"],
        }),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        issues?: Array<{
          key?: string;
          fields?: {
            summary?: string;
            status?: { name?: string };
            created?: string;
            labels?: string[];
          };
        }>;
      };
      return (data.issues || []).map((issue) => ({
        key: issue.key || "",
        summary: issue.fields?.summary || "",
        status: issue.fields?.status?.name || "",
        created: issue.fields?.created || "",
        labels: Array.isArray(issue.fields?.labels) ? issue.fields.labels : [],
      }));
    },
  };
}

const kvsAdapter = {
  get: <T>(key: string) => kvs.get<T>(key),
  set: <T>(key: string, value: T) => kvs.set<T>(key, value),
};

const resolver = new Resolver();

resolver.define("getBootstrap", async (req) => {
  const ctxJira = req.context?.extension as { project?: { key?: string }; issue?: { key?: string } } | undefined;
  const issueKey = str((req.payload as { issueKey?: string } | undefined)?.issueKey) || ctxJira?.issue?.key || "";
  let projectKey =
    str((req.payload as { projectKey?: string } | undefined)?.projectKey) ||
    ctxJira?.project?.key ||
    (issueKey.includes("-") ? issueKey.split("-")[0] : "");

  if (!projectKey) {
    try {
      const projRes = await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=1`, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (projRes.ok) {
        const projJson = (await projRes.json()) as { values?: Array<{ key?: string }> };
        if (projJson.values?.[0]?.key) {
          projectKey = projJson.values[0].key;
        }
      }
    } catch {
      // ignore if user opened outside project scope without list access
    }
  }

  const state = await loadWorkspaceState(kvsAdapter, projectKey);
  const jira = createForgeJiraAdapter();

  let issueContext: JiraIssueSummary | null = null;
  let partyHint = "";
  let partyIssues: JiraIssueSummary[] = [];
  if (issueKey) {
    try {
      issueContext = await jira.getIssue(issueKey);
      partyHint = extractPartyHintFromIssue(issueContext);
      if (partyHint) {
        partyIssues = await jira.searchPartyIssues(partyHint, projectKey || state.defaultProjectKey || undefined);
      }
    } catch {
      issueContext = null;
    }
  }

  return {
    state,
    projectKey: (projectKey || state.defaultProjectKey).toUpperCase(),
    issueKey,
    issueContext,
    partyHint,
    partyIssues,
    cloudAiEnabled: Boolean(process.env.GROQ_API_KEY?.trim()),
    storageBackend: "forge-kvs",
  };
});

resolver.define("parseUtterance", async (req) => {
  const ctxJira = req.context?.extension as { project?: { key?: string } } | undefined;
  const body = (req.payload || {}) as {
    utterance?: string;
    language?: string;
    projectKey?: string;
    existingEntry?: Record<string, unknown>;
    knownParties?: string[];
    knownSkus?: string[];
    learned?: CompactLearningHints;
  };
  const projectKey = str(body.projectKey) || ctxJira?.project?.key || "";
  const state = projectKey ? await loadWorkspaceState(kvsAdapter, projectKey) : null;
  const knownParties =
    Array.isArray(body.knownParties) && body.knownParties.length > 0
      ? body.knownParties
      : state
        ? Array.from(new Set(state.entries.map((e) => e.party.trim()).filter(Boolean)))
        : undefined;
  const knownSkus =
    Array.isArray(body.knownSkus) && body.knownSkus.length > 0
      ? body.knownSkus
      : state
        ? state.stock.map((s) => s.sku)
        : undefined;
  const learned =
    body.learned ??
    (state?.learningMemory ? selectPromptLearningHints(state.learningMemory, str(body.utterance)) : undefined);

  return parseUtteranceWithBudget({
    utterance: str(body.utterance),
    language: str(body.language) || undefined,
    existingEntry: body.existingEntry,
    knownParties,
    knownSkus,
    entries: state?.entries,
    learned,
    groqApiKey: process.env.GROQ_API_KEY,
    fetchFn: fetch,
  });
});

resolver.define("askAi", async (req) => {
  const ctxJira = req.context?.extension as { project?: { key?: string } } | undefined;
  const body = (req.payload || {}) as {
    projectKey?: string;
    question?: string;
    languageHint?: string;
    context?: Partial<AskAiContext>;
  };
  const projectKey = str(body.projectKey) || ctxJira?.project?.key || "";
  return executeAskAiAction({
    kvs: kvsAdapter,
    question: str(body.question),
    projectKey,
    languageHint: str(body.languageHint) || undefined,
    context: body.context,
    groqApiKey: process.env.GROQ_API_KEY,
    fetchFn: fetch,
  });
});

resolver.define("saveState", async (req) => {
  const body = (req.payload || {}) as {
    projectKey?: string;
    state?: ShopWorkspaceState;
  };
  if (!body.state) {
    throw new Error("Missing state payload");
  }
  const saved = await saveWorkspaceState(kvsAdapter, body.state, body.projectKey);
  return { state: saved };
});

resolver.define("confirmAndSyncEntry", async (req) => {
  const body = (req.payload || {}) as {
    projectKey?: string;
    issueKey?: string;
    entry?: Entry;
    createJiraIssue?: boolean;
  };
  if (!body.entry) throw new Error("Missing entry");
  const projectKey = (body.projectKey || "").trim().toUpperCase();
  const state = await loadWorkspaceState(kvsAdapter, projectKey);
  const jira = createForgeJiraAdapter();

  const entry: Entry = {
    ...body.entry,
    mode: body.entry.mode === "model" ? "model" : "local",
    status: "confirmed",
    items: body.entry.type === "order" ? snapshotOrderItems(body.entry.items, state.stock) : body.entry.items,
  };

  let nextStock = state.stock;
  if (entry.type === "order" && entry.items.length > 0 && !entry.stockDeducted) {
    const deduction = applyOrderStockDeduction(state.stock, entry.items);
    nextStock = deduction.nextStock;
    entry.stockDeducted = deduction.actualDeductions.length > 0;
    entry.stockDeductions = deduction.actualDeductions;
  }

  const bill = entry.type === "order" ? computeOrderBill(entry.items, nextStock) : null;
  if (entry.type === "order" && (entry.amount === null || entry.amountOrigin === "catalog") && bill && bill.total > 0) {
    entry.amount = bill.total;
    entry.amountOrigin = "catalog";
  }

  const metrics = entry.party ? resolvePartyMetrics(state.entries, entry.party, nextStock) : null;
  const partyBefore = metrics?.khata?.netBalance ?? 0;
  const delta = entry.amount ?? bill?.total ?? 0;
  const addsCredit = entry.ledgerAction === "credit_given" || (entry.type === "order" && Boolean(entry.billToKhata));
  const partyAfter = addsCredit
    ? partyBefore + delta
    : entry.ledgerAction === "payment_received"
      ? Math.max(0, partyBefore - delta)
      : partyBefore;

  const existingIdx = state.entries.findIndex((e) => e.id === entry.id);
  const nextEntries =
    existingIdx >= 0
      ? state.entries.map((e, i) => (i === existingIdx ? entry : e))
      : [entry, ...state.entries];

  let syncedIssueKey = state.jiraLinks[entry.id] || "";
  if (body.issueKey && !syncedIssueKey) {
    await jira.addComment(
      body.issueKey,
      buildAuditCommentAdf({
        heading: `Synced Entry for ${entry.party || "Counter"}`,
        details: [
          `Amount: Rs.${delta}`,
          `Updated Party Khata Balance: Rs.${partyAfter}`,
          `Utterance: "${entry.source}"`,
        ],
        shopName: state.shopName,
      }),
    );
    syncedIssueKey = body.issueKey.trim().toUpperCase();
  } else if (body.createJiraIssue && projectKey && !syncedIssueKey) {
    const created = await jira.createIssue(
      buildOrderIssuePayload({
        projectKey,
        entry,
        bill,
        shopName: state.shopName,
        partyBalanceBefore: partyBefore,
        partyBalanceAfter: partyAfter,
      }),
    );
    syncedIssueKey = created.key;
  }

  const nextState = await saveWorkspaceState(
    kvsAdapter,
    {
      ...state,
      entries: nextEntries,
      stock: nextStock,
      jiraLinks: syncedIssueKey
        ? { ...state.jiraLinks, [entry.id]: syncedIssueKey }
        : state.jiraLinks,
    },
    projectKey,
  );

  return { state: nextState, syncedIssueKey };
});

resolver.define("deleteEntry", async (req) => {
  const body = (req.payload || {}) as { projectKey?: string; entryId?: string };
  const state = await loadWorkspaceState(kvsAdapter, body.projectKey);
  const next = removeEntryWithRollback(state, str(body.entryId));
  const saved = await saveWorkspaceState(kvsAdapter, next, body.projectKey);
  return { state: saved };
});

resolver.define("revertEntryToDraft", async (req) => {
  const body = (req.payload || {}) as { projectKey?: string; entryId?: string };
  const state = await loadWorkspaceState(kvsAdapter, body.projectKey);
  const target = state.entries.find((e) => e.id === body.entryId);
  if (!target) return { state };
  const nextStock =
    target.stockDeducted && target.stockDeductions?.length
      ? applyOrderStockRollback(state.stock, target.items, target.stockDeductions).nextStock
      : state.stock;
  const nextEntries = state.entries.map((e) =>
    e.id === target.id
      ? { ...e, status: "draft" as const, stockDeducted: false, stockDeductions: undefined }
      : e,
  );
  const saved = await saveWorkspaceState(
    kvsAdapter,
    { ...state, entries: nextEntries, stock: nextStock },
    body.projectKey,
  );
  return { state: saved };
});

resolver.define("createLowStockTask", async (req) => {
  const body = (req.payload || {}) as { projectKey?: string };
  const projectKey = str(body.projectKey).trim().toUpperCase();
  if (!projectKey) throw new Error("Project key is required");
  const state = await loadWorkspaceState(kvsAdapter, projectKey);
  const payload = buildLowStockTaskForProject(state, projectKey);
  if (!payload) return { created: false, reason: "No low-stock SKUs right now." };
  const jira = createForgeJiraAdapter();
  const res = await jira.createIssue(payload);
  return { created: true, issueKey: res.key };
});

resolver.define("searchPartyJiraIssues", async (req) => {
  const body = (req.payload || {}) as { party?: string; projectKey?: string };
  const jira = createForgeJiraAdapter();
  const issues = await jira.searchPartyIssues(str(body.party), str(body.projectKey) || undefined);
  return { issues };
});

resolver.define("seedSampleWorkspace", async (req) => {
  const body = (req.payload || {}) as { projectKey?: string };
  const sample = createSeededSampleWorkspace(str(body.projectKey));
  const saved = await saveWorkspaceState(kvsAdapter, sample, body.projectKey);
  return { state: saved };
});

export const handler = resolver.getDefinitions();

export async function parseUtteranceAction(payload: ActionPayload) {
  return executeParseAction({
    kvs: kvsAdapter,
    jira: createForgeJiraAdapter(),
    utterance: str(payload.utterance),
    language: str(payload.language) || undefined,
    projectKey: payload.context?.jira?.projectKey,
    groqApiKey: process.env.GROQ_API_KEY,
    fetchFn: fetch,
  });
}

export async function getPartyContextAction(payload: ActionPayload) {
  return executeGetPartyContextAction({
    kvs: kvsAdapter,
    jira: createForgeJiraAdapter(),
    party: str(payload.party),
    projectKey: str(payload.projectKey) || payload.context?.jira?.projectKey,
  });
}

export async function checkSkuStockAction(payload: ActionPayload) {
  return executeCheckSkuStockAction({
    kvs: kvsAdapter,
    sku: str(payload.sku) || undefined,
    projectKey: payload.context?.jira?.projectKey,
  });
}

export async function createJiraOrderAction(payload: ActionPayload) {
  return executeCreateJiraOrderAction({
    kvs: kvsAdapter,
    jira: createForgeJiraAdapter(),
    utterance: str(payload.utterance),
    projectKey: str(payload.projectKey) || payload.context?.jira?.projectKey || "",
    issueType: str(payload.issueType) || "Task",
    groqApiKey: process.env.GROQ_API_KEY,
    fetchFn: fetch,
  });
}

export async function recordWasooliAction(payload: ActionPayload) {
  return executeRecordWasooliOrRestockAction({
    kvs: kvsAdapter,
    jira: createForgeJiraAdapter(),
    utterance: str(payload.utterance),
    issueKey: str(payload.issueKey) || payload.context?.jira?.issueKey || undefined,
    projectKey: payload.context?.jira?.projectKey,
    groqApiKey: process.env.GROQ_API_KEY,
    fetchFn: fetch,
  });
}
