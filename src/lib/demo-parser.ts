import { getIstDate, parsedEntrySchema, type ParsedEntry } from "./schema";

// Demo-mode parser: keyword + number extraction, no model call.
// This is a fallback so the demo always works without an API key;
// it is explicitly NOT the real model and the UI labels it as such.

const NUM_WORDS: Record<string, number> = {
  ek: 1, do: 2, teen: 3, chaar: 4, char: 4, paanch: 5, panch: 5, chhe: 6,
  che: 6, saat: 7, saath: 7, aath: 8, ath: 8, nau: 9, das: 10, daas: 10,
  gyarah: 11, barah: 12, terah: 13, chaudah: 14, pandrah: 15, solah: 16,
  satrah: 17, atharah: 18, unnees: 19, bees: 20,
  pachis: 25, pachchis: 25, tees: 30, chalis: 40, pachas: 50, pachaas: 50,
  sattar: 70, assi: 80, nabbe: 90, sau: 100, hazaar: 1000, hazar: 1000,
  // Regional numerals (Kannada / Tamil / Telugu)
  ondu: 1, ondhu: 1, eradu: 2, mooru: 3, naalku: 4, aidu: 5, aaru: 6, elu: 7, entu: 8, ombattu: 9, hattu: 10,
  onnu: 1, rendu: 2, moonu: 3, naalu: 4, anju: 5,
  okati: 1, moodu: 3, naalugu: 4, aidhu: 5,
};

const FRACTION_WORDS: Record<string, number> = {
  aadha: 0.5, adha: 0.5, paav: 0.25, pao: 0.25,
  sava: 1.25, sawa: 1.25, dedh: 1.5, dhai: 2.5,
  saadhe: 0.5, sadhe: 0.5, paune: 0.75,
};

const UNITS = new Set([
  "kg", "kgs", "kilo", "kilos", "packet", "packets", "pkt",
  "dibbi", "dibba", "drib", "kalawa", "peti", "darjan",
  "litre", "litres", "ltr",
]);

const PAYMENT_RECEIVED_WORDS = new Set([
  "wasooli", "jama", "clear", "collection", "mila", "chukta", "received", "paid",
]);

const CREDIT_GIVEN_WORDS = new Set([
  "udhaar", "udhar", "udri", "baki", "credit", "lena", "dena",
]);

const EXPLICIT_CREDIT_WORDS = new Set([
  "udhaar", "udhar", "udri", "baki", "credit", "khata",
]);

const LEDGER_INTENT_WORDS = new Set([
  "udhaar", "udhar", "udri", "khata", "baki", "jama", "wasooli",
  "credit", "collection", "lena", "dena", "chukta", "mila", "clear", "received", "paid", "due",
]);

const CURRENCY_WORDS = new Set([
  "rupaye", "rupees", "rupee", "rs", "paisa", "paise", "inr",
]);

const STOP = new Set([
  "bhej", "bhejo", "do", "dene", "dena", "chahiye", "ko", "ka", "ke", "ki",
  "se", "liye", "mujhe", "bhaiya", "please", "kar", "karo", "hai", "hain",
  "tha", "thi", "the", "ho", "gaya", "likh", "likho", "clear", "mila", "to",
  "for", "send", "add", "lo", "pe", "par", "mein", "me", "give", "from", "of",
  "per", "prati", "rate", "bhav", "men",
  "usme", "usmein", "isme", "ismein", "isko", "bhi", "daal", "daalo", "rakh", "plus", "also",
  // Regional verbs & postpositions (Kannada / Tamil / Telugu / Marathi)
  "ge", "ku", "la", "kalisi", "kodi", "anuppunga", "kodu", "pampandi", "ivvandi", "pathva", "dya",
]);

const SEPARATORS = new Set(["aur", "and", ",", "mattu", "mariyu"]);

const VERB_BEFORE_DO = new Set([
  "bhej", "kar", "likh", "de", "bhejo", "likho", "karo", "rakh",
]);

const PARTY_SUFFIX = new Set([
  "store", "kirana", "shop", "traders", "trader", "mart", "bhandar", "agency",
  "dukaan", "dukan", "bazar", "dairy", "bakery",
]);

const NOISY_ASR_TOKENS = new Set([
  "bhe", "bhez", "bhezda", "uh", "um", "ah", "hmm", "haan", "arre", "abe", "oy",
  "na", "ni", "toh", "ab", "is", "was", "ok", "unknown", "unclear", "dhukhan",
]);

const PRODUCT_FIXES: Record<string, string> = {
  chawal: "chawal (rice)", atta: "atta (flour)", dal: "dal", chini: "chini (sugar)",
  sugar: "chini (sugar)", tel: "tel (oil)", oil: "tel (oil)", namak: "namak (salt)",
  chai: "chai", dove: "dove", surf: "surf", sabun: "sabun (soap)", ghee: "ghee",
  maggi: "maggi", biscuit: "biscuit", biscuits: "biscuit", britannia: "britannia",
  amul: "amul", dudh: "dudh (milk)", milk: "dudh (milk)", agarbatti: "agarbatti",
  butter: "butter", bread: "bread",
  // Pan-India regional retail synonyms (Kannada / Tamil / Telugu / Marathi)
  akki: "chawal (rice)", arisi: "chawal (rice)", biyyam: "chawal (rice)", tandul: "chawal (rice)", rice: "chawal (rice)",
  godhi: "atta (flour)", flour: "atta (flour)",
  sakkare: "chini (sugar)", sakkarai: "chini (sugar)", panchadara: "chini (sugar)", sakhar: "chini (sugar)",
  bele: "dal", paruppu: "dal", pappu: "dal",
  enne: "tel (oil)", ennai: "tel (oil)", noone: "tel (oil)",
  uppu: "namak (salt)", salt: "namak (salt)",
  haalu: "dudh (milk)", paal: "dudh (milk)", paalu: "dudh (milk)",
  tuppa: "ghee",
};

const BRAND_PREFIXES = new Set([
  "britannia", "amul", "tata", "parle", "aashirvaad", "fortune", "nestle", "dabur", "haldiram",
]);

const KNOWN_PRODUCTS = new Set(Object.keys(PRODUCT_FIXES));

const TIME_WORDS = new Set(["kal", "aaj", "parso", "abhi", "tak", "tomorrow", "today", "ivattu", "naale"]);

const QUERY_WORDS = new Set([
  "kitna", "kitni", "kitne", "eshtu", "evvalavu", "entha", "kitti",
  "batao", "bataiye", "bacha", "bache", "balance", "hisaab", "hisab",
  "sale", "sales", "kamai", "status", "check", "remaining",
]);

const ACTION_VERBS = new Set([
  "bhej", "bhejo", "likh", "likho", "jama", "wasooli", "add", "daal", "daalo",
  "kalisi", "kodi", "anuppunga", "kodu", "pampandi", "ivvandi", "pathva", "dya",
  "clear", "mila", "dena", "lena", "chukta",
]);

