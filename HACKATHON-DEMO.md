# VyaparVani - Hackathon Final Demonstration

## One-line story

VyaparVani is a **voice-first kirana counter OS** that turns a shopkeeper's natural Hinglish or regional-language speech into a reviewable order/Khata draft, confirmed daily ledger, deducted inventory, and a **print-isolated business-branded Kaccha Bill** (`Print Bill`, `1520 px` PNG download, and secondary WhatsApp) — with zero client API keys and private-only counter data.

- **Live app:** https://vyaparvani-iota.vercel.app
- **Repository (`master`):** https://github.com/BangerSoul/vyaparvani

---

## The problem

India's neighborhood kirana stores manage rapid over-the-counter speech, credit ledgers (Khata), fluctuating stock, and informal billing at the same time. Form-heavy POS screens force the shopkeeper to stop mid-conversation and tap fields one by one — while unreviewed voice automation risks saving wrong amounts or customer names.

## The solution

VyaparVani combines:

- **Voice-first default mic & auto-dictation (no checkboxes):** One tap on the mic captures shopkeeper speech (adaptive VAD + Web Speech pause auto-finalize + shared-stream Whisper failover + TTS barge-in), AND Wispr Flow / OS dictation into the counter box auto-processes automatically on utterance pauses — leaving the compact **`OK`** box strictly as a fallback for manual typing.
- **Server-side Groq + Whisper ASR + Offline Backup:** Natural-language parsing (`openai/gpt-oss-20b`) and speech fallback (`whisper-large-v3-turbo`) run server-side via `GROQ_API_KEY` with zero browser API keys, backed seamlessly by the `96/96` deterministic local parser.
- **Editable Business Name, Empty Add SKU & Print-Isolated Professional Bill:** Shopkeepers set **Business name** in `Settings`, add SKUs via clean empty fields (**Item name**, **Qty**, **Rate** with zero placeholder clutter), and tap **`Bill / Print`** to open a true print-isolated invoice sheet (`@media print` hides counter chrome cleanly, showing Business Name letterhead, `# | Item | Qty | Rate | Amount` table, subtotal/totals, *"not a tax invoice"* clarity, and signatory footer) with **`Print Bill`**, **`Download PNG`** (`1520 px`), and secondary **`WhatsApp`**.
- **Private-only counter sync:** Authenticated owner cloud writes (`PUT /api/store` → Upstash Redis with per-shop token verification) stay protected, while public QR sharing and `/live` views are disabled (`410` with `no-store` headers) so customer balances never leak publicly.
- **Senior-friendly UI:** `>= 44 px` touch targets, `>= 14 px` readable control text, roving keyboard tab navigation, clean saffron/cream/green palette, and three uncluttered sections (**Aaj ka Hisaab**, **Customers (Khata)**, **Stock & Galla**).

---

## Real UI Walkthrough & Screenshots

### End-to-End Live Production Walkthrough

![VyaparVani live production walkthrough](docs/assets/prod-walkthrough.gif)

### Counter Walkthrough (Standalone Showcase)

![VyaparVani standalone counter walkthrough](docs/hero.gif)

| Desktop Voice-First Counter | Printable Branded Bill Sheet | Isolated `@media print` View | Mobile Counter (`390×844`) |
|---|---|---|---|
| ![Desktop Counter](docs/assets/counter-desktop.png) | ![Printable Bill Modal](docs/assets/branded-bill-modal.png) | ![Isolated Print Sheet](docs/assets/bill-print-sheet.png) | ![Mobile Counter](docs/assets/counter-mobile.png) |

### 1. Start from the voice-first counter

The home screen prioritizes the saffron microphone button, live transcript box, language selector (`Hinglish`, `हिन्दी`, `ಕನ್ನಡ`, `தமிழ்`, `తెలుగు`, `मराठी`, `English`), and the three primary tabs (**Aaj ka Hisaab**, **Customers (Khata)**, **Stock & Galla**). `Settings` holds **Business name**, **Read answers aloud** mute toggle, and **Voice & counter diagnostics**. No public sharing or API-key clutter appears on the counter.

### 2. Speak or type naturally

Example:

```text
3 packet surf Rohan Mart ko udhaar pe bhej do
```

VyaparVani parses items, quantities, units, party names, and credit (`Udhaar`) vs. payment (`Wasooli`) vs. cash orders into an editable draft card. Uncertain commands (e.g., `"chawal bhej do"`) enter inline **Clarify kijiye** review instead of silently saving bad ledger data. If microphone access is denied, the UI provides clear browser recovery steps while typed entry and device dictation keep working.

### 3. Confirm, inspect Khata, and track Stock & Galla

Confirming an entry updates **Aaj ka Hisaab** (`Aaj Billed`, `Aaj Udhaar`, `Aaj Wasooli`, `Kul Baki`), adds party balances under **Customers (Khata)**, deducts inventory under **Stock & Galla** (with low-stock alerts and WhatsApp distributor reorder / Day Close CSV export), and freezes the SKU rate snapshot on the bill. Deleting a confirmed order cleanly rolls back deducted stock.

### 4. Print or Share a Professional Kaccha Bill

Tapping **Bill / Print** opens the branded, print-isolated invoice modal displaying the configured **Business name** letterhead, `# | Item | Qty | Rate | Amount` table, explicit basis labels (*SKU rate-card estimate* vs. entered amount), *"This Kaccha Bill is not a tax invoice"*, and **Authorised Signatory** footer. From there, the shopkeeper can:
- **Print Bill:** Isolates only the invoice sheet cleanly via `@media print` (no counter UI background bleed).
- **Download PNG:** Renders a crisp `1520 px`-wide PNG (`bill-<id>.png`) ready for Web Share or attachment.
- **WhatsApp:** Secondary quick text share link for mobile counter workflows.

