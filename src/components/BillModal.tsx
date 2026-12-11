"use client";

import type { Entry } from "@/lib/store";
import type { OrderBill } from "@/lib/inventory";
import { buildKacchaBillWhatsAppUrl } from "@/lib/share";

type Props = {
  entry: Entry;
  bill: OrderBill;
  shopName: string;
  onClose: () => void;
};

export default function BillModal({ entry, bill, shopName, onClose }: Props) {
  const billNo = entry.id.slice(0, 6).toUpperCase();
  const dateLabel = new Date(entry.createdAt).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kaccha Bill"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 print:static print:bg-white print:p-0"
    >
      <div className="w-full max-w-md rounded-card border border-line bg-white p-5 shadow-xl print:max-w-none print:border-0 print:shadow-none">
        <div className="flex items-start justify-between border-b border-dashed border-line pb-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-saffronDeep">
              Kaccha Bill / Estimate Parchi — not a tax invoice
            </p>
            <h3 className="mt-0.5 text-lg font-extrabold text-ink">{shopName}</h3>
            <p className="text-xs text-inkSoft">
              Bill #{billNo} • {dateLabel}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close Kaccha Bill"
            onClick={onClose}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-line px-3 py-2 text-base font-semibold text-inkSoft hover:text-ink print:hidden"
          >
            ✕
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <div>
            <span className="text-xs text-inkSoft">Party: </span>
            <span className="font-bold text-ink">{entry.party || "Cash Customer"}</span>
          </div>
          {entry.dueDate && (
            <span className="rounded bg-surface px-2 py-0.5 text-xs text-inkSoft">
              Delivery: {entry.dueDate}
            </span>
          )}
        </div>

        <div className="mt-3 overflow-hidden rounded border border-line">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-surface text-inkSoft">
              <tr>
                <th className="px-2.5 py-2 font-semibold">Item</th>
                <th className="px-2 py-2 font-semibold text-right">Qty</th>
                <th className="px-2 py-2 font-semibold text-right">Rate</th>
                <th className="px-2.5 py-2 font-semibold text-right">Amt</th>
              </tr>
            </thead>
            <tbody>
              {bill.lines.map((line, i) => (
                <tr key={i} className="border-t border-line/70">
                  <td className="px-2.5 py-2 font-medium text-ink">{line.product}</td>
                  <td className="px-2 py-2 text-right font-mono text-inkSoft">
                    {line.quantity} {line.unit}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-inkSoft">
                    {line.unitPrice > 0 ? `₹${line.unitPrice}` : "—"}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono font-semibold text-ink">
                    {line.lineTotal > 0 ? `₹${line.lineTotal}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-3 space-y-1 border-t border-dashed border-line pt-3 text-sm">
          <div className="flex items-center justify-between font-bold text-ink">
            <span>SKU rate-card estimate</span>
            <span className="font-mono text-base">
              {bill.total > 0 ? `₹${bill.total}` : "Rate pending"}
            </span>
          </div>
          <p className="text-[11px] text-inkSoft">
            Estimate uses the shop&apos;s current SKU rates. This Kaccha Bill is not a tax invoice.
          </p>
          {entry.amount !== null && entry.amount > 0 && (
            <div className="flex items-center justify-between text-xs text-inkSoft">
              <span>
                {entry.ledgerAction === "payment_received"
                  ? "Wasooli / payment amount entered"
                  : entry.ledgerAction === "credit_given"
                    ? entry.amountOrigin === "catalog"
                      ? "Khata / udhaar amount from SKU estimate"
                      : "Khata / udhaar amount entered"
                    : "Cash amount entered"}
              </span>
              <span className="font-mono font-semibold text-ink">₹{entry.amount}</span>
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap print:hidden">
          <a
            href={buildKacchaBillWhatsAppUrl(entry, bill, shopName)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-12 flex-1 items-center justify-center rounded-card border border-[#2E6B2E]/30 bg-[#E5F0E4] px-4 py-2.5 text-center text-sm font-bold text-[#2E6B2E] hover:opacity-90"
          >
            WhatsApp Bill Bhejein
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-12 rounded-card border border-line bg-surface px-4 py-2.5 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
          >
            Print Receipt
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-12 rounded-card bg-ink px-4 py-2.5 text-sm font-bold text-white hover:opacity-90"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
