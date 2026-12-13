import { normalizeStockPhrase, normalizeSkuKey } from "./inventory";

export type VoiceActionCommand =
  | { kind: "confirm_latest" }
  | { kind: "update_price"; product: string; price: number }
  | {
      kind: "add_sku";
      name: string;
      quantity: number | null;
      unit: string;
      price: number | null;
    }
  | { kind: "delete_sku"; product: string }
  | { kind: "whatsapp_bill"; party: string; phone: string };

const DEVANAGARI_TO_ROMAN: Array<[RegExp, string]> = [
  [/कन्फर्म|कंफर्म|पक्का|सेव/g, " confirm "],
  [/रेट|कीमत|दाम|भाव|प्राइस/g, " rate "],
  [/रुपये|रुपए|रुपया|रु/g, " rupaye "],
  [/व्हाट्सएप|व्हाट्सऐप|वाट्सएप/g, " whatsapp "],
  [/बिल|पर्ची/g, " bill "],
  [/नया|नयी|नई/g, " naya "],
  [/आइटम|एसकेयू/g, " sku "],
  [/हटाओ|हटा\s*दो|डिलीट|निकालो/g, " delete "],
  [/बदलो|चेंज/g, " change "],
  [/भेजो|भेज\s*दो/g, " bhejo "],
  [/जोड़ो|ऐड/g, " add "],
  [/चावल/g, " chawal "],
  [/आटा/g, " atta "],
  [/चीनी|शक्कर/g, " chini "],
  [/दाल/g, " dal "],
  [/तेल/g, " tel "],
  [/नमक/g, " namak "],
  [/चाय/g, " chai "],
  [/सर्फ/g, " surf "],
  [/साबुन/g, " sabun "],
  [/दूध/g, " dudh "],
  [/घी/g, " ghee "],
  [/पोहा/g, " poha "],
  [/मैगी/g, " maggi "],
  [/बिस्कुट|बिस्किट/g, " biscuit "],
];

const PRODUCT_ALIAS_LIST = [
  "chawal", "rice", "akki", "arisi", "biyyam", "tandul",
  "atta", "flour", "godhi", "pindi",
  "chini", "sugar", "sakkare", "sakkarai", "panchadara", "sakhar",
  "dal", "bele", "paruppu", "pappu",
  "tel", "oil", "enne", "ennai", "noone",
  "namak", "salt", "uppu",
  "chai", "tea",
  "surf", "sabun", "soap",
  "dudh", "milk", "haalu", "paal", "paalu",
  "ghee", "tuppa", "neyyi",
  "maggi", "biscuit", "biscuits", "dove", "butter", "bread", "agarbatti",
];

