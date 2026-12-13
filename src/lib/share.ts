import type { Entry, PartyKhataSummary } from "./store";
import type { OrderBill } from "./inventory";

export function buildEntryWhatsAppMessage(
  entry: Entry,
  billTotal?: number | null,
): string {
  const party = entry.party.trim() || "ji";
  const parts: string[] = [`Namaste ${party},`];

  if (entry.items.length > 0) {
    const itemList = entry.items
      .map((it) => [it.quantity, it.unit, it.product].filter(Boolean).join(" "))
      .join(", ");
    parts.push(`Order: ${itemList}.`);
  }

  if (entry.dueDate) {
    parts.push(`Delivery: ${entry.dueDate}.`);
  }

  if (entry.amount !== null && entry.amount > 0) {
    if (entry.ledgerAction === "payment_received") {
      parts.push(`Wasooli / payment amount entered: ₹${entry.amount} prapt hue.`);
    } else if (entry.ledgerAction === "credit_given") {
      parts.push(
        entry.amountOrigin === "catalog"
          ? `Khata / udhaar amount from SKU estimate: ₹${entry.amount}.`
          : `Khata / udhaar amount entered: ₹${entry.amount}.`,
      );
    } else {
      parts.push(`Cash amount entered: ₹${entry.amount}.`);
    }
  }
  if (
    entry.type === "order" &&
    typeof billTotal === "number" &&
    Number.isFinite(billTotal) &&
    billTotal > 0
  ) {
    parts.push(`SKU rate-card estimate: ₹${billTotal} (Kaccha estimate, not a tax invoice).`);
  } else if (entry.type === "order" && entry.items.length > 0) {
    parts.push("Kaccha Bill estimate; this is not a tax invoice.");
  }

  parts.push("— VyaparVani");
  return parts.join(" ");
}

export function normalizeWhatsAppPhone(phone?: string | null): string {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return digits.length >= 10 ? digits : "";
}

export function buildEntryWhatsAppUrl(
  entry: Entry,
  billTotal?: number | null,
  phone?: string | null,
): string {
  const targetDigits = normalizeWhatsAppPhone(phone);
  return `https://wa.me/${targetDigits}?text=${encodeURIComponent(buildEntryWhatsAppMessage(entry, billTotal))}`;
}

export function buildKhataWhatsAppMessage(summary: PartyKhataSummary): string {
  if (summary.netBalance > 0) {
    return `Namaste ${summary.party} ji, aapke khate mein kul ₹${summary.netBalance} baki hain (Udhaar: ₹${summary.creditTotal}, Jama: ₹${summary.paidTotal}). Kripya bhugtan ki jaankari dein. — VyaparVani`;
  }
  if (summary.netBalance === 0) {
    return `Namaste ${summary.party} ji, aapka khata bilkul clear (Settled) hai. Dhanyavaad! — VyaparVani`;
  }
  return `Namaste ${summary.party} ji, aapke khate mein ₹${Math.abs(summary.netBalance)} advance jama hai. Dhanyavaad! — VyaparVani`;
}

export function buildKhataWhatsAppUrl(summary: PartyKhataSummary, phone?: string | null): string {
  const targetDigits = normalizeWhatsAppPhone(phone);
  return `https://wa.me/${targetDigits}?text=${encodeURIComponent(buildKhataWhatsAppMessage(summary))}`;
}

export function escapeCsvCell(value: string): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) || /^[\t\r ]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildDistributorCsv(entries: Entry[]): string {
  type Agg = {
    product: string;
    totalQuantity: number;
    unit: string;
    parties: Set<string>;
    latestDueDate: string;
  };

  const map = new Map<string, Agg>();
  for (const e of entries) {
    if (e.status !== "confirmed" || e.type !== "order") continue;
    for (const it of e.items) {
      const product = (it.product || "").trim();
      if (!product) continue;
      const unit = (it.unit || "").trim();
      const key = `${product.toLowerCase()}||${unit.toLowerCase()}`;
      const agg = map.get(key) ?? {
        product,
        totalQuantity: 0,
        unit,
        parties: new Set<string>(),
        latestDueDate: "",
      };
      agg.totalQuantity += Number.isFinite(it.quantity) ? it.quantity : 0;
      if (e.party.trim()) agg.parties.add(e.party.trim());
      if (e.dueDate && e.dueDate > agg.latestDueDate) {
        agg.latestDueDate = e.dueDate;
      }
      map.set(key, agg);
    }
  }

  const header = ["Product", "TotalQuantity", "Unit", "Parties", "LatestDueDate"]
    .map(escapeCsvCell)
    .join(",");

  const rows = Array.from(map.values())
    .sort((a, b) => a.product.localeCompare(b.product))
    .map((agg) =>
      [
        agg.product,
        String(Number(agg.totalQuantity.toFixed(3))),
        agg.unit,
        Array.from(agg.parties).sort().join("; "),
        agg.latestDueDate,
      ]
        .map(escapeCsvCell)
        .join(","),
    );

  return [header, ...rows].join("\r\n");
}

export function buildKacchaBillMessage(
  entry: Entry,
  bill: OrderBill,
  shopName = "Apni Dukaan",
): string {
  const party = entry.party.trim() || "Customer";
  const lineSummary = bill.lines
    .map((l) => {
      const qtyPart = [l.quantity, l.unit, l.product].filter(Boolean).join(" ");
      return l.lineTotal > 0
        ? `• ${qtyPart} @ ₹${l.unitPrice} = ₹${l.lineTotal}`
        : `• ${qtyPart}`;
    })
    .join("\n");

  const lines: string[] = [
    `*${shopName} — Kaccha Bill / Estimate (not a tax invoice)*`,
    `Party: ${party}`,
    lineSummary,
  ];
  if (bill.total > 0) {
    lines.push(`*SKU rate-card estimate: ₹${bill.total}*`);
  }
  if (entry.amount !== null && entry.amount > 0) {
    const label = entry.ledgerAction === "payment_received"
      ? "Wasooli / payment amount entered"
      : entry.ledgerAction === "credit_given"
        ? entry.amountOrigin === "catalog"
          ? "Khata / udhaar amount from SKU estimate"
          : "Khata / udhaar amount entered"
        : "Cash amount entered";
    lines.push(`${label}: ₹${entry.amount}`);
  }
  if (entry.dueDate) {
    lines.push(`Delivery: ${entry.dueDate}`);
  }
  lines.push("— VyaparVani");
  return lines.join("\n");
}

export function buildKacchaBillWhatsAppUrl(
  entry: Entry,
  bill: OrderBill,
  shopName = "Apni Dukaan",
): string {
  return `https://wa.me/?text=${encodeURIComponent(buildKacchaBillMessage(entry, bill, shopName))}`;
}

export function buildDayCloseCsv(
  entries: Entry[],
  shopName = "Apni Dukaan",
  dateLabel = "",
): string {
  const header = [
    "Shop",
    "Date",
    "EntryId",
    "Status",
    "Type",
    "Party",
    "Items",
    "LedgerAction",
    "AmountINR",
    "Source",
  ]
    .map(escapeCsvCell)
    .join(",");

  const rows = entries.map((e) =>
    [
      shopName,
      dateLabel || e.createdAt.slice(0, 10),
      e.id,
      e.status,
      e.type,
      e.party,
      e.items.map((it) => [it.quantity, it.unit, it.product].filter(Boolean).join(" ")).join("; "),
      e.ledgerAction ?? "",
      e.amount !== null ? String(e.amount) : "",
      e.source,
    ]
      .map(escapeCsvCell)
      .join(","),
  );

  return [header, ...rows].join("\r\n");
}
