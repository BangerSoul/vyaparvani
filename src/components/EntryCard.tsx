"use client";

import { memo, useMemo, useState } from "react";
import type { Entry } from "@/lib/store";
import { formatIstTimeLabel, type EntryItem, type LedgerAction } from "@/lib/schema";
import { computeOrderBill, DEFAULT_STOCK, type StockItem } from "@/lib/inventory";
import { buildEntryWhatsAppUrl } from "@/lib/share";
import { PauseCircleIcon, SpeakerIcon } from "@/components/Icons";

type Props = {
  entry: Entry;
  stock?: StockItem[];
  isClarifying?: boolean;
  isHighlighted?: boolean;
  partyPhone?: string;
  upiId?: string;
  onUpdate: (id: string, patch: Partial<Entry>) => void;
  onDelete: (id: string) => void;
  onConfirm: (id: string) => void;
  onClarify: (entry: Entry) => void;
  onQuickClarify?: (entry: Entry, reply: string) => void;
  onOpenBill?: (entry: Entry) => void;
  onAddBillToKhata?: (id: string, billTotal: number) => void;
  onToggleBillToKhata?: (entry: Entry) => void;
  onSetItemRate?: (idx: number, unitPrice: number) => void;
  onHoldDraft?: (entry: Entry) => void;
  onSpeak?: (entry: Entry) => void;
};

type EditDraft = {
  type: "order" | "ledger";
  ledgerAction: LedgerAction;
  party: string;
  items: EntryItem[];
  amount: number | null;
  amountOrigin?: "entered" | "catalog";
  dueDate: string;
};

function computeMissingFromFields(draft: EditDraft): string[] {
  const missing: string[] = [];
  if (!draft.party.trim()) {
    missing.push("party");
  }
  if (draft.type === "order") {
    if (draft.items.length === 0 && draft.amount === null) {
      missing.push("items");
    } else {
      if (draft.items.some((it) => !it.product.trim())) {
        missing.push("product");
      }
      if (draft.items.some((it) => !Number.isFinite(it.quantity) || it.quantity <= 0)) {
        missing.push("quantity");
      }
    }
  } else {
    if (draft.amount === null || !Number.isFinite(draft.amount) || draft.amount <= 0) {
      missing.push("amount");
    }
  }
  return missing;
}

function formatEntryTime(createdAt: string): string {
  return formatIstTimeLabel(createdAt);
}

