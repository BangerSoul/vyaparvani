import { mergeDemoClarification, parseDemoUtterance } from "@/lib/demo-parser";
import {
  DEFAULT_STOCK,
  applyOrderStockDeduction,
  applyOrderStockRollback,
  computeOrderBill,
  snapshotOrderItems,
  type StockItem,
} from "@/lib/inventory";
import { computePartyBalances, type Entry } from "@/lib/store";
import type { ParsedEntry } from "@/lib/schema";

export type JiraIssueSummary = {
  key: string;
  summary: string;
  status: string;
  created: string;
  labels: string[];
};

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

export type BootstrapData = {
  mode: "forge" | "local-preview";
  moduleKey: string;
  projectKey: string;
  issueKey: string;
  issueContext: JiraIssueSummary | null;
  partyHint: string;
  partyIssues: JiraIssueSummary[];
  cloudAiEnabled: boolean;
  storageBackend: string;
  state: ShopWorkspaceState;
};

const PREVIEW_STATE_KEY = "vyaparvani.forge.preview.v1";

function createEmptyPreviewState(projectKey = "OPS"): ShopWorkspaceState {
  return {
    shopName: "Apni Dukaan",
    businessLogoDataUrl: "",
    defaultProjectKey: projectKey,
    autoSyncJira: true,
    creditAlertThreshold: 25000,
    entries: [],
    stock: DEFAULT_STOCK.map((s) => ({ ...s })),
    jiraLinks: {},
    updatedAt: new Date().toISOString(),
  };
}

function loadPreviewState(projectKey = "OPS"): ShopWorkspaceState {
  try {
    const raw = window.localStorage.getItem(PREVIEW_STATE_KEY);
    if (!raw) return createEmptyPreviewState(projectKey);
    const parsed = JSON.parse(raw) as Partial<ShopWorkspaceState>;
    const base = createEmptyPreviewState(projectKey);
    return {
      ...base,
      ...parsed,
      entries: Array.isArray(parsed.entries) ? parsed.entries : base.entries,
      stock: Array.isArray(parsed.stock) && parsed.stock.length > 0 ? parsed.stock : base.stock,
      jiraLinks: parsed.jiraLinks && typeof parsed.jiraLinks === "object" ? parsed.jiraLinks : {},
    };
  } catch {
    return createEmptyPreviewState(projectKey);
  }
}