---

## Tools & Architecture

| Layer | Tool | Purpose |
|---|---|---|
| Framework | Next.js 15 + React 19 + TypeScript | App Router, API routes, production standalone build |
| Styling | Tailwind CSS | High-contrast saffron/cream/green palette with `>=44 px` touch targets |
| Cloud NL & Speech | Groq (`openai/gpt-oss-20b`, `whisper-large-v3-turbo`) | Server-side parsing and Whisper ASR fallback (`0` client keys) |
| Offline Backup & Contract | Zod + `demo-parser.ts` | Deterministic `96/96` rule parser, pan-India glossary, Voice Q&A |
| Digital Bill Export | Inline SVG → Canvas PNG (`BillModal.tsx`) | Zero-dependency `1520 px` print-quality bill PNG + `@media print` |
| Private Owner Persistence | Upstash Redis + `localStorage` | Per-shop token-verified `PUT /api/store`; public `/live` disabled (`410`) |
| Verification & CI | Playwright + GitHub Actions + Vercel | 11 browser suites, 96-case golden eval, preflight, audio eval, Docker build |

---

## How We Built It

Development progressed in focused, verifiable stages tracked in Git history and Pull Requests:

1. **Deterministic Pan-India Core:** Built the rule-based parser (`96/96` exact match across 7 language/script variants + Voice Q&A + continuations) and Zod contract.
2. **Counter Workflows:** Added draft review/clarify-in-place, party Khata net balances, editable SKU rate card, stock deductions with rollback, WhatsApp slips, and Day Close CSV export.
3. **Zero-BYOK Cloud Upgrade:** Wired server-managed Groq (`openai/gpt-oss-20b`) + Whisper fallback (`whisper-large-v3-turbo`) with instant fallback timeouts (`2400 ms`) and removed browser API-key forms.
4. **Senior-Friendly Redesign:** Simplified top-level navigation to three tabs and ensured `>= 44 px` touch targets and `>= 14 px` text across desktop and mobile (`390×844`).
5. **Voice-First Mic, Business Branding & Privacy Lockdown:** Fixed mic/dictation interaction so direct mic capture always creates reviewable drafts, added editable **Business name** + `1520 px` digital bill PNG export, and disabled all public QR / `/live` sharing endpoints (`410` with `no-store` headers).
6. **Seamless Voice Auto-Process, Empty Add SKU & Print-Isolated Invoice:** Removed the optional Wispr Flow gate so both built-in mic (adaptive VAD + pause auto-stop + Whisper stall failover) and external dictation auto-process automatically; replaced `"Bhejiye"` / `"Samajh ke likh dijiye"` with a compact **`OK`** manual fallback button; made `+ Add SKU` open completely empty without placeholders; and upgraded `BillModal` into a true print-isolated invoice sheet (`Bill / Print`, `Print Bill`, `Download PNG`, secondary `WhatsApp`).

---

## Target Users

- Neighborhood kirana and provision stores
- Counter staff and older shopkeepers who need big readable buttons and minimal typing
- Multi-lingual counters speaking Hinglish, Hindi, Kannada, Tamil, Telugu, Marathi, or English
- Credit/Khata-heavy local retailers who want clean party balances and shareable Kaccha Bills without losing control of private shop books

---

## Verified Local Results (Latest Feature Branch Pre-Merge)

- **Local (`TZ=UTC` / clean zero-key standalone production build):**
  - `npm run typecheck` & `npm run build`: **PASS**
  - Parser golden eval (`eval/golden.json`): **96/96 (100%)**, `p50=3ms`, `p95=6ms`
  - Standalone preflight (`scripts/preflight.mjs`): **7/7**
  - All **11 Playwright browser suites** (`npm run test:browser`): **PASS** (including auto-dictation without checkbox toggle, manual typing **`OK`** fallback, empty zero-placeholder `+ Add SKU`, `1520 px` bill PNG export, isolated `@media print` invoice view, mobile `390×844` layout fit, and `410` public store denial)
  - `git diff --check`: **clean**

---

## Quick Demo Script (60 Seconds)

Use fictional names only (`Neha Kirana Demo`, `Asha Kirana`, `Rohan Mart`):

1. Open **Settings → Business name**, enter `Neha Kirana Demo`, and close Settings.
2. Tap the **Microphone** (or use device dictation into the counter box) for `3 packet surf Rohan Mart ko udhaar pe bhej do` → speech auto-processes without needing any manual button click (compact **`OK`** stays ready for manual typing).
3. Show `"chawal bhej do"` → **Clarify kijiye** to prove ambiguous speech never auto-confirms silently.
4. Confirm the entry → check **Aaj ka Hisaab**, **Customers (Khata)**, and **Stock & Galla** (plus clean empty **`+ Add SKU`** fields with external labels).
5. Tap **Bill / Print** → show the `Neha Kirana Demo` invoice sheet, point out *"not a tax invoice"*, click **Print Bill** (isolated invoice page) or **Download PNG**, and show secondary **WhatsApp**.

---

## Run Locally

```bash
npm ci
npm run dev
```

Open `http://localhost:3000` (works immediately offline with zero keys; optionally configure `GROQ_API_KEY` and Upstash Redis env vars on the server).
