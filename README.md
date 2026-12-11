<div align="center">

# VyaparVani

### **Bolo, samajh gaya, likh diya.**

*A voice-first kirana counter OS for India — speak naturally in Hinglish, Hindi, Kannada, Tamil, Telugu, Marathi, or English to capture billed orders, Khata balances, stock, Kaccha Bills, and live QR counter sync with minimal typing.*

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

**VyaparVani** turns natural shopkeeper speech — *"3 packet surf Gupta store ko bhej do aur unka 200 udhaar tha"* or *"ಗುಪ್ತಾ ಸ್ಟೋರ್ ಗೆ 3 ಕಿಲೋ ಸಕ್ಕರೆ ಕೊಡಿ"* — into itemized bills, signed **Khata** balances, deducted local inventory, printable/WhatsApp **Kaccha Bills**, and a real-time **QR-linked `/live` monitor** in seconds.

| Counter Problem | VyaparVani Workflow |
|---|---|
| Regional & mixed Hinglish speech | Parses **Hinglish, Devanagari, Kannada, Tamil, Telugu & Marathi** (`"ondu kg akki"`, `"udhaar pe"`, `"500/- wasooli"`) |
| Paper bill & udhaar calculation | Editable **SKU Rate Card** computes itemized bills & supports **1-tap Bill-to-Khata** or spoken `"udhaar pe bhej do"` |
| "How much does Gupta Store owe?" | **Voice Q&A** answers balance, stock level & daily sale summaries on screen and aloud (`hi-IN` TTS) without making a draft |
| Phone / multi-device counter monitoring | Built-in **ISO QR modal** opens `/live?shop=...` with adaptive polling (`2.5s` active, `5s`–`10s` quiet backoff), `ETag`/`304`, and `1.5s` server read coalescing |
| Zero API key / poor shop Wi-Fi | Starts cleanly with **zero-key Offline Local Parser**, **Wispr Flow Dictation Mode**, and **PWA offline cache** |

---

## Core Capabilities

- **Server AI + Offline Local Backup:** Uses **Groq** (`GROQ_API_KEY` → `openai/gpt-oss-20b` with `qwen/qwen3.8-27b` fallback + `whisper-large-v3-turbo`) as the default server-managed cloud provider (with optional Gemini or OpenAI server fallback), requiring zero user API keys in the browser. Automatically degrades to the deterministic pan-India rule parser (`96/96` exact match) offline or on slow responses.
- **Pan-India Languages & Voice Q&A:** Supports Hinglish, Hindi Devanagari, Kannada (`ಅಕ್ಕಿ`/`akki`), Tamil (`அரிசி`/`arisi`), Telugu (`బియ్యం`/`biyyam`), and Marathi (`साखर`/`sakhar`). Asking *"Gupta store ka kitna baki hai?"*, *"Chawal kitna bacha hai?"*, or *"Aaj ki total sale aur hisaab batao"* renders an instant answer card + voice readback.
- **SKU Rate Card, Auto-Billing & Kaccha Bill:** Default prices per SKU with inline live rate editing (`₹/unit`), custom **`+ Add SKU`** creation, auto-computed order bills, **`Add ₹... to Khata`**, printable & WhatsApp **Kaccha Bill** modal, and **Day Close Register** with CSV export.
- **Khata & Stock Pulse:** Signed party ledger (`Credit` vs `Wasooli`), 1-tap settlement, real-time stock deductions on confirmation, low-stock pills + WhatsApp distributor reorder, and `No-edit accuracy` live KPI tracking.
- **QR Live Sync (`/live`) & Offline PWA:** Shop-scoped `/api/store` (`local-json` by default; optional Upstash Redis or Turso HTTP drivers for cloud deployments), pure-TS ISO 18004 SVG QR generator (`src/lib/qr.ts`), mobile auto-refreshing `/live?shop=...`, and PWA service worker (`public/sw.js`).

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