function savePreviewState(state: ShopWorkspaceState): ShopWorkspaceState {
  const next = { ...state, updatedAt: new Date().toISOString() };
  try {
    window.localStorage.setItem(PREVIEW_STATE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

function createDemoState(projectKey = "OPS"): ShopWorkspaceState {
  const now = Date.now();
  const iso = (mins: number) => new Date(now - mins * 60_000).toISOString();
  const base = createEmptyPreviewState(projectKey);
  base.shopName = "Shree Ganesh Kirana";
  base.entries = [
    {
      id: "demo-1",
      createdAt: iso(110),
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
      createdAt: iso(60),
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
      createdAt: iso(15),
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
  base.jiraLinks = {
    "demo-1": `${projectKey}-101`,
    "demo-2": `${projectKey}-102`,
  };
  return base;
}

let inForgeRuntime = false;
let forgeBridgeMod: typeof import("@forge/bridge") | null = null;

async function getForgeBridge(): Promise<typeof import("@forge/bridge") | null> {
  if (typeof window === "undefined") return null;
  if (forgeBridgeMod) return forgeBridgeMod;
  const hasHost =
    Boolean((window as unknown as { __bridge?: unknown }).__bridge) ||
    window.parent !== window ||
    /atlassian\.net|jira\.com/i.test(document.referrer);
  if (!hasHost) return null;
  try {
    forgeBridgeMod = await import("@forge/bridge");
    return forgeBridgeMod;
  } catch {
    return null;
  }
}

async function getForgeContextWithTimeout(): Promise<Record<string, unknown> | null> {
  if (typeof window === "undefined") return null;
  try {
    const bridge = await getForgeBridge();
    if (!bridge) return null;
    const ctx = await Promise.race<Record<string, unknown> | null>([
      bridge.view.getContext() as unknown as Promise<Record<string, unknown>>,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
    ]);
    if (ctx && typeof ctx === "object" && (ctx.cloudId || ctx.moduleKey || ctx.extension)) {
      inForgeRuntime = true;
      return ctx;
    }
    return null;
  } catch {
    return null;
  }
}

async function invokeForge<T>(fnKey: string, payload: Record<string, unknown>): Promise<T> {
  const bridge = await getForgeBridge();
  if (!bridge) throw new Error("Forge bridge unavailable");
  return (await bridge.invoke(fnKey, payload)) as T;
}

export async function bootstrapForgeApp(): Promise<BootstrapData> {
  const ctx = await getForgeContextWithTimeout();
  const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
  const queryView = params.get("view") === "issue" ? "vyaparvani-issue-panel" : "vyaparvani-counter-page";
  const queryProject = (params.get("projectKey") || "OPS").toUpperCase();
  const queryIssue = (params.get("issueKey") || (queryView === "vyaparvani-issue-panel" ? "OPS-101" : "")).toUpperCase();

  if (ctx) {
    const ext = (ctx.extension as { project?: { key?: string }; issue?: { key?: string } } | undefined) || {};
    const moduleKey = String(ctx.moduleKey || queryView);
    const projectKey = String(ext.project?.key || queryProject);
    const issueKey = String(ext.issue?.key || "");
    const res = await invokeForge<Omit<BootstrapData, "mode" | "moduleKey">>("getBootstrap", { projectKey, issueKey });
    return {
      mode: "forge",
      moduleKey,
      projectKey: res.projectKey || projectKey,
      issueKey: res.issueKey || issueKey,
      issueContext: res.issueContext ?? null,
      partyHint: res.partyHint || "",
      partyIssues: Array.isArray(res.partyIssues) ? res.partyIssues : [],
      cloudAiEnabled: Boolean(res.cloudAiEnabled),
      storageBackend: res.storageBackend || "forge-kvs",
      state: res.state,
    };
  }

  inForgeRuntime = false;
  const previewState = loadPreviewState(queryProject);
  return {
    mode: "local-preview",
    moduleKey: queryView,
    projectKey: previewState.defaultProjectKey || queryProject,
    issueKey: queryIssue,
    issueContext: queryIssue
      ? {
          key: queryIssue,
          summary: "[VyaparVani] Gupta Store — Udhaar · Rs.290",
          status: "In Progress",
          created: previewState.updatedAt,
          labels: ["vyaparvani", "party-gupta-store"],
        }
      : null,
    partyHint: queryIssue ? "Gupta Store" : "",
    partyIssues: queryIssue
      ? [
          {
            key: queryIssue,
            summary: "[VyaparVani] Gupta Store — Udhaar · Rs.290",
            status: "In Progress",
            created: previewState.updatedAt,
            labels: ["vyaparvani", "party-gupta-store"],
          },
        ]
      : [],
    cloudAiEnabled: false,
    storageBackend: "preview-localStorage",
    state: previewState,
  };
}

export async function parseUtteranceRpc(params: {
  utterance: string;
  language?: string;
  existingEntry?: Record<string, unknown>;
}): Promise<{
  parsed: ParsedEntry;
  entries: ParsedEntry[];
  mode: "demo" | "model";
  degraded: boolean;
  parseMs: number;
}> {
  if (inForgeRuntime) {
    return invokeForge("parseUtterance", params);
  }
  const started = Date.now();
  const list = params.existingEntry
    ? [mergeDemoClarification(params.utterance, params.existingEntry as Partial<ParsedEntry>)]
    : parseDemoUtterance(params.utterance);
  return {
    parsed: list[0],
    entries: list,
    mode: "demo",
    degraded: false,
    parseMs: Date.now() - started,
  };
}

export async function saveWorkspaceStateRpc(projectKey: string, state: ShopWorkspaceState): Promise<ShopWorkspaceState> {
  if (inForgeRuntime) {
    const res = await invokeForge<{ state: ShopWorkspaceState }>("saveState", { projectKey, state });
    return res.state;
  }
  return savePreviewState(state);
}

export async function confirmAndSyncEntryRpc(params: {
  projectKey: string;
  issueKey?: string;
  entry: Entry;
  createJiraIssue?: boolean;
}): Promise<{ state: ShopWorkspaceState; syncedIssueKey: string }> {
  if (inForgeRuntime) {
    return invokeForge<{ state: ShopWorkspaceState; syncedIssueKey: string }>("confirmAndSyncEntry", params);
  }

  const state = loadPreviewState(params.projectKey || "OPS");
  const entry: Entry = {
    ...params.entry,
    status: "confirmed",
    items: params.entry.type === "order" ? snapshotOrderItems(params.entry.items, state.stock) : params.entry.items,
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

  const idx = state.entries.findIndex((e) => e.id === entry.id);
  const nextEntries =
    idx >= 0 ? state.entries.map((e, i) => (i === idx ? entry : e)) : [entry, ...state.entries];

  let syncedIssueKey = state.jiraLinks[entry.id] || "";
  if (params.issueKey) {
    syncedIssueKey = params.issueKey.toUpperCase();
  } else if (params.createJiraIssue && !syncedIssueKey) {
    const nextNum = 101 + Object.keys(state.jiraLinks).length;
    syncedIssueKey = `${(params.projectKey || "OPS").toUpperCase()}-${nextNum}`;
  }

  const saved = savePreviewState({
    ...state,
    entries: nextEntries,
    stock: nextStock,
    jiraLinks: syncedIssueKey ? { ...state.jiraLinks, [entry.id]: syncedIssueKey } : state.jiraLinks,
  });
  return { state: saved, syncedIssueKey };
}

export async function deleteEntryRpc(projectKey: string, entryId: string): Promise<ShopWorkspaceState> {
  if (inForgeRuntime) {
    const res = await invokeForge<{ state: ShopWorkspaceState }>("deleteEntry", { projectKey, entryId });
    return res.state;
  }
  const state = loadPreviewState(projectKey);
  const target = state.entries.find((e) => e.id === entryId);
  const nextStock =
    target?.stockDeducted && target.stockDeductions?.length
      ? applyOrderStockRollback(state.stock, target.items, target.stockDeductions).nextStock
      : state.stock;
  const nextLinks = { ...state.jiraLinks };
  delete nextLinks[entryId];
  return savePreviewState({
    ...state,
    entries: state.entries.filter((e) => e.id !== entryId),
    stock: nextStock,
    jiraLinks: nextLinks,
  });
}

export async function revertEntryToDraftRpc(projectKey: string, entryId: string): Promise<ShopWorkspaceState> {
  if (inForgeRuntime) {
    const res = await invokeForge<{ state: ShopWorkspaceState }>("revertEntryToDraft", { projectKey, entryId });
    return res.state;
  }
  const state = loadPreviewState(projectKey);
  const target = state.entries.find((e) => e.id === entryId);
  if (!target) return state;
  const nextStock =
    target.stockDeducted && target.stockDeductions?.length
      ? applyOrderStockRollback(state.stock, target.items, target.stockDeductions).nextStock
      : state.stock;
  return savePreviewState({
    ...state,
    entries: state.entries.map((e) =>
      e.id === entryId ? { ...e, status: "draft", stockDeducted: false, stockDeductions: undefined } : e,
    ),
    stock: nextStock,
  });
}

export async function createLowStockTaskRpc(projectKey: string): Promise<{ created: boolean; issueKey?: string; reason?: string }> {
  if (inForgeRuntime) {
    return invokeForge("createLowStockTask", { projectKey });
  }
  const state = loadPreviewState(projectKey);
  const low = state.stock.filter((s) => s.quantity <= s.lowThreshold);
  if (low.length === 0) return { created: false, reason: "No low-stock SKUs right now." };
  return { created: true, issueKey: `${(projectKey || "OPS").toUpperCase()}-LOW-${Date.now().toString().slice(-3)}` };
}

export async function searchPartyJiraIssuesRpc(party: string, projectKey: string): Promise<JiraIssueSummary[]> {
  if (!party.trim()) return [];
  if (inForgeRuntime) {
    const res = await invokeForge<{ issues: JiraIssueSummary[] }>("searchPartyJiraIssues", { party, projectKey });
    return Array.isArray(res.issues) ? res.issues : [];
  }
  const bal = computePartyBalances(loadPreviewState(projectKey).entries).find(
    (b) => b.party.toLowerCase() === party.toLowerCase(),
  );
  if (!bal) return [];
  return [
    {
      key: `${(projectKey || "OPS").toUpperCase()}-KHA`,
      summary: `[VyaparVani] ${bal.party} — Active Net Balance Rs.${bal.netBalance}`,
      status: "Open",
      created: bal.lastUpdated,
      labels: ["vyaparvani"],
    },
  ];
}

export async function seedDemoWorkspaceRpc(projectKey: string): Promise<ShopWorkspaceState> {
  if (inForgeRuntime) {
    const res = await invokeForge<{ state: ShopWorkspaceState }>("seedDemoWorkspace", { projectKey });
    return res.state;
  }
  return savePreviewState(createDemoState(projectKey || "OPS"));
}

export function openExternalOrJiraUrl(url: string): void {
  if (inForgeRuntime) {
    getForgeBridge()
      .then((bridge) => (bridge ? bridge.router.open(url) : Promise.reject(new Error("no bridge"))))
      .catch(() => {
        window.open(url, "_blank", "noopener,noreferrer");
      });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