const NON_PARTY_WORDS = new Set<string>([
  ...Object.keys(NUM_WORDS),
  ...Object.keys(FRACTION_WORDS),
  ...UNITS,
  ...LEDGER_INTENT_WORDS,
  ...CURRENCY_WORDS,
  ...STOP,
  ...SEPARATORS,
  ...KNOWN_PRODUCTS,
  ...TIME_WORDS,
  ...QUERY_WORDS,
  "unka", "unke", "unki", "mera", "meri", "aapka", "sab", "kuch", "koi",
  "ji", "new", "total", "stock", "inventory",
]);

// Note: "new" is allowed inside multi-word store names like "New Gupta Store",
// so keep a stricter set for Pass 1 store prefix vs Pass 3 bare name.
const NON_STORE_PREFIX = new Set<string>(
  [...NON_PARTY_WORDS].filter((w) => w !== "new"),
);

const DEVANAGARI_DIGITS: Record<string, string> = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
};

const DEVANAGARI_PHRASES: Array<[string, string]> = [
  ["जमा हो गया", "jama ho gaya"],
  ["वसूली हो गया", "wasooli ho gaya"],
  ["वसूली हो गई", "wasooli ho gaya"],
  ["भेज दो", "bhej do"],
  ["लिख दो", "likh do"],
  ["लिख लो", "likh lo"],
  ["कर दो", "kar do"],
  ["हो गया", "ho gaya"],
  ["के लिए", "ke liye"],
];

const DEVANAGARI_WORDS: Record<string, string> = {
  किलोग्राम: "kg", किलो: "kg", पैकेट: "packet", डिब्बी: "dibbi", डिब्बा: "dibba",
  ड्रिब: "drib", कलावा: "kalawa", पेटी: "peti", दर्जन: "darjan", लीटर: "litre",
  चावल: "chawal", आटा: "atta", चीनी: "chini", शक्कर: "chini", दाल: "dal",
  तेल: "tel", नमक: "namak", चाय: "chai", साबुन: "sabun", घी: "ghee",
  दूध: "dudh", बिस्कुट: "biscuit", बिस्किट: "biscuit", सर्फ: "surf",
  मैगी: "maggi", अगरबत्ती: "agarbatti", डव: "dove", अमूल: "amul", ब्रिटानिया: "britannia",
  बटर: "butter", ब्रेड: "bread", टाटा: "tata", बासमती: "basmati",
  राजमा: "rajma", बेसन: "besan", मैदा: "maida", सूजी: "suji", पोहा: "poha",
  साबूदाना: "sabudana", सोयाबीन: "soyabean", हल्दी: "haldi", मिर्च: "mirch", जीरा: "jeera",
  गुप्ता: "gupta", शर्मा: "sharma", मेहता: "mehta", वर्मा: "verma",
  सिंह: "singh", पटेल: "patel", रमेश: "ramesh", सुरेश: "suresh",
  श्याम: "shyam", रेड्डी: "reddy", नायर: "nair", न्यू: "new", श्रीकांत: "shrikant",
  स्टोर: "store", किराना: "kirana", शॉप: "shop", ट्रेडर्स: "traders", दुकान: "dukaan",
  ट्रेडर: "trader", मार्ट: "mart", भैया: "bhaiya", भाई: "bhai", जी: "ji",
  उधार: "udhaar", उधर: "udhaar", खाता: "khata", जमा: "jama",
  वसूली: "wasooli", बाकी: "baki", बाक़ी: "baki", रुपये: "rupaye",
  रुपए: "rupaye", रुपया: "rupaye", पैसे: "paisa", पैसा: "paisa",
  लेना: "lena", देना: "dena", क्लियर: "clear", प्रति: "per", भाव: "bhav", रेट: "rate",
  में: "mein", पर: "par", पे: "pe",
  आधा: "aadha", पाव: "paav", डेढ़: "dedh", ढाई: "dhai",
  सवा: "sava", साढ़े: "saadhe", पौने: "paune",
  एक: "ek", दो: "do", तीन: "teen", चार: "chaar", पाँच: "paanch",
  पांच: "paanch", छह: "chhe", छे: "chhe", सात: "saat", आठ: "aath",
  नौ: "nau", दस: "das", ग्यारह: "gyarah", बारह: "barah",
  पंद्रह: "pandrah", बीस: "bees", पच्चीस: "pachis", तीस: "tees",
  पचास: "pachas", सौ: "sau", हज़ार: "hazaar", हजार: "hazaar",
  कल: "kal", आज: "aaj", परसों: "parso", परसो: "parso",
  अभी: "abhi", तक: "tak", को: "ko", का: "ka", की: "ki",
  के: "ke", से: "se", और: "aur", भेजो: "bhejo", भेज: "bhej",
  लिखो: "likho", लिख: "likh", चाहिए: "chahiye", था: "tha",
  थी: "thi", थे: "the", है: "hai", हैं: "hain", हो: "ho",
  गया: "gaya", गई: "gaya", उनका: "unka", मुझे: "mujhe",
  ऐड: "add", करो: "karo",
};

const DEV_VOWELS: Record<string, string> = {
  अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ए: "e", ऐ: "ai", ओ: "o", औ: "au",
};
const DEV_MATRAS: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "े": "e", "ै": "ai", "ो": "o", "ौ": "au",
  "ं": "n", "ँ": "n", "ः": "h",
};
const DEV_CONS: Record<string, string> = {
  क: "k", ख: "kh", ग: "g", घ: "gh", च: "ch", छ: "chh", ज: "j", झ: "jh",
  ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n", त: "t", थ: "th", द: "d",
  ध: "dh", न: "n", प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y",
  र: "r", ल: "l", व: "v", श: "sh", ष: "sh", स: "s", ह: "h",
  क़: "q", ख़: "kh", ग़: "g", ज़: "z", ड़: "d", ढ़: "dh", फ़: "f",
};

function transliterateDevanagariWord(word: string): string {
  let out = "";
  const chars = Array.from(word);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch in DEV_VOWELS) {
      out += DEV_VOWELS[ch];
    } else if (ch in DEV_MATRAS) {
      out += DEV_MATRAS[ch];
    } else if (ch === "्") {
      // virama suppresses implicit vowel
    } else if (ch in DEV_CONS) {
      out += DEV_CONS[ch];
      const next = chars[i + 1];
      const hasExplicitVowel = next && (next in DEV_MATRAS || next === "्");
      if (!hasExplicitVowel && i < chars.length - 1) {
        out += "a";
      }
    } else {
      out += ch;
    }
  }
  return out;
}

