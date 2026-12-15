import { getIstDate, parsedEntrySchema, type ParsedEntry } from "./schema";
import { normalizeLearningKey, type CompactLearningHints } from "./learning-memory";

// Local 2-stage NLU engine:
// Stage 1: Pan-India deterministic grammar + Brahmic script transliteration engine (zero external keys).
// Stage 2: Fuzzy char-trigram + phonetic + bilingual kirana similarity scorer + self-learning scenario/alias engine.

export type LocalNluContext = {
  knownSkus?: readonly string[];
  knownParties?: readonly string[];
  languageHint?: string;
  learned?: CompactLearningHints;
};

const NUM_WORDS: Record<string, number> = {
  ek: 1, do: 2, teen: 3, chaar: 4, char: 4, paanch: 5, panch: 5, chhe: 6,
  che: 6, saat: 7, saath: 7, aath: 8, ath: 8, nau: 9, das: 10, daas: 10,
  gyarah: 11, barah: 12, terah: 13, chaudah: 14, pandrah: 15, solah: 16,
  satrah: 17, atharah: 18, unnees: 19, bees: 20,
  pachis: 25, pachchis: 25, tees: 30, chalis: 40, pachas: 50, pachaas: 50,
  sattar: 70, assi: 80, nabbe: 90, sau: 100, hazaar: 1000, hazar: 1000,
  // Telugu numerals
  okati: 1, okka: 1, rendu: 2, moodu: 3, naalugu: 4, aidu: 5, aidhu: 5, aaru: 6, edu: 7, enimidi: 8, tommidi: 9, padi: 10,
  iravai: 20, muppai: 30, nalabhai: 40, yaabhai: 50, vandha: 100, vanda: 100, veyi: 1000, veyyi: 1000,
  // Kannada numerals (incl. 20..1000)
  ondu: 1, ondhu: 1, eradu: 2, mooru: 3, naalku: 4, aidu_kn: 5, elu: 7, entu: 8, ombattu: 9, hattu: 10,
  ippattu: 20, muvattu: 30, nalavattu: 40, aivattu: 50, nooru: 100, saavira: 1000, savira: 1000,
  // Tamil numerals
  onnu: 1, moonu: 3, naalu: 4, anju: 5, ezhu: 7, ettu: 8, patthu: 10, aayiram: 1000,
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
  "minus", "kam", "ghata", "ghatao", "kat", "kato", "teeseyi", "tiseyi", "tisi",
  "tagginchu", "tagginchandi", "kadi", "kadime", "kattaru", "vachindi", "bandide",
]);

const CREDIT_GIVEN_WORDS = new Set([
  "udhaar", "udhar", "udri", "baki", "credit", "lena", "dena", "appu", "saala",
  "plus", "jodu", "jodo",
]);

const EXPLICIT_CREDIT_WORDS = new Set([
  "udhaar", "udhar", "udri", "baki", "credit", "khata", "khate", "account", "appu", "saala", "plus",
]);

const LEDGER_INTENT_WORDS = new Set([
  "udhaar", "udhar", "udri", "khata", "khate", "khaate", "account", "accounts",
  "baki", "jama", "wasooli", "credit", "collection", "lena", "dena", "chukta",
  "mila", "clear", "received", "paid", "due", "appu", "saala",
  "plus", "minus", "kam", "ghata", "ghatao", "teeseyi", "tiseyi", "tagginchu", "kadi", "kadime",
]);

const CURRENCY_WORDS = new Set([
  "rupaye", "rupees", "rupee", "rupayi", "rupayalu", "rs", "paisa", "paise", "inr",
]);

const STOP = new Set([
  "bhej", "bhejo", "do", "dene", "dena", "chahiye", "ko", "ka", "k", "ke", "ki",
  "se", "liye", "mujhe", "bhaiya", "please", "kar", "karo", "kardo", "hai", "hain",
  "tha", "thi", "the", "ho", "gaya", "likh", "likho", "clear", "mila", "to",
  "for", "send", "add", "lo", "pe", "par", "mein", "me", "give", "from", "of",
  "per", "prati", "rate", "bhav", "men", "nundi", "nunchi", "inda",
  "usme", "usmein", "isme", "ismein", "isko", "bhi", "daal", "daalo", "rakh", "set", "plus", "also",
  // Regional verbs & postpositions (Kannada / Tamil / Telugu / Marathi)
  "ge", "ku", "la", "kalisi", "kodi", "anuppunga", "kodu", "pampandi", "pampu", "ivvandi",
  "ivvu", "pathva", "dya", "cheyi", "cheyandi", "madi", "maadi", "haaki", "veyi", "serisi", "kalupu",
]);

const SEPARATORS = new Set(["aur", "and", ",", "mattu", "mariyu", "inka"]);

const VERB_BEFORE_DO = new Set([
  "bhej", "kar", "likh", "de", "bhejo", "likho", "karo", "rakh",
]);

const HONORIFICS = new Set(["bhaiya", "bhai", "ji", "anna", "garu"]);

