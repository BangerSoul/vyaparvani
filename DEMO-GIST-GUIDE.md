# VyaparVani - Hackathon Demonstration, Repository Walkthrough & Q&A Guide

## 1. Pre-Stage Checklist

- Open [https://vyaparvani-iota.vercel.app](https://vyaparvani-iota.vercel.app) on both venue Wi-Fi and mobile hotspot.
- Keep one tab open to [the GitHub repository](https://github.com/BangerSoul/vyaparvani) (`master` at commit `01cea69`).
- Set **Settings → Business name** to a fictional store (`Neha Kirana Demo`) and use fictional parties (`Asha Kirana`, `Rohan Mart`).
- Keep browser notifications muted and confirm zero private tokens or `.env` tabs are visible on screen.
- If venue Wi-Fi blocks browser Web Speech, tap the built-in mic once to let server Whisper ASR fallback run, or type/use OS dictation cleanly.

---

## 2. 30-Second Story

> **VyaparVani** is a voice-first kirana counter OS built for India's neighborhood shops. Instead of fighting complex POS forms while customers wait, a shopkeeper speaks naturally in Hinglish or regional Indian languages, reviews an editable draft, confirms sales/Khata/stock in one tap, and downloads or WhatsApps a business-branded digital Kaccha Bill PNG — powered by server-side Groq AI (`~458 ms`) and Whisper ASR (`~195 ms`), with an offline `96/96` deterministic fallback and private-only shop data.

---

## 3. 90-Second Live Judge Walkthrough

### Step A — Voice-First Counter & Language Switching (`20s`)
- Show the clean home screen: big saffron microphone, live transcript bubble, **Language selector** (`Hinglish`, `हिन्दी`, `ಕನ್ನಡ`, `தமிழ்`, `తెలుగు`, `मराठी`, `English`), and only **Settings** in the top bar (no public sharing clutter).
- Show **Settings → Business name** (`Neha Kirana Demo`) and **Read answers aloud** readback toggle.

### Step B — Natural Voice/Text Entry & Safety Clarification (`25s`)
- Speak or enter:
  ```text
  3 packet surf Rohan Mart ko udhaar pe bhej do
  ```
- Highlight the structured **Udhaar Draft** (`3 packet surf`, `₹66` SKU estimate, `Rohan Mart`).
- Also test an ambiguous command (`"chawal bhej do"`) → show **Clarify kijiye** prompting inline rather than silently saving incomplete data.

### Step C — One-Tap Confirm Updates Hisaab, Khata & Stock (`20s`)
- Confirm the entry → point out **Aaj ka Hisaab** (`Aaj Billed`, `Aaj Udhaar`, `Kul Baki`), **Customers (Khata)** (`Rohan Mart: ₹66 baki`), and **Stock & Galla** (`Low stock: surf`, SKU rate card, Day Close CSV).
- Ask Voice Q&A (`"Gupta store ka kitna baki hai?"`) to demonstrate instant spoken & on-screen answers without creating a bogus entry.

### Step D — Branded Digital Kaccha Bill & PNG Export (`25s`)
- Tap **Kaccha Bill** on a confirmed card:
  - Point out **`Neha Kirana Demo`** prominently printed as sender, itemized Qty/Rate/Amount table, SKU estimate vs. entered amount labels, and *"This Kaccha Bill is not a tax invoice."*
  - Click **Share / download bill image** to generate the crisp `1520 px` PNG (`kaccha-bill-*.png`), and mention **Print Receipt** + **WhatsApp Bill Bhejein**.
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
| **Does it depend on Wispr Flow or an API key in the browser?** | No. The built-in microphone works directly in one tap via Web Speech + server-side Groq Whisper fallback (`195 ms` live), and `GROQ_API_KEY` stays strictly on the server with a `96/96` offline local parser backup. Optional device dictation like Wispr Flow also works into the focused text field. |
| **Which languages work?** | Hinglish, Hindi Devanagari, Kannada, Tamil, Telugu, Marathi, and English — including regional numerals/units (`akki`, `arisi`, `biyyam`, `tandul`, `sakkare`, `aadha`, `dedh`, `saadhe teen`). |
| **How does digital billing work?** | Selecting **Kaccha Bill** renders an itemized parchi branded with your custom **Business name**, exports a print-quality `1520 px` PNG via Canvas, prints cleanly, or sends over WhatsApp — always clearly stating it is not a GST/tax invoice. |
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
- **GitHub Repository:** https://github.com/BangerSoul/vyaparvani
- **Verified Production Release (`master`):** https://github.com/BangerSoul/vyaparvani/commit/01cea69d8a3de69508a5379a4577ebb758ac7abc
- **Walkthrough GIF (Live Production):** https://github.com/BangerSoul/vyaparvani/blob/master/docs/assets/prod-walkthrough.gif
- **Walkthrough GIF (Standalone):** https://github.com/BangerSoul/vyaparvani/blob/master/docs/hero.gif