function normalizeVoiceText(raw: string): string {
  let s = normalizeStockPhrase(raw);
  for (const [re, rep] of DEVANAGARI_TO_ROMAN) {
    s = s.replace(re, rep);
  }
  s = s
    .replace(/₹\s*/g, " ")
    .replace(/\/-/g, " ")
    .replace(/\b(whats\s*app|watsapp|wa)\b/gi, " whatsapp ")
    .replace(/\bconfirm\s*(?:kar\s*do|kardo|karo|karein)?\b/gi, " confirm ")
    .replace(/[?!।]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findMentionedProduct(s: string, knownSkus: readonly string[]): string | null {
  const lower = s.toLowerCase();
  const candidates = Array.from(
    new Set([
      ...knownSkus.map((k) => k.trim().toLowerCase()).filter(Boolean),
      ...PRODUCT_ALIAS_LIST,
    ]),
  ).sort((a, b) => b.length - a.length);

  for (const cand of candidates) {
    if (new RegExp(`\\b${escapeRegex(cand)}\\b`, "i").test(lower)) {
      return cand;
    }
  }
  return null;
}

export function extractPhoneDigits(raw: string): string {
  const m = raw.match(/(?:\+?91[\s-]?)?([6-9]\d{9})\b/);
  return m ? m[1] : "";
}

export function normalizeWhatsAppDigits(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return digits.length >= 10 ? digits : "";
}

export function parseVoiceCommand(
  utterance: string,
  opts?: { knownSkus?: readonly string[] },
): VoiceActionCommand | null {
  const s = normalizeVoiceText(utterance);
  if (!s) return null;
  const lower = s.toLowerCase();
  const knownSkus = opts?.knownSkus ?? [];

  // 1. Voice confirm ("confirm", "confirm kar do", "haan confirm", "pakka kar do", "save kar do")
  if (
    /^(?:haan|han|ok|okay|yes|ji)?\s*(?:isko|isey|entry|order|bill|khata)?\s*(?:confirm|pakka|save)(?:\s+(?:kar\s*do|kardo|karo|karein|kijiye))?$/i.test(
      lower,
    )
  ) {
    return { kind: "confirm_latest" };
  }

  // 2. Voice WhatsApp bill send ("Gupta store ko bill WhatsApp pe bhejo", "WhatsApp bill Ramesh 9876543210")
  if (/\bwhatsapp\b/i.test(lower)) {
    const phone = extractPhoneDigits(utterance);
    let cleaned = lower
      .replace(/(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, " ")
      .replace(
        /\b(?:whatsapp|par|pe|mein|me|ko|ka|ki|ke|bill|parchi|receipt|invoice|khata|send|bhejo|bhej|do|karo|kar|please|to|relevant|contact)\b/gi,
        " ",
      )
      .replace(/\s+/g, " ")
      .trim();
    // Title case extracted party name
    const party = cleaned
      ? cleaned
          .split(" ")
          .filter((w) => /^[a-z]+$/i.test(w))
          .slice(0, 4)
          .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
          .join(" ")
      : "";
    return { kind: "whatsapp_bill", party, phone };
  }

  // Never hijack customer credit/delivery orders for SKU/price changes
  const hasOrderOrKhataCue =
    /\b(?:bhej|bhejo|bhejna|udhaar|udhar|udri|wasooli|jama|khata|account|kirana|store|mart|traders|buyer|customer)\b/i.test(
      lower,
    );

  // 3. Delete SKU by voice ("poha sku delete kar do", "delete poha from stock", "sabun stock se hata do")
  if (
    !hasOrderOrKhataCue &&
    /\b(?:delete|remove|hatao|hata\s*do|hata)\b/i.test(lower) &&
    /\b(?:sku|stock|inventory|item|list)\b/i.test(lower)
  ) {
    const mentioned = findMentionedProduct(lower, knownSkus);
    if (mentioned) {
      return { kind: "delete_sku", product: normalizeSkuKey(mentioned) };
    }
    const stripped = lower
      .replace(
        /\b(?:sku|stock|inventory|item|list|from|mein|me|se|ko|ka|ki|ke|delete|remove|hatao|hata|kar\s*do|kardo|karo|do|please)\b/gi,
        " ",
      )
      .replace(/\s+/g, " ")
      .trim();
    if (stripped) {
      return { kind: "delete_sku", product: normalizeSkuKey(stripped) };
    }
  }

  // 4. Add SKU by voice ("add sku poha 10 kg rate 45", "naya item poha 10 kg 45 rupaye add karo")
  const hasExplicitAddSku =
    /\b(?:add\s+sku|new\s+sku|naya\s+sku|naya\s+item|new\s+item|sku\s+add)\b/i.test(lower) ||
    (!hasOrderOrKhataCue &&
      /\badd\b/i.test(lower) &&
      /\b(?:rate|price|bhav|daam)\b/i.test(lower) &&
      /\d/.test(lower));
  if (!hasOrderOrKhataCue && hasExplicitAddSku) {
    const rateMatch = lower.match(/(?:rate|price|bhav|daam)\s*(?:rs\.?|rupaye)?\s*(\d+(?:\.\d+)?)/i) ??
      lower.match(/(\d+(?:\.\d+)?)\s*(?:rs\.?|rupaye)/i);
    const qtyMatch = lower.match(
      /(\d+(?:\.\d+)?)\s*(kg|kilo|packet|pkt|litre|liter|l|dibbi|peti|darjan|unit|piece|pc)s?\b/i,
    );
    const price = rateMatch ? Math.round(Number(rateMatch[1])) : null;
    const quantity = qtyMatch ? Number(qtyMatch[1]) : null;
    const unit = qtyMatch
      ? qtyMatch[2].toLowerCase() === "kilo"
        ? "kg"
        : qtyMatch[2].toLowerCase() === "liter" || qtyMatch[2].toLowerCase() === "l"
          ? "litre"
          : qtyMatch[2].toLowerCase() === "pkt"
            ? "packet"
            : qtyMatch[2].toLowerCase()
      : "kg";

    let nameCandidate = lower
      .replace(/(?:rate|price|bhav|daam)\s*(?:rs\.?|rupaye)?\s*\d+(?:\.\d+)?/gi, " ")
      .replace(
        /\d+(?:\.\d+)?\s*(?:kg|kilo|packet|pkt|litre|liter|l|dibbi|peti|darjan|unit|piece|pc)s?\b/gi,
        " ",
      )
      .replace(/\d+(?:\.\d+)?\s*(?:rs\.?|rupaye)/gi, " ")
      .replace(
        /\b(?:add|new|naya|sku|item|stock|mein|me|list|karo|kar\s*do|kardo|kar|do|hai|ka|ki|ke|with|aur|and|rupaye|rs)\b/gi,
        " ",
      )
      .replace(/\s+/g, " ")
      .trim();

    if (nameCandidate) {
      return {
        kind: "add_sku",
        name: nameCandidate
          .split(" ")
          .filter(Boolean)
          .slice(0, 3)
          .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
          .join(" "),
        quantity,
        unit,
        price,
      };
    }
  }

  // 5. Update stock SKU unit price ("chawal ka rate 65 kar do", "chini price 50 set karo")
  const hasPriceCue = /\b(?:rate|price|bhav|daam)\b/i.test(lower);
  const hasRateChangeVerb = /\b(?:kar\s*do|kardo|karo|set|update|change|rakh\s*do|rakho|to|hai)\b/i.test(
    lower,
  );
  if (
    !hasOrderOrKhataCue &&
    hasPriceCue &&
    hasRateChangeVerb &&
    !/[?]$/.test(utterance.trim()) &&
    !/\b(?:kitna|kitni|kitne|kya|batao|bataiye)\b/i.test(lower)
  ) {
    const nums = Array.from(lower.matchAll(/\b(\d+(?:\.\d+)?)\b/g)).map((m) => Number(m[1]));
    const newPrice = nums.length > 0 ? Math.round(nums[nums.length - 1]) : null;
    const mentioned = findMentionedProduct(lower, knownSkus);
    if (mentioned && newPrice !== null && Number.isFinite(newPrice) && newPrice >= 0) {
      return {
        kind: "update_price",
        product: normalizeSkuKey(mentioned),
        price: newPrice,
      };
    }
  }

  return null;
}