const REGIONAL_DIGITS: Record<string, string> = {
  ...DEVANAGARI_DIGITS,
  "೦": "0", "೧": "1", "೨": "2", "೩": "3", "೪": "4",
  "೫": "5", "೬": "6", "೭": "7", "೮": "8", "೯": "9",
  "௦": "0", "௧": "1", "௨": "2", "௩": "3", "௪": "4",
  "௫": "5", "௬": "6", "௭": "7", "௮": "8", "௯": "9",
  "౦": "0", "౧": "1", "౨": "2", "౩": "3", "౪": "4",
  "౫": "5", "౬": "6", "౭": "7", "౮": "8", "౯": "9",
};

const REGIONAL_SCRIPT_WORDS: Record<string, string> = {
  // Kannada
  ಅಕ್ಕಿ: "akki", ಗೋಧಿ: "godhi", ಸಕ್ಕರೆ: "sakkare", ಬೇಳೆ: "bele", ಎಣ್ಣೆ: "enne",
  ಉಪ್ಪು: "uppu", ಹಾಲು: "haalu", ತುಪ್ಪ: "tuppa", ಕಿಲೋ: "kg", ಕೆಜಿ: "kg",
  ಪ್ಯಾಕೆಟ್: "packet", ಲೀಟರ್: "litre", ಗುಪ್ತಾ: "gupta", ಶರ್ಮಾ: "sharma",
  ವರ್ಮಾ: "verma", ಪಟೇಲ್: "patel", ಸ್ಟೋರ್: "store", ಕಿರಾಣಾ: "kirana",
  ಗೆ: "ge", ಕಳುಹಿಸಿ: "kalisi", ಕೊಡಿ: "kodi", ಉಧಾರ್: "udhaar", ಬಾಕಿ: "baki",
  ಎಷ್ಟು: "eshtu", ಇವತ್ತು: "ivattu", ನಾಳೆ: "naale", ಮತ್ತು: "mattu",
  // Tamil
  அரிசி: "arisi", சர்க்கரை: "sakkarai", பருப்பு: "paruppu", எண்ணெய்: "ennai",
  உப்பு: "uppu", பால்: "paal", கிலோ: "kg", பாக்கெட்: "packet", லிட்டர்: "litre",
  குப்தா: "gupta", சர்மா: "sharma", ஸ்டோர்: "store", அனுப்புங்க: "anuppunga",
  // Telugu
  బియ్యం: "biyyam", పంచదార: "panchadara", పప్పు: "pappu", నూనె: "noone",
  ఉప్పు: "uppu", పాలు: "paalu", కిలో: "kg", గుప్తా: "gupta", స్టోర్: "store", పంపండి: "pampandi",
  // Marathi additions over Devanagari
  तांदूळ: "tandul", तांदुळ: "tandul", साखर: "sakhar", पाठवा: "pathva", द्या: "dya", किती: "kitti",
};

export function detectInputLanguage(input: string): string {
  if (/[\u0C80-\u0CFF]/.test(input)) return "kannada";
  if (/[\u0B80-\u0BFF]/.test(input)) return "tamil";
  if (/[\u0C00-\u0C7F]/.test(input)) return "telugu";
  const lower = input.toLowerCase();
  if (/\b(akki|sakkare|bele|enne|haalu|tuppa|kalisi|kodi|eshtu|ivattu|naale)\b/.test(lower)) {
    return "kannada";
  }
  if (/\b(arisi|sakkarai|paruppu|ennai|anuppunga|evvalavu)\b/.test(lower)) {
    return "tamil";
  }
  if (/\b(biyyam|panchadara|pappu|noone|pampandi|entha)\b/.test(lower)) {
    return "telugu";
  }
  if (/\b(tandul|sakhar|pathva|kitti)\b/.test(lower) || /[\u0900-\u097F]/.test(input) && /पाठवा|तांद/.test(input)) {
    return "marathi";
  }
  if (/[\u0900-\u097F]/.test(input)) return "hindi";
  if (
    /\b(rice|sugar|flour|oil|milk|salt|send|give|credit|received|due|today|tomorrow)\b/.test(lower) &&
    !/\b(chawal|chini|atta|tel|dudh|udhaar|wasooli|bhej|likh|karo|baki|kilo)\b/.test(lower)
  ) {
    return "english";
  }
  return "hinglish";
}

export function normalizeDevanagari(input: string): string {
  let s = input.replace(/[\u200c\u200d]/g, "");
  s = s.replace(/[०-९೦-೯௦-௯౦-౯]/g, (d) => REGIONAL_DIGITS[d] ?? d);
  s = s.replace(/[।॥]/g, " ");

  // Handle Kannada/Tamil/Telugu script tokens & attached postpositions ("ಸ್ಟೋರ್‌ಗೆ" / "storeಗೆ")
  if (/[\u0C80-\u0CFF\u0B80-\u0BFF\u0C00-\u0C7F]/.test(s)) {
    s = s.replace(/([\u0C80-\u0CFF]+)ಗೆ(?=\s|$)/g, "$1 ge ");
    s = s.replace(/([\u0B80-\u0BFF]+)க்கு(?=\s|$)/g, "$1 ku ");
    s = s.replace(/([\u0C00-\u0C7F]+)కి(?=\s|$)/g, "$1 ki ");
    s = s.replace(/[\u0C80-\u0CFF\u0B80-\u0BFF\u0C00-\u0C7F]+/g, (tok) => {
      const mapped = REGIONAL_SCRIPT_WORDS[tok];
      return mapped ? ` ${mapped} ` : ` ${tok} `;
    });
  }

  if (!/[\u0900-\u097F]/.test(s)) return s.replace(/\s+/g, " ").trim();

  for (const [dev, rom] of DEVANAGARI_PHRASES) {
    s = s.split(dev).join(` ${rom} `);
  }
  // Replace contiguous Devanagari runs via regional/Devanagari dictionary or fallback transliteration.
  s = s.replace(/[\u0900-\u097F]+/g, (tok) => {
    const mapped = REGIONAL_SCRIPT_WORDS[tok] ?? DEVANAGARI_WORDS[tok];
    return ` ${mapped ?? transliterateDevanagariWord(tok)} `;
  });
  return s.replace(/\s+/g, " ").trim();
}

