"use client";

import { useMemo, useState } from "react";
import type { Entry } from "@/lib/store";
import type { OrderBill } from "@/lib/inventory";
import { buildQrSvgPath, checkQrMatrixSanity, generateQrMatrix } from "@/lib/qr-matrix";
import { buildKacchaBillWhatsAppUrl, buildUpiPaymentUri, normalizeUpiId } from "@/lib/share";
import { formatIstDateLabel, formatIstTimeLabel } from "@/lib/schema";
import { CloseIcon, PrinterIcon, QrCodeIcon } from "@/components/Icons";

export type BillPrintFormat = "standard" | "thermal-58" | "thermal-80";

type Props = {
  entry: Entry;
  bill: OrderBill;
  shopName: string;
  onClose: () => void;
  shopLogo?: string;
  shopPhone?: string;
  shopAddress?: string;
  upiId?: string;
  partyPhone?: string;
  previousBalance?: number | null;
  defaultPrintFormat?: BillPrintFormat;
};

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&apos;",
    };
    return entities[char];
  });
}

function clampSingleLine(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function wrapSvgLines(text: string, maxChars: number, maxLines: number): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [""];
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (!current) {
      if (word.length <= maxChars) {
        current = word;
      } else {
        current = word.slice(0, maxChars);
      }
      continue;
    }
    const next = `${current} ${word}`;
    if (next.length <= maxChars) {
      current = next;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        lines[maxLines - 1] = clampSingleLine(`${lines[maxLines - 1]} ${word}`, maxChars);
        return lines;
      }
      current = word.length <= maxChars ? word : clampSingleLine(word, maxChars);
    }
  }

  if (current) {
    lines.push(current);
  }
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = clampSingleLine(kept[maxLines - 1], maxChars);
    return kept;
  }
  return lines;
}