# Optional cloud store for /live sync across separate serverless instances (e.g. Vercel):
# UPSTASH_REDIS_REST_URL=...
# UPSTASH_REDIS_REST_TOKEN=...
# LIVE_VIEW_SIGNING_SECRET=... # 32+ bytes; generate with: openssl rand -base64 32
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
| `GET \| PUT /api/store` | Shop-scoped counter state persistence (`local-json`, `upstash`, or `turso`) for `/live` sync |
| `GROQ_API_KEY` / `GEMINI_API_KEY` / `OPENAI_API_KEY` | Optional server-side AI keys (`GROQ_API_KEY` prioritized first; never exposed to browser UI) |
| `LIVE_VIEW_SIGNING_SECRET` | Private 32+ byte HMAC secret for issuing 7-day read-only `/live` share links |

---

## Architecture & Resilience

```
Mic / Wispr Flow Dictation Mode / Regional Typed Input
   │
   ├─► Web Speech API ──► blocked/Safari/Firefox ──► Groq Whisper / Gemini Audio / OpenAI Whisper ASR
   │
   ▼
POST /api/parse (Zod contract + pan-India trade glossary + IST dates + Voice Q&A intent)
   ├── No key ──────────► Deterministic pan-India local parser (96/96, ₹0, ~1ms server)
   ├── Key present ─────► Groq / Gemini / OpenAI (15s AbortController + 2x 429 exponential backoff)
   └── Ambiguous draft ─► Inline "Clarify kijiye" patches the same draft in place
   │
   ▼
Counter Workspace + Auto-Sync
   ├── Auto-Billing & Kaccha Bill (SKU rate card, Bill-to-Khata, Print / WhatsApp Parchi)
   ├── Signed Khata + Stock Pulse + Day Close CSV + Distributor CSV
   └── Debounced PUT /api/store ──► ISO SVG QR ──► Live View /live?shop=... (adaptive poll + ETag)
```

---

## Golden Eval & CI Verification

Every push triggers [`.github/workflows/ci.yml`](.github/workflows/ci.yml), building both the Next.js standalone runtime and Docker image and executing automated test suites plus PDF deck validation:

