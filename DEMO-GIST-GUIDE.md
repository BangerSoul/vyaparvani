# VyaparVani - Hackathon Demonstration, Repository Walkthrough & Q&A Guide

## 1. Pre-Stage Checklist

- Open [https://vyaparvani-iota.vercel.app](https://vyaparvani-iota.vercel.app) on both venue Wi-Fi and mobile hotspot.
- Keep one tab open to [the GitHub repository](https://github.com/BangerSoul/vyaparvani) (`master`).
- Set **Settings → Business name** to a fictional store (`Neha Kirana Demo`) and use fictional parties (`Asha Kirana`, `Rohan Mart`).
- Keep browser notifications muted and confirm zero private tokens or `.env` tabs are visible on screen.
- If venue Wi-Fi blocks browser Web Speech, tap the built-in mic once to let server Whisper ASR fallback run, or type/use OS dictation cleanly.

---

## 2. 30-Second Story

> **VyaparVani** is a voice-first kirana counter OS built for India's neighborhood shops. Instead of fighting complex POS forms while customers wait, a shopkeeper speaks naturally in Hinglish or regional Indian languages, gets automatic draft processing without ticking extra modes or hitting send, confirms sales/Khata/stock in one tap, and prints or downloads a business-branded **Kaccha Bill** (`Print Bill`, `Download PNG`, or secondary `WhatsApp`) — powered by server-side Groq AI and Whisper ASR, with an offline `96/96` deterministic fallback and private-only shop data.

---

## 3. 90-Second Live Judge Walkthrough

### Step A — Voice-First Counter & Language Switching (`20s`)
- Show the clean home screen: big saffron microphone, live transcript bubble, **Language selector** (`Hinglish`, `हिन्दी`, `ಕನ್ನಡ`, `தமிழ்`, `తెలుగు`, `मराठी`, `English`), and only **Settings** in the top bar (no public sharing clutter).
- Show **Settings → Business name** (`Neha Kirana Demo`) and **Read answers aloud** readback toggle.

### Step B — Auto-Processed Voice/Dictation Entry & Safety Clarification (`25s`)
- Speak into the mic or dictate into the counter box (no extra toggle needed; **`OK`** box serves manual typing):
  ```text
  3 packet surf Rohan Mart ko udhaar pe bhej do
  ```
- Highlight the structured **Udhaar Draft** (`3 packet surf`, `₹66` SKU estimate, `Rohan Mart`).
- Also test an ambiguous command (`"chawal bhej do"`) → show **Clarify kijiye** prompting inline rather than silently saving incomplete data.

### Step C — One-Tap Confirm Updates Hisaab, Khata & Stock (`20s`)
- Confirm the entry → point out **Aaj ka Hisaab** (`Aaj Billed`, `Aaj Udhaar`, `Kul Baki`), **Customers (Khata)** (`Rohan Mart: ₹66 baki`), and **Stock & Galla** (`Low stock: surf`, SKU rate card, Day Close CSV).
- Ask Voice Q&A (`"Gupta store ka kitna baki hai?"`) to demonstrate instant spoken & on-screen answers without creating a bogus entry.

### Step D — Printable Professional Kaccha Bill & PNG Export (`25s`)
- Tap **Bill / Print** on a confirmed card:
  - Point out the **`Neha Kirana Demo`** letterhead, itemized `# | Item | Qty | Rate | Amount` table, SKU estimate vs. entered amount labels, *"This Kaccha Bill is not a tax invoice."*, and **Authorised Signatory** footer.
  - Click **Print Bill** (prints ONLY the isolated invoice sheet cleanly) or **Download PNG** (`bill-*.png`, `1520 px`), with secondary **WhatsApp**.
- Optionally mention privacy hardening: public QR/Live View links are disabled (`410 Gone`), while owner sync stays token-protected.

---

## 4. Recommended Demo Data (Fictional Only)

- **Business name:** `Neha Kirana Demo`
- **Orders / Parties:**
  - `2 kg dal Asha Kirana ko bhej do`
  - `3 packet surf Rohan Mart ko udhaar pe bhej do`
  - `Rohan Mart se 50 wasooli`
- **Ambiguous clarify:** `chawal bhej do` → clarify `5 kg Gupta Store`
- **Voice Q&A:** `Rohan Mart ka kitna baki hai?`

---

## 5. Judge Q&A Prep

| Question | Answer |
|---|---|
| **Why voice-first with a draft card instead of auto-saving?** | Noisy counters cause ASR slips. Creating a reviewable draft lets the shopkeeper verify party/qty/amount with one tap or clarify inline before touching Khata or stock. |
| **Does it depend on Wispr Flow or an API key in the browser?** | No. Both the built-in microphone (Web Speech + server Groq Whisper ASR failover) and external Wispr Flow / device dictation work automatically out of the box with zero checkbox gates, and `GROQ_API_KEY` stays strictly on the server with a `96/96` offline local parser backup. A compact **`OK`** button remains as fallback for manual typing. |
| **Which languages work?** | Hinglish, Hindi Devanagari, Kannada, Tamil, Telugu, Marathi, and English — including regional numerals/units (`akki`, `arisi`, `biyyam`, `tandul`, `sakkare`, `aadha`, `dedh`, `saadhe teen`). |
| **How does billing & printing work?** | Tapping **Bill / Print** opens an itemized **Kaccha Bill** branded with your custom **Business name**, prints an isolated invoice page via `@media print` (`Print Bill`), exports a `1520 px` PNG (`Download PNG`), or shares cleanly over **WhatsApp** — always clearly stating it is not a GST/tax invoice. |
| **Why is Live View / QR sharing disabled?** | Public counter links previously risked exposing party names and balances to anyone holding an old URL. We intentionally removed QR/Live View sharing (`410` with `no-store` headers) while keeping authenticated shop-owner cloud writes (`PUT /api/store` + per-shop write token) intact. |
| **What happens if internet or Groq goes slow/offline?** | `/api/parse` enforces a `2400 ms` voice budget and drops cleanly to the local rule parser (`~4 ms`), while entries and stock stay saved in browser `localStorage` and PWA offline cache. |

---

## 6. Repository Walkthrough

- `src/app/page.tsx` — Voice-first main counter, Business name settings, Khata, Stock & Galla, diagnostics
- `src/components/MicControl.tsx` — Built-in mic controller with VAD auto-stop, RMS meter, chimes, barge-in
- `src/components/EntryCard.tsx` — Draft/confirmed card, clarify-in-place, TTS `Suniye` replay
- `src/components/BillModal.tsx` — Branded digital Kaccha Bill modal, `1520 px` PNG generator, `@media print`
- `src/lib/ai-provider.ts` — Server-side Groq-first (`openai/gpt-oss-20b` + `whisper-large-v3-turbo`) adapter & secret redaction
- `src/lib/demo-parser.ts` — `96/96` zero-key pan-India parser, Q&A intent, and clarify/continuation merge
- `src/lib/inventory.ts` & `src/lib/store.ts` — SKU rate cards, frozen bill totals, stock rollback, Khata balances
- `src/lib/server-store.ts` & `src/app/api/store/route.ts` — Owner-token-protected cloud sync (`410` on public reads)
- `src/app/live/page.tsx` & `src/app/api/store/share/route.ts` — Uncached disabled notices (`no-store` / `410`)
- `scripts/test-*.mjs`, `scripts/eval-parser.mjs`, `scripts/preflight.mjs` — Automated parser, API, accessibility, and Playwright E2E checks
- `.github/workflows/ci.yml` — Automated typecheck, build, Docker, eval, browser suites, and PDF deck build

---

## 7. Links

- **Live App:** https://vyaparvani-iota.vercel.app
- **GitHub Repository (`master`):** https://github.com/BangerSoul/vyaparvani
- **Walkthrough GIF (Standalone):** https://github.com/BangerSoul/vyaparvani/blob/master/docs/hero.gif
