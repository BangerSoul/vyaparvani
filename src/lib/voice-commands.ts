import { normalizeStockPhrase, normalizeSkuKey } from "./inventory";

export type VoiceActionCommand =
  | { kind: "confirm_latest" }
  | { kind: "undo_last" }
  | { kind: "cancel_draft" }
  | { kind: "navigate_tab"; tab: "all" | "khata" | "stock" | "setup" }
  | { kind: "hold_bill" }
  | { kind: "set_theme"; theme: "light" | "dark" }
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

const INDIC_COMMAND_TO_ROMAN: Array<[RegExp, string]> = [
  // Hindi / Marathi Devanagari
  [/कन्फर्म|कंफर्म|पक्का|सेव|जतन/g, " confirm "],
  [/रेट|कीमत|दाम|भाव|प्राइस|दर|किंमत/g, " rate "],
  [/रुपये|रुपए|रुपया|रु/g, " rupaye "],
  [/व्हाट्सएप|व्हाट्सऐप|वाट्सएप|व्हाट्सअॅप/g, " whatsapp "],
  [/बिल|पर्ची|पावती/g, " bill "],
  [/नया|नयी|नई|नवीन/g, " naya "],
  [/आइटम|एसकेयू/g, " sku "],
  [/हटाओ|हटा\s*दो|हटवा|काढा|डिलीट|निकालो/g, " delete "],
  [/बदलो|चेंज/g, " change "],
  [/भेजो|भेज\s*दो|पाठवा/g, " bhejo "],
  [/जोड़ो|जोडा|ऐड/g, " add "],
  [/उघडा|खोलो|दाखवा/g, " open "],
  [/रद्द\s*करा|मागे\s*घ्या/g, " undo "],
  [/खाते|खाता/g, " khata "],
  [/स्टॉक/g, " stock "],
  [/ऑर्डर्स|ऑर्डर|हिसाब/g, " orders "],
  [/सेटिंग्ज|सेटिंग|सेटअप/g, " setup "],
  [/होल्ड/g, " hold "],
  [/चावल|तांदूळ|तांदुळ/g, " chawal "],
  [/आटा/g, " atta "],
  [/चीनी|शक्कर|साखर/g, " chini "],
  [/दाल|डाळ/g, " dal "],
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
  // Kannada (kn)
  [/ಖಚಿತಪಡಿಸಿ|ದೃಢೀಕರಿಸಿ|ಒಪ್ಪಿಗೆ|ಸೇವ್|ಪಕ್ಕಾ/g, " confirm "],
  [/ಹಿಂದಿನದು|ಅನ್ಡೂ|ವಾಪಸ್/g, " undo "],
  [/ರದ್ದು/g, " cancel "],
  [/ತೆರೆಯಿರಿ|ತೋರಿಸಿ|ಓಪನ್/g, " open "],
  [/ಖಾತೆ/g, " khata "],
  [/ಆರ್ಡರ್ಗಳು|ಆರ್ಡರ್/g, " orders "],
  [/ಸೆಟ್ಟಿಂಗ್ಸ್|ಸೆಟಪ್/g, " setup "],
  [/ಹೋಲ್ಡ್/g, " hold "],
  [/ಡಾರ್ಕ್/g, " dark "],
  [/ಲೈಟ್/g, " light "],
  [/ಮೋಡ್/g, " mode "],
  [/ಬೆಲೆ|ದರ|ರೇಟ್/g, " rate "],
  [/ವಾಟ್ಸಾಪ್|ವಾಟ್ಸ್ಯಾಪ್/g, " whatsapp "],
  [/ಬಿಲ್/g, " bill "],
  [/ತೆಗೆದುಹಾಕಿ|ಡಿಲೀಟ್/g, " delete "],
  [/ಹೊಸ/g, " naya "],
  [/ರೂಪಾಯಿ|ರೂ/g, " rupaye "],
  // Tamil (ta)
  [/உறுதி\s*செய்|உறுதி|சேமி/g, " confirm "],
  [/திரும்ப|அன்டூ/g, " undo "],
  [/ரத்து\s*செய்|ரத்து/g, " cancel "],
  [/திற|காட்டு|ஓபன்/g, " open "],
  [/கணக்கு/g, " khata "],
  [/ஸ்டாக்/g, " stock "],
  [/ஆர்டர்/g, " orders "],
  [/அமைப்புகள்|செட்டப்/g, " setup "],
  [/ஹோல்ட்/g, " hold "],
  [/டார்க்/g, " dark "],
  [/லைட்/g, " light "],
  [/மோட்/g, " mode "],
  [/விலை|ரேட்/g, " rate "],
  [/வாட்ஸ்அப்/g, " whatsapp "],
  [/பில்/g, " bill "],
  [/நீக்கு|அகற்று|டெலீட்/g, " delete "],
  [/சேர்/g, " add "],
  [/புதிய/g, " naya "],
  [/ரூபாய்/g, " rupaye "],
  // Telugu (te)
  [/నిర్ధారించండి|నిర్ధారించు|సేవ్|పక్కా/g, " confirm "],
  [/వెనక్కి|అన్డూ/g, " undo "],
  [/రద్దు\s*చేయి|రద్దు/g, " cancel "],
  [/తెరువు|చూపించు|ఓపెన్/g, " open "],
  [/ఖాతా/g, " khata "],
  [/స్టాక్/g, " stock "],
  [/ఆర్డర్స్|ఆర్డర్/g, " orders "],
  [/సెట్టింగ్స్|సెటప్/g, " setup "],
  [/హోల్డ్/g, " hold "],
  [/డార్క్/g, " dark "],
  [/లైட்/g, " light "],
  [/మోడ్/g, " mode "],
  [/ధర|రేటు/g, " rate "],
  [/వాట్సాప్/g, " whatsapp "],
  [/బిల్లు|బిల్/g, " bill "],
  [/తొలగించు|డిలీట్/g, " delete "],
  [/జోడించు/g, " add "],
  [/కొత్త/g, " naya "],
  [/రూపాయలు|రూపాయి/g, " rupaye "],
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
  for (const [re, rep] of INDIC_COMMAND_TO_ROMAN) {
    s = s.replace(re, rep);
  }
  s = s
    .replace(/₹\s*/g, " ")
    .replace(/\/-/g, " ")
    .replace(/\b(whats\s*app|watsapp|wa)\b/gi, " whatsapp ")
    .replace(/\bconfirm\s*(?:kar\s*do|kardo|karo|karein|cheyi|madi|kara)?\b/gi, " confirm ")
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

function resolveTargetSku(raw: string, knownSkus: readonly string[]): string {
  const clean = raw.trim().toLowerCase();
  const exactKnown = knownSkus.find((k) => k.trim().toLowerCase() === clean);
  if (exactKnown) return exactKnown.trim().toLowerCase();
  return normalizeSkuKey(clean);
}

export function parseVoiceCommand(
  utterance: string,
  opts?: { knownSkus?: readonly string[] },
): VoiceActionCommand | null {
  const s = normalizeVoiceText(utterance);
  if (!s) return null;
  const lower = s.toLowerCase();
  const knownSkus = opts?.knownSkus ?? [];

  // 0a. Undo last action
  if (
    /^(?:please\s+)?(?:undo(?:\s+(?:last|karo|kar\s*do|kardo|cheyi|madi))?|wapas\s+karo|pichhla\s+(?:undo|hatao))$/i.test(
      lower,
    )
  ) {
    return { kind: "undo_last" };
  }

  // 0b. Cancel active draft
  if (
    /^(?:please\s+)?(?:cancel\s+(?:draft|entry)|(?:draft|entry)\s+(?:cancel|hatao|clear)(?:\s+karo|\s+kar\s*do)?|clear\s+draft)$/i.test(
      lower,
    )
  ) {
    return { kind: "cancel_draft" };
  }

  // 0c. Hold current bill
  if (
    /^(?:please\s+)?(?:hold\s+(?:this\s+)?bill|bill\s+hold(?:\s+karo|\s+kar\s*do|\s+kardo)?|park\s+bill|bill\s+side\s+rakho)$/i.test(
      lower,
    )
  ) {
    return { kind: "hold_bill" };
  }

  // 0d. Theme toggle ("dark mode" / "light mode")
  if (/^(?:switch\s+to\s+|enable\s+|turn\s+on\s+|open\s+)?dark\s*(?:mode|theme)(?:\s+on|\s+karo|\s+kar\s*do)?$/i.test(lower)) {
    return { kind: "set_theme", theme: "dark" };
  }
  if (/^(?:switch\s+to\s+|enable\s+|turn\s+on\s+|open\s+)?light\s*(?:mode|theme)(?:\s+on|\s+karo|\s+kar\s*do)?$/i.test(lower)) {
    return { kind: "set_theme", theme: "light" };
  }

  // 0e. Tab navigation ("open khata", "open stock", "open setup", "open orders")
  if (
    /^(?:open|show|go\s+to|switch\s+to)?\s*(?:khata|khaata)(?:\s+(?:tab|kholo|dikhao|open))?$/i.test(lower) ||
    /^(?:khata|khaata)\s+(?:open|kholo|dikhao)$/i.test(lower)
  ) {
    return { kind: "navigate_tab", tab: "khata" };
  }
  if (
    /^(?:open|show|go\s+to|switch\s+to)?\s*(?:stock|inventory)(?:\s+(?:tab|kholo|dikhao|open))?$/i.test(lower) ||
    /^(?:stock|inventory)\s+(?:open|kholo|dikhao)$/i.test(lower)
  ) {
    return { kind: "navigate_tab", tab: "stock" };
  }
  if (
    /^(?:open|show|go\s+to|switch\s+to)?\s*(?:setup|settings)(?:\s+(?:tab|kholo|dikhao|open))?$/i.test(lower) ||
    /^(?:setup|settings)\s+(?:open|kholo|dikhao)$/i.test(lower)
  ) {
    return { kind: "navigate_tab", tab: "setup" };
  }
  if (
    /^(?:open|show|go\s+to|switch\s+to)\s+(?:orders|order|hisaab|hisab|home)(?:\s+tab)?$/i.test(lower) ||
    /^(?:orders|order|hisaab|hisab)\s+(?:open|kholo|dikhao)$/i.test(lower)
  ) {
    return { kind: "navigate_tab", tab: "all" };
  }

  // 1. Voice confirm ("confirm", "confirm kar do", "haan confirm", "pakka kar do", "save kar do")
  if (
    /^(?:haan|han|ok|okay|yes|ji)?\s*(?:isko|isey|entry|order|bill|khata)?\s*(?:confirm|pakka|save)(?:\s+(?:kar\s*do|kardo|karo|karein|kijiye|cheyi|madi))?$/i.test(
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
      return { kind: "delete_sku", product: resolveTargetSku(mentioned, knownSkus) };
    }
    const stripped = lower
      .replace(
        /\b(?:sku|stock|inventory|item|list|from|mein|me|se|ko|ka|ki|ke|delete|remove|hatao|hata|kar\s*do|kardo|karo|do|please)\b/gi,
        " ",
      )
      .replace(/\s+/g, " ")
      .trim();
    if (stripped) {
      return { kind: "delete_sku", product: resolveTargetSku(stripped, knownSkus) };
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
        product: resolveTargetSku(mentioned, knownSkus),
        price: newPrice,
      };
    }
  }

  return null;
}
