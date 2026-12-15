# VyaparVani

**Voice-first 7-language counter ledger, billing, stock, and Khata assistant for India's neighbourhood stores — engineered with a real local fallback stack (NLU + ASR queue + SQLite/IndexedDB + Ask AI), Stitch Warm Ledger UI (Light & Dark Mode), Held Parallel Bills, ISO 18004 UPI QR Billing, and an Atlassian Forge + Rovo Desk.**

![VyaparVani Golden Eval](https://img.shields.io/badge/Local%20NLU%20Eval-96%2F96%20Exact-14532D)
![Audio Eval](https://img.shields.io/badge/Audio%20Pipeline-6%2F6%20Scripts%20%28Synthetic%29-14532D)
![Languages](https://img.shields.io/badge/Languages-7%20Indian%20Scripts-9A3412)
![Browser E2E](https://img.shields.io/badge/Playwright%20Suites-12%2F12%20Green-14532D)
![Zero Key Boot](https://img.shields.io/badge/Zero--Key%20Local%20Mode-Docker%20Ready-1C1917)

---

## Judges — Start Here

- **What it is:** VyaparVani lets a kirana merchant speak naturally in Hinglish, Hindi, Kannada, Tamil, Telugu, Marathi, or Indian English (`"5 kg chawal Gupta store ko bhej do"`, `"Aur 2 kilo chini add kar do"`, `"Sameer bhai ka udhaar 49000 se 20000 kar do"`) and converts speech into **review-first draft cards**, **party-level Khata balances**, **stock deductions with 1-tap Undo**, **Ask AI inventory/ledger answers**, and **UPI QR + 58mm/80mm thermal / 1520px PNG Kaccha Bills** — with **zero mandatory cloud API keys**.
- **One command to run locally (Zero API keys needed):**
  ```bash
  docker compose up --build
  # Or run directly with Node 22+:
  npm ci && npm run build && npm run start
  ```
- **Measured verification numbers:**
  1. **96/96 exact-match** on `eval/golden.json` across 7 languages in zero-key `Local` mode (`src/lib/local-nlu.ts`).
  2. **1 ms p50 / 1 ms p95 server parse latency** (`3 ms p50` client RTT across `N=30` utterances via `scripts/bench-latency.mjs`).
  3. **12/12 Playwright browser suites + 5/5 Forge tests + 6/6 audio pipeline clips** (`eval/audio/manifest.json`) passing cleanly on clean zero-key boots.

![VyaparVani Stitch Warm Ledger live walkthrough](docs/hero.gif)

---

## Why This Matters: Project Story & Problem Solved

Walk into any small kirana store, stationery shop, pan kiosk, or regional FMCG distributor at 7 PM peak hour:
- One customer wants 3 kg rice + 1 L oil while another asks `"bhai mera pichle hafte ka udhaar kitna hua?"` and a regular asks to put a pack on hold while picking up milk.
- Paper bahi-khata is fast while writing, but totals drift, loose slips go missing, stock is never reconciled, and credit reconciliation (`"₹49,000 se ₹20,000 kar do"`) requires mental math mid-rush.
- Traditional POS/ERP apps require slow form navigation, SKU barcodes, English literacy, and mandatory subscriptions before a shopkeeper sees value.

**How VyaparVani solves this:**
1. **Box Mic + Auto-Dictation (`Auto-Voice Ready`):** Tap once and speak — shared-stream RMS Voice Activity Detection (`MicControl.tsx`) stops automatically on silence (`1200ms`), cancels overlapping TTS readback (`barge-in`), and auto-parses speech from Web Speech, MediaRecorder + IndexedDB `voiceQueue` (`local-asr.ts`), or OS dictation — with a compact box `OK` button for typed fallback.
2. **No Black-Box Silent Edits (Review-First Safety Guardrails):** Every spoken command lands as an editable draft card (`EntryCard.tsx`). Incomplete speech triggers oral + visual clarification (`Clarify kijiye`) with **Confirm & Save disabled**; rate-less SKUs surface inline `Rate daalein`; `udhaar` threshold warnings flag high credit (`> ₹5,000`); and accidental stock changes have **1-tap Undo**.
3. **Held Parallel Bills (`0/5` tabs):** Park up to 5 active customer counters (`HeldBillsBar.tsx`, `HeldBillsDock.tsx`) when a customer steps aside, switch tabs in one tap, and resume without losing line items or Khata state.
4. **Local-First Reliability Without Paywalls or Key Barriers:** When no cloud key is present (`GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`) and no local Ollama/Whisper daemon (`OLLAMA_BASE_URL`, `LOCAL_WHISPER_URL`) is attached, VyaparVani runs end-to-end on its built-in **4-layer Local Engine**:
   - **Local NLU (`src/lib/local-nlu.ts`):** Pan-India deterministic grammar + Brahmic script transliteration + char-trigram/phonetic fuzzy SKU & party matcher (`96/96` golden eval).
   - **Local ASR Queue (`src/lib/local-asr.ts`):** Browser Web Speech + IndexedDB `voiceQueue` buffering offline audio blobs (up to 25 clips) + diagnostic readiness matrix, plus optional local Whisper HTTP endpoint (`LOCAL_WHISPER_URL`).
   - **Local DB (`src/lib/local-db.ts` & `src/lib/server-store.ts`):** Browser IndexedDB `vyaparvani-db` (6 stores) backed on the server by `node:sqlite` (`local-sqlite`) or JSON (`local-json`), with seamless opt-in sync to Upstash Redis (`UPSTASH_REDIS_REST_URL`) or Turso (`TURSO_DATABASE_URL`).
   - **Local Ask AI (`src/lib/local-ask-ai.ts`):** Zero-key RAG & counter command dispatcher (`"Chawal kitna baki hai?"`, `"Gupta Store ka balance?"`, `"Stock par jao"`, `"Dark mode on"`, `"Last entry undo"`).
5. **Print-Isolated Thermal & UPI QR Bills (`BillModal.tsx` & `qr-matrix.ts`):** Pure TypeScript ISO/IEC 18004 Byte-mode ECC-L QR generator creates scannable `upi://pay` QRs offline (zero external QR APIs or CSP breaks), paired with `58mm` / `80mm` thermal print layouts (`@media print` isolated) and `1520 px` crisp PNG bill downloads with Business Name, optional uploaded logo, and honest `"Estimate / Kachcha Bill — Not a GST Tax Invoice"` disclosure.
6. **Atlassian Forge + Rovo Desk (`forge-app/`):** Full Jira (`jira:globalPage`, `jira:projectPage`, `jira:issuePanel`) + Rovo Agent + 5 Rovo MCP tools bringing the same 7-language Stitch Warm Ledger UI and ADF work-item ledger sync inside Jira workspaces for distributor ops teams.

---

## Tech Stack & Architecture

| Layer | Built With | Purpose |
|---|---|---|
| **Frontend UI** | Next.js 15 App Router, React 19, TypeScript, Tailwind CSS | Stitch Warm Ledger (`#FFFDF7` light / `#111412` dark via `vv.theme`), desktop `w-72` sidebar, mobile 2-row dock, `>= 44px` touch targets |
| **Parsing & Validation** | Zod v4 (`src/lib/schema.ts`), `local-nlu.ts`, `ai-provider.ts`, `route.ts` | 2400 ms `VOICE_BUDGET_MS` model race against `local-nlu` fallback; supports Groq (`openai/gpt-oss-20b` + `whisper-large-v3-turbo`), Gemini (`gemini-2.5-flash`), OpenAI (`gpt-4o-mini` + `whisper-1`), or local Ollama (`qwen2.5:3b`) |
| **Audio & Voice** | `MicControl.tsx`, `speech-adapter.ts`, `local-asr.ts`, `sound-chimes.ts`, `languages.ts` | 7 languages (`hi-IN`, Devanagari `hi-IN`, `kn-IN`, `ta-IN`, `te-IN`, `mr-IN`, `en-IN`), shared-stream RMS VAD (`1200ms`), WAV start/stop/error chimes, TTS barge-in & `Suniye` replay |
| **Persistence** | IndexedDB (`vyaparvani-db`), `node:sqlite`, Upstash Redis, Turso LibSQL | Zero-config `local-sqlite` / IndexedDB offline-first store with revision conflict checks (`StaleSnapshotWriteError`) & per-shop HMAC write tokens (`shop-identity.ts`) |
| **Billing & Sharing** | `qr-matrix.ts`, `BillModal.tsx`, `share.ts`, `mtd.ts` | Pure-TS ISO 18004 `upi://pay` QR, `58mm`/`80mm` thermal & A4 print CSS, `1520 px` PNG bill card, prefilled WhatsApp Parchi link, CSV export |
| **Enterprise / Distributor** | `forge-app/` (TypeScript, React + Vite Custom UI, Forge KVS, Rovo Agent & MCP) | Jira Global/Project/Issue panel counter + automated Jira issue ledger logging |

### Endpoints

- `GET /api/health` — Returns `{ ok, status: "healthy", mode: "local" | "model", provider, localLlmEnabled, whisperFallbackEnabled, storeBackend }`.
- `POST /api/parse` — Races optional server LLM (`VOICE_BUDGET_MS = 2400` default) against `local-nlu`; returns structured entry/query JSON plus `X-Parse-Ms` and `X-Parse-Provider` headers.
- `POST /api/transcribe` — Transcribes `<= 10 MB` audio via Groq/OpenAI Whisper or `LOCAL_WHISPER_URL` with 7-language domain prompts (`X-Transcribe-Ms`).
- `POST /api/ask` — Instant deterministic UI commands + shop-grounded RAG Q&A via `local-ask-ai.ts` (optionally enriched by configured LLM within `2400 ms`).
- `PUT /api/store` — Optimistically locked shop snapshot persistence using signed shop write tokens (`GET /api/store` and `POST /api/store/share` return `410` — public `/live` exposure is disabled for shop privacy).

---

## Targeted Clients

1. **Kirana & General Provision Stores (~12M+ outlets across India):** Counter owners juggling bags of rice/sugar, verbal credit tabs, and impatient queues who need hands-free bilingual billing and Khata tracking without hiring a computer operator.
2. **Pan, Tea & Street Micro-Vendors:** Zero-capex mobile/browser users on ₹6k–₹8k Android devices needing fast voice cash tallying, UPI QR display right on the counter screen, and offline IndexedDB reliability.
3. **Small-Scale FMCG Distributors & Wholesalers:** Route salesmen and warehouse counters managing bulk party credit (`₹20k–₹50k` accounts), WhatsApp dispatches, held multi-party orders, and optional Jira/Rovo issue tracking (`forge-app/`).
4. **Stationery, Hardware & Neighborhood Medical Counters:** High-SKU mixed Hindi/English/regional-script item catalogs benefiting from phonetic fuzzy SKU matching and 1-tap rate-card updates.

---

## Go-To-Market (GTM) Strategy

1. **Distributor-Led Wedge (Bottom-Up B2B2C):** Partner with regional FMCG sub-distributors and kirana wholesaler associations who already reconcile daily `udhaar` and credit bills with 50–300 retailers per cluster. One distributor onboarding replaces fragmented WhatsApp voice notes with structured Khata + Parchi links.
2. **Zero-Friction Counter Trial:** No login wall, no forced OTP, no mandatory GST registration, and no AI key setup (`/?demo=1` or immediate `Apni Dukaan` boot). Shopkeepers save their first printed/UPI bill within 30 seconds.
3. **Trust Through Customer-Facing Receipts:** Every shared WhatsApp slip and PNG `Kaccha Bill` displays `"Estimate / Kachcha Bill — Not a GST Tax Invoice"` cleanly with scannable shop UPI QR — driving organic pull as neighboring retailers ask how the bill was generated by voice.
4. **6–12 Month Realistic Adoption Path:**
   - **Months 1–3 (Local Pilots):** 50–100 neighborhood kirana & stationery counters across 2 markets via direct merchant onboarding + field WER calibration.
   - **Months 4–6 (Cluster Effect):** 500–1,500 active shops via 5–10 FMCG distributor partners using consolidated Khata + Jira/Rovo order desks.
   - **Months 7–12 (Regional Scale):** 5,000+ weekly active counters once Kannada, Tamil, Telugu, and Marathi real-world noise profiles reach >95% noisy-counter task completion.

---

## Pricing & Unit Economics (CPS)

| Tier | Price | What's Included | Estimated Infra Cost / Shop / Month |
|---|---|---|---|
| **Local Forever** | **₹0 / forever** | Full offline IndexedDB + `node:sqlite`, 7-language Local NLU (`96/96`), browser Web Speech + `local-asr` queue, Held Bills (`5`), ISO 18004 UPI QR, 58/80mm thermal print & PNG export | **₹0** (zero cloud tokens; runs 100% on merchant device or free self-hosted Docker) |
| **VyaparVani Cloud Sync** | **₹99 / month** | Everything in Local + cloud Upstash/Turso backup across devices, server Groq `openai/gpt-oss-20b` NLU + `whisper-large-v3-turbo` noisy-counter ASR, cloud Ask AI insights | **~₹45 – ₹123 / mo** at ~40–100 voice utterances/day using Groq free/standard token & Whisper audio pricing + free-tier Upstash/Turso |
| **Distributor & Jira Desk** | **₹299 / month** | Everything in Cloud + Atlassian Jira (`globalPage` / `projectPage` / `issuePanel`), Rovo Agent + MCP multi-agent order workflows, bulk party Khata controls | Low incremental Jira Forge KVS + shared API budget |
| **Wholesaler Multi-Counter** | **₹499+ / month** | Dedicated multi-counter rate cards, custom brand logo receipts, priority regional dialect packs, dedicated Redis/SQLite tenant isolation | Custom margin > 65% |

*Unit-cost discipline:* Deterministic `local-nlu.ts` handles structured bills and local `answerLocalAskAi` handles instant UI actions in `~1 ms` without consuming cloud tokens; optional cloud inference only runs when natural unstructured phrasing needs LLM disambiguation within the `2400 ms` budget.

---

## Local Setup & Verification Guide

### 1. Docker (Fastest, Zero Env Vars)
```bash
docker compose up --build
# Open http://localhost:3000
```

### 2. Local Node 22+
```bash
npm ci
cp .env.example .env.local   # Optional: leave all vars commented for Local Mode
npm run typecheck
npm run build
cp -r .next/static .next/standalone/.next/static
cp -r public .next/standalone/public
node .next/standalone/server.js
```

### 3. Run the Complete Verification Suite
Against a running zero-key standalone server (`http://127.0.0.1:3000`):
```bash
npm run eval -- http://127.0.0.1:3000                  # 96/96 exact-match Local NLU
node scripts/preflight.mjs http://127.0.0.1:3000       # 7/7 smoke checks
node scripts/test-p0.mjs http://127.0.0.1:3000         # 19/19 P0 checks
node scripts/test-providers.mjs http://127.0.0.1:3000  # 6/6 provider matrix checks
npm run test:browser -- http://127.0.0.1:3000          # 12/12 Playwright E2E suites
node scripts/bench-latency.mjs http://127.0.0.1:3000   # Latency p50/p95/p99
node scripts/eval-audio.mjs --transcripts http://127.0.0.1:3000  # 6/6 audio manifest eval
```

### 4. Latency & Audio Eval Snapshot (Measured Locally)
```text
Server X-Parse (N=30, Local Mode): min 1ms | p50 1ms | p95 1ms | p99 1ms | max 1ms
Client RTT     (N=30, Local Mode): min 2ms | p50 3ms | p95 5ms | max 60ms
Audio Eval     (--transcripts, 6 synthetic clips): 6/6 parse accuracy (100%), p50 4ms, p95 59ms
```
> Real bazaar phone-recording ASR WER (`GROQ_API_KEY=... node scripts/eval-audio.mjs http://127.0.0.1:3000`) awaits live crowd/counter clip collection — see [`eval/audio/README.md`](eval/audio/README.md) and slide deck [`decks/vyaparvani-idea.deck.json`](decks/vyaparvani-idea.deck.json).

### 5. Atlassian Forge (`forge-app/`)
See [`forge-app/README.md`](forge-app/README.md) for running `npm --prefix forge-app test` (`5/5`), Vite Custom UI build, `test-forge-ui.mjs`, and `forge deploy`.

---

## Known Limitations & Honest Operational Notes

- **Browser Web Speech availability:** Desktop Chrome/Edge and Android Chrome support Web Speech best; some Linux/Brave/Firefox configurations disable Chromium speech services. VyaparVani automatically falls back to MediaRecorder + IndexedDB `voiceQueue` (`local-asr.ts`), `LOCAL_WHISPER_URL` / server Whisper when configured, and seamless `#typed` / OS dictation + box `OK` submission.
- **Public `/live` routes disabled (`410`):** `GET /api/store` and `POST /api/store/share` intentionally return HTTP `410` to protect counter snapshots from unauthenticated public enumeration; store writes via `PUT /api/store` require per-shop signed write tokens (`shop-identity.ts`).
- **Regional dialect acoustic data:** Synthetic clips verify the 6-language pipeline end-to-end (`6/6`), but noisy rush-hour bazaar acoustic WER across regional accents requires ongoing field clip collection.

---

## License

MIT © [BangerSoul](LICENSE)