function preprocessTokens(input: string): string[] {
  let s = normalizeDevanagari(input).toLowerCase();
  // Pre-split attached currency symbols/suffixes, units, and glued Hindi/regional verbs before tokenization.
  s = s.replace(/\b(bhej|likh|kar|de|rakh)(do|dena|lo|diya|dijiye)\b/g, "$1 $2");
  s = s.replace(
    /(?:₹\s*)?(\d+(?:\.\d+)?)\s*(?:rs\.?|rupaye|rupees|rupee|\/-)?\s*\/\s*(kgs?|kilos?|packets?|pkt|dibbi|dibba|drib|kalawa|peti|darjan|litres?|ltr|l)\b/gi,
    (_, n, u) => ` ${n} rupaye per ${u === "l" || u === "ltr" ? "litre" : u} `,
  );
  s = s.replace(/₹\s*(\d+(?:\.\d+)?)/g, " $1 rupaye ");
  s = s.replace(/(\d+(?:\.\d+)?)\s*\/-/g, " $1 rupaye ");
  s = s.replace(/(\d+(?:\.\d+)?)\s*(rs\.?|rupaye|rupees|rupee|inr)(?=\s|,|[.!?]|$)/g, " $1 $2 ");
  s = s.replace(
    /(\d+(?:\.\d+)?)\s*(kgs?|kilos?|packets?|pkt|dibbi|dibba|drib|kalawa|peti|darjan|litres?|ltr|l)(?=\s|,|[.!?]|$)/g,
    (_, n, u) => ` ${n} ${u === "l" || u === "ltr" ? "litre" : u} `,
  );
  s = s.replace(/\brs\.(?=\s|,|$)/g, "rs");
  s = s.replace(/,/g, " , ");
  s = s.replace(/[.!?]+(?=\s|$)/g, " ");
  s = s.replace(/\?+/g, " ");
  return s.split(/\s+/).filter(Boolean);
}

function normalizeNumberToken(tok: string): number | null {
  if (/^\d+(\.\d+)?$/.test(tok)) return parseFloat(tok);
  const w = tok.toLowerCase();
  if (w in NUM_WORDS) return NUM_WORDS[w];
  if (w in FRACTION_WORDS) return FRACTION_WORDS[w];
  return null;
}

function consumeQuantityAt(
  tokens: string[],
  i: number,
): { qty: number; nextIndex: number; isWord: boolean } | null {
  const tok = tokens[i];
  if (tok === "do" && i > 0 && VERB_BEFORE_DO.has(tokens[i - 1])) {
    return null;
  }

  if (tok === "saadhe" || tok === "sadhe") {
    const nextVal = i + 1 < tokens.length ? normalizeNumberToken(tokens[i + 1]) : null;
    if (nextVal !== null && !(tokens[i + 1] in FRACTION_WORDS)) {
      return { qty: nextVal + 0.5, nextIndex: i + 2, isWord: true };
    }
    return { qty: 0.5, nextIndex: i + 1, isWord: true };
  }

  if (tok === "sava" || tok === "sawa") {
    const nextVal = i + 1 < tokens.length ? normalizeNumberToken(tokens[i + 1]) : null;
    if (nextVal !== null && nextVal >= 2 && !(tokens[i + 1] in FRACTION_WORDS)) {
      return { qty: nextVal + 0.25, nextIndex: i + 2, isWord: true };
    }
    return { qty: 1.25, nextIndex: i + 1, isWord: true };
  }

  if (tok === "paune") {
    const nextVal = i + 1 < tokens.length ? normalizeNumberToken(tokens[i + 1]) : null;
    if (nextVal !== null && nextVal >= 1 && !(tokens[i + 1] in FRACTION_WORDS)) {
      return { qty: Math.max(0.25, nextVal - 0.25), nextIndex: i + 2, isWord: true };
    }
    return { qty: 0.75, nextIndex: i + 1, isWord: true };
  }

  let qty = normalizeNumberToken(tok);
  if (qty === null) return null;

  const isWord = !/^\d/.test(tok);
  let nextIndex = i + 1;
  if (nextIndex < tokens.length) {
    const multTok = tokens[nextIndex];
    if (multTok === "sau" && qty > 0 && qty < 100) {
      qty *= 100;
      nextIndex++;
    } else if ((multTok === "hazaar" || multTok === "hazar") && qty > 0 && qty < 1000) {
      qty *= 1000;
      nextIndex++;
    }
  }
  return { qty, nextIndex, isWord };
}

const STORE_MODIFIERS = new Set(["new", "sri", "shri", "sai", "om", "jai", "maa", "royal", "super", "fresh"]);

function extractPartySpan(tokens: string[]): { party: string; span: [number, number] | null } {
  // Pass 1: "<name...> store/kirana/shop/traders/mart/dukaan" (plus "<Name> bhai/bhaiya/ji ke/ki <suffix>")
  for (let i = 0; i < tokens.length; i++) {
    if (PARTY_SUFFIX.has(tokens[i])) {
      let end = i;
      while (end + 1 < tokens.length && PARTY_SUFFIX.has(tokens[end + 1])) {
        end++;
      }
      let start = i;
      while (
        start > 0 &&
        end - start < 2 &&
        /^[a-z]+$/.test(tokens[start - 1]) &&
        !NON_STORE_PREFIX.has(tokens[start - 1])
      ) {
        start--;
      }
      if (start > 0 && STORE_MODIFIERS.has(tokens[start - 1])) {
        start--;
      }
      if (
        start >= 2 &&
        ["ke", "ki", "ka"].includes(tokens[start - 1]) &&
        ["bhai", "bhaiya", "ji"].includes(tokens[start - 2])
      ) {
        let personStart = start - 2;
        while (
          personStart > 0 &&
          start - 2 - personStart < 2 &&
          /^[a-z]+$/.test(tokens[personStart - 1]) &&
          !NON_STORE_PREFIX.has(tokens[personStart - 1])
        ) {
          personStart--;
        }
        if (personStart < start - 2) {
          const personTokens = tokens.slice(personStart, start - 1);
          const shopTokens = tokens.slice(start, end + 1);
          return {
            party: titleCase([...personTokens, ...shopTokens].join(" ")),
            span: [personStart, end],
          };
        }
      }
      if (start < i || (start === i && end > i)) {
        return {
          party: titleCase(tokens.slice(start, end + 1).join(" ")),
          span: [start, end],
        };
      }
    }
  }

  // Pass 2: "<Name> bhai/bhaiya/ji" followed by postposition (ko/ka/ki/se/ke)
  for (let i = 1; i < tokens.length; i++) {
    if ((tokens[i] === "bhaiya" || tokens[i] === "bhai" || tokens[i] === "ji") &&
      i + 1 < tokens.length &&
      ["ko", "ka", "ki", "se", "ke"].includes(tokens[i + 1])
    ) {
      let start = i;
      while (
        start > 0 &&
        i - start < 2 &&
        /^[a-z]+$/.test(tokens[start - 1]) &&
        !NON_PARTY_WORDS.has(tokens[start - 1])
      ) {
        start--;
      }
      if (start < i) {
        const slice = tokens.slice(start, i + 1);
        return {
          party: titleCase(slice.join(" ")),
          span: [start, i],
        };
      }
    }
  }

  // Pass 3: "<Name> ka/ki/se/ko/ke liye/ge/ku/la"
  for (let i = 1; i < tokens.length; i++) {
    const isPost =
      tokens[i] === "ka" ||
      tokens[i] === "ki" ||
      tokens[i] === "se" ||
      tokens[i] === "ko" ||
      tokens[i] === "ge" ||
      tokens[i] === "ku" ||
      tokens[i] === "la" ||
      (tokens[i] === "ke" && tokens[i + 1] === "liye");
    if (!isPost) continue;

    let start = i;
    while (
      start > 0 &&
      i - start < 2 &&
      /^[a-z]+$/.test(tokens[start - 1]) &&
      !NON_PARTY_WORDS.has(tokens[start - 1])
    ) {
      start--;
    }
    if (start < i) {
      return {
        party: titleCase(tokens.slice(start, i).join(" ")),
        span: [start, i - 1],
      };
    }
  }

  return { party: "", span: null };
}

