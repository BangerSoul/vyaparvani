import { z } from "zod";

export const entryItemSchema = z.object({
  product: z.string().min(1),
  quantity: z.number().nonnegative(),
  unit: z.string().default(""),
});

export const ledgerActionSchema = z
  .enum(["credit_given", "payment_received"])
  .nullable()
  .default(null);

export type LedgerAction = z.infer<typeof ledgerActionSchema>;

export const queryKindSchema = z
  .enum(["party_balance", "stock_level", "daily_summary", "general"])
  .nullable()
  .default(null);

export type QueryKind = z.infer<typeof queryKindSchema>;

export const parsedEntrySchema = z.object({
  intent: z.enum(["entry", "query"]).default("entry"),
  queryKind: queryKindSchema,
  language: z.string().default("hinglish"),
  billToKhata: z.boolean().default(false),
  type: z.enum(["order", "ledger"]),
  ledgerAction: ledgerActionSchema,
  items: z.array(entryItemSchema).default([]),
  party: z.string().default(""),
  dueDate: z.string().default(""),
  amount: z.number().nullable().default(null),
  confidence: z.number().min(0).max(1).default(0.5),
  missing: z.array(z.string()).default([]),
  clarification: z.string().default(""),
});

export type ParsedEntry = z.infer<typeof parsedEntrySchema>;
export type EntryItem = z.infer<typeof entryItemSchema>;

// One utterance usually yields one entry, but can carry two instructions
// ("...ke liye 5 peti oil add karo, aur Suresh ka 500 udhaar likho").
export const parsedResponseSchema = z.object({
  entries: z.array(parsedEntrySchema).min(1).max(3),
});

// Trade glossary used in the model prompt and mirrored by the demo parser.
export const GLOSSARY = `
Units and trade terms (Hinglish / Hindi / Indian regional):
- kg, kgs, kilo = kilogram
- packet, packets, pkt = packet
- dibbi, dibba = box
- drib, dibi = small tin/case (local trade unit)
- kalawa = small bundle (local trade unit)
- peti = case/carton
- darjan = dozen
Hinglish & regional numerals: ek/ondu/ondu=1, do/eradu=2, teen/mooru=3, chaar/naalku=4, paanch/aidu=5, chhe=6, saat=7, aath=8, nau=9, das=10, bees=20.
Common products across India:
- chawal / akki (Kannada) / arisi (Tamil) / biyyam (Telugu) / tandul (Marathi) -> "chawal (rice)"
- atta / godhi -> "atta (flour)"
- chini / sugar / sakkare / sakkarai / panchadara / sakhar -> "chini (sugar)"
- dal / bele / paruppu / pappu -> "dal"
- tel / oil / enne / ennai / noone -> "tel (oil)"
- namak / uppu -> "namak (salt)"
- dudh / milk / haalu / paal / paalu -> "dudh (milk)"
- ghee / tuppa -> "ghee"
- chai, dove, surf, sabun, maggi, biscuit, bread, butter.
Ledger terms: udhaar, udhar, udri, khata, credit, baki, lena, dena, jama, wasooli (collection).
Party words: "ko bhej do", "ke liye", "ge kalisi" / "ge kodi" (Kannada), "ku anuppunga" (Tamil), "ki pampandi" (Telugu), "la pathva" (Marathi), store names like "Gupta store", "Sharma kirana".
`.trim();

export function getIstDate(daysAhead = 0, now: Date = new Date()): string {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const dayMs = 24 * 60 * 60 * 1000;
  return new Date(now.getTime() + istOffsetMs + daysAhead * dayMs).toISOString().slice(0, 10);
}

export function getIstTodayIso(now: Date = new Date()): string {
  return getIstDate(0, now);
}

export function buildSystemPrompt(istTodayIso: string = getIstTodayIso()): string {
  return `You extract structured retail entries OR voice queries from spoken-style Hinglish, Hindi (Devanagari), Kannada, Tamil, Telugu, or Marathi utterances by Indian small-shop owners.
Today's date in IST (Asia/Kolkata) is ${istTodayIso}.
Each result is either:
- intent "entry": type "order" (goods to send/deliver) or "ledger" (credit/udhaar/collection), OR
- intent "query": shopkeeper asking about live khata balance, stock level, or today's sales summary (e.g. "Gupta store ka kitna baki hai?", "Chawal kitna bacha hai?", "Aaj ki total sale kitni hai?", "Gupta store balance eshtu?"). Set queryKind to "party_balance", "stock_level", "daily_summary", or "general", extract party or product item (quantity 0) if mentioned, and set confidence >= 0.85.
Usually an utterance is one entry; if it clearly contains two separate instructions (for example an order for one party and udhaar for another person), return both entries in spoken order. Never split a single instruction into multiple entries.
Rules:
- Use the glossary of local units and regional product equivalents provided (map regional product names like akki/arisi/biyyam/tandul -> "chawal (rice)", sakkare/sakkarai/panchadara/sakhar -> "chini (sugar)", etc.).
- Never invent a quantity, product or party that is not in the utterance. If a quantity is missing for an item, include the item with quantity 0 and list "quantity" or "items" in "missing".
- For ledger entries, require a party/customer name; if missing, list "party" in "missing".
- ledgerAction: set to "credit_given" for udhaar/credit/baki given or owed (including mixed order+udhaar with explicit credit wording), "payment_received" for wasooli/jama/clear/collection/chukta received, and null for plain or price-denominated orders (e.g. "50 rupaye ka chawal Gupta store ko bhej do").
- billToKhata: set to true when an order explicitly asks to record/add the billed amount to the party's khata (e.g. "5 kg chawal Gupta store ko udhaar pe bhej do" or "khate mein likh do"), else false.
- language: tag detected input language ("hinglish", "hindi", "kannada", "tamil", "telugu", or "marathi").
- Set confidence below 0.6 when any word is ambiguous, a quantity is missing, or the party is unclear (unless intent is "query").
- When confidence is below 0.6, write one short Hinglish clarifying question in "clarification" (e.g. "Kitne kg chawal bhejne hain?").
- dueDate: ISO YYYY-MM-DD resolved from Today (${istTodayIso} IST) if a relative date like "aaj"/"ivattu"/"today" (+0d), "kal"/"naale"/"tomorrow" (+1d), or "parso" (+2d) is stated, else "".
- If an existing draft entry JSON is provided along with a clarification reply, merge the reply into the existing draft in place, clear resolved fields from "missing", and update confidence/clarification accordingly.
Glossary:
${GLOSSARY}`;
}

export const SYSTEM_PROMPT = buildSystemPrompt();