async function loadImageWithTimeout(src: string, timeoutMs = 1500): Promise<HTMLImageElement | null> {
  if (!src) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

export default function BillModal({
  entry,
  bill,
  shopName,
  onClose,
  shopLogo,
  shopPhone,
  shopAddress,
  upiId,
  partyPhone,
  previousBalance = null,
  defaultPrintFormat = "standard",
}: Props) {
  const [imageStatus, setImageStatus] = useState("");
  const [printFormat, setPrintFormat] = useState<BillPrintFormat>(defaultPrintFormat);
  const [logoSrc, setLogoSrc] = useState(() =>
    shopLogo && shopLogo.trim() ? shopLogo.trim() : "/vyaparvani-logo.png",
  );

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

  const cleanUpi = normalizeUpiId(upiId);
  const payableAmount =
    bill.total > 0
      ? bill.total
      : entry.amount !== null && entry.amount > 0
        ? entry.amount
        : null;

  const upiPayment = useMemo(() => {
    if (!cleanUpi) return null;
    const uri = buildUpiPaymentUri({
      upiId: cleanUpi,
      payeeName: displayShop,
      amount: payableAmount,
      note: `Bill ${billNo}`,
      tr: `VV-${billNo}`,
    });
    if (!uri) return null;
    try {
      const qr = generateQrMatrix(uri);
      if (!checkQrMatrixSanity(qr)) return null;
      return {
        uri,
        size: qr.size,
        path: buildQrSvgPath(qr.matrix),
      };
    } catch {
      return null;
    }
  }, [cleanUpi, displayShop, payableAmount, billNo]);

  const prevBal =
    typeof previousBalance === "number" && Number.isFinite(previousBalance) && previousBalance > 0
      ? previousBalance
      : null;
  const totalWithPrevious =
    prevBal !== null && payableAmount !== null ? prevBal + payableAmount : null;

  const storeSubtitle =
    [shopAddress?.trim(), shopPhone?.trim()].filter(Boolean).join(" • ") ||
    "Counter Cash / Credit Estimate Memo";

  async function shareOrDownloadBillImage() {
    setImageStatus("Preparing bill image…");
    let svgUrl: string | null = null;
    try {
      const money = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;
      const width = 760;
      const padding = 40;

      // Wrap header title & customer party safely so nothing overlaps right-hand summary box
      const shopLines = wrapSvgLines(displayShop, 20, 2);
      const shopFontSize = shopLines.length > 1 ? 26 : 32;
      const shopSubtitleText = clampSingleLine(storeSubtitle, 42);
      const headerBottom = shopLines.length > 1 ? 168 : 154;

      const partyRaw = entry.party.trim() || "Cash Customer";
      const partyLines = wrapSvgLines(partyRaw, 28, 2);
      const partySectionTop = headerBottom + 28;
      const partyBottom =
        partySectionTop + (partyLines.length > 1 ? 58 : 34) + (partyPhone?.trim() ? 22 : 0);
      const tableTop = partyBottom + 24;

      // Build table rows with wrapped item descriptions & fixed right-aligned columns
      let cursorY = tableTop + 52;
      const lineSvgParts: string[] = [];
      bill.lines.forEach((line, index) => {
        const itemLines = wrapSvgLines(line.product, 24, 2);
        const rowH = itemLines.length > 1 ? 64 : 46;
        const firstBaseline = cursorY + 30;
        const qtyText = clampSingleLine(`${line.quantity} ${line.unit}`.trim(), 12);
        const rateText = line.unitPrice > 0 ? clampSingleLine(money(line.unitPrice), 11) : "—";
        const amtText = line.lineTotal > 0 ? clampSingleLine(money(line.lineTotal), 12) : "—";

        const itemTextSvg = itemLines
          .map(
            (ln, li) =>
              `<text x="${padding + 40}" y="${firstBaseline + li * 22}" font-size="18" font-weight="600" fill="#181b18">${escapeXml(ln)}</text>`,
          )
          .join("");

        lineSvgParts.push(
          `<line x1="${padding}" y1="${cursorY}" x2="${width - padding}" y2="${cursorY}" stroke="#e5ddd0"/>` +
            `<text x="${padding + 8}" y="${firstBaseline}" font-size="17" fill="#58616a">${index + 1}</text>` +
            itemTextSvg +
            `<text x="472" y="${firstBaseline}" text-anchor="end" font-size="18" fill="#181b18">${escapeXml(qtyText)}</text>` +
            `<text x="588" y="${firstBaseline}" text-anchor="end" font-size="17" fill="#58616a">${escapeXml(rateText)}</text>` +
            `<text x="${width - padding - 8}" y="${firstBaseline}" text-anchor="end" font-size="19" font-weight="700" fill="#181b18">${escapeXml(amtText)}</text>`,
        );
        cursorY += rowH;
      });

      const totalsTop = cursorY + 20;
      const hasEnteredAmount = entry.amount !== null && entry.amount > 0;
      const qrBoxHeight = upiPayment ? 128 : 0;
      const extraRows = (hasEnteredAmount ? 38 : 0) + (totalWithPrevious !== null ? 38 : 0);
      const totalsBlockHeight = Math.max(84 + extraRows, qrBoxHeight);
      const footerRuleY = totalsTop + totalsBlockHeight + 24;
      const height = footerRuleY + 112;

      const shopTitleSvg = shopLines
        .map(
          (ln, idx) =>
            `<text x="${padding + 62}" y="${96 + idx * 32}" font-size="${shopFontSize}" font-weight="800" fill="#181b18">${escapeXml(ln)}</text>`,
        )
        .join("");

      const partySvg = partyLines
        .map(
          (ln, idx) =>
            `<text x="${padding}" y="${partySectionTop + 28 + idx * 26}" font-size="22" font-weight="700" fill="#181b18">${escapeXml(ln)}</text>`,
        )
        .join("");

      const partyPhoneSvg = partyPhone?.trim()
        ? `<text x="${padding}" y="${partySectionTop + 28 + partyLines.length * 26}" font-size="15" fill="#58616a">${escapeXml(clampSingleLine(partyPhone.trim(), 24))}</text>`
        : "";

      const totalsX = upiPayment ? 280 : padding;
      const enteredAmountSvg = hasEnteredAmount
        ? `<text x="${totalsX}" y="${totalsTop + 76}" font-size="16" fill="#58616a">${escapeXml(clampSingleLine(amountLabel, 34))}</text><text x="${width - padding}" y="${totalsTop + 76}" text-anchor="end" font-size="18" font-weight="700" fill="#181b18">${money(entry.amount!)}</text>`
        : "";

      const prevBalOffset = hasEnteredAmount ? 110 : 76;
      const prevBalSvg =
        totalWithPrevious !== null
          ? `<text x="${totalsX}" y="${totalsTop + prevBalOffset}" font-size="16" font-weight="700" fill="#9a3412">Kul Baki (incl. ₹${prevBal!.toLocaleString("en-IN")} prev)</text><text x="${width - padding}" y="${totalsTop + prevBalOffset}" text-anchor="end" font-size="19" font-weight="800" fill="#14532d">${money(totalWithPrevious)}</text>`
          : "";

      let qrSvg = "";
      if (upiPayment) {
        const qrSizePx = 96;
        const quiet = 2;
        const totalModules = upiPayment.size + quiet * 2;
        const scale = qrSizePx / totalModules;
        const qrBoxX = padding;
        const qrBoxY = totalsTop + 12;
        qrSvg =
          `<rect x="${qrBoxX}" y="${qrBoxY}" width="218" height="114" rx="10" fill="#ffffff" stroke="#d6cfc2" stroke-width="1.5"/>` +
          `<g transform="translate(${qrBoxX + 9},${qrBoxY + 9}) scale(${scale.toFixed(4)})">` +
          `<rect width="${totalModules}" height="${totalModules}" fill="#ffffff"/>` +
          `<path transform="translate(${quiet},${quiet})" d="${upiPayment.path}" fill="#111827"/>` +
          `</g>` +
          `<text x="${qrBoxX + 114}" y="${qrBoxY + 34}" font-size="13" font-weight="700" fill="#14532d">Scan &amp; Pay</text>` +
          `<text x="${qrBoxX + 114}" y="${qrBoxY + 56}" font-size="12" font-weight="600" fill="#181b18">UPI:</text>` +
          `<text x="${qrBoxX + 114}" y="${qrBoxY + 74}" font-size="11" fill="#58616a">${escapeXml(clampSingleLine(cleanUpi, 16))}</text>` +
          (payableAmount
            ? `<text x="${qrBoxX + 114}" y="${qrBoxY + 96}" font-size="14" font-weight="800" fill="#181b18">${money(payableAmount)}</text>`
            : "");
      }

      const initials = displayShop
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() ?? "")
        .join("") || "VV";

      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
        `<rect width="100%" height="100%" fill="#ffffff"/>` +
        `<rect x="14" y="14" width="${width - 28}" height="${height - 28}" rx="12" fill="none" stroke="#cfc5b4" stroke-width="2"/>` +
        `<text x="${padding}" y="52" font-size="14" font-weight="700" letter-spacing="1.4" fill="#9a3412">ESTIMATE / KACCHA BILL · NOT A GST TAX INVOICE</text>` +
        `<circle cx="${padding + 24}" cy="92" r="24" fill="#f5efe0" stroke="#14532d" stroke-width="2"/>` +
        `<text x="${padding + 24}" y="98" text-anchor="middle" font-size="16" font-weight="800" fill="#14532d">${escapeXml(initials)}</text>` +
        shopTitleSvg +
        `<text x="${padding + 62}" y="${headerBottom - 8}" font-size="15" fill="#58616a">${escapeXml(shopSubtitleText)}</text>` +
        `<rect x="470" y="38" width="250" height="98" rx="8" fill="#faf7f2" stroke="#dfd6c8"/>` +
        `<text x="486" y="66" font-size="16" font-weight="700" fill="#181b18">Bill #${billNo}</text>` +
        `<text x="486" y="92" font-size="14" fill="#58616a">${escapeXml(clampSingleLine(dateLabel, 28))}</text>` +
        `<text x="486" y="118" font-size="15" font-weight="700" fill="#9a3412">${escapeXml(paymentStatus)}</text>` +
        `<line x1="${padding}" y1="${headerBottom + 6}" x2="${width - padding}" y2="${headerBottom + 6}" stroke="#d8cfc0"/>` +
        `<text x="${padding}" y="${partySectionTop}" font-size="15" fill="#58616a">Customer / Party</text>` +
        partySvg +
        partyPhoneSvg +
        `<text x="${width - padding}" y="${partySectionTop}" text-anchor="end" font-size="15" fill="#58616a">${entry.dueDate ? "Delivery Date" : "Line Items"}</text>` +
        `<text x="${width - padding}" y="${partySectionTop + 28}" text-anchor="end" font-size="18" font-weight="700" fill="#181b18">${escapeXml(entry.dueDate || `${bill.lines.length} item(s)`)}</text>` +
        `<line x1="${padding}" y1="${tableTop - 12}" x2="${width - padding}" y2="${tableTop - 12}" stroke="#d8cfc0"/>` +
        `<rect x="${padding}" y="${tableTop}" width="${width - 2 * padding}" height="52" fill="#f6f1e8" stroke="#d8cfc0"/>` +
        `<text x="${padding + 8}" y="${tableTop + 32}" font-size="16" font-weight="700" fill="#181b18">#</text>` +
        `<text x="${padding + 40}" y="${tableTop + 32}" font-size="16" font-weight="700" fill="#181b18">Item</text>` +
        `<text x="472" y="${tableTop + 32}" text-anchor="end" font-size="16" font-weight="700" fill="#181b18">Qty</text>` +
        `<text x="588" y="${tableTop + 32}" text-anchor="end" font-size="16" font-weight="700" fill="#181b18">Rate</text>` +
        `<text x="${width - padding - 8}" y="${tableTop + 32}" text-anchor="end" font-size="16" font-weight="700" fill="#181b18">Amount</text>` +
        lineSvgParts.join("") +
        `<line x1="${padding}" y1="${totalsTop}" x2="${width - padding}" y2="${totalsTop}" stroke="#181b18" stroke-width="1.5"/>` +
        qrSvg +
        `<text x="${totalsX}" y="${totalsTop + 40}" font-size="18" font-weight="800" fill="#181b18">SKU rate-card estimate (${bill.lines.length} items)</text>` +
        `<text x="${width - padding}" y="${totalsTop + 40}" text-anchor="end" font-size="24" font-weight="800" fill="#181b18">${bill.total > 0 ? money(bill.total) : "Rate pending"}</text>` +
        enteredAmountSvg +
        prevBalSvg +
        `<line x1="${padding}" y1="${footerRuleY}" x2="${width - padding}" y2="${footerRuleY}" stroke="#ded6ca"/>` +
        `<text x="${padding}" y="${height - 64}" font-size="16" font-weight="600" fill="#181b18">Thank you for your business!</text>` +
        `<text x="${padding}" y="${height - 36}" font-size="15" font-weight="700" fill="#a03325">This Kaccha Bill is not a tax invoice.</text>` +
        `<line x1="510" y1="${height - 56}" x2="${width - padding}" y2="${height - 56}" stroke="#9ea49e"/>` +
        `<text x="${width - padding}" y="${height - 36}" text-anchor="end" font-size="15" font-weight="600" fill="#58616a">Authorised Signatory</text>` +
        `</svg>`;

      const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      svgUrl = URL.createObjectURL(svgBlob);
      const image = new Image();
      const [svgLoaded, logoImage] = await Promise.all([
        new Promise<void>((resolve, reject) => {
          image.onload = () => resolve();
          image.onerror = () => reject(new Error("Could not render the bill image."));
          image.src = svgUrl!;
        }),
        loadImageWithTimeout(logoSrc).then((img) => img ?? loadImageWithTimeout("/vyaparvani-logo.png")),
      ]);
      void svgLoaded;

      const canvas = document.createElement("canvas");
      canvas.width = width * 2; // 1520px print-quality width invariant
      canvas.height = height * 2;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Image export is not supported in this browser.");
      context.scale(2, 2);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);

      // Draw circular 48px shop logo on top of the badge slot
      if (logoImage) {
        context.save();
        context.beginPath();
        context.arc(padding + 24, 92, 24, 0, Math.PI * 2);
        context.closePath();
        context.clip();
        context.fillStyle = "#ffffff";
        context.fillRect(padding, 68, 48, 48);
        context.drawImage(logoImage, padding, 68, 48, 48);
        context.restore();
        context.beginPath();
        context.arc(padding + 24, 92, 24, 0, Math.PI * 2);
        context.strokeStyle = "#14532d";
        context.lineWidth = 2;
        context.stroke();
      }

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
        setImageStatus(
          error instanceof Error
            ? error.message
            : "Bill image export failed. Use Print Bill instead.",
        );
      }
    } finally {
      if (svgUrl) URL.revokeObjectURL(svgUrl);
    }
  }

  const sheetPreviewWidthClass =
    printFormat === "thermal-58"
      ? "mx-auto w-full max-w-[300px]"
      : printFormat === "thermal-80"
        ? "mx-auto w-full max-w-[380px]"
        : "w-full";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kaccha Bill"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-5 print:static print:block print:bg-white print:p-0"
    >
      <style>{`
        @media print {
          .bill-print-sheet {
            background: #ffffff !important;
            color: #111827 !important;
            box-shadow: none !important;
          }
          .bill-print-sheet[data-bill-print-sheet="thermal-58"] {
            width: 58mm !important;
            max-width: 58mm !important;
            margin: 0 auto !important;
            padding: 3mm !important;
            font-size: 11px !important;
          }
          .bill-print-sheet[data-bill-print-sheet="thermal-80"] {
            width: 80mm !important;
            max-width: 80mm !important;
            margin: 0 auto !important;
            padding: 4mm !important;
            font-size: 12px !important;
          }
        }
      `}</style>

      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border-2 border-ink border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest/95 dark:bg-dark-surface-container-low/95 p-4 text-ink text-light-on-surface dark:text-dark-on-surface shadow-xl sm:p-7 print:max-h-none print:max-w-none print:overflow-visible print:rounded-none print:border-0 print:!bg-white print:p-0 print:!text-[#111827] print:shadow-none">
        {/* Paper Format Toggle + Close Bar */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div
            role="group"
            aria-label="Paper print width"
            className="inline-flex flex-wrap items-center gap-1 rounded-full border border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container dark:bg-dark-surface-container p-1"
          >
            {(
              [
                { id: "standard", label: "Standard Sheet" },
                { id: "thermal-58", label: "58mm Thermal" },
                { id: "thermal-80", label: "80mm Thermal" },
              ] as const
            ).map((opt) => {
              const active = printFormat === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPrintFormat(opt.id)}
                  className={[
                    "min-h-[44px] rounded-full px-3.5 py-2 text-sm font-semibold transition-colors",
                    active
                      ? "bg-emeraldPop bg-light-primary text-white text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                      : "bg-transparent text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-ink dark:hover:text-dark-on-surface",
                  ].join(" ")}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-label="Close Kaccha Bill"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container dark:bg-dark-surface-container px-3 py-2 text-base font-semibold text-ink text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        {/* Printable Sheet */}
        <div
          data-bill-print-sheet={printFormat}
          className={`bill-print-sheet ${sheetPreviewWidthClass} rounded-xl border border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container p-4 sm:p-5 print:!border-[#CFC5B4] print:!bg-white print:p-5 print:!text-[#111827]`}
        >
          {/* Letterhead */}
          <div className="flex flex-col gap-4 border-b-2 border-[#181B18] border-light-outline-variant dark:border-dark-outline-variant pb-4 sm:flex-row sm:items-start sm:justify-between print:!border-[#181B18]">
            <div className="min-w-0">
              <span className="inline-block rounded-full bg-[#FBF1E3] bg-light-secondary-container dark:bg-dark-secondary-container px-3 py-1 text-xs font-bold uppercase tracking-wider text-saffronDeep text-light-on-secondary-container dark:text-dark-on-secondary-container print:border print:border-[#E4C88A] print:!bg-[#FBF1E3] print:!text-[#9A3412]">
                Estimate / Kaccha Bill — Not a GST Tax Invoice
              </span>

              <div className="mt-3 flex items-center gap-3">
                <img
                  src={logoSrc}
                  alt={displayShop}
                  onError={() => {
                    if (logoSrc !== "/vyaparvani-logo.png") {
                      setLogoSrc("/vyaparvani-logo.png");
                    }
                  }}
                  className="h-12 w-12 shrink-0 rounded-full border-2 border-emeraldPop border-light-primary dark:border-dark-primary bg-white object-cover print:!border-[#14532D]"
                />
                <div className="min-w-0">
                  <h2 className="truncate text-xl font-extrabold tracking-tight text-ink text-light-on-surface dark:text-dark-on-surface sm:text-2xl print:!text-[#111827]">
                    {displayShop}
                  </h2>
                  <p className="mt-0.5 text-sm text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
                    {storeSubtitle}
                  </p>
                </div>
              </div>
            </div>

            <dl className="min-w-[13.5rem] shrink-0 rounded-xl border border-line border-light-outline-variant dark:border-dark-outline-variant bg-[#FAF7F2] bg-light-surface-container-low dark:bg-dark-surface-container-high px-3.5 py-2.5 text-sm print:!border-[#D6CFC2] print:!bg-[#FAF7F2]">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
                  Bill No:
                </dt>
                <dd className="font-mono font-extrabold tabular-nums text-ink text-light-on-surface dark:text-dark-on-surface print:!text-[#111827]">
                  #{billNo}
                </dd>
              </div>
              <div className="mt-1 flex items-center justify-between gap-3">
                <dt className="text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
                  Date:
                </dt>
                <dd className="whitespace-nowrap font-mono text-xs font-medium tabular-nums text-ink text-light-on-surface dark:text-dark-on-surface print:!text-[#111827]">
                  {dateLabel}
                </dd>
              </div>
              <div className="mt-1 flex items-center justify-between gap-3">
                <dt className="text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
                  Status:
                </dt>
                <dd className="whitespace-nowrap font-bold text-saffronDeep text-light-secondary dark:text-dark-secondary print:!text-[#9A3412]">
                  {paymentStatus}
                </dd>
              </div>
            </dl>
          </div>

          {/* Customer / Party Info */}
          <div className="grid grid-cols-1 gap-2 border-b border-line border-light-outline-variant dark:border-dark-outline-variant py-3 text-sm sm:grid-cols-2 print:!border-[#D6CFC2]">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
                Billed To / Party
              </span>
              <p className="mt-0.5 break-words text-base font-extrabold text-ink text-light-on-surface dark:text-dark-on-surface print:!text-[#111827]">
                {entry.party || "Cash Customer"}
              </p>
              {partyPhone?.trim() && (
                <p className="font-mono text-sm tabular-nums text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
                  {partyPhone.trim()}
                </p>
              )}
            </div>
            <div className="sm:text-right">
              {entry.dueDate ? (
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
                    Delivery Date
                  </span>
                  <p className="mt-0.5 font-mono font-semibold tabular-nums text-ink text-light-on-surface dark:text-dark-on-surface print:!text-[#111827]">
                    {entry.dueDate}
                  </p>
                </div>
              ) : (
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
                    Items
                  </span>
                  <p className="mt-0.5 font-semibold text-ink text-light-on-surface dark:text-dark-on-surface print:!text-[#111827]">
                    {bill.lines.length} line item(s)
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Itemized Invoice Table */}
          <div className="mt-4 overflow-x-auto rounded-xl border border-[#CFC5B4] border-light-outline-variant dark:border-dark-outline-variant print:!border-[#CFC5B4]">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="border-b border-[#CFC5B4] border-light-outline-variant dark:border-dark-outline-variant bg-[#F6F1E8] bg-light-surface-container dark:bg-dark-surface-container-high text-ink text-light-on-surface dark:text-dark-on-surface print:!border-[#CFC5B4] print:!bg-[#F6F1E8] print:!text-[#111827]">
                <tr>
                  <th className="w-8 px-2 py-2 font-bold sm:px-3 sm:py-2.5">#</th>
                  <th className="px-2 py-2 font-bold sm:px-3 sm:py-2.5">Item</th>
                  <th className="whitespace-nowrap px-2 py-2 text-right font-bold sm:px-3 sm:py-2.5">Qty</th>
                  <th className="whitespace-nowrap px-2 py-2 text-right font-bold sm:px-3 sm:py-2.5">Rate</th>
                  <th className="whitespace-nowrap px-2 py-2 text-right font-bold sm:px-3 sm:py-2.5">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DDD0] divide-light-outline-variant dark:divide-dark-outline-variant print:!divide-[#E5DDD0]">
                {bill.lines.map((line, i) => (
                  <tr key={i}>
                    <td className="px-2 py-2 font-mono tabular-nums text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant sm:px-3 sm:py-2.5 print:!text-[#44403C]">
                      {i + 1}
                    </td>
                    <td className="px-2 py-2 font-semibold text-ink text-light-on-surface dark:text-dark-on-surface sm:px-3 sm:py-2.5 print:!text-[#111827]">
                      {line.product}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right font-mono tabular-nums text-ink text-light-on-surface dark:text-dark-on-surface sm:px-3 sm:py-2.5 print:!text-[#111827]">
                      {line.quantity} {line.unit}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right font-mono tabular-nums text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant sm:px-3 sm:py-2.5 print:!text-[#44403C]">
                      {line.unitPrice > 0 ? `₹${line.unitPrice.toLocaleString("en-IN")}` : "—"}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right font-mono font-bold tabular-nums text-ink text-light-on-surface dark:text-dark-on-surface sm:px-3 sm:py-2.5 print:!text-[#111827]">
                      {line.lineTotal > 0 ? `₹${line.lineTotal.toLocaleString("en-IN")}` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Totals + Dynamic UPI QR */}
          <div className="mt-4 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            {upiPayment ? (
              <div className="flex items-center gap-3 rounded-xl border border-[#D6CFC2] bg-white p-3 text-[#111827] shadow-sm">
                <svg
                  viewBox={`0 0 ${upiPayment.size + 4} ${upiPayment.size + 4}`}
                  className="h-24 w-24 shrink-0"
                  shapeRendering="crispEdges"
                  role="img"
                  aria-label={`UPI QR for ${cleanUpi}`}
                >
                  <rect
                    width={upiPayment.size + 4}
                    height={upiPayment.size + 4}
                    fill="#ffffff"
                  />
                  <path
                    transform="translate(2,2)"
                    d={upiPayment.path}
                    fill="#111827"
                  />
                </svg>
                <div className="min-w-0 space-y-1 text-sm">
                  <div className="inline-flex items-center gap-1 font-bold text-[#14532D]">
                    <QrCodeIcon size={15} />
                    <span>Scan &amp; Pay</span>
                  </div>
                  <p className="break-all font-mono text-xs font-semibold text-[#111827]">
                    UPI: {cleanUpi}
                  </p>
                  {payableAmount !== null && (
                    <p className="font-mono text-base font-extrabold tabular-nums text-[#111827]">
                      ₹{payableAmount.toLocaleString("en-IN")}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div />
            )}

            <div className="w-full space-y-2 rounded-xl border border-line border-light-outline-variant dark:border-dark-outline-variant bg-[#FAF7F2] bg-light-surface-container-low dark:bg-dark-surface-container-high p-3.5 text-sm sm:w-80 print:!border-[#D6CFC2] print:!bg-[#FAF7F2]">
              <div className="flex items-center justify-between text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
                <span>Items ({bill.lines.length})</span>
                <span className="font-mono font-semibold tabular-nums text-ink text-light-on-surface dark:text-dark-on-surface print:!text-[#111827]">
                  {bill.total > 0 ? `₹${bill.total.toLocaleString("en-IN")}` : "Rate pending"}
                </span>
              </div>
              {entry.amount !== null && entry.amount > 0 && (
                <div className="flex items-center justify-between gap-2 text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
                  <span>{amountLabel}</span>
                  <span className="font-mono font-semibold tabular-nums text-ink text-light-on-surface dark:text-dark-on-surface print:!text-[#111827]">
                    ₹{entry.amount.toLocaleString("en-IN")}
                  </span>
                </div>
              )}
              {prevBal !== null && (
                <div className="flex items-center justify-between gap-2 text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
                  <span>Pichhla Udhaar Baki</span>
                  <span className="font-mono font-semibold tabular-nums text-saffronDeep text-light-secondary dark:text-dark-secondary print:!text-[#9A3412]">
                    ₹{prevBal.toLocaleString("en-IN")}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between border-t-2 border-[#181B18] border-light-outline-variant dark:border-dark-outline-variant pt-2 text-base font-extrabold text-ink text-light-on-surface dark:text-dark-on-surface print:!border-[#181B18] print:!text-[#111827]">
                <span>SKU rate-card estimate</span>
                <span className="font-mono text-lg tabular-nums">
                  {bill.total > 0 ? `₹${bill.total.toLocaleString("en-IN")}` : "Rate pending"}
                </span>
              </div>
              {totalWithPrevious !== null && (
                <div className="flex items-center justify-between text-base font-extrabold text-emeraldPop text-light-primary dark:text-dark-primary print:!text-[#14532D]">
                  <span>Kul Baki</span>
                  <span className="font-mono text-lg tabular-nums">
                    ₹{totalWithPrevious.toLocaleString("en-IN")}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Compliance & Signatory Footer */}
          <div className="mt-5 flex flex-col justify-between gap-4 border-t border-dashed border-line border-light-outline-variant dark:border-dark-outline-variant pt-4 text-sm sm:flex-row sm:items-end print:!border-[#78716C]">
            <div className="space-y-1 text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
              <p className="font-bold text-ink text-light-on-surface dark:text-dark-on-surface print:!text-[#111827]">
                Thank you for your business!
              </p>
              <p>
                Estimate uses the shop&apos;s current SKU rates. This Kaccha Bill is not a tax invoice.
              </p>
            </div>
            <div className="shrink-0 text-left sm:text-right">
              <div className="h-7 w-40 border-b border-inkSoft/60 border-light-outline dark:border-dark-outline sm:ml-auto print:!border-[#78716C]" />
              <p className="mt-1 font-bold text-ink text-light-on-surface dark:text-dark-on-surface print:!text-[#111827]">
                {displayShop}
              </p>
              <p className="text-xs text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:!text-[#44403C]">
                Authorised Signatory
              </p>
            </div>
          </div>
        </div>

        {/* Action Bar (hidden when printing) */}
        <div className="mt-5 flex flex-col gap-2 border-t border-line border-light-outline-variant dark:border-dark-outline-variant pt-4 sm:flex-row sm:flex-wrap print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-full bg-ink bg-light-primary dark:bg-dark-primary px-5 py-2.5 text-sm font-bold text-white text-light-on-primary dark:text-dark-on-primary hover:opacity-90"
          >
            <PrinterIcon size={16} />
            Print Bill
          </button>
          <button
            type="button"
            onClick={() => void shareOrDownloadBillImage()}
            className="min-h-[48px] rounded-full border border-line border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2.5 text-sm font-bold text-ink text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
          >
            Download PNG
          </button>
          <a
            href={buildKacchaBillWhatsAppUrl(entry, bill, displayShop, {
              upiId: cleanUpi,
              phone: partyPhone,
            })}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="WhatsApp Bill Bhejein"
            className="inline-flex min-h-[48px] items-center justify-center rounded-full border border-line border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-variant dark:bg-dark-secondary-container px-4 py-2.5 text-center text-sm font-bold text-ink text-light-primary dark:text-dark-on-secondary-container hover:opacity-90"
          >
            WhatsApp
          </a>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] rounded-full border border-line border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2.5 text-sm font-bold text-ink text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
          >
            Done
          </button>
        </div>
        {imageStatus && (
          <p
            role="status"
            aria-live="polite"
            className="mt-2 text-sm text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant print:hidden"
          >
            {imageStatus}
          </p>
        )}
      </div>
    </div>
  );
}
