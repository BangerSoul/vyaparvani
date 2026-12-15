import type { OrderBill } from "../../src/lib/inventory";
import type { Entry } from "../../src/lib/store";
import { formatIstDateLabel, formatIstTimeLabel } from "../../src/lib/schema";

export type JiraHttpResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
};

export type JiraIssueSummary = {
  key: string;
  summary: string;
  status: string;
  created: string;
  labels: string[];
};

export type JiraAdapter = {
  createIssue(payload: Record<string, unknown>): Promise<{ key: string; id?: string }>;
  addComment(issueKey: string, adfBody: Record<string, unknown>): Promise<void>;
  getIssue(issueKey: string): Promise<JiraIssueSummary | null>;
  searchPartyIssues(party: string, projectKey?: string): Promise<JiraIssueSummary[]>;
};

type AdfNode = Record<string, unknown>;

function adfParagraph(text: string): AdfNode {
  return {
    type: "paragraph",
    content: [{ type: "text", text }],
  };
}

function adfBulletList(lines: string[]): AdfNode {
  return {
    type: "bulletList",
    content: lines.map((line) => ({
      type: "listItem",
      content: [adfParagraph(line)],
    })),
  };
}

function adfDoc(nodes: AdfNode[]): Record<string, unknown> {
  return {
    type: "doc",
    version: 1,
    content: nodes,
  };
}

/** Converts arbitrary party/category strings into safe Jira labels (`[a-z0-9-]`). */
export function toJiraLabel(prefix: string, raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug ? `${prefix}-${slug}` : prefix;
}

/** Formats itemized lines cleanly for Jira ADF descriptions and comments. */
export function formatBillLinesForJira(entry: Entry, bill?: OrderBill | null): string[] {
  if (bill && bill.lines.length > 0) {
    return bill.lines.map(
      (line) =>
        `${line.quantity} ${line.unit ? `${line.unit} ` : ""}${line.product}${line.unitPrice > 0 ? ` @ Rs.${line.unitPrice} = Rs.${line.lineTotal}` : " (rate missing)"}`,
    );
  }
  return entry.items.map(
    (item) => `${item.quantity}${item.unit ? ` ${item.unit}` : ""} ${item.product}`,
  );
}

/** Builds a Jira REST API v3 issue payload with ADF details for a confirmed order or Khata entry. */
export function buildOrderIssuePayload(params: {
  projectKey: string;
  issueType?: string;
  entry: Entry;
  bill?: OrderBill | null;
  shopName?: string;
  partyBalanceBefore?: number;
  partyBalanceAfter?: number;
  creditAlert?: string;
}): Record<string, unknown> {
  const {
    projectKey,
    issueType = "Task",
    entry,
    bill,
    shopName = "Apni Dukaan",
    partyBalanceBefore = 0,
    partyBalanceAfter = 0,
    creditAlert = "",
  } = params;

  const party = entry.party.trim() || "Cash Customer";
  const effectiveTotal = bill?.total && bill.total > 0 ? bill.total : entry.amount ?? 0;
  const intentLabel =
    entry.ledgerAction === "payment_received"
      ? "Wasooli"
      : entry.ledgerAction === "credit_given"
        ? "Udhaar"
        : entry.type === "order"
          ? "Order"
          : "Ledger";

  const amountBadge = effectiveTotal > 0 ? ` · Rs.${effectiveTotal}` : "";
  const summary = `[VyaparVani] ${party} — ${intentLabel}${amountBadge}`;

  const metaLines = [
    `Shop / Desk: ${shopName}`,
    `Customer / Party: ${party}`,
    `Entry Type: ${intentLabel}${entry.billToKhata ? " (Billed to Khata)" : ""}`,
    `Date & Time: ${formatIstDateLabel(entry.createdAt)} ${formatIstTimeLabel(entry.createdAt)} IST`,
    `Previous Khata Balance: Rs.${partyBalanceBefore} -> Updated Balance: Rs.${partyBalanceAfter}`,
    `Utterance: "${entry.source}"`,
    `Parser Mode: ${entry.mode} (${Math.round(entry.confidence * 100)}% confidence)`,
  ];
  if (creditAlert) {
    metaLines.push(`Credit Context Alert: ${creditAlert}`);
  }

  const itemLines = formatBillLinesForJira(entry, bill);
  const content: AdfNode[] = [
    adfParagraph("Tracked automatically from VyaparVani Desk (Estimate / Kaccha Bill — Not a GST Tax Invoice)."),
    adfBulletList(metaLines),
  ];

  if (itemLines.length > 0) {
    content.push(adfParagraph("Itemized SKU Summary:"));
    content.push(adfBulletList(itemLines));
  }

  const labels = ["vyaparvani", entry.type === "order" ? "vyaparvani-order" : "vyaparvani-khata"];
  if (entry.party.trim()) {
    labels.push(toJiraLabel("party", entry.party));
  }
  if (creditAlert) {
    labels.push("credit-review");
  }

  return {
    fields: {
      project: { key: projectKey.trim().toUpperCase() },
      summary: summary.slice(0, 240),
      issuetype: { name: issueType.trim() || "Task" },
      labels,
      description: adfDoc(content),
    },
  };
}