```bash
# First check to verify a running server (health, parse, Kannada, Q&A, /api/store, /live & PWA):
node scripts/preflight.mjs http://127.0.0.1:3000

# 96-case Golden Parser Eval (Hinglish, Hindi, Kannada, Tamil, Telugu, Marathi, English, Q&A & Continuations)
npm run eval -- http://127.0.0.1:3000

# Core E2E Test Suites
node scripts/test-p0.mjs http://127.0.0.1:3000          # Parser edge/clarify API checks
node scripts/test-m3.mjs http://127.0.0.1:3000          # ASR, Khata, Stock & WhatsApp UI flows
node scripts/test-p3.mjs http://127.0.0.1:3000          # BYOK, Mic VAD, mute & No-edit KPI checks
node scripts/test-finale-e2e.mjs http://127.0.0.1:3000  # 4-beat end-to-end counter loop
node scripts/test-providers.mjs http://127.0.0.1:3000   # Multi-provider & budget fallback checks
node scripts/test-m6.mjs http://127.0.0.1:3000          # Pan-India, lang switcher & Voice Q&A UI checks
node scripts/test-m7.mjs http://127.0.0.1:3000          # Rate card, Kaccha Bill, continuation & Day Close checks
node scripts/test-m8.mjs http://127.0.0.1:3000          # /api/store sync, write-token guard, QR & /live checks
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
2. **Voice Q&A:** Ask *"Gupta store ka kitna baki hai?"* or *"Chawal kitna bacha hai?"* → instant on-screen answer card + `hi-IN` spoken response without creating a draft.
3. **Kaccha Bill & Clarify:** Tap **Kaccha Bill** to inspect/print or WhatsApp the itemized parchi; or trigger **Clarify kijiye** on `"chawal bhej do"` to patch an incomplete draft in place.
4. **Day Close & QR Live Counter View:** Tap **Share Live View** and scan the expiring QR on any phone to watch orders, bills, and Khata update on `/live?shop=...` with bandwidth-saving `ETag`/`304` adaptive sync, then download the **Day Close CSV**.

---

## Operator Production Checklist

Before live audience demos on Vercel, an authorized maintainer should verify:

1. **Rotate Upstash Redis Credentials:** Rotate any previously exposed `UPSTASH_REDIS_REST_TOKEN` in the Upstash Console, update `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in Vercel **Production**, and keep **Preview** isolated (either a separate free Upstash Redis DB or no Redis env vars so Preview runs in `local-json`).
2. **Set `LIVE_VIEW_SIGNING_SECRET` on Production:** Generate a random 32+ byte secret (`openssl rand -base64 32`) and save it as `LIVE_VIEW_SIGNING_SECRET` in Vercel **Production** so `POST /api/store/share` issues signed 7-day read-only links instead of returning `503`.
3. **Optional Server AI Keys (`GROQ_API_KEY`):** Set `GROQ_API_KEY` in Vercel **Production** (and optionally **Preview**) so natural-language parsing and Whisper voice fallback run server-side without exposing keys or provider prompts in the public UI. Keep zero-key local parsing active as the automatic fallback.
4. **Verify Post-Redeploy Health:** Confirm `GET https://<your-deploy>/api/health` reports `"storeBackend":"upstash"`, and verify `POST https://<your-deploy>/api/store/share` does not return `503` (returns `400` without `shopId` when configured).
5. **Restore GitHub Actions Runner Dispatch (if runs report `action_required` / `failure` with `jobs: []`):** Check **GitHub Repository Settings → Actions → General** and **Account Billing / Actions spending limits** so workflow runs allocate Ubuntu runners cleanly.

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
│   │   ├── api/store/route.ts      # Shop-scoped state persistence for /live sync
│   │   ├── api/transcribe/route.ts # Groq Whisper, Gemini Audio, and OpenAI Whisper ASR
│   │   ├── live/page.tsx           # Adaptive-polling (ETag/304) mobile live counter view
│   │   └── page.tsx                # Two-column product counter shell, Q&A, Rate Card & Day Close
│   ├── components/
│   │   ├── BillModal.tsx           # Printable & WhatsApp Kaccha Bill modal
│   │   ├── EntryCard.tsx           # Structured card with itemized bill, Khata action & clarify
│   │   ├── MicControl.tsx          # Speech & Wispr Flow mic controller
│   │   └── QrSyncModal.tsx         # Offline ISO 18004 QR modal for /live?shop=...
│   └── lib/
│       ├── ai-provider.ts          # Groq / Gemini / OpenAI key detection & REST runners
│       ├── demo-parser.ts          # Zero-key pan-India parser, Q&A intent & clarify merge
│       ├── inventory.ts            # SKU Stock Pulse, editable unit rates & auto-billing
│       ├── qr.ts                   # Pure-TS ISO 18004 QR SVG generator (zero dependencies)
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

- **Real phone audio WER pending field recording:** `eval/audio/` currently includes 6 synthetic WAV placeholders (`--transcripts` passes `6/6` in CI); replace/append real counter recordings to measure live Whisper WER.
- **Live View access:** new QR links are signed, read-only capabilities that expire after 7 days; `LIVE_VIEW_SIGNING_SECRET` must be set to a private random value of at least 32 bytes. The preview warns that party names, commands, item details, and amounts are visible. Existing `/live?shop=...` links remain public for compatibility and should be replaced with a newly generated link.
- **Serverless persistence without Redis/Turso:** On Vercel without `UPSTASH_REDIS_REST_*` or `TURSO_*` env vars, `/api/store` stores snapshots in ephemeral container `/tmp` (`local-json`); local `docker compose up` persists in the container filesystem.
- **Browser Web Speech availability:** Chrome on desktop supports `hi-IN` best; for regional languages (`kn-IN`, `ta-IN`, `te-IN`, `mr-IN`) or Safari/Firefox, VyaparVani surfaces an inline Hinglish fallback hint and routes seamlessly via typed input, Wispr Flow Dictation Mode, or Groq/Gemini/OpenAI Whisper ASR.