const PARTY_SUFFIX = new Set([
  "store", "kirana", "shop", "traders", "trader", "mart", "bhandar", "agency",
  "dukaan", "dukan", "bazar", "dairy", "bakery", "angadi", "kadai",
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
  godhi: "atta (flour)", pindi: "atta (flour)", flour: "atta (flour)",
  sakkare: "chini (sugar)", sakkarai: "chini (sugar)", panchadara: "chini (sugar)", chakkera: "chini (sugar)", sakhar: "chini (sugar)",
  bele: "dal", paruppu: "dal", pappu: "dal",
  enne: "tel (oil)", ennai: "tel (oil)", noone: "tel (oil)",
  uppu: "namak (salt)", salt: "namak (salt)",
  haalu: "dudh (milk)", paal: "dudh (milk)", paalu: "dudh (milk)",
  tuppa: "ghee", neyyi: "ghee",
};

// Stage 2 extended bilingual kirana phonetic/spelling variants (never interferes with Stage 1).
export const EXTENDED_KIRANA_ALIASES: Record<string, string> = {
  ...PRODUCT_FIXES,
  chawl: "chawal (rice)",
  chaval: "chawal (rice)",
  chaaval: "chawal (rice)",
  tanduul: "chawal (rice)",
  biyyamu: "chawal (rice)",
  aata: "atta (flour)",
  aatta: "atta (flour)",
  gehu: "atta (flour)",
  gehun: "atta (flour)",
  godhumai: "atta (flour)",
  gothumai: "atta (flour)",
  goduma: "atta (flour)",
  cheeni: "chini (sugar)",
  shakar: "chini (sugar)",
  shakkar: "chini (sugar)",
  sakkre: "chini (sugar)",
  sakre: "chini (sugar)",
  daal: "dal",
  dhal: "dal",
  parupu: "dal",
  toor: "dal",
  tuvar: "dal",
  tail: "tel (oil)",
  tayl: "tel (oil)",
  yennai: "tel (oil)",
  yenne: "tel (oil)",
  nuney: "tel (oil)",
  namk: "namak (salt)",
  doodh: "dudh (milk)",
  dud: "dudh (milk)",
  halu: "dudh (milk)",
  sarf: "surf",
  serf: "surf",
  detergent: "surf",
  saboon: "sabun (soap)",
  saabun: "sabun (soap)",
  soppu: "sabun (soap)",
  biskit: "biscuit",
  biskut: "biscuit",
  biskoot: "biscuit",
  bisquit: "biscuit",
  biscut: "biscuit",
  maggie: "maggi",
  magi: "maggi",
  meggi: "maggi",
  chaipatti: "chai",
  chay: "chai",
  tea: "chai",
  ghi: "ghee",
  agarbati: "agarbatti",
  agarbathi: "agarbatti",
  udbatti: "agarbatti",
  buter: "butter",
  bred: "bread",
};

const CANONICAL_PRODUCT_VALUES = new Set(Object.values(PRODUCT_FIXES));

const BRAND_PREFIXES = new Set([
  "britannia", "amul", "tata", "parle", "aashirvaad", "fortune", "nestle", "dabur", "haldiram",
]);

const KNOWN_PRODUCTS = new Set(Object.keys(PRODUCT_FIXES));

const TIME_WORDS = new Set(["kal", "aaj", "parso", "abhi", "tak", "tomorrow", "today", "ivattu", "naale", "repu", "eeroju"]);

const QUERY_WORDS = new Set([
  "kitna", "kitni", "kitne", "kithna", "kithne", "eshtu", "evvalavu", "entha", "kitti",
  "batao", "bataiye", "bacha", "bache", "balance", "hisaab", "hisab",
  "sale", "sales", "kamai", "status", "check", "remaining", "available",
  "kya", "kaun", "kaunsa", "liya", "history", "record", "what", "how", "much", "many",
]);

const NON_QUERY_PRODUCT_TOKENS = new Set([
  "stocks", "he", "item", "items", "sku", "skus", "product", "products",
  "maal", "samaan", "saaman", "person", "list", "detail", "details",
  "till", "now", "there", "have", "any", "did", "take", "took", "has",
  "until", "far", "so", "what", "their", "they", "them", "else", "any",
  "ne", "pe", "par", "mein", "me", "hai", "hain", "ko", "ka", "ki", "ke", "baki", "batao",
]);

const ACTION_VERBS = new Set([
  "bhej", "bhejo", "likh", "likho", "jama", "wasooli", "add", "daal", "daalo",
  "kalisi", "kodi", "anuppunga", "kodu", "pampandi", "pampu", "ivvandi", "ivvu",
  "pathva", "dya", "clear", "mila", "dena", "lena", "chukta",
  "minus", "plus", "cheyi", "cheyandi", "madi", "maadi", "serisi", "teeseyi", "tagginchu", "kadi",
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
  "ji", "bhai", "bhaiya", "anna", "garu", "new", "total", "stock", "inventory",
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
  ट्रेडर: "trader", मार्ट: "mart", भैया: "bhaiya", भाई: "bhai", भाय: "bhai", अन्ना: "anna", गारू: "garu", जी: "ji",
  उधार: "udhaar", उधर: "udhaar", खाता: "khata", खाते: "khata", अकाउंट: "account", जमा: "jama",
  वसूली: "wasooli", बाकी: "baki", बाक़ी: "baki", रुपये: "rupaye", माइनस: "minus", प्लस: "plus", कम: "kam",
  घटा: "ghata", स्टॉक: "stock",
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

type IndicScriptTable = {
  vowels: Record<string, string>;
  matras: Record<string, string>;
  consonants: Record<string, string>;
  virama: string;
};

const DEVANAGARI_TABLE: IndicScriptTable = {
  vowels: {
    अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ए: "e", ऐ: "ai", ओ: "o", औ: "au",
  },
  matras: {
    "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "े": "e", "ै": "ai", "ो": "o", "ौ": "au",
    "ं": "n", "ँ": "n", "ः": "h",
  },
  consonants: {
    क: "k", ख: "kh", ग: "g", घ: "gh", च: "ch", छ: "chh", ज: "j", झ: "jh",
    ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n", त: "t", थ: "th", द: "d",
    ध: "dh", न: "n", प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y",
    र: "r", ल: "l", व: "v", श: "sh", ष: "sh", स: "s", ह: "h",
    क़: "q", ख़: "kh", ग़: "g", ज़: "z", ड़: "d", ढ़: "dh", फ़: "f",
  },
  virama: "्",
};

const TELUGU_TABLE: IndicScriptTable = {
  vowels: {
    అ: "a", ఆ: "a", ఇ: "i", ఈ: "i", ఉ: "u", ఊ: "u", ఋ: "ri", ఎ: "e", ఏ: "e", ఐ: "ai", ఒ: "o", ఓ: "o", ఔ: "au",
  },
  matras: {
    "ా": "a", "ి": "i", "ీ": "i", "ు": "u", "ూ": "u", "ృ": "ri", "ె": "e", "ే": "e", "ై": "ai", "ొ": "o", "ో": "o", "ౌ": "au",
    "ం": "n", "ః": "h",
  },
  consonants: {
    క: "k", ఖ: "kh", గ: "g", ఘ: "gh", చ: "ch", ఛ: "chh", జ: "j", ఝ: "jh",
    ట: "t", ఠ: "th", డ: "d", ఢ: "dh", ణ: "n", త: "t", థ: "th", ద: "d",
    ధ: "dh", న: "n", ప: "p", ఫ: "ph", బ: "b", భ: "bh", మ: "m", య: "y",
    ర: "r", ఱ: "r", ల: "l", ళ: "l", వ: "v", శ: "sh", ష: "sh", స: "s", హ: "h",
  },
  virama: "్",
};

const KANNADA_TABLE: IndicScriptTable = {
  vowels: {
    ಅ: "a", ಆ: "a", ಇ: "i", ಈ: "i", ಉ: "u", ಊ: "u", ಋ: "ri", ಎ: "e", ಏ: "e", ಐ: "ai", ಒ: "o", ಓ: "o", ಔ: "au",
  },
  matras: {
    "ಾ": "a", "ಿ": "i", "ೀ": "i", "ು": "u", "ೂ": "u", "ೃ": "ri", "ೆ": "e", "ೇ": "e", "ೈ": "ai", "ೊ": "o", "ೋ": "o", "ೌ": "au",
    "ಂ": "n", "ಃ": "h",
  },
  consonants: {
    ಕ: "k", ಖ: "kh", ಗ: "g", ಘ: "gh", ಚ: "ch", ಛ: "chh", ಜ: "j", ಝ: "jh",
    ಟ: "t", ಠ: "th", ಡ: "d", ಢ: "dh", ಣ: "n", ತ: "t", ಥ: "th", ದ: "d",
    ಧ: "dh", ನ: "n", ಪ: "p", ಫ: "ph", ಬ: "b", ಭ: "bh", ಮ: "m", ಯ: "y",
    ರ: "r", ಲ: "l", ಳ: "l", ವ: "v", ಶ: "sh", ಷ: "sh", ಸ: "s", ಹ: "h",
  },
  virama: "್",
};

const TAMIL_TABLE: IndicScriptTable = {
  vowels: {
    அ: "a", ஆ: "a", இ: "i", ஈ: "i", உ: "u", ஊ: "u", எ: "e", ஏ: "e", ஐ: "ai", ஒ: "o", ஓ: "o", ஔ: "au",
  },
  matras: {
    "ா": "a", "ி": "i", "ீ": "i", "ு": "u", "ூ": "u", "ெ": "e", "ே": "e", "ை": "ai", "ொ": "o", "ோ": "o", "ௌ": "au",
    "ஃ": "h",
  },
  consonants: {
    க: "k", ங: "n", ச: "ch", ஜ: "j", ஞ: "n", ட: "t", ண: "n", த: "t",
    ந: "n", ன: "n", ப: "p", ம: "m", ய: "y", ர: "r", ற: "r", ல: "l",
    ள: "l", ழ: "zh", வ: "v", ஷ: "sh", ஸ: "s", ஹ: "h",
  },
  virama: "்",
};

function transliterateIndicWord(word: string, table: IndicScriptTable): string {
  let out = "";
  const chars = Array.from(word);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch in table.vowels) {
      out += table.vowels[ch];
    } else if (ch in table.matras) {
      out += table.matras[ch];
    } else if (ch === table.virama || ch === "਼") {
      // virama suppresses implicit vowel; nukta ignored for fallback Latin spelling
    } else if (ch in table.consonants) {
      out += table.consonants[ch];
      const next = chars[i + 1];
      const hasExplicitVowel = next && (next in table.matras || next === table.virama);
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
  ಅಕ್ಕಿ: "akki", ಗೋಧಿ: "godhi", ಹಿಟ್ಟು: "atta", ಸಕ್ಕರೆ: "sakkare", ಬೇಳೆ: "bele", ಎಣ್ಣೆ: "enne",
  ಉಪ್ಪು: "uppu", ಹಾಲು: "haalu", ತುಪ್ಪ: "tuppa", ಚಹಾ: "chai", ಸಾಬೂನು: "sabun", ಸರ್ಫ್: "surf", ಬಿಸ್ಕೆಟ್: "biscuit",
  ಕಿಲೋ: "kg", ಕೆಜಿ: "kg", ಪ್ಯಾಕೆಟ್: "packet", ಲೀಟರ್: "litre", ರೂಪಾಯಿ: "rupaye", ರೂ: "rupaye",
  ಒಂದು: "ondu", ಎರಡು: "eradu", ಮೂರು: "mooru", ನಾಲ್ಕು: "naalku", ಐದು: "aidu", ಆರು: "aaru", ಏಳು: "elu", ಎಂಟು: "entu", ಹತ್ತು: "hattu", ಇಪ್ಪತ್ತು: "ippattu", ಐವತ್ತು: "aivattu", ನೂರು: "nooru", ಸಾವಿರ: "saavira",
  ಗುಪ್ತಾ: "gupta", ಶರ್ಮಾ: "sharma", ವರ್ಮಾ: "verma", ಪಟೇಲ್: "patel", ರಮೇಶ್: "ramesh", ಸುರೇಶ್: "suresh", ಅಶೋಕ್: "ashok",
  ಸ್ಟೋರ್: "store", ಕಿರಾಣಾ: "kirana", ಅಂಗಡಿ: "dukaan", ಮಾರ್ಟ್: "mart", ಅಣ್ಣ: "anna", ಭಾಯ್: "bhai",
  ಗೆ: "ge", ಇಂದ: "se", ಲ್ಲಿ: "lo", ಕಳುಹಿಸಿ: "kalisi", ಕೊಡಿ: "kodi", ಸೇರಿಸಿ: "add", ಹಾಕಿ: "karo", ಕಡಿಮೆ: "kam", ಮಾಡಿ: "karo", ಮೈನಸ್: "minus", ಪ್ಲಸ್: "plus", ಸೆಟ್: "set", ಸ್ಟಾಕ್: "stock",
  ಖಾತೆ: "khata", ಅಕೌಂಟ್: "account", ಸಾಲ: "udhaar", ಉಧಾರ್: "udhaar", ಬಾಕಿ: "baki", ವಸೂಲಿ: "wasooli", ಜಮಾ: "jama",
  ಎಷ್ಟು: "eshtu", ಇವತ್ತು: "ivattu", ನಾಳೆ: "naale", ಮತ್ತು: "mattu",
  // Tamil
  அரிசி: "arisi", கோதுமை: "godhi", சர்க்கரை: "sakkarai", பருப்பு: "paruppu", எண்ணெய்: "ennai",
  உப்பு: "uppu", பால்: "paal", நெய்: "ghee", சோப்பு: "sabun", சர்ஃப்: "surf",
  கிலோ: "kg", பாக்கெட்: "packet", லிட்டர்: "litre", ரூபாய்: "rupaye",
  ஒன்று: "onnu", இரண்டு: "rendu", மூன்று: "moonu", நான்கு: "naalu", ஐந்து: "anju",
  குப்தா: "gupta", சர்மா: "sharma", வர்மா: "verma", ரமேஷ்: "ramesh", ஸ்டோர்: "store", கடை: "dukaan", அண்ணா: "anna",
  அனுப்புங்க: "anuppunga", கொடு: "kodu", கடன்: "udhaar", பாக்கி: "baki", கணக்கு: "khata", வசூல்: "wasooli",
  // Telugu
  బియ్యం: "biyyam", గోధుమపిండి: "godhi", పిండి: "atta", పంచదార: "panchadara", చక్కెర: "panchadara",
  పప్పు: "pappu", నూనె: "noone", ఉప్పు: "uppu", పాలు: "paalu", నెయ్యి: "tuppa", టీ: "chai", సబ్బు: "sabun", సర్ఫ్: "surf", బిస్కెట్: "biscuit",
  కిలో: "kg", కిలోలు: "kg", కేజీ: "kg", ప్యాకెట్: "packet", ప్యాకెట్లు: "packet", లీటర్: "litre", లీటర్లు: "litre", రూపాయలు: "rupaye", రూపాయి: "rupaye",
  ఒకటి: "okati", రెండు: "rendu", మూడు: "moodu", నాలుగు: "naalugu", ఐదు: "aidu", ఆరు: "aaru", ఏడు: "edu", ఎనిమిది: "enimidi", తొమ్మిది: "tommidi", పది: "padi",
  ఇరవై: "iravai", ముప్పై: "muppai", యాభై: "yaabhai", వంద: "vandha", వెయ్యి: "veyyi",
  గుప్తా: "gupta", శర్మ: "sharma", వర్మ: "verma", రమేష్: "ramesh", అశోక్: "ashok", ఖిజార్: "khizar", సమీర్: "samir",
  స్టోర్: "store", కిరాణా: "kirana", దుకాణం: "dukaan", షాప్: "shop", అన్న: "anna", గారు: "garu",
  ఖాతా: "khata", అకౌంట్: "account", అప్పు: "udhaar", ఉధార్: "udhaar", బాకీ: "baki", వసూలి: "wasooli", వసూలు: "wasooli", జమ: "jama",
  ప్లస్: "plus", మైనస్: "minus", యాడ్: "add", కలుపు: "add", కలుపుకో: "add", తీసేయి: "teeseyi", తగ్గించు: "tagginchu", తగ్గించండి: "tagginchu",
  చేయి: "cheyi", చేయండి: "cheyi", వేయి: "karo", పెట్టు: "karo", పంపండి: "pampandi", పంపు: "pampandi", ఇవ్వండి: "ivvandi", ఇవ్వు: "ivvandi",
  కి: "ki", కు: "ku", లో: "lo", నుండి: "se", నుంచి: "se", స్టాక్: "stock", నిల్వ: "stock",
  ఎంత: "entha", ఈరోజు: "aaj", రేపు: "kal", మరియు: "mariyu", ఇంకా: "aur",
  // Marathi additions over Devanagari
  तांदूळ: "tandul", तांदुळ: "tandul", साखर: "sakhar", पाठवा: "pathva", द्या: "dya", किती: "kitti",
};

export function detectInputLanguage(input: string): string {
  if (/[\u0C80-\u0CFF]/.test(input)) return "kannada";
  if (/[\u0B80-\u0BFF]/.test(input)) return "tamil";
  if (/[\u0C00-\u0C7F]/.test(input)) return "telugu";
  const lower = input.toLowerCase();
  if (
    /\b(akki|sakkare|bele|enne|haalu|tuppa|kalisi|kodi|eshtu|ivattu|naale|ondu|eradu|mooru|naalku|hattu|serisi|maadi|madi|haaki|angadi|saavira|nooru)\b/.test(
      lower,
    )
  ) {
    return "kannada";
  }
  if (/\b(arisi|sakkarai|paruppu|ennai|anuppunga|evvalavu|onnu|moonu|naalu|anju)\b/.test(lower)) {
    return "tamil";
  }
  if (
    /\b(biyyam|panchadara|pappu|noone|pampandi|entha|cheyi|cheyandi|khata lo|teeseyi|tiseyi|tagginchu|appu|anna|garu|rupayalu|okati|moodu|naalugu|padi|veyyi)\b/.test(
      lower,
    )
  ) {
    return "telugu";
  }
  if (/\b(tandul|sakhar|pathva|kitti)\b/.test(lower) || (/[\u0900-\u097F]/.test(input) && /पाठवा|तांद/.test(input))) {
    return "marathi";
  }
  if (/[\u0900-\u097F]/.test(input)) return "hindi";
  if (
    /\b(rice|sugar|flour|oil|milk|salt|send|give|credit|received|due|today|tomorrow)\b/.test(lower) &&
    !/\b(chawal|chini|atta|tel|dudh|udhaar|wasooli|bhej|likh|karo|baki|kilo|kardo|khata)\b/.test(lower)
  ) {
    return "english";
  }
  return "hinglish";
}

function mapIndicRunWithSuffixes(tok: string, table: IndicScriptTable, kind: "kn" | "ta" | "te"): string {
  if (tok in REGIONAL_SCRIPT_WORDS) {
    return ` ${REGIONAL_SCRIPT_WORDS[tok]} `;
  }
  const suffixes: Array<[RegExp, string]> =
    kind === "kn"
      ? [
          [/^(.{2,})(?:ನಲ್ಲಿ|ಲ್ಲಿ)$/, "lo"],
          [/^(.{2,})ಇಂದ$/, "se"],
          [/^(.+)ಗೆ$/, "ge"],
        ]
      : kind === "ta"
        ? [
            [/^(.{2,})(?:இல்|ல்)$/, "lo"],
            [/^(.{2,})இருந்து$/, "se"],
            [/^(.+)க்கு$/, "ku"],
          ]
        : [
            [/^(.{2,})(?:నుండి|నుంచి)$/, "se"],
            [/^(.{2,})లో$/, "lo"],
            [/^(.+)(?:కి|కు)$/, "ki"],
          ];
  for (const [re, post] of suffixes) {
    const m = tok.match(re);
    if (m) {
      const stem = m[1];
      const stemMapped = REGIONAL_SCRIPT_WORDS[stem] ?? transliterateIndicWord(stem, table);
      return ` ${stemMapped} ${post} `;
    }
  }
  return ` ${transliterateIndicWord(tok, table)} `;
}

export function normalizeDevanagari(input: string): string {
  let s = input.replace(/[\u200c\u200d]/g, "");
  s = s.replace(/[०-९೦-೯௦-௯౦-౯]/g, (d) => REGIONAL_DIGITS[d] ?? d);
  s = s.replace(/[।॥]/g, " ");

  // Map known Kannada/Tamil/Telugu script words first so stems like "కిలో" ("kg") are never suffix-split.
  if (/[\u0C80-\u0CFF\u0B80-\u0BFF\u0C00-\u0C7F]/.test(s)) {
    s = s.replace(/[\u0C80-\u0CFF]+/g, (tok) => mapIndicRunWithSuffixes(tok, KANNADA_TABLE, "kn"));
    s = s.replace(/[\u0B80-\u0BFF]+/g, (tok) => mapIndicRunWithSuffixes(tok, TAMIL_TABLE, "ta"));
    s = s.replace(/[\u0C00-\u0C7F]+/g, (tok) => mapIndicRunWithSuffixes(tok, TELUGU_TABLE, "te"));
  }

  if (!/[\u0900-\u097F]/.test(s)) return s.replace(/\s+/g, " ").trim();

  for (const [dev, rom] of DEVANAGARI_PHRASES) {
    s = s.split(dev).join(` ${rom} `);
  }
  // Replace contiguous Devanagari runs via regional/Devanagari dictionary or fallback transliteration.
  s = s.replace(/[\u0900-\u097F]+/g, (tok) => {
    const mapped = REGIONAL_SCRIPT_WORDS[tok] ?? DEVANAGARI_WORDS[tok];
    return ` ${mapped ?? transliterateIndicWord(tok, DEVANAGARI_TABLE)} `;
  });
  return s.replace(/\s+/g, " ").trim();
}

function preprocessTokens(input: string): string[] {
  let s = normalizeDevanagari(input).toLowerCase();
  // Remove Indian comma separators inside numbers ("49,000" -> "49000", "1,50,000" -> "150000")
  while (/(\d),(\d)/.test(s)) {
    s = s.replace(/(\d),(\d)/g, "$1$2");
  }
  // Pre-split attached currency symbols/suffixes, units, and glued Hindi/regional verbs before tokenization.
  s = s.replace(/\b(bhej|likh|kar|de|rakh)(do|dena|lo|diya|dijiye)\b/g, "$1 $2");
  s = s.replace(/\bkardo\b/g, "kar do");
  s = s.replace(/\b(minus|plus)(kar\s*do|karo|cheyi|cheyandi|madi|maadi)\b/g, "$1 $2");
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
  if (i < 0 || i >= tokens.length) return null;
  const tok = tokens[i];
  if (!tok) return null;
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
        !NON_STORE_PREFIX.has(tokens[start - 1]) &&
        !(
          start < end &&
          start >= 2 &&
          UNITS.has(tokens[start - 2]) &&
          !STORE_MODIFIERS.has(tokens[start - 1])
        )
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

  // Pass 2: "<Name> bhai/bhaiya/ji/anna/garu" followed by postposition or ledger/quantity context
  for (let i = 1; i < tokens.length; i++) {
    if (!HONORIFICS.has(tokens[i]) || i + 1 >= tokens.length) continue;
    const nextTok = tokens[i + 1];
    const isFollowedByPostOrLedger =
      ["ko", "ka", "k", "ki", "se", "ke", "ge", "ku", "la"].includes(nextTok) ||
      LEDGER_INTENT_WORDS.has(nextTok) ||
      consumeQuantityAt(tokens, i + 1) !== null;
    if (isFollowedByPostOrLedger) {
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

  // Pass 3: "<Name> ka/ki/se/ko/ke liye/ge/ku/la" or shorthand "<Name> k <account|khata|...>"
  for (let i = 1; i < tokens.length; i++) {
    const isLedgerAnchor =
      tokens[i] === "account" ||
      tokens[i] === "accounts" ||
      tokens[i] === "khata" ||
      tokens[i] === "khate" ||
      tokens[i] === "khaate";
    const isLedgerWordAnchor =
      tokens[i] === "udhaar" ||
      tokens[i] === "udhar" ||
      tokens[i] === "udri" ||
      tokens[i] === "baki" ||
      tokens[i] === "credit" ||
      tokens[i] === "wasooli" ||
      tokens[i] === "jama";
    const isShortK =
      tokens[i] === "k" &&
      i + 1 < tokens.length &&
      ["account", "accounts", "khata", "khate", "khaate", "udhaar", "udhar", "baki", "hisaab", "hisab", "balance", "liye"].includes(
        tokens[i + 1],
      );
    const isPost =
      tokens[i] === "ka" ||
      tokens[i] === "ki" ||
      tokens[i] === "se" ||
      tokens[i] === "ko" ||
      tokens[i] === "ne" ||
      tokens[i] === "ge" ||
      tokens[i] === "ku" ||
      tokens[i] === "la" ||
      isLedgerAnchor ||
      isLedgerWordAnchor ||
      isShortK ||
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
    if (
      isLedgerWordAnchor &&
      start > 0 &&
      (UNITS.has(tokens[start - 1]) || consumeQuantityAt(tokens, start - 1) !== null)
    ) {
      continue;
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

// ============================================================================
// Stage 2: Fuzzy Char-Trigram + Phonetic + Bilingual Kirana Similarity Scorer
// ============================================================================

function normalizeKiranaToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function phoneticKiranaCode(raw: string): string {
  const clean = normalizeKiranaToken(raw).replace(/\s+/g, "");
  if (!clean) return "";
  return clean
    .replace(/ee|ei|ie|ea|iy/g, "i")
    .replace(/oo|ou|uu/g, "u")
    .replace(/aa/g, "a")
    .replace(/ph/g, "f")
    .replace(/bh/g, "b")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/dh/g, "d")
    .replace(/th/g, "t")
    .replace(/chh/g, "c")
    .replace(/ch/g, "c")
    .replace(/sh/g, "s")
    .replace(/qu/g, "k")
    .replace(/q/g, "k")
    .replace(/z/g, "j")
    .replace(/w/g, "v")
    .replace(/(.)\1+/g, "$1");
}

function consonantSkeleton(raw: string): string {
  const code = phoneticKiranaCode(raw);
  if (code.length <= 2) return code;
  return code[0] + code.slice(1).replace(/[aeiou]/g, "");
}

function buildCharTrigrams(raw: string): Set<string> {
  const clean = `^${normalizeKiranaToken(raw)}$`;
  const grams = new Set<string>();
  if (clean.length < 3) {
    grams.add(clean);
    return grams;
  }
  for (let i = 0; i <= clean.length - 3; i++) {
    grams.add(clean.slice(i, i + 3));
  }
  return grams;
}

export function charTrigramSimilarity(a: string, b: string): number {
  const ga = buildCharTrigrams(a);
  const gb = buildCharTrigrams(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let hits = 0;
  for (const g of ga) {
    if (gb.has(g)) hits += 1;
  }
  return (2 * hits) / (ga.size + gb.size);
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export function phoneticSimilarityScore(a: string, b: string): number {
  const pa = phoneticKiranaCode(a);
  const pb = phoneticKiranaCode(b);
  if (!pa || !pb) return 0;
  if (pa === pb) return 1;
  const sa = consonantSkeleton(a);
  const sb = consonantSkeleton(b);
  if (sa.length >= 3 && sa === sb && pa[0] === pb[0]) return 0.92;
  const maxLen = Math.max(pa.length, pb.length);
  return Math.max(0, 1 - levenshteinDistance(pa, pb) / maxLen);
}

export function scoreKiranaSimilarity(query: string, candidate: string): number {
  const qa = normalizeKiranaToken(query);
  const qb = normalizeKiranaToken(candidate);
  if (!qa || !qb) return 0;
  if (qa === qb) return 1;
  const tri = charTrigramSimilarity(qa, qb);
  const pho = phoneticSimilarityScore(qa, qb);
  const maxLen = Math.max(qa.length, qb.length);
  const lev = Math.max(0, 1 - levenshteinDistance(qa, qb) / maxLen);
  return Number((0.40 * tri + 0.35 * pho + 0.25 * lev).toFixed(4));
}

export function matchFuzzyKiranaSku(
  rawProduct: string,
  knownSkus: readonly string[] = [],
  minScore = 0.72,
): { matched: string; score: number } | null {
  // Never override canonical Stage 1 product labels (e.g. "chawal (rice)") with bare catalog keys.
  if (CANONICAL_PRODUCT_VALUES.has(rawProduct.trim().toLowerCase())) {
    return null;
  }

  const clean = normalizeKiranaToken(rawProduct);
  if (!clean || clean.length < 3 || NOISY_ASR_TOKENS.has(clean) || STOP.has(clean)) {
    return null;
  }

  // 1. Exact check against shop catalog SKUs first
  for (const sku of knownSkus) {
    const skuNorm = normalizeKiranaToken(sku);
    if (skuNorm && skuNorm === clean) {
      return { matched: sku.trim(), score: 1 };
    }
  }

  // 2. Exact check against extended bilingual aliases
  if (EXTENDED_KIRANA_ALIASES[clean]) {
    return { matched: EXTENDED_KIRANA_ALIASES[clean], score: 0.98 };
  }

  const parts = clean.split(" ");
  if (
    parts.length > 1 &&
    (BRAND_PREFIXES.has(parts[0]) || clean === "rajma chawal" || clean === "basmati chawal")
  ) {
    // Still allow fuzzy match against explicit multi-word knownSkus if close
    let bestCustom: { matched: string; score: number } | null = null;
    for (const sku of knownSkus) {
      const score = scoreKiranaSimilarity(clean, sku);
      if (score >= 0.78 && (!bestCustom || score > bestCustom.score)) {
        bestCustom = { matched: sku.trim(), score };
      }
    }
    return bestCustom;
  }

  // 3. Fuzzy trigram + phonetic match over shop catalog SKUs, then extended kirana aliases
  let best: { matched: string; score: number } | null = null;
  for (const sku of knownSkus) {
    const skuClean = normalizeKiranaToken(sku);
    if (!skuClean || skuClean.length < 3) continue;
    const score = scoreKiranaSimilarity(clean, skuClean);
    if (score >= minScore && (!best || score > best.score)) {
      best = { matched: sku.trim(), score };
    }
  }
  if (best) return best;

  for (const [alias, canonical] of Object.entries(EXTENDED_KIRANA_ALIASES)) {
    if (alias.length < 3) continue;
    const score = scoreKiranaSimilarity(clean, alias);
    if (score >= minScore && (!best || score > best.score)) {
      best = { matched: canonical, score };
    }
  }
  return best;
}

export function matchFuzzyPartyName(
  rawParty: string,
  knownParties: readonly string[] = [],
  minScore = 0.78,
): { matched: string; score: number } | null {
  const clean = rawParty.trim().replace(/\s+/g, " ");
  if (!clean || knownParties.length === 0) return null;
  const lower = clean.toLowerCase();

  for (const kp of knownParties) {
    if (kp.trim().toLowerCase() === lower) {
      return { matched: kp.trim(), score: 1 };
    }
  }

  const cleanParts = lower.split(" ").filter(Boolean);
  const cleanSuffix = cleanParts.find((p) => PARTY_SUFFIX.has(p)) ?? "";
  let best: { matched: string; score: number } | null = null;

  for (const kp of knownParties) {
    const cand = kp.trim();
    if (!cand) continue;
    const candParts = cand.toLowerCase().split(" ").filter(Boolean);
    if (candParts.length !== cleanParts.length) continue;
    const candSuffix = candParts.find((p) => PARTY_SUFFIX.has(p)) ?? "";
    if (cleanSuffix && candSuffix && cleanSuffix !== candSuffix) continue;

    const score = scoreKiranaSimilarity(lower, cand.toLowerCase());
    if (score >= minScore && (!best || score > best.score)) {
      best = { matched: cand, score };
    }
  }
  return best;
}

function buildClarificationText(type: "order" | "ledger", missing: string[]): string {
  if (missing.includes("items")) return "Kya aur kitna chahiye? Jaise '5 kg chawal'.";
  if (missing.includes("quantity")) return "Kitni matra chahiye?";
  if (missing.includes("product")) return "Kaunsa saaman chahiye?";
  if (missing.includes("amount")) return "Kitne rupaye likhne hain?";
  if (missing.includes("party")) {
    return type === "ledger"
      ? "Kis ke khate mein likhna hai?"
      : "Kis ko bhejna hai — dukaan ka naam bataiye.";
  }
  return "Thoda detail mein bataiye — kya aur kitna?";
}

/**
 * Recovers multi-word catalog SKUs (e.g. "Tata Salt" from "tatta salth") when Stage 1
 * only captured the leading unknown token.
 */
function matchMultiWordKnownSkuFromSource(
  product: string,
  input: string,
  knownSkus: readonly string[],
  minScore: number,
): string | null {
  if (!product || product.includes(" ") || knownSkus.length === 0) return null;
  const prodLow = product.trim().toLowerCase();
  if (CANONICAL_PRODUCT_VALUES.has(prodLow) || KNOWN_PRODUCTS.has(prodLow)) return null;
  const multiWordSkus = knownSkus.filter((s) => s.trim().includes(" "));
  if (multiWordSkus.length === 0) return null;

  const tokens = preprocessTokens(input).filter((t) => !TIME_WORDS.has(t));
  const { span: partySpan } = extractPartySpan(tokens);
  for (let idx = 0; idx + 1 < tokens.length; idx++) {
    if (tokens[idx] !== prodLow) continue;
    if (partySpan && idx >= partySpan[0] && idx <= partySpan[1]) continue;
    if (partySpan && idx + 1 >= partySpan[0] && idx + 1 <= partySpan[1]) continue;
    const nextTok = tokens[idx + 1];
    if (
      isInvalidProductToken(nextTok) ||
      PARTY_SUFFIX.has(nextTok) ||
      HONORIFICS.has(nextTok) ||
      ACTION_VERBS.has(nextTok) ||
      QUERY_WORDS.has(nextTok)
    ) {
      continue;
    }
    const candidate = `${tokens[idx]} ${nextTok}`;
    let best: { matched: string; score: number } | null = null;
    for (const sku of multiWordSkus) {
      const score = scoreKiranaSimilarity(candidate, sku);
      if (score >= minScore && (!best || score > best.score)) {
        best = { matched: sku.trim(), score };
      }
    }
    if (best) return best.matched;
  }
  return null;
}

/**
 * Refines an extracted product name against shop SKUs while keeping Stage 1 canonical labels intact.
 */
function refineExtractedProduct(
  rawProduct: string,
  input: string,
  knownSkus: readonly string[],
  minScore: number,
): string {
  if (CANONICAL_PRODUCT_VALUES.has(rawProduct.trim().toLowerCase())) {
    return rawProduct;
  }
  const multiMatch = matchMultiWordKnownSkuFromSource(rawProduct, input, knownSkus, Math.max(minScore, 0.74));
  if (multiMatch) {
    return multiMatch;
  }
  const fuzzy = matchFuzzyKiranaSku(rawProduct, knownSkus, minScore);
  return fuzzy ? fuzzy.matched : rawProduct;
}

function lookupLearnedAliasMatch(
  candidate: string,
  aliases: CompactLearningHints["skuAliases"] | CompactLearningHints["partyAliases"],
  minFuzzyScore = 0.86,
): string | null {
  if (!aliases || aliases.length === 0) return null;
  const norm = normalizeLearningKey(candidate);
  if (!norm || norm.length < 3) return null;
  for (const a of aliases) {
    if (normalizeLearningKey(a.spoken) === norm) return a.target;
  }
  let best: { target: string; score: number } | null = null;
  for (const a of aliases) {
    const spokenNorm = normalizeLearningKey(a.spoken);
    if (!spokenNorm || spokenNorm.length < 3) continue;
    const score = scoreKiranaSimilarity(norm, spokenNorm);
    if (score >= minFuzzyScore && (!best || score > best.score)) {
      best = { target: a.target, score };
    }
  }
  return best?.target ?? null;
}

function recoverLearnedScenario(
  base: ParsedEntry,
  input: string,
  learned?: CompactLearningHints,
): ParsedEntry {
  if (!learned) return base;
  const inputKey = normalizeLearningKey(input);
  if (!inputKey || inputKey.length < 3) return base;

  const scenarios = learned.scenarios ?? [];
  if (scenarios.length === 0) return base;

  const inputWords = inputKey.split(" ").filter((w) => w.length >= 2);
  let bestMatch: {
    scenario: NonNullable<CompactLearningHints["scenarios"]>[number];
    score: number;
  } | null = null;

  for (const sc of scenarios) {
    const scKey = normalizeLearningKey(sc.utterance);
    if (!scKey) continue;
    if (scKey === inputKey) {
      bestMatch = { scenario: sc, score: 1 };
      break;
    }
    const scWords = new Set(scKey.split(" ").filter((w) => w.length >= 2));
    if (scWords.size === 0 || inputWords.length === 0) continue;
    let overlap = 0;
    for (const w of inputWords) {
      if (scWords.has(w)) overlap += 1;
    }
    const sim = (2 * overlap) / (inputWords.length + scWords.size);
    if (sim >= 0.72 && (!bestMatch || sim > bestMatch.score)) {
      bestMatch = { scenario: sc, score: sim };
    }
  }

  if (!bestMatch) return base;
  const sc = bestMatch.scenario;
  const shouldApply =
    bestMatch.score === 1 ||
    base.confidence < 0.6 ||
    base.missing.length > 0;
  if (!shouldApply) return base;

  const nextParty = base.party.trim() || sc.party;
  const baseQty = base.items[0]?.quantity && base.items[0].quantity > 0 ? base.items[0].quantity : null;
  const nextItems =
    base.items.length > 0
      ? base.items.map((it, idx) => ({
          ...it,
          product:
            sc.items[idx]?.product &&
            !CANONICAL_PRODUCT_VALUES.has(it.product.trim().toLowerCase())
              ? sc.items[idx].product
              : it.product,
          quantity: it.quantity > 0 ? it.quantity : sc.items[idx]?.quantity ?? it.quantity,
          unit: it.unit || sc.items[idx]?.unit || "",
        }))
      : sc.items.map((it, idx) => ({
          product: it.product,
          quantity: idx === 0 && baseQty !== null ? baseQty : it.quantity,
          unit: it.unit,
        }));
  const nextAmount = base.amount !== null ? base.amount : sc.amount;
  const nextType = nextItems.length > 0 ? "order" : sc.type;
  const nextLedgerAction = base.ledgerAction ?? sc.ledgerAction;
  const nextMissing: string[] = [];
  if (!nextParty) nextMissing.push("party");
  if (nextType === "order" && nextItems.length === 0 && nextAmount === null) nextMissing.push("items");
  if (nextItems.some((it) => it.quantity <= 0)) nextMissing.push("quantity");
  if (nextType === "ledger" && nextAmount === null) nextMissing.push("amount");

  const nextConfidence =
    nextMissing.length === 0 ? Math.max(base.confidence, 0.84) : Math.min(base.confidence, 0.55);

  return {
    ...base,
    intent: "entry",
    queryKind: null,
    type: nextType,
    ledgerAction: nextLedgerAction,
    billToKhata: base.billToKhata || Boolean(sc.billToKhata),
    party: nextParty,
    items: nextItems,
    amount: nextAmount,
    missing: nextMissing,
    confidence: nextConfidence,
    clarification: nextConfidence < 0.6 ? buildClarificationText(nextType, nextMissing) : "",
  };
}

function applyStage2Refinement(
  base: ParsedEntry,
  input: string,
  context?: LocalNluContext,
): ParsedEntry {
  const knownSkus = context?.knownSkus ?? [];
  const knownParties = context?.knownParties ?? [];
  const learnedSkuAliases = context?.learned?.skuAliases;
  const learnedPartyAliases = context?.learned?.partyAliases;
  let next = base;

  // 1. Refine query SKU when Stage 1 extracted an unmatched/misspelled SKU
  if (next.intent === "query" && next.queryKind === "stock_level" && next.items.length > 0) {
    const qProd = next.items[0].product;
    const learnedProd = lookupLearnedAliasMatch(qProd, learnedSkuAliases);
    const refined = learnedProd ?? refineExtractedProduct(qProd, input, knownSkus, 0.74);
    if (refined !== qProd) {
      next = {
        ...next,
        items: [{ ...next.items[0], product: refined }, ...next.items.slice(1)],
      };
    }
  }

  // 2. Refine entry items or recover product-before-qty / misspelled SKUs when Stage 1 missed product
  if (next.intent === "entry" && next.type === "order") {
    if (next.items.length > 0) {
      let changed = false;
      const refinedItems = next.items.map((it) => {
        const learnedProd = lookupLearnedAliasMatch(it.product, learnedSkuAliases);
        const refined = learnedProd ?? refineExtractedProduct(it.product, input, knownSkus, 0.72);
        if (refined !== it.product) {
          changed = true;
          return { ...it, product: refined };
        }
        return it;
      });
      if (changed) {
        next = { ...next, items: refinedItems };
      }
    } else if (next.missing.includes("product")) {
      const tokens = preprocessTokens(input).filter((t) => !TIME_WORDS.has(t));
      const { span: partySpan } = extractPartySpan(tokens);
      const qtyCandidate = extractOrphanQtyFromSource(input);

      if (qtyCandidate) {
        for (let idx = 0; idx < tokens.length; idx++) {
          if (partySpan && idx >= partySpan[0] && idx <= partySpan[1]) continue;
          const tok = tokens[idx];
          if (isInvalidProductToken(tok) || PARTY_SUFFIX.has(tok) || HONORIFICS.has(tok)) continue;

          const learnedTok = lookupLearnedAliasMatch(tok, learnedSkuAliases);
          if (learnedTok) {
            const newMissing = next.missing.filter((m) => m !== "product" && m !== "items");
            const newConfidence =
              newMissing.length > 0
                ? newMissing.includes("party")
                  ? 0.55
                  : 0.5
                : qtyCandidate.unit
                  ? 0.8
                  : 0.72;
            next = {
              ...next,
              items: [{ product: learnedTok, quantity: qtyCandidate.quantity, unit: qtyCandidate.unit }],
              missing: newMissing,
              confidence: newConfidence,
              clarification: newConfidence < 0.6 ? buildClarificationText(next.type, newMissing) : "",
            };
            break;
          }

          // Try 2-word candidate first (e.g. custom multi-word SKU), then 1-word
          let matchedSku: { matched: string; score: number } | null = null;
          if (
            idx + 1 < tokens.length &&
            !(partySpan && idx + 1 >= partySpan[0] && idx + 1 <= partySpan[1]) &&
            !isInvalidProductToken(tokens[idx + 1]) &&
            !PARTY_SUFFIX.has(tokens[idx + 1])
          ) {
            matchedSku = matchFuzzyKiranaSku(`${tok} ${tokens[idx + 1]}`, knownSkus, 0.74);
          }
          if (!matchedSku) {
            matchedSku = matchFuzzyKiranaSku(tok, knownSkus, 0.72);
          }
          if (matchedSku) {
            const newMissing = next.missing.filter((m) => m !== "product" && m !== "items");
            const newConfidence =
              newMissing.length > 0
                ? newMissing.includes("party")
                  ? 0.55
                  : 0.5
                : qtyCandidate.unit
                  ? 0.72
                  : 0.65;
            next = {
              ...next,
              items: [
                {
                  product: matchedSku.matched,
                  quantity: qtyCandidate.quantity,
                  unit: qtyCandidate.unit,
                },
              ],
              missing: newMissing,
              confidence: newConfidence,
              clarification: newConfidence < 0.6 ? buildClarificationText(next.type, newMissing) : "",
            };
            break;
          }
        }
      }
    }
  }

  // 3. Learned & Fuzzy canonical party refinement
  if (next.party.trim()) {
    const learnedParty = lookupLearnedAliasMatch(next.party, learnedPartyAliases);
    if (learnedParty && learnedParty !== next.party) {
      next = { ...next, party: learnedParty };
    } else if (knownParties.length > 0) {
      const fuzzyParty = matchFuzzyPartyName(next.party, knownParties, 0.78);
      if (fuzzyParty && fuzzyParty.matched !== next.party) {
        next = { ...next, party: fuzzyParty.matched };
      }
    }
  } else if (next.intent === "entry" && next.missing.includes("party")) {
    const tokens = preprocessTokens(input).filter((t) => !TIME_WORDS.has(t));
    let recoveredParty = "";
    for (let len = 3; len >= 1 && !recoveredParty; len--) {
      for (let idx = 0; idx <= tokens.length - len; idx++) {
        const slice = tokens.slice(idx, idx + len);
        if (
          slice.some(
            (t) =>
              !/^[a-z]+$/.test(t) ||
              NON_PARTY_WORDS.has(t) ||
              NOISY_ASR_TOKENS.has(t),
          )
        ) {
          continue;
        }
        const cand = slice.join(" ");
        const learnedPartyHit = lookupLearnedAliasMatch(cand, learnedPartyAliases, 0.9);
        if (learnedPartyHit) {
          recoveredParty = learnedPartyHit;
          break;
        }
        if (knownParties.length > 0) {
          const hit = matchFuzzyPartyName(cand, knownParties, 0.84);
          if (hit) {
            recoveredParty = hit.matched;
            break;
          }
        }
      }
    }
    if (recoveredParty) {
      const newMissing = next.missing.filter((m) => m !== "party");
      const hasOtherMissing = newMissing.length > 0;
      const newConfidence = hasOtherMissing
        ? next.confidence
        : next.items.some((it) => !it.unit)
          ? 0.65
          : 0.72;
      next = {
        ...next,
        party: recoveredParty,
        missing: newMissing,
        confidence: newConfidence,
        clarification: newConfidence < 0.6 ? buildClarificationText(next.type, newMissing) : "",
      };
    }
  }

  // 4. Scenario memory fallback for previously corrected / confirmed colloquial patterns
  if (context?.learned) {
    next = recoverLearnedScenario(next, input, context.learned);
  }

  return parsedEntrySchema.parse(next);
}

function parseStage1Entry(input: string): ParsedEntry {
  const language = detectInputLanguage(input);
  const tokensAll = preprocessTokens(input);
  const lower = tokensAll.join(" ");

  const hasLedgerIntent = tokensAll.some((t) => LEDGER_INTENT_WORDS.has(t));
  const hasCurrency = tokensAll.some((t) => CURRENCY_WORDS.has(t));
  const missing: string[] = [];

  // Voice Q&A query detection (never intercepts actual transaction commands)
  const hasQuerySignal =
    tokensAll.some((t) => QUERY_WORDS.has(t)) ||
    (/\b(?:stock|stocks|inventory|khata)\b/.test(lower) && /[?]$/.test(input.trim()));
  const hasActionSignal = tokensAll.some((t) => ACTION_VERBS.has(t));
  if (hasQuerySignal && !hasActionSignal) {
    const queryTokens = tokensAll.filter((t) => !TIME_WORDS.has(t));
    let { party: queryParty } = extractPartySpan(queryTokens);
    const queryProductTok = queryTokens.find((t) => KNOWN_PRODUCTS.has(t));
    let queryProduct = queryProductTok ? PRODUCT_FIXES[queryProductTok] ?? queryProductTok : null;

    const asksSummary =
      /\b(sale|sales|hisaab|hisab|kamai|summary)\b/.test(lower) ||
      (/\b(aaj|today)\b/.test(lower) && /\btotal\b/.test(lower));
    let asksStock =
      /\b(stock|stocks|inventory|bacha|bache|remaining|available)\b/.test(lower) ||
      (Boolean(queryProduct) &&
        !queryParty &&
        !/\b(udhaar|udhar|udri|khata|account|credit|wasooli|jama)\b/.test(lower));

    // Also match English party history phrasing like "what did Ramesh take until now" when no Hindi postposition was used.
    if (!queryParty && !queryProduct && !asksStock && !asksSummary) {
      const englishDidMatch = input.match(/\b(?:what\s+did|what\s+khata)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/);
      if (englishDidMatch) {
        queryParty = englishDidMatch[1];
      }
    }

    // Detect unlisted SKU availability queries like "kya poha hai?" or "kurkure kitna baki hai?"
    if (!queryProduct && !queryParty && !asksSummary && !/\b(udhaar|udhar|udri|khata|account|credit|wasooli|jama)\b/.test(lower)) {
      const unlistedCandidate = queryTokens.find(
        (t) =>
          t.length >= 3 &&
          /^[a-z]+$/.test(t) &&
          !NON_PARTY_WORDS.has(t) &&
          !NON_QUERY_PRODUCT_TOKENS.has(t),
      );
      if (unlistedCandidate && /\b(stock|stocks|bacha|bache|baki|available|hai|he|kya|kitna|kitni|kitne|kithna|kithne)\b/.test(lower)) {
        queryProduct = unlistedCandidate;
        asksStock = true;
      }
    }

    let queryKind: ParsedEntry["queryKind"] = "general";
    if (asksSummary && !queryParty) queryKind = "daily_summary";
    else if (asksStock && !queryParty) queryKind = "stock_level";
    else if (queryParty || /\b(udhaar|udhar|udri|baki|khata|balance|liya|history|record)\b/.test(lower)) {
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
  let balanceFrom: number | null = null;
  let balanceTarget: number | null = null;
  let explicitRangeAction: ParsedEntry["ledgerAction"] = null;
  let rangeSkipSpan: [number, number] | null = null;

  // Detect explicit range balance adjustment: "<party> ka udhaar <from> se <to> kar do"
  if (hasLedgerIntent) {
    for (let idx = 0; idx < tokens.length; idx++) {
      if (partySpan && idx >= partySpan[0] && idx <= partySpan[1]) continue;
      const c1 = consumeQuantityAt(tokens, idx);
      if (!c1) continue;
      let j1 = c1.nextIndex;
      if (j1 < tokens.length && UNITS.has(tokens[j1])) continue;
      if (j1 < tokens.length && CURRENCY_WORDS.has(tokens[j1])) j1++;
      if (j1 >= tokens.length || !["se", "to", "nundi", "nunchi", "inda"].includes(tokens[j1])) {
        continue;
      }
      const c2 = consumeQuantityAt(tokens, j1 + 1);
      if (!c2) continue;
      let j2 = c2.nextIndex;
      if (j2 < tokens.length && UNITS.has(tokens[j2])) continue;
      if (j2 < tokens.length && CURRENCY_WORDS.has(tokens[j2])) j2++;
      const hasAdjustVerb =
        j2 < tokens.length &&
        (["kar", "set", "rakh", "madi", "maadi", "cheyi", "cheyandi", "karo"].includes(tokens[j2]) ||
          (tokens[j2] === "mein" && tokens[j2 + 1] === "kar"));
      if (hasAdjustVerb) {
        balanceFrom = c1.qty;
        balanceTarget = c2.qty;
        const delta = c2.qty - c1.qty;
        amountTokens.push(Math.abs(delta));
        explicitRangeAction = delta < 0 ? "payment_received" : "credit_given";
        rangeSkipSpan = [idx, j2];
        break;
      }
    }
  }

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
    if (rangeSkipSpan && i >= rangeSkipSpan[0] && i <= rangeSkipSpan[1]) {
      i = rangeSkipSpan[1] + 1;
      continue;
    }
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

      // "<qty> udhaar/wasooli/minus/plus..." or "received/wasooli/udhaar/khata me <qty>" is money, not an item quantity.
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
      if (
        hasLedgerIntent &&
        items.length === 0 &&
        !nextIsUnit &&
        !nextIsProduct &&
        (j >= tokens.length || STOP.has(tokens[j]) || ACTION_VERBS.has(tokens[j]))
      ) {
        amountTokens.push(qty);
        i = nextIndex;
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
  const ledgerAction = explicitRangeAction
    ? explicitRangeAction
    : billToKhata
      ? "credit_given"
      : inferLedgerAction(tokensAll, type, amount, items.length > 0, hasCurrency);

  // Detect explicit single-target override "<party> ka udhaar 20000 kar do" (distinct from additive
  // "khata me 7000" / "plus cheyi" and subtractive "minus kardo" / "clear kar do").
  if (
    balanceTarget === null &&
    type === "ledger" &&
    amount !== null &&
    ledgerAction === "credit_given" &&
    /\b(?:kar\s+do|rakh\s+do|set|madi|maadi)\b/.test(lower) &&
    !/\b(?:mein|me|lo|plus|add|likh|likho)\b/.test(lower)
  ) {
    balanceTarget = amount;
  }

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
    clarification = buildClarificationText(type, missing);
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
    ...(balanceFrom !== null ? { balanceFrom } : {}),
    ...(balanceTarget !== null ? { balanceTarget } : {}),
  });
}

export function parseLocalEntry(input: string, context?: LocalNluContext): ParsedEntry {
  const stage1 = parseStage1Entry(input);
  return applyStage2Refinement(stage1, input, context);
}

export type ExistingDraftInput = Partial<ParsedEntry> & {
  source?: string;
};

function extractOrphanProductFromSource(source: string, knownSkus: readonly string[] = []): string | null {
  const tokens = preprocessTokens(source).filter((t) => !TIME_WORDS.has(t));
  for (const tok of tokens) {
    if (KNOWN_PRODUCTS.has(tok)) {
      return PRODUCT_FIXES[tok] ?? tok;
    }
  }
  for (const tok of tokens) {
    if (isInvalidProductToken(tok) || PARTY_SUFFIX.has(tok) || HONORIFICS.has(tok)) continue;
    const fuzzy = matchFuzzyKiranaSku(tok, knownSkus, 0.76);
    if (fuzzy) return fuzzy.matched;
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

export function mergeLocalClarification(
  utterance: string,
  existing: ExistingDraftInput,
  context?: LocalNluContext,
): ParsedEntry {
  const replyParsed = parseLocalEntry(utterance, context);
  const replyTokens = preprocessTokens(utterance).filter((t) => !TIME_WORDS.has(t));
  const knownSkus = context?.knownSkus ?? [];
  const knownParties = context?.knownParties ?? [];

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
    const replyProduct = extractOrphanProductFromSource(utterance, knownSkus);

    if (replyQty && items.some((it) => it.quantity <= 0)) {
      const targetIdx = items.findIndex((it) => it.quantity <= 0);
      items[targetIdx] = {
        ...items[targetIdx],
        quantity: replyQty.quantity,
        unit: items[targetIdx].unit || replyQty.unit,
      };
    } else if (replyQty && items.length === 0) {
      const sourceProduct = source ? extractOrphanProductFromSource(source, knownSkus) : null;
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
        const fuzzyReply = matchFuzzyKiranaSku(replyTokens[0], knownSkus, 0.72);
        items.push({
          product: fuzzyReply ? fuzzyReply.matched : replyTokens[0],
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
      if (candidate) {
        const fuzzy = matchFuzzyPartyName(candidate, knownParties, 0.78);
        party = fuzzy ? fuzzy.matched : candidate;
      }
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
    clarification = buildClarificationText(type, missing);
  }

  const mergedBalanceFrom = existing.balanceFrom ?? replyParsed.balanceFrom ?? null;
  const mergedBalanceTarget = existing.balanceTarget ?? replyParsed.balanceTarget ?? null;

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
    ...(mergedBalanceFrom !== null ? { balanceFrom: mergedBalanceFrom } : {}),
    ...(mergedBalanceTarget !== null ? { balanceTarget: mergedBalanceTarget } : {}),
  });
}

// One utterance can carry two instructions ("...order karo aur ... udhaar likho").
// Split on aur/and and accept the split only when every clause parses cleanly on
// its own (confident, nothing missing, party known) — otherwise keep one entry,
// which is what mixed single-instruction utterances like
// "Gupta store ko 5 kg chawal bhej do aur unka 200 udhaar tha" must stay as.
export function parseLocalUtterance(input: string, context?: LocalNluContext): ParsedEntry[] {
  const normalizedForSplit = normalizeDevanagari(input);
  const clauses = normalizedForSplit
    .split(/\s+(?:aur|and)\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
  if (clauses.length > 1) {
    const parsed = clauses.map((c) => {
      try {
        return parseLocalEntry(c, context);
      } catch {
        return null;
      }
    });
    if (parsed.every((p) => p && p.confidence >= 0.6 && p.missing.length === 0 && p.party)) {
      return parsed as ParsedEntry[];
    }
  }
  return [parseLocalEntry(input, context)];
}

function titleCase(s: string) {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}