/** Builds a structured ADF comment body for Wasooli payments, order syncs, or stock updates. */
export function buildAuditCommentAdf(params: {
  heading: string;
  details: string[];
  shopName?: string;
}): Record<string, unknown> {
  const { heading, details, shopName = "Apni Dukaan" } = params;
  return adfDoc([
    adfParagraph(`${heading} (${shopName})`),
    adfBulletList(details.filter(Boolean)),
  ]);
}

/** Builds a Jira procurement issue payload for SKUs below their low-stock threshold. */
export function buildLowStockIssuePayload(params: {
  projectKey: string;
  issueType?: string;
  shopName?: string;
  lowSkus: Array<{ sku: string; label: string; quantity: number; unit: string; lowThreshold: number }>;
}): Record<string, unknown> {
  const { projectKey, issueType = "Task", shopName = "Apni Dukaan", lowSkus } = params;
  const skuList = lowSkus.map((s) => `${s.label}: ${s.quantity} ${s.unit} left (alert <= ${s.lowThreshold} ${s.unit})`);
  return {
    fields: {
      project: { key: projectKey.trim().toUpperCase() },
      summary: `[VyaparVani] Low Stock Reorder (${lowSkus.map((s) => s.sku).slice(0, 3).join(", ")})`.slice(0, 240),
      issuetype: { name: issueType.trim() || "Task" },
      labels: ["vyaparvani", "low-stock-reorder"],
      description: adfDoc([
        adfParagraph(`Low stock replenishment alert generated from ${shopName}:`),
        adfBulletList(skuList),
      ]),
    },
  };
}

/** Extracts a likely customer/party name from a Jira issue summary or party-* label. */
export function extractPartyHintFromIssue(issue: {
  summary?: string;
  labels?: string[];
} | null | undefined): string {
  if (!issue) return "";
  const summary = issue.summary?.trim() || "";
  const vvMatch = summary.match(/^\[VyaparVani\]\s+(.+?)\s+(?:—|-|·)\s+/i);
  if (vvMatch?.[1]) {
    const candidate = vvMatch[1].trim();
    if (!/^low stock/i.test(candidate)) return candidate;
  }
  const dashMatch = summary.match(/^(.+?)\s+(?:—|-|–)\s+(?:kirana|order|udhaar|wasooli|khata|bill)\b/i);
  if (dashMatch?.[1]) {
    return dashMatch[1].trim();
  }
  const partyLabel = (issue.labels || []).find((l) => l.startsWith("party-"));
  if (partyLabel) {
    return partyLabel
      .slice("party-".length)
      .split("-")
      .filter(Boolean)
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join(" ");
  }
  return "";
}

/** Escapes double quotes cleanly inside JQL text search predicates. */
export function escapeJqlText(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/"/g, '\\"').trim();
}
