import type { HeldBillSession } from "./held-bills";
import {
  findCatalogStockItem,
  getLowStockItems,
  type StockItem,
} from "./inventory";
import {
  lookupLearnedAskAiMapping,
  type CompactLearningHints,
} from "./learning-memory";
import {
  matchFuzzyKiranaSku,
  matchFuzzyPartyName,
  parseLocalEntry,
} from "./local-nlu";
import {
  computeConfirmedOrderValue,
  computeMtdAndTillDate,
  type MtdAndTillDateSummary,
} from "./mtd";
import { getIstDate, type ParsedEntry } from "./schema";
import {
  computePartyBalances,
  findCanonicalPartyName,
  type Entry,
  type PartyKhataSummary,
} from "./store";
import { parseVoiceCommand } from "./voice-commands";

export type AskAiAction =
  | { type: "undo_last" }
  | { type: "confirm_draft"; entryId?: string }
  | { type: "switch_tab"; tab: "all" | "khata" | "stock" | "setup" }
  | { type: "toggle_theme"; theme?: "light" | "dark" }
  | { type: "hold_bill" }
  | { type: "open_bill"; entryId?: string; party?: string }
  | { type: "open_stock_add"; skuName?: string }
  | { type: "search_party"; party: string };

export type AskAiDailySummaryInput = {
  todayIso?: string;
  confirmedCount?: number;
  ordersCount?: number;
  salesBilledToday?: number;
  creditToday?: number;
  wasooliToday?: number;
  totalOutstanding?: number;
  lowStockCount?: number;
};

export type AskAiContext = {
  entries: Entry[];
  stock: StockItem[];
  partyBalances?: PartyKhataSummary[];
  mtdSummary?: MtdAndTillDateSummary;
  dailySummary?: AskAiDailySummaryInput;
  heldBills?: HeldBillSession[];
  languageHint?: string;
  todayIst?: string;
  learned?: CompactLearningHints;
};

export type AskAiResult = {
  answer: string;
  kind: NonNullable<ParsedEntry["queryKind"]> | "action";
  action?: AskAiAction;
  missingSku?: string;
  needsSkuPrompt?: boolean;
  needsClarification?: boolean;
  learnedMatch?: boolean;
  referencedParties?: string[];
  referencedSkus?: string[];
  mode: "local" | "model";
  provider: "local-ask-ai" | "ollama" | "groq" | "gemini" | "openai";
};

function entryIstDate(createdAt: string): string {
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return "";
  return getIstDate(0, d);
}

function resolveDerivedContext(context: AskAiContext) {
  const todayIso = context.todayIst || context.dailySummary?.todayIso || getIstDate(0);
  const partyBalances = context.partyBalances ?? computePartyBalances(context.entries);
  const mtdSummary =
    context.mtdSummary ?? computeMtdAndTillDate(context.entries, context.stock, partyBalances, todayIso);
  const lowStock = getLowStockItems(context.stock);

  const todayConfirmed = context.entries.filter(
    (e) => e.status === "confirmed" && entryIstDate(e.createdAt) === todayIso,
  );
  const ordersToday = todayConfirmed.filter((e) => e.type === "order");
  const computedSalesToday = ordersToday.reduce(
    (sum, e) => sum + computeConfirmedOrderValue(e, context.stock),
    0,
  );
  const computedCreditToday = todayConfirmed
    .filter((e) => e.ledgerAction === "credit_given" && e.amount)
    .reduce((sum, e) => sum + (e.amount ?? 0), 0);
  const computedWasooliToday = todayConfirmed
    .filter((e) => e.ledgerAction === "payment_received" && e.amount)
    .reduce((sum, e) => sum + (e.amount ?? 0), 0);
  const computedOutstanding = partyBalances
    .filter((p) => p.netBalance > 0)
    .reduce((sum, p) => sum + p.netBalance, 0);

  const daily = {
    todayIso,
    confirmedCount: context.dailySummary?.confirmedCount ?? todayConfirmed.length,
    ordersCount: context.dailySummary?.ordersCount ?? ordersToday.length,
    salesBilledToday: context.dailySummary?.salesBilledToday ?? computedSalesToday,
    creditToday: context.dailySummary?.creditToday ?? computedCreditToday,
    wasooliToday: context.dailySummary?.wasooliToday ?? computedWasooliToday,
    totalOutstanding: context.dailySummary?.totalOutstanding ?? computedOutstanding,
    lowStockCount: context.dailySummary?.lowStockCount ?? lowStock.length,
  };

  return {
    todayIso,
    partyBalances,
    mtdSummary,
    lowStock,
    daily,
    heldBills: context.heldBills ?? [],
  };
}

