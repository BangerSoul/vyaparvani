"use client";

import { memo, useMemo, useState } from "react";
import type { Entry } from "@/lib/store";
import { formatIstTimeLabel, type EntryItem, type LedgerAction } from "@/lib/schema";
import { computeOrderBill, DEFAULT_STOCK, type StockItem } from "@/lib/inventory";
import { buildEntryWhatsAppUrl } from "@/lib/share";

type Props = {
  entry: Entry;
  stock?: StockItem[];
  isClarifying?: boolean;
  isHighlighted?: boolean;
  onUpdate: (id: string, patch: Partial<Entry>) => void;
  onDelete: (id: string) => void;
  onConfirm: (id: string) => void;
  onClarify: (entry: Entry) => void;
  onQuickClarify?: (entry: Entry, reply: string) => void;
  onOpenBill?: (entry: Entry) => void;
  onAddBillToKhata?: (id: string, billTotal: number) => void;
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
  onUpdate,
  onDelete,
  onConfirm,
  onClarify,
  onQuickClarify,
  onOpenBill,
  onAddBillToKhata,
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

  const statusPill = (() => {
    if (!isConfirmed) {
      if (entry.ledgerAction === "payment_received") {
        return { text: "Wasooli Draft", cls: "border border-ink bg-[#DCFCE7] text-[#047857]" };
      }
      if (entry.type === "ledger" || entry.ledgerAction === "credit_given") {
        return { text: "Udhaar Draft", cls: "border border-ink bg-[#FEF3C7] text-[#B45309]" };
      }
      return { text: "Order Draft", cls: "border border-ink bg-[#EFF6FF] text-[#1D4ED8]" };
    }
    if (entry.ledgerAction === "payment_received") {
      return { text: "✓ Saved · Wasooli", cls: "border border-ink bg-[#DCFCE7] text-[#047857]" };
    }
    if (entry.ledgerAction === "credit_given" || entry.type === "ledger") {
      return { text: "✓ Saved · Udhaar", cls: "border border-ink bg-[#FFEDD5] text-saffronDeep" };
    }
    return { text: "✓ Saved · Paid", cls: "border border-ink bg-[#DCFCE7] text-[#047857]" };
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

  const timeLabel = useMemo(() => formatEntryTime(entry.createdAt), [entry.createdAt]);

  const billLineTotal = (it: EntryItem, idx: number) => {
    const line = bill?.lines[idx];
    if (line && line.product === it.product) {
      return line.lineTotal > 0 ? line.lineTotal : 0;
    }
    const found = bill?.lines.find((l) => l.product === it.product);
    return found && found.lineTotal > 0 ? found.lineTotal : 0;
  };

  return (
    <article
      aria-label={entry.type === "order" ? "Order entry" : "Udhaar entry"}
      className={[
        "glass-neo-card rounded-card p-4 transition-all",
        isClarifying
          ? "border-2 border-saffron ring-2 ring-saffron/25"
          : isHighlighted
            ? "border-2 border-emeraldPop ring-2 ring-emeraldPop/25"
            : !isConfirmed
              ? "border-[1.5px] border-ink bg-white/90"
              : "",
      ].join(" ")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-[17px] font-extrabold text-ink">
            {entry.party || (entry.type === "order" ? "Cash / Walk-in Order" : "Khata Entry")}
          </h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-inkSoft">
            <span>{timeLabel}</span>
            <span>·</span>
            <span>{isConfirmed ? "Passbook updated" : "Draft check kijiye"}</span>
            {typeof entry.parseMs === "number" && (
              <>
                <span>·</span>
                <span className="rounded-full bg-[#EFEAE0] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-inkSoft">
                  ⚡ {entry.parseMs}ms{entry.degraded ? " · fallback" : ""}
                </span>
              </>
            )}
            {isHighlighted && (
              <span className="rounded-full bg-[#E5F0E4] px-2 py-0.5 text-[11px] font-bold text-[#2E6B2E]">
                Updated
              </span>
            )}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div
            className={[
              "font-mono text-xl font-extrabold leading-none",
              entry.ledgerAction === "payment_received"
                ? "text-[#2E6B2E]"
                : entry.ledgerAction === "credit_given" || entry.type === "ledger"
                  ? "text-saffronDeep"
                  : "text-ink",
            ].join(" ")}
          >
            {heroTotal !== null ? `₹${heroTotal}` : "—"}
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

      {lowConfidence && !isConfirmed && !editing && (
        <div className="mt-3 rounded-xl border border-saffron/70 bg-[#FBF1E3] p-3">
          <p className="text-sm font-medium text-saffronDeep">
            Ye entry pakki nahi hai.{" "}
            {entry.clarification ? `Sawaal: ${entry.clarification}` : "Kripya check kijiye."}
          </p>
          <button
            type="button"
            onClick={() => onClarify(entry)}
            className="mt-2.5 min-h-11 rounded-xl bg-saffron px-4 py-2.5 text-sm font-bold text-white hover:bg-saffronDeep"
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
                className="min-h-11 w-full rounded-xl border border-saffron/50 bg-white px-3.5 py-2 text-base text-ink"
              />
              <button
                type="submit"
                className="min-h-11 shrink-0 rounded-xl bg-ink px-4 py-2.5 text-sm font-bold text-white hover:opacity-90"
              >
                Update
              </button>
            </form>
          )}
        </div>
      )}

      {editing ? (
        <div className="mt-3 space-y-3 rounded-xl border border-line bg-surface p-3.5">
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
              className="min-h-11 rounded-card border border-line bg-white px-3 py-2 text-sm font-semibold text-ink"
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
                className="min-h-11 rounded-card border border-line bg-white px-3 py-2 text-sm font-semibold text-ink"
              >
                <option value="credit_given">Udhaar diya (+₹)</option>
                <option value="payment_received">Wasooli / Jama (-₹)</option>
              </select>
            )}
          </div>
          <div>
            <label className="block text-sm font-medium text-inkSoft">Party / Dukaan</label>
            <input
              value={draft.party}
              onChange={(e) => setDraft({ ...draft, party: e.target.value })}
              className="mt-1 min-h-11 w-full rounded-card border border-line bg-white px-3 py-2 text-base text-ink"
              placeholder="Gupta store"
            />
          </div>
          {draft.type === "order" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-inkSoft">Items</span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      items: [...draft.items, { product: "", quantity: 1, unit: "kg" }],
                    })
                  }
                  className="inline-flex min-h-11 items-center rounded-xl px-2 text-sm font-semibold text-saffronDeep underline"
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
                    className="col-span-3 min-h-11 rounded-card border border-line bg-white px-2.5 py-2 text-base text-ink"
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
                    className="col-span-3 min-h-11 rounded-card border border-line bg-white px-2.5 py-2 text-base text-ink"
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
                    className="col-span-4 min-h-11 rounded-card border border-line bg-white px-2.5 py-2 text-base text-ink sm:col-span-5"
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
                    className="col-span-2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[#D8A49A]/50 bg-white text-base font-bold text-[#A03325] hover:bg-[#F8E9E5] sm:col-span-1"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-inkSoft">Raqam (₹)</label>
              <input
                type="number"
                value={draft.amount ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, amount: e.target.value === "" ? null : Number(e.target.value) })
                }
                className="mt-1 min-h-11 w-full rounded-card border border-line bg-white px-3 py-2 text-base text-ink"
                placeholder="500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-inkSoft">Delivery Date</label>
              <input
                type="date"
                value={draft.dueDate}
                onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
                className="mt-1 min-h-11 w-full rounded-card border border-line bg-white px-3 py-2 text-base text-ink"
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={saveEdit}
              className="min-h-11 rounded-xl bg-ink px-4 py-2.5 text-sm font-bold text-white hover:opacity-90"
            >
              Save edits
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="min-h-11 rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {entry.items.length > 0 ? (
            <div className="rounded-xl bg-surface px-3 py-2 text-sm font-semibold text-ink">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {entry.items.map((it, idx) => {
                  const lineTotal = billLineTotal(it, idx);
                  return (
                    <span key={idx} className="inline-flex items-center gap-1">
                      <span>
                        • {it.quantity} {it.unit} {it.product}
                      </span>
                      {lineTotal > 0 && (
                        <span className="font-mono text-xs font-bold text-inkSoft">
                          — ₹{lineTotal}
                        </span>
                      )}
                      {it.quantity === 0 && (
                        <span className="rounded bg-[#FBF1E3] px-1.5 py-0.5 text-[11px] font-semibold text-saffronDeep">
                          matra?
                        </span>
                      )}
                    </span>
                  );
                })}
              </div>
              {bill && bill.total > 0 && (
                <p className="mt-1 text-xs font-semibold text-saffronDeep">
                  SKU rate-card estimate: ₹{bill.total} · Not a tax invoice.
                  {entry.amount !== null && entry.amount > 0 && (
                    <> {entry.ledgerAction === "credit_given"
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
            <div className="rounded-xl bg-surface px-3 py-2 text-sm font-semibold text-ink">
              {entry.ledgerAction === "payment_received"
                ? `Wasooli / Jama: ₹${entry.amount}`
                : `Udhaar entry: ₹${entry.amount}`}
              {typeof entry.balanceFrom === "number" && typeof entry.balanceTarget === "number" && (
                <span className="ml-2 text-xs font-medium text-saffronDeep">
                  (₹{entry.balanceFrom} → ₹{entry.balanceTarget})
                </span>
              )}
            </div>
          ) : (
            <p className="rounded-xl bg-surface px-3 py-2 text-sm text-inkSoft">
              Koi item ya raqam samajh nahi aayi.
            </p>
          )}

          {entry.type === "order" && bill && bill.total > 0 && entry.amount === null && onAddBillToKhata && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-inkSoft">
                Cash / Paid order (Bill: <span className="font-mono font-bold text-ink">₹{bill.total}</span>)
              </span>
              <button
                type="button"
                onClick={() => onAddBillToKhata(entry.id, bill.total)}
                className="min-h-11 rounded-full border border-saffron/40 bg-[#FBF1E3] px-4 py-2 text-sm font-bold text-saffronDeep hover:bg-[#F5E1C7]"
              >
                Add ₹{bill.total} to Khata
              </button>
            </div>
          )}

          {entry.dueDate && (
            <p className="text-xs font-medium text-inkSoft">Delivery: {entry.dueDate}</p>
          )}

          {entry.source.includes(" ↳ ") ? (
            <div className="space-y-0.5 text-xs italic text-inkSoft">
              {entry.source.split(" ↳ ").map((part, idx) => (
                <p key={idx} className={idx > 0 ? "pl-2 text-[#2E6B2E]" : ""}>
                  {idx === 0 ? `“${part}”` : `↳ “${part}”`}
                </p>
              ))}
            </div>
          ) : (
            <p className="line-clamp-1 text-xs italic text-inkSoft">“{entry.source}”</p>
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
                    className="min-h-11 rounded-xl border border-ink/25 bg-white px-3.5 py-2 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
                  >
                    Bill / Print
                  </button>
                )}
                {onSpeak && (
                  <button
                    type="button"
                    onClick={() => onSpeak(entry)}
                    aria-label="Speak entry summary"
                    className="min-h-11 rounded-xl border border-line bg-surface px-3.5 py-2 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
                  >
                    Suniye
                  </button>
                )}
                <button
                  type="button"
                  aria-label="More actions"
                  aria-expanded={showMore}
                  onClick={() => setShowMore((v) => !v)}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-line bg-surface px-3 py-2 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
                >
                  ⋯
                </button>
                {showMore && (
                  <>
                    <button
                      type="button"
                      onClick={beginEdit}
                      className="min-h-11 rounded-xl border border-line bg-white px-3.5 py-2 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(entry.id)}
                      className="min-h-11 rounded-xl border border-[#D8A49A] bg-[#F8E9E5] px-3.5 py-2 text-sm font-bold text-[#A03325] hover:opacity-90"
                    >
                      Delete
                    </button>
                  </>
                )}
              </div>
              <a
                href={buildEntryWhatsAppUrl(entry, bill?.total ?? null)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="WhatsApp pe bhejein"
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-surface px-3.5 py-2 text-sm font-semibold text-inkSoft hover:bg-[#F3EDE0] hover:text-ink"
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
                  className="min-h-11 rounded-xl border border-line bg-surface px-3.5 py-2 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
                >
                  Edit
                </button>
                {onSpeak && (
                  <button
                    type="button"
                    onClick={() => onSpeak(entry)}
                    aria-label="Speak entry summary"
                    className="min-h-11 rounded-xl border border-line bg-surface px-3.5 py-2 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
                  >
                    Suniye
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDelete(entry.id)}
                  className="min-h-11 rounded-xl border border-line bg-surface px-3.5 py-2 text-sm font-bold text-[#A03325] hover:bg-[#F8E9E5]"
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
                className="min-h-12 rounded-xl border-[1.5px] border-ink bg-saffron px-5 py-2.5 text-sm font-extrabold text-white shadow-neo-sm hover:bg-saffronDeep disabled:cursor-not-allowed disabled:opacity-45"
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
    prev.onUpdate !== next.onUpdate ||
    prev.onDelete !== next.onDelete ||
    prev.onConfirm !== next.onConfirm ||
    prev.onClarify !== next.onClarify ||
    prev.onQuickClarify !== next.onQuickClarify ||
    prev.onOpenBill !== next.onOpenBill ||
    prev.onAddBillToKhata !== next.onAddBillToKhata ||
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
