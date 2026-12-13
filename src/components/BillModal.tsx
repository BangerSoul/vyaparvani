"use client";

import { useState } from "react";
import type { Entry } from "@/lib/store";
import type { OrderBill } from "@/lib/inventory";
import { buildKacchaBillWhatsAppUrl } from "@/lib/share";
import { formatIstDateLabel, formatIstTimeLabel } from "@/lib/schema";

type Props = {
  entry: Entry;
  bill: OrderBill;
  shopName: string;
  onClose: () => void;
};

export default function BillModal({ entry, bill, shopName, onClose }: Props) {
  const [imageStatus, setImageStatus] = useState("");
  const displayShop = shopName.trim() || "Apni Dukaan";
  const billNo = entry.id.slice(0, 6).toUpperCase();
  const dateLabel = `${formatIstDateLabel(entry.createdAt)} · ${formatIstTimeLabel(entry.createdAt)} IST`;
  const paymentStatus =
    entry.ledgerAction === "credit_given"
      ? "Udhaar (Khata)"
      : entry.ledgerAction === "payment_received"
        ? "Paid / Wasooli"
        : "Cash / Counter Bill";
  const amountLabel =
    entry.ledgerAction === "payment_received"
      ? "Wasooli / payment amount entered"
      : entry.ledgerAction === "credit_given"
        ? entry.amountOrigin === "catalog"
          ? "Khata / udhaar amount from SKU estimate"
          : "Khata / udhaar amount entered"
        : "Cash amount entered";

  async function shareOrDownloadBillImage() {
    setImageStatus("Preparing bill image…");
    let svgUrl: string | null = null;
    try {
      const escapeXml = (value: string) =>
        value.replace(/[&<>"']/g, (char) => {
          const entities: Record<string, string> = {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&apos;",
          };
          return entities[char];
        });
      const money = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;
      const width = 760;
      const padding = 40;
      const rowHeight = 46;
      const tableTop = 282;
      const totalsTop = tableTop + 68 + bill.lines.length * rowHeight + 24;
      const height = totalsTop + 218;
      const lineRows = bill.lines
        .map((line, index) => {
          const y = tableTop + 106 + index * rowHeight;
          return `<line x1="${padding}" y1="${y - 30}" x2="${width - padding}" y2="${y - 30}" stroke="#e5ddd0"/><text x="${padding + 8}" y="${y}" font-size="18" fill="#58616a">${index + 1}</text><text x="${padding + 46}" y="${y}" font-size="20" font-weight="600" fill="#181b18">${escapeXml(line.product)}</text><text x="450" y="${y}" text-anchor="end" font-size="19" fill="#181b18">${escapeXml(`${line.quantity} ${line.unit}`)}</text><text x="575" y="${y}" text-anchor="end" font-size="19" fill="#58616a">${line.unitPrice > 0 ? money(line.unitPrice) : "—"}</text><text x="${width - padding - 8}" y="${y}" text-anchor="end" font-size="20" font-weight="700" fill="#181b18">${line.lineTotal > 0 ? money(line.lineTotal) : "—"}</text>`;
        })
        .join("");
      const enteredAmount =
        entry.amount !== null && entry.amount > 0
          ? `<text x="${padding}" y="${totalsTop + 82}" font-size="18" fill="#58616a">${escapeXml(amountLabel)}</text><text x="${width - padding}" y="${totalsTop + 82}" text-anchor="end" font-size="20" font-weight="700" fill="#181b18">${money(entry.amount)}</text>`
          : "";
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#fff"/><rect x="14" y="14" width="${width - 28}" height="${height - 28}" rx="12" fill="none" stroke="#cfc5b4" stroke-width="2"/><text x="${padding}" y="62" font-size="15" font-weight="700" letter-spacing="1.8" fill="#a65c12">ESTIMATE / KACCHA BILL · NOT A TAX INVOICE</text><text x="${padding}" y="106" font-size="36" font-weight="800" fill="#181b18">${escapeXml(displayShop)}</text><text x="${padding}" y="136" font-size="17" fill="#58616a">Counter Cash / Credit Estimate Memo</text><rect x="470" y="42" width="250" height="96" rx="8" fill="#faf7f2" stroke="#dfd6c8"/><text x="486" y="70" font-size="16" font-weight="700" fill="#181b18">Bill #${billNo}</text><text x="486" y="96" font-size="15" fill="#58616a">${escapeXml(dateLabel)}</text><text x="486" y="122" font-size="15" font-weight="700" fill="#a65c12">${escapeXml(paymentStatus)}</text><line x1="${padding}" y1="164" x2="${width - padding}" y2="164" stroke="#d8cfc0"/><text x="${padding}" y="196" font-size="16" fill="#58616a">Customer / Party</text><text x="${padding}" y="226" font-size="23" font-weight="700" fill="#181b18">${escapeXml(entry.party || "Cash Customer")}</text><line x1="${padding}" y1="252" x2="${width - padding}" y2="252" stroke="#d8cfc0"/><rect x="${padding}" y="${tableTop}" width="${width - 2 * padding}" height="52" fill="#f6f1e8" stroke="#d8cfc0"/><text x="${padding + 8}" y="${tableTop + 32}" font-size="16" font-weight="700" fill="#181b18">#</text><text x="${padding + 46}" y="${tableTop + 32}" font-size="16" font-weight="700" fill="#181b18">Item</text><text x="450" y="${tableTop + 32}" text-anchor="end" font-size="16" font-weight="700" fill="#181b18">Qty</text><text x="575" y="${tableTop + 32}" text-anchor="end" font-size="16" font-weight="700" fill="#181b18">Rate</text><text x="${width - padding - 8}" y="${tableTop + 32}" text-anchor="end" font-size="16" font-weight="700" fill="#181b18">Amount</text>${lineRows}<line x1="${padding}" y1="${totalsTop}" x2="${width - padding}" y2="${totalsTop}" stroke="#181b18" stroke-width="1.5"/><text x="${padding}" y="${totalsTop + 40}" font-size="20" font-weight="800" fill="#181b18">SKU rate-card estimate (${bill.lines.length} items)</text><text x="${width - padding}" y="${totalsTop + 40}" text-anchor="end" font-size="25" font-weight="800" fill="#181b18">${bill.total > 0 ? money(bill.total) : "Rate pending"}</text>${enteredAmount}<line x1="${padding}" y1="${totalsTop + 106}" x2="${width - padding}" y2="${totalsTop + 106}" stroke="#ded6ca"/><text x="${padding}" y="${height - 70}" font-size="16" font-weight="600" fill="#181b18">Thank you for your business!</text><text x="${padding}" y="${height - 42}" font-size="15" font-weight="700" fill="#a03325">This Kaccha Bill is not a tax invoice.</text><line x1="510" y1="${height - 62}" x2="${width - padding}" y2="${height - 62}" stroke="#9ea49e"/><text x="${width - padding}" y="${height - 42}" text-anchor="end" font-size="15" font-weight="600" fill="#58616a">Authorised Signatory</text></svg>`;
      const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      svgUrl = URL.createObjectURL(svgBlob);
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("Could not render the bill image."));
        image.src = svgUrl!;
      });
      const canvas = document.createElement("canvas");
      canvas.width = width * 2;
      canvas.height = height * 2;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Image export is not supported in this browser.");
      context.scale(2, 2);
      context.fillStyle = "#fff";
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!png) throw new Error("Could not create the PNG bill image.");

      const file = new File([png], `bill-${billNo}.png`, { type: "image/png" });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `Bill #${billNo} - ${displayShop}` });
        setImageStatus("Bill image shared.");
      } else {
        const downloadUrl = URL.createObjectURL(png);
        const link = document.createElement("a");
        link.href = downloadUrl;
        link.download = file.name;
        link.click();
        URL.revokeObjectURL(downloadUrl);
        setImageStatus("Bill PNG downloaded.");
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        setImageStatus("Image sharing cancelled.");
      } else {
        setImageStatus(error instanceof Error ? error.message : "Bill image export failed. Use Print Bill instead.");
      }
    } finally {
      if (svgUrl) URL.revokeObjectURL(svgUrl);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kaccha Bill"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-5 print:static print:block print:bg-white print:p-0"
    >
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-card border-2 border-ink bg-white p-5 shadow-neo-lg sm:p-7 print:max-h-none print:max-w-none print:overflow-visible print:rounded-none print:border print:border-[#CFC5B4] print:p-6 print:shadow-none">
        {/* Letterhead */}
        <div className="flex flex-col gap-4 border-b-2 border-[#181B18] pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-block rounded bg-[#FBF1E3] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-saffronDeep print:border print:border-[#E4C88A]">
                Estimate / Kaccha Bill · Not a Tax Invoice
              </span>
              <button
                type="button"
                aria-label="Close Kaccha Bill"
                onClick={onClose}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-line px-3 py-2 text-base font-semibold text-inkSoft hover:text-ink sm:hidden print:hidden"
              >
                ✕
              </button>
            </div>
            <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-ink">{displayShop}</h2>
            <p className="mt-0.5 text-sm text-inkSoft">Counter Cash / Credit Estimate Memo</p>
          </div>

          <div className="flex items-start gap-2">
            <dl className="min-w-[14.5rem] shrink-0 rounded-xl border border-line bg-[#FAF7F2] px-3.5 py-2.5 text-sm print:bg-[#F6F1E8]">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-inkSoft">Bill No:</dt>
                <dd className="font-mono font-extrabold text-ink">#{billNo}</dd>
              </div>
              <div className="mt-1 flex items-center justify-between gap-3">
                <dt className="text-inkSoft">Date:</dt>
                <dd className="whitespace-nowrap font-medium text-ink">{dateLabel}</dd>
              </div>
              <div className="mt-1 flex items-center justify-between gap-3">
                <dt className="text-inkSoft">Status:</dt>
                <dd className="whitespace-nowrap font-bold text-saffronDeep">{paymentStatus}</dd>
              </div>
            </dl>
            <button
              type="button"
              aria-label="Close Kaccha Bill"
              onClick={onClose}
              className="hidden min-h-11 min-w-11 items-center justify-center rounded-xl border border-line px-3 py-2 text-base font-semibold text-inkSoft hover:text-ink sm:inline-flex print:hidden"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Customer / Party Info */}
        <div className="grid grid-cols-1 gap-2 border-b border-line py-3 text-sm sm:grid-cols-2">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-inkSoft">Billed To / Party</span>
            <p className="mt-0.5 text-base font-extrabold text-ink">
              {entry.party || "Cash Customer"}
            </p>
          </div>
          <div className="sm:text-right">
            {entry.dueDate ? (
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-inkSoft">Delivery Date</span>
                <p className="mt-0.5 font-semibold text-ink">{entry.dueDate}</p>
              </div>
            ) : (
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-inkSoft">Items</span>
                <p className="mt-0.5 font-semibold text-ink">{bill.lines.length} line item(s)</p>
              </div>
            )}
          </div>
        </div>

        {/* Itemized Invoice Table */}
        <div className="mt-4 overflow-x-auto rounded-lg border border-[#CFC5B4]">
          <table className="w-full border-collapse text-left text-[13px] sm:text-sm">
            <thead className="border-b border-[#CFC5B4] bg-[#F6F1E8] text-ink">
              <tr>
                <th className="w-7 px-2 py-2 font-bold sm:w-10 sm:px-3 sm:py-2.5">#</th>
                <th className="px-2 py-2 font-bold sm:px-3 sm:py-2.5">Item</th>
                <th className="whitespace-nowrap px-2 py-2 text-right font-bold sm:px-3 sm:py-2.5">Qty</th>
                <th className="whitespace-nowrap px-2 py-2 text-right font-bold sm:px-3 sm:py-2.5">Rate</th>
                <th className="whitespace-nowrap px-2 py-2 text-right font-bold sm:px-3 sm:py-2.5">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5DDD0]">
              {bill.lines.map((line, i) => (
                <tr key={i}>
                  <td className="px-2 py-2 font-mono text-inkSoft sm:px-3 sm:py-2.5">{i + 1}</td>
                  <td className="px-2 py-2 font-semibold text-ink sm:px-3 sm:py-2.5">{line.product}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-right font-mono tabular-nums text-ink sm:px-3 sm:py-2.5">
                    {line.quantity} {line.unit}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right font-mono tabular-nums text-inkSoft sm:px-3 sm:py-2.5">
                    {line.unitPrice > 0 ? `₹${line.unitPrice.toLocaleString("en-IN")}` : "—"}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right font-mono font-bold tabular-nums text-ink sm:px-3 sm:py-2.5">
                    {line.lineTotal > 0 ? `₹${line.lineTotal.toLocaleString("en-IN")}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals */}
        <div className="mt-4 flex flex-col items-end">
          <div className="w-full space-y-2 rounded-xl border border-line bg-[#FAF7F2] p-3.5 text-sm sm:w-80 print:bg-[#FAF7F2]">
            <div className="flex items-center justify-between text-inkSoft">
              <span>Items ({bill.lines.length})</span>
              <span className="font-mono font-semibold tabular-nums text-ink">
                {bill.total > 0 ? `₹${bill.total.toLocaleString("en-IN")}` : "Rate pending"}
              </span>
            </div>
            {entry.amount !== null && entry.amount > 0 && (
              <div className="flex items-center justify-between gap-2 text-inkSoft">
                <span>{amountLabel}</span>
                <span className="font-mono font-semibold tabular-nums text-ink">
                  ₹{entry.amount.toLocaleString("en-IN")}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between border-t-2 border-[#181B18] pt-2 text-base font-extrabold text-ink">
              <span>SKU rate-card estimate</span>
              <span className="font-mono text-lg tabular-nums">
                {bill.total > 0 ? `₹${bill.total.toLocaleString("en-IN")}` : "Rate pending"}
              </span>
            </div>
          </div>
        </div>

        {/* Compliance & Signatory Footer */}
        <div className="mt-5 flex flex-col justify-between gap-4 border-t border-dashed border-line pt-4 text-xs sm:flex-row sm:items-end">
          <div className="space-y-1 text-inkSoft">
            <p className="font-bold text-ink">Thank you for your business!</p>
            <p>
              Estimate uses the shop&apos;s current SKU rates. This Kaccha Bill is not a tax invoice.
            </p>
          </div>
          <div className="shrink-0 text-left sm:text-right">
            <div className="h-7 w-40 border-b border-inkSoft/60 sm:ml-auto" />
            <p className="mt-1 font-bold text-ink">{displayShop}</p>
            <p className="text-[11px] text-inkSoft">Authorised Signatory</p>
          </div>
        </div>

        {/* Action Bar (hidden when printing) */}
        <div className="mt-5 flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:flex-wrap print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-12 flex-1 rounded-card bg-ink px-5 py-2.5 text-sm font-bold text-white hover:opacity-90"
          >
            Print Bill
          </button>
          <button
            type="button"
            onClick={() => void shareOrDownloadBillImage()}
            className="min-h-12 rounded-card border border-line bg-surface px-4 py-2.5 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
          >
            Download PNG
          </button>
          <a
            href={buildKacchaBillWhatsAppUrl(entry, bill, displayShop)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="WhatsApp Bill Bhejein"
            className="inline-flex min-h-12 items-center justify-center rounded-card border border-line bg-white px-4 py-2.5 text-center text-sm font-semibold text-inkSoft hover:bg-surface hover:text-ink"
          >
            WhatsApp
          </a>
          <button
            type="button"
            onClick={onClose}
            className="min-h-12 rounded-card border border-line bg-surface px-4 py-2.5 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
          >
            Done
          </button>
        </div>
        {imageStatus && (
          <p role="status" aria-live="polite" className="mt-2 text-sm text-inkSoft print:hidden">
            {imageStatus}
          </p>
        )}
      </div>
    </div>
  );
}