function findMatchingParty(
  rawParty: string,
  entries: Entry[],
  partyBalances: PartyKhataSummary[],
): string {
  const target = rawParty.trim();
  if (!target) return "";
  const knownNames = Array.from(
    new Set([
      ...partyBalances.map((p) => p.party),
      ...entries.map((e) => e.party.trim()).filter(Boolean),
    ]),
  );
  const canonical = findCanonicalPartyName(target, knownNames);
  if (canonical && canonical.toLowerCase() !== target.toLowerCase()) return canonical;
  const fuzzy = matchFuzzyPartyName(target, knownNames, 0.72);
  if (fuzzy) return fuzzy.matched;
  const lower = target.toLowerCase();
  const substr = knownNames.find(
    (n) => n.toLowerCase().includes(lower) || lower.includes(n.toLowerCase()),
  );
  return substr || target;
}

function findLooseWeightKg(question: string): { qtyInBaseUnit: number; label: string } | null {
  const lower = question.toLowerCase();
  if (/\b(?:aadha|adha|half)\s*(?:kg|kilo|litre|liter|ltr)?\b/.test(lower)) {
    return { qtyInBaseUnit: 0.5, label: "500g / ½" };
  }
  if (/\b(?:paav|pao|quarter)\s*(?:kg|kilo|litre|liter|ltr)?\b/.test(lower)) {
    return { qtyInBaseUnit: 0.25, label: "250g / ¼" };
  }
  const gramMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*(g|gm|gms|gram|grams|ml)\b/);
  if (gramMatch) {
    const val = Number(gramMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return { qtyInBaseUnit: val / 1000, label: `${val}${gramMatch[2]}` };
    }
  }
  const kgMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*(kg|kilo|kilos|kgs|litre|litres|ltr|packet|pkt)\b/);
  if (kgMatch) {
    const val = Number(kgMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return { qtyInBaseUnit: val, label: `${val} ${kgMatch[2]}` };
    }
  }
  return null;
}

function findStockByQuestion(question: string, stock: StockItem[]): StockItem | undefined {
  const lower = question.toLowerCase();
  // Try exact/canonical match over catalog labels/SKUs sorted longest first
  const sorted = [...stock].sort((a, b) => b.label.length - a.label.length);
  for (const item of sorted) {
    const skuLow = item.sku.toLowerCase();
    const labelClean = item.label.toLowerCase().replace(/\([^)]*\)/g, " ").trim();
    if (lower.includes(skuLow) || (labelClean && lower.includes(labelClean))) {
      return item;
    }
  }
  const tokens = lower
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3);
  const skuNames = stock.map((s) => s.sku);
  for (const tok of tokens) {
    const fuzzy = matchFuzzyKiranaSku(tok, skuNames, 0.75);
    if (fuzzy) {
      const hit = findCatalogStockItem(fuzzy.matched, stock);
      if (hit) return hit;
    }
  }
  return undefined;
}