function isInvalidProductToken(tok: string): boolean {
  if (!tok) return true;
  if (normalizeNumberToken(tok) !== null || /^\d/.test(tok)) return true;
  if (
    UNITS.has(tok) ||
    CURRENCY_WORDS.has(tok) ||
    LEDGER_INTENT_WORDS.has(tok) ||
    TIME_WORDS.has(tok) ||
    STOP.has(tok) ||
    SEPARATORS.has(tok) ||
    NOISY_ASR_TOKENS.has(tok)
  ) {
    return true;
  }
  if (!/[a-z]/i.test(tok)) return true;
  if (tok.length <= 2 && !KNOWN_PRODUCTS.has(tok)) return true;
  return false;
}

function inferLedgerAction(
  tokens: string[],
  type: "order" | "ledger",
  amount: number | null,
  hasItems: boolean,
  hasCurrency: boolean,
): ParsedEntry["ledgerAction"] {
  if (tokens.some((t) => PAYMENT_RECEIVED_WORDS.has(t))) {
    return "payment_received";
  }
  if (type === "ledger") {
    return "credit_given";
  }
  if (amount !== null) {
    if (tokens.some((t) => EXPLICIT_CREDIT_WORDS.has(t))) {
      return "credit_given";
    }
    if (!(hasItems && hasCurrency) && tokens.some((t) => CREDIT_GIVEN_WORDS.has(t))) {
      return "credit_given";
    }
  }
  return null;
}

function normalizeUnit(u: string): string {
  if (u === "kgs") return "kg";
  if (u === "kilos") return "kilo";
  if (u === "litres" || u === "ltr") return "litre";
  return u;
}