function EntryCard({
  entry,
  stock = DEFAULT_STOCK,
  isClarifying = false,
  isHighlighted = false,
  partyPhone,
  upiId,
  onUpdate,
  onDelete,
  onConfirm,
  onClarify,
  onQuickClarify,
  onOpenBill,
  onAddBillToKhata,
  onToggleBillToKhata,
  onSetItemRate,
  onHoldDraft,
  onSpeak,
}: Props) {
  const bill = useMemo(
    () =>
      entry.type === "order" && entry.items.length > 0
        ? computeOrderBill(entry.items, stock)
        : null,
    [entry.type, entry.items, stock],
  );
  const [editing, setEditing] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [quickReply, setQuickReply] = useState("");
  const [ratePromptIdx, setRatePromptIdx] = useState<number | null>(null);
  const [rateInput, setRateInput] = useState("");
  const [draft, setDraft] = useState<EditDraft>({
    type: entry.type,
    ledgerAction: entry.ledgerAction ?? (entry.type === "ledger" ? "credit_given" : null),
    party: entry.party,
    items: entry.items.map((it) => ({ ...it })),
    amount: entry.amount,
    dueDate: entry.dueDate,
  });

  const lowConfidence = entry.confidence < 0.6 || entry.missing.length > 0;
  const isConfirmed = entry.status === "confirmed";
  const heroTotal =
    entry.amount !== null && entry.amount > 0
      ? entry.amount
      : bill && bill.total > 0
        ? bill.total
        : null;

  const isCreditOrder =
    entry.type === "order" &&
    (entry.billToKhata === true || entry.ledgerAction === "credit_given");

  const hasHighValueGuardrail =
    !isConfirmed && ((bill?.total ?? 0) >= 1000 || (entry.amount ?? 0) >= 1000);
  const hasUnpricedOrderItems = Boolean(
    !isConfirmed && entry.type === "order" && bill && bill.unpricedCount > 0,
  );
  const hasModerateLowConfidence = !isConfirmed && entry.confidence < 0.72;
  const guardrailReasons: string[] = [];
  if (hasHighValueGuardrail) guardrailReasons.push("High value ₹1,000+ — double-check amount");
  if (hasUnpricedOrderItems) guardrailReasons.push("Item rate missing");
  if (hasModerateLowConfidence && !lowConfidence) {
    guardrailReasons.push("Check voice match before saving");
  }

  const statusPill = (() => {
    if (!isConfirmed) {
      if (entry.ledgerAction === "payment_received") {
        return {
          text: "Wasooli Draft",
          cls: "border border-[#A7F3D0] border-light-primary/40 dark:border-dark-secondary/40 bg-[#ECFDF5] bg-light-surface-variant dark:bg-dark-secondary-container text-[#047857] text-light-primary dark:text-dark-on-secondary-container",
        };
      }
      if (entry.type === "ledger" || entry.ledgerAction === "credit_given") {
        return {
          text: "Udhaar Draft",
          cls: "border border-[#FCD34D] border-light-secondary/40 dark:border-dark-tertiary/40 bg-[#FFFBEB] bg-light-secondary-container dark:bg-dark-surface-container-high text-[#B45309] text-light-on-secondary-container dark:text-dark-tertiary",
        };
      }
      return {
        text: "Order Draft",
        cls: "border border-[#BFDBFE] border-light-primary/30 dark:border-dark-primary/40 bg-[#EFF6FF] bg-light-surface-container dark:bg-dark-surface-container-high text-[#1D4ED8] text-light-primary dark:text-dark-primary",
      };
    }
    if (entry.ledgerAction === "payment_received") {
      return {
        text: "✓ Saved · Wasooli",
        cls: "border border-[#6EE7B7] border-light-primary/40 dark:border-dark-secondary/40 bg-[#ECFDF5] bg-light-surface-variant dark:bg-dark-secondary-container text-[#047857] text-light-primary dark:text-dark-on-secondary-container",
      };
    }
    if (entry.ledgerAction === "credit_given" || entry.type === "ledger") {
      return {
        text: "✓ Saved · Udhaar",
        cls: "border border-[#FDBA74] border-light-secondary/40 dark:border-dark-tertiary/40 bg-[#FFF7ED] bg-light-secondary-container dark:bg-dark-surface-container-high text-saffronDeep text-light-on-secondary-container dark:text-dark-tertiary",
      };
    }
    return {
      text: "✓ Saved · Paid",
      cls: "border border-[#6EE7B7] border-light-primary/40 dark:border-dark-secondary/40 bg-[#ECFDF5] bg-light-surface-variant dark:bg-dark-secondary-container text-[#047857] text-light-primary dark:text-dark-on-secondary-container",
    };
  })();

  function beginEdit() {
    setDraft({
      type: entry.type,
      ledgerAction: entry.ledgerAction ?? (entry.type === "ledger" ? "credit_given" : null),
      party: entry.party,
      items: entry.items.map((it) => ({ ...it })),
      amount: entry.amount,
      dueDate: entry.dueDate,
    });
    setShowMore(false);
    setRatePromptIdx(null);
    setEditing(true);
  }

  function saveEdit() {
    const cleanedItems: EntryItem[] = draft.items
      .filter((it) => it.product.trim() !== "" || it.quantity > 0 || it.unit.trim() !== "")
      .map((it) => {
        const cleanProduct = it.product.trim();
        const prevMatch = entry.items.find(
          (orig) => orig.product.trim().toLowerCase() === cleanProduct.toLowerCase(),
        );
        const keepPrice =
          entry.status === "confirmed" &&
          draft.type === "order" &&
          prevMatch?.unitPrice &&
          prevMatch.unitPrice > 0
            ? prevMatch.unitPrice
            : undefined;
        return {
          product: cleanProduct,
          quantity: Number.isFinite(it.quantity) && it.quantity >= 0 ? it.quantity : 0,
          unit: it.unit.trim(),
          ...(keepPrice !== undefined ? { unitPrice: keepPrice } : {}),
        };
      });
    const normalizedAmount =
      draft.amount !== null && Number.isFinite(draft.amount) ? draft.amount : null;
    const normalizedAction: LedgerAction =
      draft.type === "ledger"
        ? draft.ledgerAction ?? "credit_given"
        : normalizedAmount !== null && normalizedAmount > 0
          ? draft.ledgerAction
          : null;
    const cleaned: EditDraft = {
      type: draft.type,
      ledgerAction: normalizedAction,
      party: draft.party.trim(),
      items: cleanedItems,
      amount: normalizedAmount,
      amountOrigin:
        normalizedAmount === null
          ? undefined
          : normalizedAmount !== entry.amount
            ? "entered"
            : entry.amountOrigin ?? "entered",
      dueDate: draft.dueDate.trim(),
    };
    const missing = computeMissingFromFields(cleaned);
    const isInvalid =
      missing.length > 0 ||
      cleanedItems.some((it) => !Number.isFinite(it.quantity) || it.quantity <= 0) ||
      (cleanedItems.length === 0 && normalizedAmount === null) ||
      (cleaned.type === "ledger" && !cleaned.party);
    const finalItems: EntryItem[] =
      !isInvalid && entry.status === "confirmed" && cleaned.type === "order"
        ? cleanedItems
        : cleanedItems.map(({ unitPrice: _u, ...rest }) => rest);
    const confidence =
      missing.length === 0 ? Math.max(entry.confidence, 0.85) : Math.min(entry.confidence, 0.5);
    const clarification =
      missing.length === 0
        ? ""
        : missing.includes("party")
          ? "Party / dukaan ka naam daaliye."
          : missing.includes("quantity")
            ? "Har item ki matra 0 se zyada rakhiye."
            : "Kripya adhuri jaankari bhariye.";

    onUpdate(entry.id, {
      ...cleaned,
      items: finalItems,
      missing,
      confidence,
      clarification,
      edited: true,
      status: isInvalid ? "draft" : entry.status,
    });
    setEditing(false);
  }

  function handleSwitchToCash() {
    if (onToggleBillToKhata) {
      onToggleBillToKhata(entry);
      return;
    }
    onUpdate(entry.id, {
      ledgerAction: null,
      billToKhata: false,
      amount: entry.amountOrigin === "catalog" ? null : entry.amount,
      amountOrigin: entry.amountOrigin === "catalog" ? undefined : entry.amountOrigin,
    });
  }

  const timeLabel = useMemo(() => formatEntryTime(entry.createdAt), [entry.createdAt]);

  const billLineAt = (it: EntryItem, idx: number) => {
    const line = bill?.lines[idx];
    if (line && line.product === it.product) return line;
    return bill?.lines.find((l) => l.product === it.product);
  };

  return (
    <article
      aria-label={entry.type === "order" ? "Order entry" : "Udhaar entry"}
      className={[
        "rounded-xl border-2 bg-white/90 bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low/90 p-4 shadow-sm backdrop-blur-md transition-all",
        isClarifying
          ? "border-saffron border-light-secondary dark:border-dark-tertiary ring-2 ring-saffron/20"
          : isHighlighted
            ? "border-emeraldPop border-light-primary dark:border-dark-secondary ring-2 ring-emeraldPop/20"
            : !isConfirmed
              ? "border-light-primary/70 border-ink/80 dark:border-dark-primary/70"
              : "border-lineSoft border-light-outline-variant dark:border-dark-outline-variant",
      ].join(" ")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-[17px] font-extrabold text-ink text-light-on-surface dark:text-dark-on-surface">
            {entry.party || (entry.type === "order" ? "Cash / Walk-in Order" : "Khata Entry")}
          </h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <span>{timeLabel}</span>
            <span>·</span>
            <span>{isConfirmed ? "Passbook updated" : "Draft check kijiye"}</span>
            {typeof entry.parseMs === "number" && (
              <>
                <span>·</span>
                <span className="rounded-full bg-[#EFEAE0] bg-light-surface-container dark:bg-dark-surface-container-high px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  ⚡ {entry.parseMs}ms{entry.degraded ? " · fallback" : ""}
                </span>
              </>
            )}
            {isHighlighted && (
              <span className="rounded-full bg-[#E5F0E4] bg-light-surface-variant dark:bg-dark-secondary-container px-2 py-0.5 text-[11px] font-bold text-[#2E6B2E] text-light-primary dark:text-dark-on-secondary-container">
                Updated
              </span>
            )}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div
            className={[
              "font-mono text-xl font-extrabold leading-none tabular-nums",
              entry.ledgerAction === "payment_received"
                ? "text-[#2E6B2E] text-light-primary dark:text-dark-secondary"
                : entry.ledgerAction === "credit_given" || entry.type === "ledger"
                  ? "text-saffronDeep text-light-secondary dark:text-dark-tertiary"
                  : "text-ink text-light-on-surface dark:text-dark-on-surface",
            ].join(" ")}
          >
            {heroTotal !== null ? `₹${heroTotal.toLocaleString("en-IN")}` : "—"}
          </div>
          <span
            className={[
              "mt-1.5 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold",
              statusPill.cls,
            ].join(" ")}
          >
            {statusPill.text}
          </span>
        </div>
      </div>

      {guardrailReasons.length > 0 && !editing && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-[#F59E0B] border-light-secondary/50 dark:border-dark-tertiary/50 bg-[#FFFBEB] bg-light-secondary-container/80 dark:bg-dark-surface-container-high px-3 py-1.5 text-sm font-semibold text-[#92400E] text-light-on-secondary-container dark:text-dark-tertiary">
          <span aria-hidden="true">⚠</span>
          <span>{guardrailReasons.join(" · ")}</span>
        </div>
      )}

      {lowConfidence && !isConfirmed && !editing && (
        <div className="mt-3 rounded-xl border border-saffron/70 border-light-secondary dark:border-dark-tertiary bg-[#FBF1E3] bg-light-secondary-container dark:bg-dark-surface-container-high p-3">
          <p className="text-sm font-medium text-saffronDeep text-light-on-secondary-container dark:text-dark-tertiary">
            Ye entry pakki nahi hai.{" "}
            {entry.clarification ? `Sawaal: ${entry.clarification}` : "Kripya check kijiye."}
          </p>
          <button
            type="button"
            onClick={() => onClarify(entry)}
            className="mt-2.5 min-h-[44px] rounded-full bg-saffron bg-light-secondary dark:bg-dark-tertiary px-4 py-2 text-sm font-bold text-white text-light-on-secondary dark:text-dark-on-tertiary hover:opacity-90"
          >
            {isClarifying ? "Jawaab neeche likh rahe hain…" : "Clarify kijiye"}
          </button>
          {isClarifying && onQuickClarify && (
            <form
              className="mt-2.5 flex flex-col gap-2 sm:flex-row"
              onSubmit={(e) => {
                e.preventDefault();
                const val = quickReply.trim();
                if (!val) return;
                onQuickClarify(entry, val);
                setQuickReply("");
              }}
            >
              <input
                type="text"
                value={quickReply}
                onChange={(e) => setQuickReply(e.target.value)}
                placeholder="Yahan jawaab likhein (jaise: 5 kg ya Gupta store)"
                className="min-h-[44px] w-full rounded-xl border border-saffron/50 border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container px-3.5 py-2 text-base text-ink text-light-on-surface dark:text-dark-on-surface"
              />
              <button
                type="submit"
                className="min-h-[44px] shrink-0 rounded-full bg-ink bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-bold text-white text-light-on-primary dark:text-dark-on-primary hover:opacity-90"
              >
                Update
              </button>
            </form>
          )}
        </div>
      )}

      {editing ? (
        <div className="mt-3 space-y-3 rounded-xl border border-line border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container-low dark:bg-dark-surface-container p-3.5">
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Entry type"
              value={draft.type}
              onChange={(e) => {
                const nextType = e.target.value as "order" | "ledger";
                setDraft({
                  ...draft,
                  type: nextType,
                  ledgerAction:
                    nextType === "ledger" ? draft.ledgerAction ?? "credit_given" : null,
                });
              }}
              className="min-h-[44px] rounded-xl border border-line border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3 py-2 text-sm font-semibold text-ink text-light-on-surface dark:text-dark-on-surface"
            >
              <option value="order">Order</option>
              <option value="ledger">Udhaar / Khata</option>
            </select>
            {(draft.type === "ledger" || (draft.amount !== null && draft.amount > 0)) && (
              <select
                aria-label="Ledger action"
                value={draft.ledgerAction ?? "credit_given"}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    ledgerAction: e.target.value as "credit_given" | "payment_received",
                  })
                }
                className="min-h-[44px] rounded-xl border border-line border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3 py-2 text-sm font-semibold text-ink text-light-on-surface dark:text-dark-on-surface"
              >
                <option value="credit_given">Udhaar diya (+₹)</option>
                <option value="payment_received">Wasooli / Jama (-₹)</option>
              </select>
            )}
          </div>
          <div>
            <label className="block text-sm font-medium text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Party / Dukaan
            </label>
            <input
              value={draft.party}
              onChange={(e) => setDraft({ ...draft, party: e.target.value })}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-line border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3 py-2 text-base text-ink text-light-on-surface dark:text-dark-on-surface"
              placeholder="Gupta store"
            />
          </div>
          {draft.type === "order" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Items
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      items: [...draft.items, { product: "", quantity: 1, unit: "kg" }],
                    })
                  }
                  className="inline-flex min-h-[44px] items-center rounded-xl px-2 text-sm font-semibold text-saffronDeep text-light-secondary dark:text-dark-secondary underline"
                >
                  + Item jodein
                </button>
              </div>
              {draft.items.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 items-center gap-2">
                  <input
                    aria-label={`Quantity ${idx + 1}`}
                    type="number"
                    min="0"
                    step="0.25"
                    value={it.quantity}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      const items = draft.items.map((row, r) =>
                        r === idx ? { ...row, quantity: Number.isFinite(val) ? val : 0 } : row,
                      );
                      setDraft({ ...draft, items });
                    }}
                    className="col-span-3 min-h-[44px] rounded-xl border border-line border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-2.5 py-2 font-mono text-base tabular-nums text-ink text-light-on-surface dark:text-dark-on-surface"
                  />
                  <input
                    aria-label={`Unit ${idx + 1}`}
                    value={it.unit}
                    onChange={(e) => {
                      const items = draft.items.map((row, r) =>
                        r === idx ? { ...row, unit: e.target.value } : row,
                      );
                      setDraft({ ...draft, items });
                    }}
                    className="col-span-3 min-h-[44px] rounded-xl border border-line border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-2.5 py-2 text-base text-ink text-light-on-surface dark:text-dark-on-surface"
                    placeholder="kg"
                  />
                  <input
                    aria-label={`Product ${idx + 1}`}
                    value={it.product}
                    onChange={(e) => {
                      const items = draft.items.map((row, r) =>
                        r === idx ? { ...row, product: e.target.value } : row,
                      );
                      setDraft({ ...draft, items });
                    }}
                    className="col-span-4 min-h-[44px] rounded-xl border border-line border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-2.5 py-2 text-base text-ink text-light-on-surface dark:text-dark-on-surface sm:col-span-5"
                    placeholder="chawal"
                  />
                  <button
                    type="button"
                    aria-label={`Remove item ${idx + 1}`}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        items: draft.items.filter((_, r) => r !== idx),
                      })
                    }
                    className="col-span-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#D8A49A]/50 bg-white dark:bg-dark-error-container text-base font-bold text-[#A03325] dark:text-dark-on-error-container hover:bg-[#F8E9E5] sm:col-span-1"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Raqam (₹)
              </label>
              <input
                type="number"
                value={draft.amount ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, amount: e.target.value === "" ? null : Number(e.target.value) })
                }
                className="mt-1 min-h-[44px] w-full rounded-xl border border-line border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3 py-2 font-mono text-base tabular-nums text-ink text-light-on-surface dark:text-dark-on-surface"
                placeholder="500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Delivery Date
              </label>
              <input
                type="date"
                value={draft.dueDate}
                onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-line border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3 py-2 text-base text-ink text-light-on-surface dark:text-dark-on-surface"
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={saveEdit}
              className="min-h-[44px] rounded-full bg-ink bg-light-primary dark:bg-dark-primary px-5 py-2 text-sm font-bold text-white text-light-on-primary dark:text-dark-on-primary hover:opacity-90"
            >
              Save edits
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="min-h-[44px] rounded-full border border-line border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-4 py-2 text-sm font-bold text-ink text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {entry.items.length > 0 ? (
            <div className="rounded-xl bg-surface bg-light-surface-container-low dark:bg-dark-surface-container px-3 py-2 text-sm font-semibold text-ink text-light-on-surface dark:text-dark-on-surface">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                {entry.items.map((it, idx) => {
                  const line = billLineAt(it, idx);
                  const lineTotal = line && line.lineTotal > 0 ? line.lineTotal : 0;
                  const unpriced = it.quantity > 0 && (!line || line.unitPrice <= 0);
                  return (
                    <span key={idx} className="inline-flex flex-wrap items-center gap-1.5">
                      <span>
                        • {it.quantity} {it.unit} {it.product}
                      </span>
                      {lineTotal > 0 && (
                        <span className="font-mono text-xs font-bold tabular-nums text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          — ₹{lineTotal.toLocaleString("en-IN")}
                        </span>
                      )}
                      {it.quantity === 0 && (
                        <span className="rounded bg-[#FBF1E3] bg-light-secondary-container px-1.5 py-0.5 text-[11px] font-semibold text-saffronDeep text-light-on-secondary-container">
                          matra?
                        </span>
                      )}
                      {unpriced && onSetItemRate && (
                        ratePromptIdx === idx ? (
                          <form
                            className="inline-flex items-center gap-1.5"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const val = Number(rateInput);
                              if (!Number.isFinite(val) || val <= 0) return;
                              onSetItemRate(idx, Math.round(val));
                              setRatePromptIdx(null);
                              setRateInput("");
                            }}
                          >
                            <input
                              type="number"
                              min="1"
                              step="1"
                              aria-label={`Rate for ${it.product}`}
                              value={rateInput}
                              onChange={(e) => setRateInput(e.target.value)}
                              className="min-h-[44px] w-24 rounded-xl border border-light-outline dark:border-dark-outline bg-white dark:bg-dark-surface-container-high px-2.5 py-1 font-mono text-sm tabular-nums text-ink dark:text-dark-on-surface"
                            />
                            <button
                              type="submit"
                              className="min-h-[44px] rounded-full bg-light-primary bg-emeraldPop dark:bg-dark-primary px-3 py-1 text-sm font-bold text-white text-light-on-primary dark:text-dark-on-primary"
                            >
                              Set
                            </button>
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setRatePromptIdx(idx);
                              setRateInput("");
                            }}
                            className="inline-flex min-h-[44px] items-center rounded-full border border-light-secondary/50 border-[#F59E0B] bg-light-secondary-container bg-[#FFFBEB] dark:bg-dark-surface-container-high px-3 py-1 text-sm font-semibold text-light-on-secondary-container text-[#92400E] dark:text-dark-tertiary"
                          >
                            Rate daalein
                          </button>
                        )
                      )}
                    </span>
                  );
                })}
              </div>
              {bill && bill.total > 0 && (
                <p className="mt-1 text-xs font-semibold text-saffronDeep text-light-secondary dark:text-dark-tertiary">
                  SKU rate-card estimate: ₹{bill.total} · Not a tax invoice.
                  {entry.amount !== null && entry.amount > 0 && (
                    <>{" "}{entry.ledgerAction === "credit_given"
                      ? entry.amountOrigin === "catalog"
                        ? `Khata/udhaar from estimate: ₹${entry.amount}.`
                        : `Khata/udhaar amount entered: ₹${entry.amount}.`
                      : entry.ledgerAction === "payment_received"
                        ? `Wasooli/payment amount entered: ₹${entry.amount}.`
                        : `Cash amount entered: ₹${entry.amount}.`}</>
                  )}
                </p>
              )}
            </div>
          ) : entry.amount !== null ? (
            <div className="rounded-xl bg-surface bg-light-surface-container-low dark:bg-dark-surface-container px-3 py-2 text-sm font-semibold text-ink text-light-on-surface dark:text-dark-on-surface">
              <span className="font-mono tabular-nums">
                {entry.ledgerAction === "payment_received"
                  ? `Wasooli / Jama: ₹${entry.amount}`
                  : `Udhaar entry: ₹${entry.amount}`}
              </span>
              {typeof entry.balanceFrom === "number" && typeof entry.balanceTarget === "number" && (
                <span className="ml-2 font-mono text-xs font-medium tabular-nums text-saffronDeep text-light-secondary dark:text-dark-tertiary">
                  (₹{entry.balanceFrom} → ₹{entry.balanceTarget})
                </span>
              )}
            </div>
          ) : (
            <p className="rounded-xl bg-surface bg-light-surface-container-low dark:bg-dark-surface-container px-3 py-2 text-sm text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Koi item ya raqam samajh nahi aayi.
            </p>
          )}

          {entry.type === "order" && !isConfirmed && isCreditOrder && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Udhaar / Khata order
                {heroTotal !== null && (
                  <> (<span className="font-mono font-bold tabular-nums text-ink text-light-on-surface dark:text-dark-on-surface">₹{heroTotal}</span>)</>
                )}
              </span>
              <button
                type="button"
                onClick={handleSwitchToCash}
                className="min-h-[44px] rounded-full border border-emeraldPop/40 border-light-primary/40 dark:border-dark-secondary/40 bg-[#ECFDF5] bg-light-surface-variant dark:bg-dark-secondary-container px-4 py-2 text-sm font-bold text-emeraldPop text-light-primary dark:text-dark-on-secondary-container hover:opacity-90"
              >
                Switch to Cash
              </button>
            </div>
          )}

          {entry.type === "order" &&
            !isCreditOrder &&
            bill &&
            bill.total > 0 &&
            entry.amount === null &&
            onAddBillToKhata && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Cash / Paid order (Bill:{" "}
                  <span className="font-mono font-bold tabular-nums text-ink text-light-on-surface dark:text-dark-on-surface">
                    ₹{bill.total}
                  </span>
                  )
                </span>
                <button
                  type="button"
                  onClick={() => onAddBillToKhata(entry.id, bill.total)}
                  className="min-h-[44px] rounded-full border border-saffron/40 border-light-secondary/40 dark:border-dark-tertiary/40 bg-[#FBF1E3] bg-light-secondary-container dark:bg-dark-surface-container-high px-4 py-2 text-sm font-bold text-saffronDeep text-light-on-secondary-container dark:text-dark-tertiary hover:opacity-90"
                >
                  Add ₹{bill.total} to Khata
                </button>
              </div>
            )}

          {entry.dueDate && (
            <p className="text-xs font-medium text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Delivery: {entry.dueDate}
            </p>
          )}

          {entry.source.includes(" ↳ ") ? (
            <div className="space-y-0.5 text-xs italic text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {entry.source.split(" ↳ ").map((part, idx) => (
                <p
                  key={idx}
                  className={idx > 0 ? "pl-2 text-[#2E6B2E] text-light-primary dark:text-dark-secondary" : ""}
                >
                  {idx === 0 ? `“${part}”` : `↳ “${part}”`}
                </p>
              ))}
            </div>
          ) : (
            <p className="line-clamp-1 text-xs italic text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
              “{entry.source}”
            </p>
          )}
        </div>
      )}

      {!editing && (
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
          {isConfirmed ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {entry.type === "order" && entry.items.length > 0 && onOpenBill && (
                  <button
                    type="button"
                    aria-label="Bill / Print"
                    title="Open printable counter bill"
                    onClick={() => onOpenBill(entry)}
                    className="min-h-[44px] rounded-full border border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3.5 py-2 text-sm font-bold text-ink text-light-on-surface dark:text-dark-on-surface hover:border-ink dark:hover:border-dark-outline"
                  >
                    Bill / Print
                  </button>
                )}
                {onSpeak && (
                  <button
                    type="button"
                    onClick={() => onSpeak(entry)}
                    aria-label="Speak entry summary"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container dark:bg-dark-surface-container-high px-3.5 py-2 text-sm font-bold text-ink text-light-on-surface dark:text-dark-on-surface hover:border-ink dark:hover:border-dark-outline"
                  >
                    <SpeakerIcon size={15} />
                    <span>Suniye</span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label="More actions"
                  aria-expanded={showMore}
                  onClick={() => setShowMore((v) => !v)}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container dark:bg-dark-surface-container-high px-3 py-2 text-sm font-bold text-ink text-light-on-surface dark:text-dark-on-surface hover:border-ink dark:hover:border-dark-outline"
                >
                  ⋯
                </button>
                {showMore && (
                  <>
                    <button
                      type="button"
                      onClick={beginEdit}
                      className="min-h-[44px] rounded-full border border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3.5 py-2 text-sm font-bold text-ink text-light-on-surface dark:text-dark-on-surface hover:border-ink"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(entry.id)}
                      className="min-h-[44px] rounded-full border border-[#FCA5A5] dark:border-dark-error/50 bg-[#FEF2F2] bg-light-error-container dark:bg-dark-error-container px-3.5 py-2 text-sm font-bold text-[#991B1B] text-light-on-error-container dark:text-dark-on-error-container hover:border-[#DC2626]"
                    >
                      Delete
                    </button>
                  </>
                )}
              </div>
              <a
                href={buildEntryWhatsAppUrl(entry, bill?.total ?? null, partyPhone, upiId)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="WhatsApp pe bhejein"
                className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-variant dark:bg-dark-secondary-container px-3.5 py-2 text-sm font-semibold text-inkSoft text-light-primary dark:text-dark-on-secondary-container hover:opacity-90"
              >
                WhatsApp ↗
              </a>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={beginEdit}
                  className="min-h-[44px] rounded-full border border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container dark:bg-dark-surface-container-high px-3.5 py-2 text-sm font-bold text-ink text-light-on-surface dark:text-dark-on-surface hover:border-ink"
                >
                  Edit
                </button>
                {onSpeak && (
                  <button
                    type="button"
                    onClick={() => onSpeak(entry)}
                    aria-label="Speak entry summary"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container dark:bg-dark-surface-container-high px-3.5 py-2 text-sm font-bold text-ink text-light-on-surface dark:text-dark-on-surface hover:border-ink"
                  >
                    <SpeakerIcon size={15} />
                    <span>Suniye</span>
                  </button>
                )}
                {onHoldDraft && (
                  <button
                    type="button"
                    onClick={() => onHoldDraft(entry)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container dark:bg-dark-surface-container-high px-3.5 py-2 text-sm font-bold text-ink text-light-on-surface dark:text-dark-on-surface hover:border-ink"
                  >
                    <PauseCircleIcon size={15} />
                    <span>Hold</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDelete(entry.id)}
                  className="min-h-[44px] rounded-full border border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container dark:bg-dark-surface-container-high px-3.5 py-2 text-sm font-bold text-[#991B1B] text-light-error dark:text-dark-error hover:border-[#DC2626]"
                >
                  Delete
                </button>
              </div>
              <button
                type="button"
                aria-label="Confirm & save"
                disabled={lowConfidence}
                title={lowConfidence ? "Pehle Clarify ya Edit kijiye" : undefined}
                onClick={() => onConfirm(entry.id)}
                className="min-h-[48px] rounded-full border-[1.5px] border-ink border-light-primary dark:border-dark-primary bg-saffron bg-light-primary dark:bg-dark-primary px-5 py-2.5 text-sm font-extrabold text-white text-light-on-primary dark:text-dark-on-primary shadow-sm hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                ✓ Confirm &amp; Save
              </button>
            </>
          )}
        </div>
      )}
    </article>
  );
}

function areEntryCardPropsEqual(prev: Props, next: Props): boolean {
  if (
    prev.entry !== next.entry ||
    prev.isClarifying !== next.isClarifying ||
    prev.isHighlighted !== next.isHighlighted ||
    prev.partyPhone !== next.partyPhone ||
    prev.upiId !== next.upiId ||
    prev.onUpdate !== next.onUpdate ||
    prev.onDelete !== next.onDelete ||
    prev.onConfirm !== next.onConfirm ||
    prev.onClarify !== next.onClarify ||
    prev.onQuickClarify !== next.onQuickClarify ||
    prev.onOpenBill !== next.onOpenBill ||
    prev.onAddBillToKhata !== next.onAddBillToKhata ||
    prev.onToggleBillToKhata !== next.onToggleBillToKhata ||
    prev.onSetItemRate !== next.onSetItemRate ||
    prev.onHoldDraft !== next.onHoldDraft ||
    prev.onSpeak !== next.onSpeak
  ) {
    return false;
  }
  if (prev.entry.type === "order" && prev.entry.items.length > 0) {
    return prev.stock === next.stock;
  }
  return true;
}

export default memo(EntryCard, areEntryCardPropsEqual);
