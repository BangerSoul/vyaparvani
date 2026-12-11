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
  const billNo = entry.id.slice(0, 6).toUpperCase();
  const dateLabel = `${formatIstDateLabel(entry.createdAt)} ${formatIstTimeLabel(entry.createdAt)} IST`;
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
      const tableTop = 264;
      const totalsTop = tableTop + 72 + bill.lines.length * rowHeight + 22;
      const height = totalsTop + 186;
      const lineRows = bill.lines
        .map((line, index) => {
          const y = tableTop + 112 + index * rowHeight;
          return `<line x1="${padding}" y1="${y - 30}" x2="${width - padding}" y2="${y - 30}" stroke="#e9e1d5"/><text x="${padding}" y="${y}" font-size="21" font-weight="600">${escapeXml(line.product)}</text><text x="430" y="${y}" text-anchor="end" font-size="20">${escapeXml(`${line.quantity} ${line.unit}`)}</text><text x="555" y="${y}" text-anchor="end" font-size="20">${line.unitPrice > 0 ? money(line.unitPrice) : "—"}</text><text x="${width - padding}" y="${y}" text-anchor="end" font-size="20" font-weight="700">${line.lineTotal > 0 ? money(line.lineTotal) : "—"}</text>`;
        })
        .join("");
      const enteredAmount =
        entry.amount !== null && entry.amount > 0
          ? `<text x="${padding}" y="${totalsTop + 94}" font-size="19" fill="#58616a">${escapeXml(amountLabel)}</text><text x="${width - padding}" y="${totalsTop + 94}" text-anchor="end" font-size="21" font-weight="700">${money(entry.amount)}</text>`
          : "";
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#fff"/><rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="20" fill="none" stroke="#ded6ca" stroke-width="2"/><text x="${padding}" y="66" font-size="17" font-weight="700" letter-spacing="2" fill="#a65c12">KACCHA BILL / ESTIMATE PARCHI</text><text x="${padding}" y="112" font-size="38" font-weight="800" fill="#202820">${escapeXml(shopName || "Apni Dukaan")}</text><text x="${padding}" y="148" font-size="18" fill="#58616a">Bill #${billNo} · ${escapeXml(dateLabel)}</text><text x="${padding}" y="202" font-size="18" fill="#58616a">Party</text><text x="${padding}" y="232" font-size="24" font-weight="700">${escapeXml(entry.party || "Cash Customer")}</text><rect x="${padding}" y="${tableTop}" width="${width - 2 * padding}" height="62" rx="8" fill="#f6f1e8"/><text x="${padding}" y="${tableTop + 40}" font-size="18" font-weight="700">Item</text><text x="430" y="${tableTop + 40}" text-anchor="end" font-size="18" font-weight="700">Qty</text><text x="555" y="${tableTop + 40}" text-anchor="end" font-size="18" font-weight="700">Rate</text><text x="${width - padding}" y="${tableTop + 40}" text-anchor="end" font-size="18" font-weight="700">Amount</text>${lineRows}<line x1="${padding}" y1="${totalsTop}" x2="${width - padding}" y2="${totalsTop}" stroke="#b7aa98" stroke-dasharray="7 7"/><text x="${padding}" y="${totalsTop + 42}" font-size="19" font-weight="700">SKU rate-card estimate</text><text x="${width - padding}" y="${totalsTop + 42}" text-anchor="end" font-size="24" font-weight="800">${bill.total > 0 ? money(bill.total) : "Rate pending"}</text>${enteredAmount}<text x="${padding}" y="${height - 38}" font-size="17" font-weight="700" fill="#a03325">This Kaccha Bill is not a tax invoice.</text></svg>`;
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

      const file = new File([png], `kaccha-bill-${billNo}.png`, { type: "image/png" });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `Kaccha Bill - ${shopName}` });
        setImageStatus("Bill image shared.");
      } else {
        const downloadUrl = URL.createObjectURL(png);
        const link = document.createElement("a");
        link.href = downloadUrl;
        link.download = file.name;
        link.click();
        URL.revokeObjectURL(downloadUrl);
        setImageStatus("Bill image downloaded. You can attach it to a message.");
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        setImageStatus("Image sharing cancelled.");
      } else {
        setImageStatus(error instanceof Error ? error.message : "Bill image export failed. Use Print Receipt instead.");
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
              <span>{amountLabel}</span>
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
            onClick={() => void shareOrDownloadBillImage()}
            className="min-h-12 rounded-card border border-line bg-surface px-4 py-2.5 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
          >
            Share / download bill image
          </button>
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
        {imageStatus && (
          <p role="status" aria-live="polite" className="mt-2 text-sm text-inkSoft print:hidden">
            {imageStatus}
          </p>
        )}
      </div>
    </div>
  );
}