export function parseDemo(input: string): ParsedEntry {
  const language = detectInputLanguage(input);
  const tokensAll = preprocessTokens(input);
  const lower = tokensAll.join(" ");

  const hasLedgerIntent = tokensAll.some((t) => LEDGER_INTENT_WORDS.has(t));
  const hasCurrency = tokensAll.some((t) => CURRENCY_WORDS.has(t));
  const missing: string[] = [];

  // Voice Q&A query detection (never intercepts actual transaction commands)
  const hasQuerySignal = tokensAll.some((t) => QUERY_WORDS.has(t));
  const hasActionSignal = tokensAll.some((t) => ACTION_VERBS.has(t));
  if (hasQuerySignal && !hasActionSignal) {
    const queryTokens = tokensAll.filter((t) => !TIME_WORDS.has(t));
    const { party: queryParty } = extractPartySpan(queryTokens);
    const queryProductTok = queryTokens.find((t) => KNOWN_PRODUCTS.has(t));
    const queryProduct = queryProductTok ? PRODUCT_FIXES[queryProductTok] ?? queryProductTok : null;

    const asksSummary =
      /\b(sale|sales|hisaab|hisab|kamai|summary)\b/.test(lower) ||
      (/\b(aaj|today)\b/.test(lower) && /\btotal\b/.test(lower));
    const asksStock =
      /\b(stock|inventory|bacha|bache|remaining)\b/.test(lower) ||
      (Boolean(queryProduct) && !/\b(udhaar|udhar|baki|khata|balance)\b/.test(lower));

    let queryKind: ParsedEntry["queryKind"] = "general";
    if (asksSummary && !queryParty) queryKind = "daily_summary";
    else if (asksStock) queryKind = "stock_level";
    else if (queryParty || /\b(udhaar|udhar|udri|baki|khata|balance)\b/.test(lower)) {
      queryKind = "party_balance";
    }

    return parsedEntrySchema.parse({
      intent: "query",
      queryKind,
      language,
      billToKhata: false,
      type: queryKind === "party_balance" ? "ledger" : "order",
      ledgerAction: null,
      items: queryKind === "stock_level" && queryProduct ? [{ product: queryProduct, quantity: 0, unit: "" }] : [],
      party: queryParty,
      dueDate: "",
      amount: null,
      confidence: 0.9,
      missing: [],
      clarification: "",
    });
  }

  // Due date from the normalized text, before time words are stripped.
  let dueDate = "";
  if (/\bparso\b/.test(lower)) dueDate = getIstDate(2);
  else if (/\bkal\b|\bnaale\b|\btomorrow\b/.test(lower)) dueDate = getIstDate(1);
  else if (/\baaj\b|\bivattu\b|\btoday\b/.test(lower)) dueDate = getIstDate(0);

  // Time words are never products or quantities.
  const tokens = tokensAll.filter((t) => !TIME_WORDS.has(t));
  const { party, span: partySpan } = extractPartySpan(tokens);

  const items: ParsedEntry["items"] = [];
  const amountTokens: number[] = [];
  let lastProduct: string | null = null;
  let pendingUnit = "";
  let sawOrphanQty = false;

  function isPartyLeading(j: number): boolean {
    if (j >= tokens.length) return false;
    if (partySpan && j >= partySpan[0] && j <= partySpan[1]) return true;
    if (["ko", "ke", "ka", "ki", "se", "liye"].includes(tokens[j])) return true;
    return PARTY_SUFFIX.has(tokens[j]) || (j + 1 < tokens.length && PARTY_SUFFIX.has(tokens[j + 1]));
  }

  let i = 0;
  while (i < tokens.length) {
    if (partySpan && i >= partySpan[0] && i <= partySpan[1]) {
      i = partySpan[1] + 1;
      continue;
    }

    const tok = tokens[i];

    if (UNITS.has(tok)) {
      pendingUnit = normalizeUnit(tok);
      i++;
      continue;
    }

    if (
      BRAND_PREFIXES.has(tok) &&
      i + 1 < tokens.length &&
      (KNOWN_PRODUCTS.has(tokens[i + 1]) || (tok === "parle" && tokens[i + 1] === "g")) &&
      !isPartyLeading(i + 1)
    ) {
      lastProduct = `${tok} ${tokens[i + 1]}`;
      i += 2;
      continue;
    }

    if (KNOWN_PRODUCTS.has(tok)) {
      lastProduct = PRODUCT_FIXES[tok] ?? tok;
      i++;
      continue;
    }

    const consumed = consumeQuantityAt(tokens, i);
    if (consumed !== null) {
      const { qty, nextIndex, isWord } = consumed;
      const nextTok = nextIndex < tokens.length ? tokens[nextIndex] : "";
      const nextIsUnit = nextIndex < tokens.length && UNITS.has(nextTok);
      const nextIsProduct =
        nextIndex < tokens.length &&
        (KNOWN_PRODUCTS.has(nextTok) || BRAND_PREFIXES.has(nextTok));
      const nextIsMoney =
        nextIndex < tokens.length &&
        (CURRENCY_WORDS.has(nextTok) || LEDGER_INTENT_WORDS.has(nextTok));

      // Spoken numerals count with a unit, product, currency, or ledger keyword right after,
      // so the verb "do" in "bhej do" never becomes a quantity.
      if (isWord && !nextIsUnit && !nextIsProduct && !nextIsMoney) {
        i++;
        continue;
      }

      let j = nextIndex;
      let unit = "";
      if (nextIsUnit) {
        unit = normalizeUnit(tokens[j]);
        j++;
      }
      const afterQtyUnit = j;

      while (j < tokens.length && STOP.has(tokens[j])) {
        const stopTok = tokens[j];
        if (
          !nextIsUnit &&
          LEDGER_INTENT_WORDS.has(stopTok) &&
          !((stopTok === "dena" || stopTok === "lena") && lastProduct !== null)
        ) {
          break;
        }
        j++;
      }

      // "<qty> <currency> ..." -> skip per-unit rate phrases ("kilo ₹25 mein", "25 rupaye per kg")
      if (!nextIsUnit && j < tokens.length && CURRENCY_WORDS.has(tokens[j])) {
        const prevUnitTok = i > 0 && UNITS.has(tokens[i - 1]);
        const trailTok = j + 1 < tokens.length ? tokens[j + 1] : "";
        let k = j + 1;
        while (
          k < tokens.length &&
          ["ka", "ki", "ke", "per", "prati", "ek", "har", "mein", "me", "men", "pe", "par"].includes(tokens[k])
        ) {
          k++;
        }
        const followedByRateUnit =
          k < tokens.length && (UNITS.has(tokens[k]) || tokens[k] === "rate" || tokens[k] === "bhav");
        const precededByUnitRate =
          prevUnitTok &&
          items.length > 0 &&
          !LEDGER_INTENT_WORDS.has(trailTok) &&
          (trailTok === "" ||
            ["mein", "me", "men", "pe", "par", "ka", "ki", "ke", "rate", "bhav", "per"].includes(trailTok) ||
            isPartyLeading(j + 1) ||
            ACTION_VERBS.has(trailTok));

        if (followedByRateUnit || precededByUnitRate) {
          pendingUnit = "";
          if (followedByRateUnit) {
            i = k + 1;
          } else {
            i = ["mein", "me", "men", "pe", "par"].includes(trailTok) ? j + 2 : j + 1;
          }
          continue;
        }

        amountTokens.push(qty);
        let prodIdx = j + 1;
        while (prodIdx < tokens.length && ["ka", "ki", "ke"].includes(tokens[prodIdx])) prodIdx++;
        if (prodIdx < tokens.length && KNOWN_PRODUCTS.has(tokens[prodIdx])) {
          const prod = PRODUCT_FIXES[tokens[prodIdx]] ?? tokens[prodIdx];
          items.push({ product: prod, quantity: 1, unit: "" });
          lastProduct = null;
          i = prodIdx + 1;
          continue;
        }
        i = j + 1;
        continue;
      }

      // "<qty> udhaar/wasooli/..." or "received/wasooli/udhaar <qty>" is money, not an item quantity.
      if (!nextIsUnit && !nextIsProduct && i > 0 && LEDGER_INTENT_WORDS.has(tokens[i - 1])) {
        amountTokens.push(qty);
        i = nextIndex;
        continue;
      }
      if (!nextIsUnit && j < tokens.length && LEDGER_INTENT_WORDS.has(tokens[j])) {
        amountTokens.push(qty);
        i = j + 1;
        continue;
      }

      const isRestockTrail =
        j < tokens.length &&
        (tokens[j] === "restock" ||
          ((tokens[j] === "stock" || tokens[j] === "inventory") &&
            !isPartyLeading(j) &&
            j + 1 < tokens.length &&
            (tokens[j + 1] === "mein" ||
              tokens[j + 1] === "me" ||
              tokens[j + 1] === "add" ||
              STOP.has(tokens[j + 1]))));

      // If clause separator ("aur", "and", ",") or end or party follows, bind lastProduct if pending.
      const atBoundary =
        j >= tokens.length ||
        SEPARATORS.has(tokens[j]) ||
        isPartyLeading(j) ||
        isRestockTrail ||
        (lastProduct !== null &&
          j + 1 < tokens.length &&
          consumeQuantityAt(tokens, j + 1) !== null);

      if (atBoundary) {
        if (lastProduct) {
          items.push({ product: lastProduct, quantity: qty, unit });
          lastProduct = null;
        } else {
          sawOrphanQty = true;
          if (!missing.includes("product")) missing.push("product");
        }
        i = j < tokens.length && SEPARATORS.has(tokens[j]) ? j : afterQtyUnit > i ? afterQtyUnit : i + 1;
        continue;
      }

      if (j < tokens.length && !SEPARATORS.has(tokens[j])) {
        const raw = tokens[j];
        if (isInvalidProductToken(raw)) {
          sawOrphanQty = true;
          if (!missing.includes("product")) missing.push("product");
          i = afterQtyUnit > i ? afterQtyUnit : i + 1;
          continue;
        }
        if (
          (!KNOWN_PRODUCTS.has(raw) || BRAND_PREFIXES.has(raw)) &&
          j + 1 < tokens.length &&
          (KNOWN_PRODUCTS.has(tokens[j + 1]) || (raw === "parle" && tokens[j + 1] === "g")) &&
          !isPartyLeading(j) &&
          !isPartyLeading(j + 1) &&
          !UNITS.has(raw) &&
          normalizeNumberToken(raw) === null
        ) {
          items.push({ product: `${raw} ${tokens[j + 1]}`, quantity: qty, unit });
          lastProduct = null;
          i = j + 2;
          continue;
        }
        items.push({ product: PRODUCT_FIXES[raw] ?? raw, quantity: qty, unit });
        lastProduct = null;
        i = j + 1;
        continue;
      }

      sawOrphanQty = true;
      if (!missing.includes("product")) missing.push("product");
      i = j > i ? j : i + 1;
      continue;
    }

    i++;
  }

  // If an explicit unit + product appeared without a quantity (e.g. "kg chawal gupta ji ko bhejdo"),
  // keep the item with quantity 0 so the UI asks only for quantity rather than dropping the product.
  if (items.length === 0 && lastProduct && pendingUnit) {
    items.push({ product: lastProduct, quantity: 0, unit: pendingUnit });
  }

  let amount: number | null = null;
  if (amountTokens.length > 0) amount = amountTokens[0];

  const type = items.length > 0 ? "order" : (hasLedgerIntent || (amount !== null && hasCurrency)) ? "ledger" : "order";
  const billToKhata =
    type === "order" &&
    items.length > 0 &&
    amount === null &&
    (/\b(?:udhaar|udhar|udri|khate|khata|credit)\s+(?:pe|par|mein|me|likh|likho)\b/.test(lower) ||
      /\b(?:udhaar|udhar|udri)\b/.test(lower));
  const ledgerAction = billToKhata
    ? "credit_given"
    : inferLedgerAction(tokensAll, type, amount, items.length > 0, hasCurrency);

  let confidence = 0.75;
  if (items.length === 0 && amount === null) {
    if (type === "ledger") {
      if (!missing.includes("amount")) missing.push("amount");
      confidence = 0.5;
    } else {
      if (!missing.includes("items")) missing.push("items");
      confidence = 0.3;
    }
  }
  if (sawOrphanQty || missing.includes("product")) {
    confidence = Math.min(confidence, 0.5);
  }
  if (items.some((it) => it.quantity <= 0)) {
    if (!missing.includes("quantity")) missing.push("quantity");
    confidence = Math.min(confidence, 0.5);
  }
  if (items.some((it) => !it.unit)) {
    confidence = Math.min(confidence, 0.65);
  }
  if (!party) {
    confidence = Math.min(confidence, 0.55);
    if (!missing.includes("party")) missing.push("party");
  }

  let clarification = "";
  if (confidence < 0.6) {
    if (missing.includes("items")) {
      clarification = "Kya aur kitna chahiye? Jaise '5 kg chawal'.";
    } else if (missing.includes("quantity")) {
      clarification = "Kitni matra chahiye?";
    } else if (missing.includes("product")) {
      clarification = "Kaunsa saaman chahiye?";
    } else if (missing.includes("amount")) {
      clarification = "Kitne rupaye likhne hain?";
    } else if (missing.includes("party")) {
      clarification =
        type === "ledger"
          ? "Kis ke khate mein likhna hai?"
          : "Kis ko bhejna hai — dukaan ka naam bataiye.";
    } else {
      clarification = "Thoda detail mein bataiye — kya aur kitna?";
    }
  }

  return parsedEntrySchema.parse({
    intent: "entry",
    queryKind: null,
    language,
    billToKhata,
    type,
    ledgerAction,
    items,
    party,
    dueDate,
    amount,
    confidence,
    missing,
    clarification,
  });
}