export function answerLocalAskAi(
  question: string,
  context: AskAiContext,
  depth = 0,
): AskAiResult {
  const cleanQ = question.trim();
  const lower = cleanQ.toLowerCase();
  const { todayIso, partyBalances, mtdSummary, lowStock, daily, heldBills } =
    resolveDerivedContext(context);
  const knownSkus = context.stock.map((s) => s.sku);
  const knownPartyNames = Array.from(
    new Set([
      ...partyBalances.map((p) => p.party),
      ...context.entries.map((e) => e.party.trim()).filter(Boolean),
    ]),
  );

  if (!cleanQ) {
    return {
      answer: "Bataiye, kya poochhna hai? Stock, kisi party ka udhaar, ya aaj ka hisaab poochh sakte hain.",
      kind: "general",
      needsClarification: true,
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  if (depth === 0 && context.learned) {
    const learnedHit = lookupLearnedAskAiMapping(cleanQ, context.learned);
    if (learnedHit) {
      const resolved = answerLocalAskAi(learnedHit.resolvedQuestion, context, 1);
      return { ...resolved, learnedMatch: true };
    }
  }

  // 1. Structured UI actions first
  const cmd = parseVoiceCommand(cleanQ, { knownSkus });
  if (cmd) {
    if (cmd.kind === "undo_last") {
      return {
        answer: "Pichhla change undo kar raha hoon.",
        kind: "action",
        action: { type: "undo_last" },
        mode: "local",
        provider: "local-ask-ai",
      };
    }
    if (cmd.kind === "confirm_latest") {
      const latestDraft = context.entries.find((e) => e.status === "draft");
      return {
        answer: latestDraft
          ? `${latestDraft.party || "Latest draft"} confirm aur save kar raha hoon.`
          : "Abhi confirm karne ke liye koi pending draft nahi hai.",
        kind: "action",
        action: { type: "confirm_draft", entryId: latestDraft?.id },
        mode: "local",
        provider: "local-ask-ai",
      };
    }
    if (cmd.kind === "navigate_tab") {
      return {
        answer: `${cmd.tab === "all" ? "Orders / Hisaab" : cmd.tab} tab khol raha hoon.`,
        kind: "action",
        action: { type: "switch_tab", tab: cmd.tab },
        mode: "local",
        provider: "local-ask-ai",
      };
    }
    if (cmd.kind === "set_theme") {
      return {
        answer: `${cmd.theme === "dark" ? "Dark" : "Light"} mode chalu kar raha hoon.`,
        kind: "action",
        action: { type: "toggle_theme", theme: cmd.theme },
        mode: "local",
        provider: "local-ask-ai",
      };
    }
    if (cmd.kind === "hold_bill") {
      return {
        answer: "Current bill ko hold list mein save kar raha hoon.",
        kind: "action",
        action: { type: "hold_bill" },
        mode: "local",
        provider: "local-ask-ai",
      };
    }
    if (cmd.kind === "add_sku") {
      return {
        answer: `Stock mein '${cmd.name}' add karne ka form khol raha hoon.`,
        kind: "action",
        action: { type: "open_stock_add", skuName: cmd.name },
        mode: "local",
        provider: "local-ask-ai",
      };
    }
  }

  if (/\b(?:toggle\s+theme|theme\s+badlo|change\s+theme)\b/i.test(lower)) {
    return {
      answer: "Theme badal raha hoon.",
      kind: "action",
      action: { type: "toggle_theme" },
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  if (/\b(?:open|show|print|dikhao|kholo)\s+(?:kaccha\s+)?bill\b/i.test(lower)) {
    const matchedParty = knownPartyNames.find((p) => lower.includes(p.toLowerCase()));
    const targetOrder = context.entries.find(
      (e) =>
        e.status === "confirmed" &&
        e.type === "order" &&
        e.items.length > 0 &&
        (!matchedParty || e.party.toLowerCase() === matchedParty.toLowerCase()),
    );
    return {
      answer: targetOrder
        ? `${targetOrder.party || "Customer"} ka Kaccha Bill khol raha hoon.`
        : "Kaccha Bill kholne ke liye koi confirmed order nahi mila.",
      kind: "action",
      action: {
        type: "open_bill",
        entryId: targetOrder?.id,
        party: matchedParty || targetOrder?.party,
      },
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  const searchPartyMatch = cleanQ.match(
    /^(?:search|find|lookup|dhundo|dikhao)\s+(?:party\s+|customer\s+)?(.+)$/i,
  );
  if (searchPartyMatch) {
    const rawTarget = searchPartyMatch[1].trim();
    const resolved = findMatchingParty(rawTarget, context.entries, partyBalances);
    return {
      answer: `Khaata mein '${resolved}' search kar raha hoon.`,
      kind: "action",
      action: { type: "search_party", party: resolved },
      referencedParties: [resolved],
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  // 2. Top debtors / highest udhaar
  if (
    /\b(?:top\s+debtors?|highest\s+(?:udhaar|udhar|balance|due)|sabse\s+zyada\s+(?:udhaar|udhar|baki)|top\s+baki|pending\s+parties|zyada\s+baki)\b/i.test(
      lower,
    )
  ) {
    const pending = partyBalances.filter((p) => p.netBalance > 0);
    if (pending.length === 0) {
      return {
        answer: "Abhi kisi bhi customer par udhaar baki nahi hai.",
        kind: "party_balance",
        mode: "local",
        provider: "local-ask-ai",
      };
    }
    const top = pending.slice(0, 5);
    const listStr = top
      .map((p, i) => `${i + 1}. ${p.party}: ₹${p.netBalance.toLocaleString("en-IN")}`)
      .join(", ");
    return {
      answer: `Top debtors (${pending.length} parties, kul ₹${daily.totalOutstanding.toLocaleString("en-IN")} baki): ${listStr}.`,
      kind: "party_balance",
      referencedParties: top.map((p) => p.party),
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  // 3. Overdue deliveries & stale credit alerts
  if (
    /\b(?:overdue|due\s+date|pending\s+delivery|purana\s+baki|overdue\s+alert|aaj\s+delivery)\b/i.test(
      lower,
    )
  ) {
    const dueOrders = context.entries.filter(
      (e) => e.dueDate && e.dueDate <= todayIso && (e.status === "draft" || e.type === "order"),
    );
    const staleParties = partyBalances.filter((p) => {
      if (p.netBalance <= 0) return false;
      const updatedMs = Date.parse(p.lastUpdated);
      if (!Number.isFinite(updatedMs)) return false;
      return Date.now() - updatedMs >= 7 * 24 * 60 * 60 * 1000;
    });

    const segments: string[] = [];
    if (dueOrders.length > 0) {
      const sample = dueOrders
        .slice(0, 3)
        .map((e) => `${e.party || "Order"} (${e.dueDate})`)
        .join(", ");
      segments.push(`${dueOrders.length} due/overdue deliveries: ${sample}`);
    }
    if (staleParties.length > 0) {
      const sample = staleParties
        .slice(0, 3)
        .map((p) => `${p.party} ₹${p.netBalance.toLocaleString("en-IN")}`)
        .join(", ");
      segments.push(`${staleParties.length} purane udhaar (7+ din): ${sample}`);
    }
    const answer =
      segments.length > 0
        ? `Overdue alerts: ${segments.join(" | ")}.`
        : "Abhi koi overdue delivery ya 7+ din purana baki alert nahi hai.";
    return {
      answer,
      kind: "party_balance",
      referencedParties: staleParties.slice(0, 3).map((p) => p.party),
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  // 4. Low / out-of-stock reorder list
  if (
    /\b(?:low\s+stock|kam\s+stock|out\s+of\s+stock|khatam|reorder|mangaana|mangana|shortage)\b/i.test(
      lower,
    )
  ) {
    const outOfStock = context.stock.filter((s) => s.quantity <= 0);
    if (lowStock.length === 0) {
      return {
        answer: `Sabhi ${context.stock.length} SKUs healthy stock mein hain — abhi koi reorder item nahi hai.`,
        kind: "stock_level",
        mode: "local",
        provider: "local-ask-ai",
      };
    }
    const listStr = lowStock
      .map((s) => `${s.label}: ${s.quantity} ${s.unit}${s.quantity <= 0 ? " (OUT)" : ""}`)
      .join(", ");
    return {
      answer: `${lowStock.length} SKUs reorder ke liye low hain${
        outOfStock.length > 0 ? ` (${outOfStock.length} out of stock)` : ""
      }: ${listStr}.`,
      kind: "stock_level",
      referencedSkus: lowStock.map((s) => s.sku),
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  // 5. Held bills status
  if (/\b(?:held\s+bills?|parked\s+bills?|kitne\s+bill\s+hold)\b/i.test(lower)) {
    if (heldBills.length === 0) {
      return {
        answer: "Abhi koi bill hold par nahi hai.",
        kind: "general",
        mode: "local",
        provider: "local-ask-ai",
      };
    }
    const summary = heldBills
      .map((b) => `${b.party || b.label} (₹${b.totalEstimate})`)
      .join(", ");
    return {
      answer: `${heldBills.length} bills hold par hain: ${summary}.`,
      kind: "general",
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  // 6. Cash vs Udhaar split
  if (
    /\b(?:cash\s+vs\s+udhaar|cash\s+aur\s+udhaar|udhaar\s+vs\s+cash|payment\s+split|kitna\s+cash|cash\s+billing)\b/i.test(
      lower,
    )
  ) {
    let cashToday = 0;
    let udhaarOrderToday = 0;
    for (const e of context.entries) {
      if (e.status !== "confirmed" || entryIstDate(e.createdAt) !== todayIso) continue;
      if (e.type === "order") {
        const val = computeConfirmedOrderValue(e, context.stock);
        if (e.ledgerAction === "credit_given" || e.billToKhata) {
          udhaarOrderToday += val;
        } else {
          cashToday += val;
        }
      }
    }
    const totalOrdersToday = cashToday + udhaarOrderToday;
    const cashPct = totalOrdersToday > 0 ? Math.round((cashToday / totalOrdersToday) * 100) : 0;
    return {
      answer: `Aaj ka split: Cash orders ₹${cashToday.toLocaleString("en-IN")} (${cashPct}%), Udhaar orders ₹${udhaarOrderToday.toLocaleString("en-IN")}, Direct/Khata Udhaar ₹${daily.creditToday.toLocaleString("en-IN")}, Wasooli ₹${daily.wasooliToday.toLocaleString("en-IN")}. ${mtdSummary.monthLabel} MTD kul billing ₹${mtdSummary.billingMtd.toLocaleString("en-IN")} vs udhaar ₹${mtdSummary.udhaarMtd.toLocaleString("en-IN")}.`,
      kind: "daily_summary",
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  // 7. Loose-weight rate & quantity price lookup
  const asksRate = /\b(?:rate|price|bhav|daam|kitne\s+ka|kitne\s+ki|cost|how\s+much)\b/i.test(lower);
  const weightSpec = findLooseWeightKg(cleanQ);
  const mentionedSku = findStockByQuestion(cleanQ, context.stock);
  if ((asksRate || weightSpec) && mentionedSku) {
    if (mentionedSku.unitPrice <= 0) {
      return {
        answer: `${mentionedSku.label} ka rate abhi set nahi hai (${mentionedSku.quantity} ${mentionedSku.unit} stock mein hai).`,
        kind: "stock_level",
        referencedSkus: [mentionedSku.sku],
        mode: "local",
        provider: "local-ask-ai",
      };
    }
    if (weightSpec) {
      const calcPrice = Math.round(weightSpec.qtyInBaseUnit * mentionedSku.unitPrice);
      return {
        answer: `${weightSpec.label} ${mentionedSku.label} ka hisaab: ₹${calcPrice.toLocaleString("en-IN")} (rate ₹${mentionedSku.unitPrice}/${mentionedSku.unit}, stock ${mentionedSku.quantity} ${mentionedSku.unit}).`,
        kind: "stock_level",
        referencedSkus: [mentionedSku.sku],
        mode: "local",
        provider: "local-ask-ai",
      };
    }
    return {
      answer: `${mentionedSku.label} ka rate ₹${mentionedSku.unitPrice}/${mentionedSku.unit} hai (250g ≈ ₹${Math.round(mentionedSku.unitPrice * 0.25)}, 500g ≈ ₹${Math.round(mentionedSku.unitPrice * 0.5)}, stock ${mentionedSku.quantity} ${mentionedSku.unit}).`,
      kind: "stock_level",
      referencedSkus: [mentionedSku.sku],
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  // 8. Parse with Local NLU (Stage 1 + Stage 2 + Learned Scenarios)
  const parsed = parseLocalEntry(cleanQ, {
    knownSkus,
    knownParties: knownPartyNames,
    languageHint: context.languageHint,
    learned: context.learned,
  });

  if (parsed.intent === "query" && parsed.queryKind === "party_balance") {
    const targetRaw = parsed.party.trim();
    if (targetRaw) {
      const canonical = findMatchingParty(targetRaw, context.entries, partyBalances);
      const low = canonical.toLowerCase();
      const match =
        partyBalances.find((p) => p.partyKey === low) ??
        partyBalances.find(
          (p) => p.party.toLowerCase().includes(low) || low.includes(p.party.toLowerCase()),
        );
      const confirmedForParty = context.entries
        .filter(
          (e) =>
            e.status === "confirmed" &&
            (e.party.trim().toLowerCase() === low ||
              (match && e.party.trim().toLowerCase() === match.partyKey)),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      if (!match && confirmedForParty.length === 0) {
        const draftCount = context.entries.filter(
          (e) => e.status === "draft" && e.party.trim().toLowerCase() === low,
        ).length;
        return {
          answer:
            draftCount > 0
              ? `${canonical} ka abhi koi confirmed khata nahi hai (${draftCount} draft pending hai).`
              : `${canonical} ka abhi tak koi bill ya khata record nahi hai.`,
          kind: "party_balance",
          referencedParties: [canonical],
          mode: "local",
          provider: "local-ask-ai",
        };
      }

      const historySnippets = confirmedForParty.slice(0, 4).map((e) => {
        if (e.type === "order" && e.items.length > 0) {
          const val = computeConfirmedOrderValue(e, context.stock);
          const itemStr = e.items
            .map((it) => [it.quantity, it.unit, it.product].filter(Boolean).join(" "))
            .join(", ");
          return val > 0 ? `${itemStr} (₹${val})` : itemStr;
        }
        return e.ledgerAction === "payment_received"
          ? `Wasooli ₹${e.amount ?? 0}`
          : `Udhaar ₹${e.amount ?? 0}`;
      });
      const bal = match?.netBalance ?? 0;
      const balStr =
        bal > 0
          ? `₹${bal.toLocaleString("en-IN")} baki hai`
          : bal < 0
            ? `₹${Math.abs(bal).toLocaleString("en-IN")} advance jama hai`
            : "hisaab clear hai (₹0 baki)";
      const mtdRow = mtdSummary.customers.find((c) => c.partyKey === low);
      const mtdPart = mtdRow
        ? ` ${mtdSummary.monthLabel} MTD billing ₹${mtdRow.billingMtd.toLocaleString("en-IN")}.`
        : "";
      return {
        answer: `${canonical}: ${confirmedForParty.length} confirmed entries (${historySnippets.join("; ")}). Kul udhaar ₹${(match?.creditTotal ?? 0).toLocaleString("en-IN")}, wasooli ₹${(match?.paidTotal ?? 0).toLocaleString("en-IN")}, ${balStr}.${mtdPart}`,
        kind: "party_balance",
        referencedParties: [canonical],
        mode: "local",
        provider: "local-ask-ai",
      };
    }

    const pending = partyBalances.filter((p) => p.netBalance > 0);
    if (pending.length === 0) {
      return {
        answer: "Abhi kisi bhi party par udhaar baki nahi hai.",
        kind: "party_balance",
        mode: "local",
        provider: "local-ask-ai",
      };
    }
    return {
      answer: `Kul ${pending.length} parties par ₹${daily.totalOutstanding.toLocaleString("en-IN")} baki hai (top: ${pending[0].party} ₹${pending[0].netBalance.toLocaleString("en-IN")}).`,
      kind: "party_balance",
      referencedParties: pending.slice(0, 3).map((p) => p.party),
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  if (parsed.intent === "query" && parsed.queryKind === "stock_level") {
    const rawProd = parsed.items[0]?.product?.trim() ?? "";
    if (rawProd) {
      const found = findCatalogStockItem(rawProd, context.stock);
      if (found) {
        return {
          answer: `${found.label} stock mein ${found.quantity} ${found.unit} bacha hai (₹${found.unitPrice}/${found.unit})${
            found.quantity <= found.lowThreshold ? " — Low stock alert!" : "."
          }`,
          kind: "stock_level",
          referencedSkus: [found.sku],
          mode: "local",
          provider: "local-ask-ai",
        };
      }
      return {
        answer: `Nahi, '${rawProd}' abhi stock list mein nahi hai. Kya naya SKU add karna hai?`,
        kind: "stock_level",
        missingSku: rawProd,
        mode: "local",
        provider: "local-ask-ai",
      };
    }
    const preview = context.stock
      .slice(0, 4)
      .map((s) => `${s.sku}: ${s.quantity} ${s.unit}`)
      .join(", ");
    const lowStr =
      lowStock.length > 0
        ? ` Low stock (${lowStock.length}): ${lowStock.map((i) => `${i.sku} ${i.quantity} ${i.unit}`).join(", ")}.`
        : "";
    return {
      answer: `Kul ${context.stock.length} SKUs tracked hain (${preview}${
        context.stock.length > 4 ? ", ..." : ""
      }).${lowStr} Kaunsa SKU check karna hai?`,
      kind: "stock_level",
      needsSkuPrompt: true,
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  if (
    parsed.intent === "query" &&
    (parsed.queryKind === "daily_summary" ||
      /\b(?:aaj|today|mtd|month|mahina|summary|hisaab|hisab|sale|bikri|kamai|kitna\s+hua|dash|dashboard|bill\s+kitne)\b/i.test(
        lower,
      ))
  ) {
    return {
      answer: `Aaj ${daily.confirmedCount} confirmed entries hain: kul sale ₹${daily.salesBilledToday.toLocaleString("en-IN")}, udhaar ₹${daily.creditToday.toLocaleString("en-IN")}, wasooli ₹${daily.wasooliToday.toLocaleString("en-IN")}. ${mtdSummary.monthLabel} MTD billing ₹${mtdSummary.billingMtd.toLocaleString("en-IN")}, kul baki ₹${daily.totalOutstanding.toLocaleString("en-IN")}, low stock: ${lowStock.length} SKUs.`,
      kind: "daily_summary",
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  if (/\b(?:help|madad|kya\s+kar\s+sakte|kaise|guide|features)\b/i.test(lower)) {
    return {
      answer:
        "Aap mujhse bolkar order likhwa sakte hain, kisi customer ka khata ya rate poochh sakte hain, stock ghata-badha sakte hain, ya 'open stock', 'confirm', 'undo' bol sakte hain.",
      kind: "general",
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  // Fallback check if user simply typed a party name or SKU name
  const directParty = knownPartyNames.find((p) => p.toLowerCase() === lower);
  if (directParty) {
    return answerLocalAskAi(`${directParty} ka kitna baki hai?`, context, depth + 1);
  }
  if (mentionedSku) {
    return {
      answer: `${mentionedSku.label}: ${mentionedSku.quantity} ${mentionedSku.unit} stock mein hai (rate ₹${mentionedSku.unitPrice}/${mentionedSku.unit}).`,
      kind: "stock_level",
      referencedSkus: [mentionedSku.sku],
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  const recognizedSummaryPhrase = /\b(?:sab|overall|report|status|total|kya\s+chal|hal)\b/i.test(
    lower,
  );
  if (!recognizedSummaryPhrase) {
    return {
      answer: `Maaf kijiye, mujhe '${cleanQ}' saaf samajh nahi aaya. Kya aap kisi customer ka khata, kisi item ka stock, ya aaj ka hisaab poochh rahe hain?`,
      kind: "general",
      needsClarification: true,
      mode: "local",
      provider: "local-ask-ai",
    };
  }

  return {
    answer: `Live summary: Aaj ₹${daily.salesBilledToday.toLocaleString("en-IN")} sale (${daily.confirmedCount} entries), ${mtdSummary.monthLabel} MTD ₹${mtdSummary.billingMtd.toLocaleString("en-IN")}, kul udhaar baki ₹${daily.totalOutstanding.toLocaleString("en-IN")}, low stock ${lowStock.length} SKUs${
      heldBills.length > 0 ? `, ${heldBills.length} held bills` : ""
    }. Poochhein: 'top debtors', 'low stock', ya kisi party/item ka naam.`,
    kind: "general",
    mode: "local",
    provider: "local-ask-ai",
  };
}

export function buildAskAiGroundingContext(question: string, context: AskAiContext): string {
  const { todayIso, partyBalances, mtdSummary, lowStock, daily, heldBills } =
    resolveDerivedContext(context);
  const local = answerLocalAskAi(question, context);
  const topDebtors = partyBalances
    .filter((p) => p.netBalance > 0)
    .slice(0, 6)
    .map((p) => `${p.party}: ₹${p.netBalance} (credit ₹${p.creditTotal}, paid ₹${p.paidTotal})`);
  const lowItems = lowStock.slice(0, 10).map((s) => `${s.label}: ${s.quantity} ${s.unit} @ ₹${s.unitPrice}`);

  return JSON.stringify({
    todayIst: todayIso,
    daily,
    mtd: {
      monthLabel: mtdSummary.monthLabel,
      billingMtd: mtdSummary.billingMtd,
      udhaarMtd: mtdSummary.udhaarMtd,
      wasooliMtd: mtdSummary.wasooliMtd,
      salesBilledTillDate: mtdSummary.salesBilledTillDate,
    },
    topDebtors,
    lowStock: lowItems,
    heldBillsCount: heldBills.length,
    stockCatalog: context.stock.slice(0, 25).map((s) => ({
      sku: s.sku,
      qty: s.quantity,
      unit: s.unit,
      rate: s.unitPrice,
    })),
    deterministicBaseline: local.answer,
  });
}
