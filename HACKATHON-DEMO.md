# VyaparVani - Hackathon Final Demonstration

## One-line story

VyaparVani is a **voice-first kirana counter OS** that turns a shopkeeper's natural Hinglish or regional-language speech into a reviewable order/Khata draft, confirmed daily ledger, deducted inventory, and a **business-branded digital Kaccha Bill** (shareable as a PNG image, printed receipt, or WhatsApp message) — with zero client API keys and private-only counter data.

- **Live app:** https://vyaparvani-iota.vercel.app
- **Verified production commit:** `01cea69d8a3de69508a5379a4577ebb758ac7abc` (PR #4 merged on `master`)
- **Repository:** https://github.com/BangerSoul/vyaparvani

---

## The problem

India's neighborhood kirana stores manage rapid over-the-counter speech, credit ledgers (Khata), fluctuating stock, and informal billing at the same time. Form-heavy POS screens force the shopkeeper to stop mid-conversation and tap fields one by one — while unreviewed voice automation risks saving wrong amounts or customer names.

## The solution

VyaparVani combines:

- **Voice-first default microphone:** One tap captures shopkeeper speech (with Voice Activity Detection auto-stop, chime feedback, and TTS barge-in) and creates a **reviewable draft** right on the counter — even when optional Wispr Flow dictation is active.
- **Server-side Groq + Whisper ASR + Offline Backup:** Natural-language parsing (`openai/gpt-oss-20b`, ~458 ms live) and speech fallback (`whisper-large-v3-turbo`, ~195 ms live) run server-side via `GROQ_API_KEY` with zero browser API keys, backed seamlessly by the `96/96` deterministic local parser.
- **Editable Business Name & Branded Digital Bill Image:** Shopkeepers customize their **Business name** in `Settings` (persisted across reloads) and generate a print-friendly digital **Kaccha Bill** showing the Business Name as sender, itemized quantities/rates/totals, explicit estimate vs. entered-amount labels, *"not a tax invoice"* clarity, **1-click 1520 px PNG image export/share**, `Print Receipt`, and **WhatsApp Bill** sharing.
- **Private-only counter sync:** Authenticated owner cloud writes (`PUT /api/store` → Upstash Redis with per-shop token verification) stay protected, while public QR sharing and `/live` views are disabled (`410` with `no-store` headers) so customer balances never leak publicly.
- **Senior-friendly UI:** `>= 44 px` touch targets, `>= 14 px` readable control text, roving keyboard tab navigation, clean saffron/cream/green palette, and three uncluttered sections (**Aaj ka Hisaab**, **Customers (Khata)**, **Stock & Galla**).

---

## Real UI Walkthrough & Screenshots

### End-to-End Live Production Walkthrough

![VyaparVani live production walkthrough](docs/assets/prod-walkthrough.gif)

### Counter Walkthrough (Standalone Showcase)

![VyaparVani standalone counter walkthrough](docs/hero.gif)

| Desktop Voice-First Counter | Branded Digital Kaccha Bill & PNG Export | Mobile Counter (`390×844`) |
|---|---|---|
| ![Desktop Counter](docs/assets/counter-desktop.png) | ![Branded Digital Bill](docs/assets/branded-bill-modal.png) | ![Mobile Counter](docs/assets/counter-mobile.png) |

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

### 4. Share a Business-Branded Digital Kaccha Bill

Tapping **Kaccha Bill** (or **Parchi**) opens the branded receipt modal displaying the configured **Business name** as sender, itemized Qty/Rate/Amount rows, explicit basis labels (*SKU rate-card estimate* vs. entered amount), and *"This Kaccha Bill is not a tax invoice"*. From there, the shopkeeper can:
- **Share / download bill image:** Renders a crisp `1520 px`-wide PNG (`kaccha-bill-<id>.png`) ready for Web Share or messaging attachment.
- **WhatsApp Bill Bhejein:** Opens a prefilled Hinglish itemized parchi message.
- **Print Receipt:** Prints cleanly via `window.print()`.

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
5. **Voice-First Mic, Business Branding & Privacy Lockdown (`01cea69`):** Fixed mic/dictation interaction so direct mic capture always creates reviewable drafts, added editable **Business name** + `1520 px` digital bill PNG export, and disabled all public QR / `/live` sharing endpoints (`410` with `no-store` headers).

---

## Target Users

- Neighborhood kirana and provision stores
- Counter staff and older shopkeepers who need big readable buttons and minimal typing
- Multi-lingual counters speaking Hinglish, Hindi, Kannada, Tamil, Telugu, Marathi, or English
- Credit/Khata-heavy local retailers who want clean party balances and shareable Kaccha Bills without losing control of private shop books

---

## Verified Results (`01cea69`)

- **Local (`TZ=UTC` standalone server):**
  - `npm run typecheck` & `npm run build`: **PASS**
  - Parser golden eval (`eval/golden.json`): **96/96 (100%)**, `p50=3ms`, `p95=6ms`
  - Standalone preflight (`scripts/preflight.mjs`): **7/7**
  - `scripts/test-p0.mjs`: **16/16** | `scripts/test-providers.mjs`: **6/6**
  - Audio transcript eval (`--transcripts`): **6/6 (100%)**, `p50=4ms`, `p95=64ms`
  - All **11 Playwright browser suites** (`npm run test:browser`): **PASS** (including voice-first draft creation, permission-denial recovery, Business Name persistence, 1520 px bill PNG export, print fallback, and `410` public store denial)
  - `npm audit`: **0 vulnerabilities** across 152 dependencies (`git diff --check` clean)
- **Live Vercel Production (`https://vyaparvani-iota.vercel.app`, `01cea69`):**
  - `GET /api/health`: **200** (`mode="model"`, `provider="groq"`, `storeBackend="upstash"`)
  - Live Groq NL parse: **200** (`458ms`) | Live Groq Whisper ASR: **200** (`195ms`)
  - `GET /api/store?shop=DEMO` & `POST /api/store/share`: **410 Gone** (`no-store`), `/live?shop=DEMO` renders `"Live View unavailable"` with zero shop data
  - Desktop (`1280×860`) & Mobile (`390×844`) end-to-end flows: **12/12 checks PASS**, `0` console/page errors, `0` 5xx responses

---

## Quick Demo Script (60 Seconds)

Use fictional names only (`Neha Kirana Demo`, `Asha Kirana`, `Rohan Mart`):

1. Open **Settings → Business name**, enter `Neha Kirana Demo`, and close Settings.
2. Tap the **Microphone** (or type) `3 packet surf Rohan Mart ko udhaar pe bhej do` → point out the structured draft, SKU rate estimate, and `Udhaar` tag.
3. Show `"chawal bhej do"` → **Clarify kijiye** to prove ambiguous speech never auto-confirms silently.
4. Confirm the entry → check updated totals in **Aaj ka Hisaab**, party balance in **Customers (Khata)**, and low-stock alert in **Stock & Galla**.
5. Tap **Kaccha Bill** → show `Neha Kirana Demo` at the top, point out *"not a tax invoice"*, click **Share / download bill image** to export the crisp PNG, and show **WhatsApp Bill Bhejein** / **Print Receipt**.

---

## Run Locally

```bash
npm ci
npm run dev
```

Open `http://localhost:3000` (works immediately offline with zero keys; optionally configure `GROQ_API_KEY` and Upstash Redis env vars on the server).