export type ExistingDraftInput = Partial<ParsedEntry> & {
  source?: string;
};

function extractOrphanProductFromSource(source: string): string | null {
  const tokens = preprocessTokens(source).filter((t) => !TIME_WORDS.has(t));
  for (const tok of tokens) {
    if (KNOWN_PRODUCTS.has(tok)) {
      return PRODUCT_FIXES[tok] ?? tok;
    }
  }
  return null;
}

function extractOrphanQtyFromSource(source: string): { quantity: number; unit: string } | null {
  const tokens = preprocessTokens(source).filter((t) => !TIME_WORDS.has(t));
  for (let i = 0; i < tokens.length; i++) {
    const c = consumeQuantityAt(tokens, i);
    if (!c) continue;
    const nextIsUnit = c.nextIndex < tokens.length && UNITS.has(tokens[c.nextIndex]);
    const unit = nextIsUnit ? normalizeUnit(tokens[c.nextIndex]) : "";
    if (!c.isWord || nextIsUnit) {
      return { quantity: c.qty, unit };
    }
  }
  return null;
}

function extractClarificationParty(utterance: string): string {
  const tokens = preprocessTokens(utterance).filter((t) => !TIME_WORDS.has(t));
  const { party } = extractPartySpan(tokens);
  if (party) return party;
  // Bare name/store reply like "Gupta store" or "Ramesh"
  const kept = tokens.filter(
    (t) =>
      /^[a-z]+$/.test(t) &&
      !UNITS.has(t) &&
      !KNOWN_PRODUCTS.has(t) &&
      !LEDGER_INTENT_WORDS.has(t) &&
      !CURRENCY_WORDS.has(t) &&
      !STOP.has(t) &&
      !SEPARATORS.has(t) &&
      !(t in NUM_WORDS) &&
      !(t in FRACTION_WORDS),
  );
  if (kept.length > 0 && kept.length <= 4) {
    return titleCase(kept.join(" "));
  }
  return "";
}

const AMOUNT_FILLER_WORDS = new Set([
  "ka", "ki", "ke", "hai", "tha", "thi", "the", "likh", "likho", "kar", "karo",
]);

function parseBareHinglishAmount(tokens: string[]): number | null {
  if (tokens.length === 0) return null;
  let total = 0;
  let sawNumber = false;
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (CURRENCY_WORDS.has(tok) || AMOUNT_FILLER_WORDS.has(tok)) {
      i++;
      continue;
    }
    const c = consumeQuantityAt(tokens, i);
    if (!c) return null;
    let val = c.qty;
    let nextIdx = c.nextIndex;
    if (nextIdx < tokens.length) {
      if (tokens[nextIdx] === "sau" && val > 0 && val < 100) {
        val *= 100;
        nextIdx++;
      } else if ((tokens[nextIdx] === "hazaar" || tokens[nextIdx] === "hazar") && val > 0 && val < 1000) {
        val *= 1000;
        nextIdx++;
      }
    }
    total += val;
    sawNumber = true;
    i = nextIdx;
  }
  return sawNumber && total >= 0 ? total : null;
}

