<div align="center">

# VyaparVani

### **Bolo, samajh gaya, likh diya.**

*A voice-first kirana counter OS for India — speak naturally in Hinglish, Hindi, Kannada, Tamil, Telugu, Marathi, or English to capture billed orders, Khata balances, stock, and branded Kaccha Bills with minimal typing.*

[![CI](https://github.com/BangerSoul/vyaparvani/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/BangerSoul/vyaparvani/actions/workflows/ci.yml)
![Next.js 15](https://img.shields.io/badge/Next.js-15-1F2A24?style=flat-square&logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-2F6F5E?style=flat-square&logo=typescript&logoColor=white)
![Golden Eval](https://img.shields.io/badge/Parser_Eval-96%2F96_Exact--Match-C7660A?style=flat-square)
![Docker](https://img.shields.io/badge/Docker-Standalone_%7C_Offline_Ready-2F6F5E?style=flat-square&logo=docker&logoColor=white)

[**Live App**](https://vyaparvani-iota.vercel.app) · [**Quick Start**](#quick-start) · [**Verification & CI**](#golden-eval--ci-verification) · [**Eval & Latency**](#audio-eval-evalaudio) · [**Known Limitations**](#known-limitations)

<br />

![VyaparVani Counter Walkthrough](docs/hero.gif)

</div>

---

## Why VyaparVani

India's 13 million neighborhood kirana stores still hold ~88% of grocery retail, yet run on paper notebooks and memory because form-heavy POS apps interrupt customers waiting at the counter.

**VyaparVani** turns natural shopkeeper speech — *"3 packet surf Gupta store ko bhej do aur unka 200 udhaar tha"* or *"ಗುಪ್ತಾ ಸ್ಟೋರ್ ಗೆ 3 ಕಿಲೋ ಸಕ್ಕರೆ ಕೊಡಿ"* — into reviewable itemized drafts, **Khata** balances, local inventory updates, and printable, downloadable, or WhatsApp **Kaccha Bills**.

| Counter Problem | VyaparVani Workflow |
|---|---|
| Regional & mixed Hinglish speech | Parses **Hinglish, Devanagari, Kannada, Tamil, Telugu & Marathi** (`"ondu kg akki"`, `"udhaar pe"`, `"500/- wasooli"`) |
| Paper bill & udhaar calculation | Editable **SKU Rate Card** computes itemized bills & supports **1-tap Bill-to-Khata** or spoken `"udhaar pe bhej do"` |
| "How much does Gupta Store owe?" | **Voice Q&A** answers balance, stock level & daily sale summaries on screen and aloud (localized browser TTS) without making a draft |
| Hands-free order capture | One-tap built-in microphone (adaptive VAD + pause auto-stop) **and** auto-detected Wispr Flow / device dictation both auto-process spoken utterances without checkboxes; compact **`OK`** box serves as fallback for manual typing |
| Private shop records | Shop-owner writes are authenticated; public QR sharing and all Live View reads are disabled |
| Zero API key / poor shop Wi-Fi | Starts cleanly with the **Offline Local Parser**, optional external dictation, and **PWA offline cache** |

---

## Core Capabilities

- **Target Beachhead & Expansion:** Focused on **single-counter neighborhood kirana & provision stores** handling high-frequency repeat credit (*Khata*), loose weights, and phone/WhatsApp rush orders — with the same counter flow fitting paan shops, stationery counters, and small FMCG micro-distributors.
- **Server AI + Offline Local Backup:** Uses **Groq** (`GROQ_API_KEY` → `openai/gpt-oss-20b` with `qwen/qwen3.8-27b` fallback + `whisper-large-v3-turbo`) as the default server-managed cloud provider (with optional Gemini or OpenAI server fallback), requiring zero user API keys in the browser. Races a `2400ms` voice budget with `404`/`408` transient retry, `429` exponential backoff, and automatic degradation to the deterministic pan-India rule parser (`96/96` exact match) offline or on slow responses.
- **Pan-India Languages, Voice Q&A & Regional Accuracy:** Supports Hinglish, Hindi Devanagari, Kannada (`ಅಕ್ಕಿ`/`akki`), Tamil (`அரிசி`/`arisi`), Telugu (`బియ్యం`/`biyyam`), Marathi (`साखर`/`sakhar`), and English — backed by Brahmic script transliteration, per-language Whisper vocabulary prompts, and localized speech readback. Asking *"Gupta store ka kitna baki hai?"*, *"Chawal kitna bacha hai?"*, or *"Aaj ki total sale aur hisaab batao"* renders an instant answer card + spoken reply.
- **Smart Khata Reconciliation & Stock `Set` + Undo:** Parses `<from> se <to> kar do` net adjustments (*"Samir Bhai ka udhaar 49,000 se 20,000 kar do"* → `Wasooli ₹29,000`), regional additions/subtractions (*"Ashok k account me se 7000 minus kardo"*, Telugu *"Khizar anna khata lo 10000 plus cheyi"*), phonetic canonical party matching (`findCanonicalPartyName` + `reconcileEntries`), and stock `set` vs `add` (*"chawal ka stock 200 kg kar do"*, including `"Store k"` ASR repair) with an inline **1-tap `Undo`** toast.
- **SKU Rate Card, Empty Add SKU & Printable Kaccha Bill:** Default prices per SKU with inline live rate editing (`₹/unit`), clean **`+ Add SKU`** (empty Item name, Qty & Rate boxes with clear external labels), auto-computed order bills, **`Add ₹... to Khata`**, and **`Bill / Print`** opening a print-isolated professional **Kaccha Bill** sheet (Business Name letterhead, `# | Item | Qty | Rate | Amount` table, signatory footer, **`Print Bill`**, **`Download PNG`**, and secondary **`WhatsApp`**). The bill distinguishes estimates from entered amounts and states it is not a tax invoice.
- **Khata Safety, Stock Pulse & Private Sync:** Review-first draft cards (never mutates ledgers silently), signed party ledger (`Credit` vs `Wasooli`), 1-tap settlement, real-time stock deductions with confirmed-order delete rollback, low-stock pills + WhatsApp distributor reorder, `No-edit accuracy` KPI tracking, authenticated owner `PUT /api/store` (`local-json`, Upstash Redis, or Turso), and PWA offline cache (`public/sw.js`). Public reads, `/live` views, and share links remain disabled (`410`).

### Measured Unit Economics (CPS — Cost Per Store / Month)

Measured from live Groq `openai/gpt-oss-20b` token telemetry (`~2,250` input / `~140` output tokens per parse at `$0.17/1M` input, `$0.36/1M` output), Groq `whisper-large-v3-turbo` (`$0.04/hr`), and Upstash Pay-As-You-Go (`$0.20/100k` commands):

- **Per Cloud Utterance:** `~$0.00043` (`~₹0.037`) NL parse + `~$0.000044` (`~₹0.004` per 4s Whisper clip). Browser Web Speech & the `96/96` local parser cost `₹0`.
- **Variable CPS:** **`~₹123/store/mo`** (`~$1.45/mo`) at heavy `100` full-cloud entries/day (`3,000/mo`, plus ~`9,000` Upstash cmds ≈ `₹1.5/mo`); **`~₹45–₹60/store/mo`** in realistic Web Speech + local hybrid usage (`~60` entries/day).
- **Pricing Model:** **₹0** Offline / Browser-Speech Starter · **₹99–₹149/mo** Cloud AI Pro · **₹499–₹999/mo** FMCG Distributor channel tier (sponsoring linked retail counters).

---

## Quick Start

### 1. Docker Compose (Recommended — Zero Secret Keys Needed)

```bash
docker compose up --build
# App ready at http://localhost:3000 (Offline local parser + local-json shop sync active with zero env vars)
```

Optional `.env` for server-managed cloud AI (Groq default), Whisper voice backup, and multi-device sync:
```bash
# Default server cloud provider (never exposed to the browser):
GROQ_API_KEY=gsk_...
# Optional server-side alternatives:
# GEMINI_API_KEY=AIza...
# OPENAI_API_KEY=sk-...

# Optional cloud store for authenticated owner sync across serverless instances:
# UPSTASH_REDIS_REST_URL=...
# UPSTASH_REDIS_REST_TOKEN=...
# (or TURSO_DATABASE_URL=... + TURSO_AUTH_TOKEN=...)
```

### 2. Local Development (Node.js 22+)

```bash
npm ci
npm run dev
```

### API Endpoints & Environment Variables

| Item | Details |
|---|---|
| `GET /api/health` | Healthcheck returning `ok`, `mode` (`demo` local fallback / `model`), `provider`, and `storeBackend` |
| `POST /api/parse` | Parses `utterance` (+ optional `existingEntry`) server-side via Groq (priority default), Gemini/OpenAI, or Offline local fallback |
| `POST /api/transcribe` | Server voice fallback supporting Groq Whisper (`whisper-large-v3-turbo`), Gemini Audio, and OpenAI Whisper |
| `PUT /api/store` | Authenticated shop-owner counter state persistence (`local-json`, `upstash`, or `turso`); public reads are disabled |
| `GET /api/store` | Returns `410 Gone` with `no-store`; no shop snapshot is returned |
| `POST /api/store/share` and `/live` | Public sharing and viewing are disabled; previously issued links no longer expose data |
| `GROQ_API_KEY` / `GEMINI_API_KEY` / `OPENAI_API_KEY` | Optional server-side AI keys (`GROQ_API_KEY` prioritized first; never exposed to browser UI) |

---

## Architecture & Resilience

```
Built-in Mic (Adaptive VAD + Pause Auto-Stop) / Auto-Active Wispr & OS Dictation / Manual "OK" Fallback
   │
   ├─► Web Speech API ──► blocked/stalled/Safari/Firefox ──► Shared-Stream Groq Whisper / Gemini Audio / OpenAI Whisper ASR
   │
   ▼
POST /api/parse (Zod contract + pan-India trade glossary + IST dates + Voice Q&A intent)
   ├── No key ──────────► Deterministic pan-India local parser (96/96, ₹0, ~1ms server)
   ├── Key present ─────► Groq / Gemini / OpenAI (15s AbortController + 2x 429 exponential backoff)
   └── Ambiguous draft ─► Inline "Clarify kijiye" patches the same draft in place
   │
   ▼
Counter Workspace + Auto-Sync
   ├── Auto-Billing & Printable Bill (SKU rate card, Bill-to-Khata, Print Bill, 1520px PNG, Secondary WhatsApp)
   ├── Signed Khata + Stock Pulse + Day Close CSV + Distributor CSV
   └── Debounced authenticated PUT /api/store (owner persistence; no public read path)
```

---

## Golden Eval & CI Verification

Every push triggers [`.github/workflows/ci.yml`](.github/workflows/ci.yml), building both the Next.js standalone runtime and Docker image and executing automated test suites plus PDF deck validation:

```bash
# First check to verify a running server (health, parse, Kannada, Q&A, owner persistence, disabled Live View & PWA):
node scripts/preflight.mjs http://127.0.0.1:3000

# 96-case Golden Parser Eval (Hinglish, Hindi, Kannada, Tamil, Telugu, Marathi, English, Q&A & Continuations)
npm run eval -- http://127.0.0.1:3000

# All 11 Playwright Browser E2E Suites
npm run test:browser -- http://127.0.0.1:3000

# Individual Suites & Latency Benchmark
node scripts/test-p0.mjs http://127.0.0.1:3000          # Parser edge/clarify API checks
node scripts/test-m3.mjs http://127.0.0.1:3000          # ASR, Khata, Stock & WhatsApp UI flows
node scripts/test-p3.mjs http://127.0.0.1:3000          # Auto-dictation, mic fallback, mute, OK fallback & KPI checks
node scripts/test-finale-e2e.mjs http://127.0.0.1:3000  # 4-beat end-to-end counter loop
node scripts/test-providers.mjs http://127.0.0.1:3000   # Multi-provider & budget fallback checks
node scripts/test-m6.mjs http://127.0.0.1:3000          # Pan-India, lang switcher & Voice Q&A UI checks
node scripts/test-m7.mjs http://127.0.0.1:3000          # Rate card, empty Add SKU, isolated print Bill & Day Close
node scripts/test-m8.mjs http://127.0.0.1:3000          # Owner sync, public-view denial, Business Name & PWA checks
node scripts/bench-latency.mjs http://127.0.0.1:3000    # N=30 parse latency benchmark
```

**Measured Latency (`node scripts/bench-latency.mjs`, N=30 varied utterances):**
- **Offline Local Mode (`₹0` rule parser):** Server `X-Parse-Ms` `p50=1ms`, `p95=1ms`, `p99=1ms` (Client RTT `p50=3ms`, `p95=5ms`, `p99=60ms`).
- **Voice Budget Guard:** Model calls race a `2400ms` (`VOICE_BUDGET_MS`, tuned for Vercel → Groq `gpt-oss-20b` `reasoning_effort: "low"` timings) budget timer and cleanly degrade to Offline local fallback (`degraded: true`) instead of blocking the counter.

### Audio Eval (`eval/audio`)

End-to-end ASR + Parse accuracy & Word Error Rate (WER) across Hinglish, Hindi, Kannada, Tamil, Telugu, and Marathi clips:

```bash
# Offline manifest & parse verification (CI-verified on 6 synthetic WAV placeholders)
node scripts/eval-audio.mjs --transcripts http://127.0.0.1:3000

# Live Whisper/Gemini ASR + Parse + WER (drop real clips into eval/audio/clips/)
GROQ_API_KEY=gsk_... node scripts/eval-audio.mjs http://127.0.0.1:3000
```

- **Synthetic CI baseline (`--transcripts`):** `6/6 (100%)` manifest parse accuracy (`eval/audio/last-run.json`).
- **Real phone recordings (20 clips):** _Pending live field recording run (WER: __% | End-to-End Parse Accuracy: __/20 | Latency p50/p95: __ms / __ms)._

---

## Counter Workflow

1. **Multi-Language & Auto-Credit Order:** Speak *"Gupta store ko 5 kg chawal udhaar pe bhej do"* or *"ಗುಪ್ತಾ ಸ್ಟೋರ್ ಗೆ 3 ಕಿಲೋ ಸಕ್ಕರೆ ಕೊಡಿ"* → billed automatically from the SKU Rate Card (`₹58/kg = ₹290`), stock deducted, Khata credited on Confirm.
2. **Voice Q&A:** Ask *"Gupta store ka kitna baki hai?"* or *"Chawal kitna bacha hai?"* → instant on-screen answer card + localized spoken response without creating a draft.
3. **Printable Bill & Clarify:** Tap **Bill / Print** on a confirmed entry to open the print-isolated **Kaccha Bill** invoice sheet (**Print Bill**, **Download PNG**, secondary **WhatsApp**); or trigger **Clarify kijiye** on `"chawal bhej do"` to patch an incomplete draft in place.
4. **Day Close & Private Records:** Download the **Day Close CSV**. Counter data remains in the shop owner's authenticated workspace; there is no public QR or Live View sharing.

---

## Operator Production Checklist

Before live audience demos on Vercel, an authorized maintainer should verify:

1. **Shop-owner persistence:** Configure Upstash (`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`) or Turso (`TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`) if durable serverless persistence is required. Public reads and Live View sharing are disabled.
2. **Server-Side Groq AI (`GROQ_API_KEY`):** Configure `GROQ_API_KEY` in Vercel (`production` & `preview`) so `openai/gpt-oss-20b` + `whisper-large-v3-turbo` run server-side with zero BYOK UI and `96/96` deterministic offline backup.
3. **Verify Health & Credential Hygiene:** Confirm `GET https://<your-deploy>/api/health` reports `"mode":"model","provider":"groq","storeBackend":"upstash"`. Rotate any credential pasted into screenshots/logs after stage evaluation.

---

## Project Structure

```
vyaparvani/
├── .github/workflows/ci.yml        # Full CI: typecheck, 96-case eval, E2E suites, audio eval, PDF & Docker
├── eval/golden.json                # 96 golden pan-India + English + Q&A + continuation utterances
├── public/                         # PWA manifest, SVG icon, and offline service worker (sw.js)
├── scripts/
│   ├── build-deck.py               # Native-text ReportLab PDF deck builder
│   ├── capture-ui.mjs              # Playwright counter screenshot capture
│   ├── eval-parser.mjs             # Demo & multi-provider --llm golden eval runner
│   └── test-*.mjs                  # P0, M3, P3, Finale, Providers, M6, M7, M8 E2E verification suites
├── src/
│   ├── app/
│   │   ├── api/health/route.ts     # Health, active AI provider, and store backend status
│   │   ├── api/parse/route.ts      # Multi-provider NL parser, Q&A intent & Demo fallback
│   │   ├── api/store/route.ts      # Authenticated writes; public reads return unavailable
│   │   ├── api/transcribe/route.ts # Groq Whisper, Gemini Audio, and OpenAI Whisper ASR
│   │   ├── live/page.tsx           # Non-sensitive unavailable page for old Live View URLs
│   │   └── page.tsx                # Two-column product counter shell, Q&A, Rate Card & Day Close
│   ├── components/
│   │   ├── BillModal.tsx           # Print-isolated professional invoice sheet, 1520px PNG, WhatsApp
│   │   ├── EntryCard.tsx           # Structured card with itemized bill, Bill / Print & clarify
│   │   ├── MicControl.tsx          # Adaptive VAD + pause auto-stop mic & Whisper stream controller
│   │   └── TranscriptDisplay.tsx   # Live transcript bubble with idle OK fallback
│   └── lib/
│       ├── ai-provider.ts          # Groq / Gemini / OpenAI key detection & REST runners
│       ├── demo-parser.ts          # Zero-key pan-India parser, Q&A intent & clarify merge
│       ├── inventory.ts            # SKU Stock Pulse, editable unit rates & auto-billing
│       ├── schema.ts               # Zod contracts, glossary & IST SYSTEM_PROMPT builder
│       ├── server-store.ts         # Local JSON / Upstash Redis / Turso REST persistence
│       ├── share.ts                # Kaccha Bill WhatsApp, Khata WhatsApp & Day Close CSV
│       ├── speech-adapter.ts       # WebSpeech & Whisper/Gemini server ASR adapters
│       └── store.ts                # Party Khata net balances, drafts & localStorage backup
├── Dockerfile                      # Multi-stage node:22-alpine standalone image
└── docker-compose.yml              # Zero-key single-command startup
```

---

## Known Limitations

- **Field Validation & Noisy-Device Acoustics Pending:** `eval/audio/` ships 6 synthetic WAV placeholders (`--transcripts` passes `6/6` in CI); Day-30 counter retention, noisy rush-hour bazaar WER on budget ₹6k–₹8k phones, and distributor co-pay willingness remain open field experiments.
- **Public Live View and QR sharing:** disabled. Legacy shop-only links, previously signed links, and new share requests do not return shop data.
- **Serverless persistence without Redis/Turso:** On Vercel without `UPSTASH_REDIS_REST_*` or `TURSO_*` env vars, `/api/store` stores snapshots in ephemeral container `/tmp` (`local-json`); local `docker compose up` persists in the container filesystem.
- **Browser speech support and permissions:** Speech recognition and microphone access vary by browser, language, HTTPS, and permission settings. When browser speech is unavailable or stalls, the app automatically falls over to configured server-side Whisper; if microphone permission is denied, allow it in browser site settings or type in the counter box. External dictation apps (such as Wispr Flow or OS voice typing) focused into the counter box auto-process on utterance bursts/pauses without needing a toggle checkbox, while slow manual typing uses **`OK`** / `Enter`. Hands-free readback is opt-in.

