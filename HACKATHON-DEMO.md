# VyaparVani — Live Hackathon Demo Runbook

**Target duration:** 90 seconds to 3 minutes on stage\
**Primary App:** Stitch Warm Ledger (`light` / `dark`), zero-key Local Mode (`96/96` golden eval) or Groq Model Mode (`openai/gpt-oss-20b` + `whisper-large-v3-turbo`), Atlassian Forge Desk (`forge-app/`)

---

## 0. Morning-of-Stage Preflight (Run Before Walking On Stage)

```bash
# Terminal 1: Clean Local Mode or Vercel/cloud server check
node scripts/preflight.mjs https://vyaparvani-iota.vercel.app
# Or local zero-key standalone:
node scripts/preflight.mjs http://127.0.0.1:3000

# Verify health endpoint
curl -fsS https://vyaparvani-iota.vercel.app/api/health
```
Expected `/api/health`:
- Production Vercel (Groq + Upstash): `{"ok":true,"status":"healthy","mode":"model","provider":"groq","storeBackend":"upstash"}`
- Local zero-key laptop backup: `{"ok":true,"status":"healthy","mode":"local","provider":"local-nlu","storeBackend":"local-sqlite"}`

**Stage Hygiene Tip:** Open `/?demo=1` in an incognito/clean browser window before going live, or open **Setup -> Business Details**, enter a crisp Business Name (`Gupta Kirana Store`) and Merchant UPI ID (`guptakirana@okaxis`), and click **Reset Demo Data** if you want pristine sample records (`Gupta Store`, `Bhalla Mart`, seeded stock & Khata).

---

## 1. Visual Overview (Freshly Captured Stitch Warm Ledger Flow)

![VyaparVani Stitch Warm Ledger Desktop Counter](decks/assets/ui-screenshot.png)

*Full interactive walkthrough — Setup (Business Name + UPI ID), Held Parallel Bills (`+ Hold`), Ask AI RAG drawer, ISO 18004 UPI QR BillModal, Dark Mode toggle, Khaata party drilldown, and Stock management:*

![VyaparVani Interactive Flow](docs/hero.gif)

---

## 2. 4-Beat On-Stage Script (Zero Fumbling)

### Beat 1 — Natural Hinglish Counter Entry + Oral/Visual Safety (0:00–0:25)
1. Tap the dark-green **Box Mic** (or type into the counter bar / use voice dictation) and speak:
   > `"5 kg chawal Gupta store ko bhej do"`
2. **What happens automatically:** Shared-stream RMS VAD stops after `1200ms` silence and auto-parses into an editable **Order Draft** (`Gupta Store`, `5 kg chawal`, computed rupee bill from rate card, `⚡ 1ms` local / `<2.4s` AI latency pill). No second tap needed.
3. Click **Confirm & Save** -> stock decreases, passbook updates, and TTS speaks the confirmation in the active language.

### Beat 2 — Conversational Multi-Turn Continuation + Held Parallel Bills (0:25–0:50)
1. While a customer steps aside mid-order, tap **`+ Hold`** (`Held Parallel Bills (0/5)`) to park their counter session in its own tab (`HeldBillsBar`).
2. Serve a second customer or click back to the held bill pill and speak a continuation:
   > `"Aur 2 kilo chini add kar do"`
   The draft updates **the same active card** rather than spawning an orphan card.
3. Try a messy/incomplete phrase like `"chawal bhej do"` -> **Clarify kijiye** card locks **Confirm & Save** so no wrong amount enters the ledger.

### Beat 3 — Regional Language Switch + Khata Reconciliation + Dark Mode (0:50–1:15)
1. Click the header language pill (`Hinglish`) and switch to **ಕನ್ನಡ · Kannada**, **தமிழ் · Tamil**, **తెలుగు · Telugu**, or **मराठी · Marathi** — speak or tap a sample utterance (`ಗುಪ್ತಾ ಸ್ಟೋರ್ ಗೆ 3 ಕಿಲೋ ಸಕ್ಕರೆ ಕೊಡಿ`).
2. Reconcile a party ledger cleanly in one sentence:
   > `"Sameer bhai ka udhaar 49000 se 20000 kar do"` -> auto-creates a net `₹29,000` Wasooli adjustment draft so balance hits `₹20,000`.
3. Open **Khaata** tab to show sorted customer MTD & Till Date totals, tap a customer row for full drilldown, and toggle the **🌙 Dark Mode** button in the top bar.

### Beat 4 — Ask AI + ISO 18004 UPI QR & Thermal Bill (1:15–1:40)
1. Click **`Ask AI`** -> ask `"Chawal kitna baki hai?"` or `"Stock par jao"` -> instant grounded inventory answer or direct navigation action.
2. On a confirmed card, click **Bill / Print**:
   - Shows Business Name, **Estimate / Kachcha Bill — Not a GST Tax Invoice** notice, itemized table, and a scannable **ISO 18004 `upi://pay` QR code** rendered offline.
   - Switch **58mm Thermal / 80mm Thermal / A4**, click **Print Bill** (light-forced even in dark mode), **Download PNG** (`1520 px`), or **WhatsApp**.

### Optional Finale Close — Atlassian Forge Desk (`forge-app/`)
- Mention that the exact same 7-language Stitch Warm Ledger engine runs inside **Jira** (`jira:globalPage`, `jira:projectPage`, `jira:issuePanel`) + **Rovo Agent** + **5 Rovo MCP tools** (`cd forge-app && npm test` -> `5/5`).

---

## 3. Emergency Backup Plan (Venue Wi-Fi Drops)

If venue Wi-Fi stalls or drops mid-demo:
- Stay calm — **Local Mode requires zero internet for core flows**:
  - `local-nlu.ts` parses all 7 languages locally (`96/96` golden eval).
  - IndexedDB `vyaparvani-db` keeps entries, stock, held bills, and offline queued voice notes (`local-asr.ts`).
  - `qr-matrix.ts` renders real UPI QRs cleanly in pure TypeScript with zero network calls.
- Switch locally to `http://127.0.0.1:3000` (standalone server running before walk-on) and continue without missing a beat.