function normalizeProductMergeKey(product: string): string {
  return product
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function canonicalMergeUnit(u: string): string {
  const s = (u || "").trim().toLowerCase();
  if (s === "kilo" || s === "kilos" || s === "kgs" || s === "kg") return "kg";
  if (s === "litres" || s === "ltr" || s === "litre") return "litre";
  return s;
}

function mergeOrderItemsBySku(
  base: ParsedEntry["items"],
  incoming: ParsedEntry["items"],
): ParsedEntry["items"] {
  const out = base.map((it) => ({ ...it }));
  for (const next of incoming) {
    const key = normalizeProductMergeKey(next.product);
    const nextUnit = canonicalMergeUnit(next.unit);
    const match = out.find((ex) => {
      if (normalizeProductMergeKey(ex.product) !== key) return false;
      const exUnit = canonicalMergeUnit(ex.unit);
      return !exUnit || !nextUnit || exUnit === nextUnit;
    });
    if (match) {
      match.quantity = Number(((match.quantity || 0) + (next.quantity || 0)).toFixed(3));
      if (!match.unit && next.unit) match.unit = next.unit;
    } else {
      out.push({ ...next });
    }
  }
  return out;
}

export function mergeDemoClarification(
  utterance: string,
  existing: ExistingDraftInput,
): ParsedEntry {
  const replyParsed = parseDemo(utterance);
  const replyTokens = preprocessTokens(utterance).filter((t) => !TIME_WORDS.has(t));

  let type: "order" | "ledger" = existing.type === "ledger" ? "ledger" : "order";
  let ledgerAction: ParsedEntry["ledgerAction"] =
    existing.ledgerAction === "credit_given" || existing.ledgerAction === "payment_received"
      ? existing.ledgerAction
      : type === "ledger"
        ? "credit_given"
        : null;
  let items: ParsedEntry["items"] = Array.isArray(existing.items)
    ? existing.items.map((it) => ({ ...it }))
    : [];
  let party = (existing.party ?? "").trim();
  let dueDate = existing.dueDate ?? "";
  let amount: number | null = existing.amount ?? null;
  const source = existing.source ?? "";
  const language = existing.language || replyParsed.language || detectInputLanguage(utterance);
  const billToKhata = Boolean(existing.billToKhata || replyParsed.billToKhata);

  // 1. Patch items / quantity / product (unioning matching SKUs)
  if (replyParsed.items.length > 0) {
    if (items.length === 0) {
      items = replyParsed.items;
    } else if (items.some((it) => it.quantity <= 0)) {
      const rest = items.filter((it) => it.quantity > 0);
      items = mergeOrderItemsBySku(rest, replyParsed.items);
    } else {
      items = mergeOrderItemsBySku(items, replyParsed.items);
    }
    type = "order";
  } else {
    // Check if reply supplied bare "<qty> [unit]" for a pending product
    const replyQty = extractOrphanQtyFromSource(utterance);
    const replyProduct = extractOrphanProductFromSource(utterance);

    if (replyQty && items.some((it) => it.quantity <= 0)) {
      const targetIdx = items.findIndex((it) => it.quantity <= 0);
      items[targetIdx] = {
        ...items[targetIdx],
        quantity: replyQty.quantity,
        unit: items[targetIdx].unit || replyQty.unit,
      };
    } else if (replyQty && items.length === 0) {
      const sourceProduct = source ? extractOrphanProductFromSource(source) : null;
      if (sourceProduct) {
        items.push({
          product: sourceProduct,
          quantity: replyQty.quantity,
          unit: replyQty.unit,
        });
        type = "order";
      }
    } else if (replyProduct && items.length === 0) {
      const sourceQty = source ? extractOrphanQtyFromSource(source) : null;
      if (sourceQty) {
        items.push({
          product: replyProduct,
          quantity: sourceQty.quantity,
          unit: sourceQty.unit,
        });
      } else {
        items.push({ product: replyProduct, quantity: 0, unit: "" });
      }
      type = "order";
    } else if (
      items.length === 0 &&
      replyTokens.length === 1 &&
      /^[a-z]+$/.test(replyTokens[0]) &&
      !NON_PARTY_WORDS.has(replyTokens[0]) &&
      (existing.missing ?? []).includes("product")
    ) {
      // Unlisted product reply like "poha" when product was missing
      const sourceQty = source ? extractOrphanQtyFromSource(source) : null;
      if (sourceQty) {
        items.push({
          product: replyTokens[0],
          quantity: sourceQty.quantity,
          unit: sourceQty.unit,
        });
        type = "order";
      }
    }
  }

  // 2. Patch party if missing
  if (!party) {
    if (replyParsed.party) {
      party = replyParsed.party;
    } else {
      const candidate = extractClarificationParty(utterance);
      if (candidate) party = candidate;
    }
  }

  // 3. Patch amount if missing
  if (amount === null) {
    if (replyParsed.amount !== null) {
      amount = replyParsed.amount;
    } else if (type === "ledger") {
      const bareNum = parseBareHinglishAmount(replyTokens);
      if (bareNum !== null) amount = bareNum;
    }
  }

  // 4. Patch dueDate if missing
  if (!dueDate && replyParsed.dueDate) {
    dueDate = replyParsed.dueDate;
  }

  // 4b. Preserve or refine ledgerAction from reply
  if (replyParsed.ledgerAction) {
    ledgerAction = replyParsed.ledgerAction;
  } else if (type === "ledger" && ledgerAction === null) {
    ledgerAction = inferLedgerAction(replyTokens, type, amount, items.length > 0, false);
  }

  // 5. Recompute missing, confidence, clarification cleanly
  const missing: string[] = [];
  if (type === "order" && items.length === 0 && amount === null) {
    missing.push("items");
  }
  if (items.some((it) => it.quantity <= 0)) {
    missing.push("quantity");
  }
  if (type === "ledger" && amount === null) {
    missing.push("amount");
  }
  if (!party) {
    missing.push("party");
  }

  let confidence = 0.75;
  if (missing.includes("items")) confidence = 0.3;
  else if (missing.includes("quantity")) confidence = 0.5;
  else if (missing.includes("amount")) confidence = 0.5;
  else if (missing.includes("party")) confidence = 0.55;
  else if (items.some((it) => !it.unit)) confidence = 0.65;

  let clarification = "";
  if (confidence < 0.6) {
    if (missing.includes("items")) clarification = "Kya aur kitna chahiye? Jaise '5 kg chawal'.";
    else if (missing.includes("quantity")) clarification = "Kitni matra chahiye?";
    else if (missing.includes("amount")) clarification = "Kitne rupaye likhne hain?";
    else if (missing.includes("party")) {
      clarification =
        type === "ledger"
          ? "Kis ke khate mein likhna hai?"
          : "Kis ko bhejna hai — dukaan ka naam bataiye.";
    }
  }

  return parsedEntrySchema.parse({
    intent: "entry",
    queryKind: null,
    language,
    billToKhata,
    type,
    ledgerAction,
    items,
    party,
    dueDate,
    amount,
    confidence,
    missing,
    clarification,
  });
}

// One utterance can carry two instructions ("...order karo aur ... udhaar likho").
// Split on aur/and and accept the split only when every clause parses cleanly on
// its own (confident, nothing missing, party known) — otherwise keep one entry,
// which is what mixed single-instruction utterances like
// "Gupta store ko 5 kg chawal bhej do aur unka 200 udhaar tha" must stay as.
export function parseDemoUtterance(input: string): ParsedEntry[] {
  const normalizedForSplit = normalizeDevanagari(input);
  const clauses = normalizedForSplit
    .split(/\s+(?:aur|and)\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
  if (clauses.length > 1) {
    const parsed = clauses.map((c) => {
      try {
        return parseDemo(c);
      } catch {
        return null;
      }
    });
    if (parsed.every((p) => p && p.confidence >= 0.6 && p.missing.length === 0 && p.party)) {
      return parsed as ParsedEntry[];
    }
  }
  return [parseDemo(input)];
}

function titleCase(s: string) {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}
