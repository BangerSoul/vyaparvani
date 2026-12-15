# VyaparVani — Quick Counter Walkthrough & Judge Gist Guide

**Live Production URL:** https://vyaparvani-iota.vercel.app\
**Repository:** https://github.com/BangerSoul/vyaparvani

---

## What Makes VyaparVani Different

Most billing demos are either brittle ChatGPT wrappers or slow form-heavy ERPs. VyaparVani pairs a **deterministic Pan-India 7-language NLU engine + local IndexedDB/SQLite fallback stack** with an **elder-friendly Stitch Warm Ledger UI** (`>= 44 px` touch targets, Light & Dark themes, Held Parallel Bills, and offline ISO 18004 UPI QR billing).

![VyaparVani Desktop Counter](decks/assets/ui-screenshot.png)

---

## 60-Second Self-Guided Check

1. **Zero-Config Local Boot (or Live URL):**
   ```bash
   git clone https://github.com/BangerSoul/vyaparvani.git
   cd vyaparvani
   docker compose up --build
   ```
   Verify health at `/api/health` (`"mode":"local"` without keys, `"mode":"model","provider":"groq"` when `GROQ_API_KEY` is configured).

2. **Test the 7-Language Voice Counter (`Hisaab` tab):**
   - Switch the header language chip (`Hinglish`, `हिन्दी`, `ಕನ್ನಡ`, `தமிழ்`, `తెలుగు`, `मराठी`, `English`).
   - Tap the Box Mic or speak/dictate `"5 kg chawal Gupta store ko bhej do"`.
   - Confirm the draft -> **Aaj Billed** updates immediately and **Stock** decrements (`1-tap Undo` stays ready).
   - Tap **`+ Hold`** to park a parallel counter bill (`0/5` tabs), handle another customer, then resume the held tab.

3. **Test Guardrails & Ledger Reconciliation:**
   - Try `"chawal bhej do"` -> triggers **Clarify kijiye** with **Confirm & Save disabled** so partial speech cannot corrupt records.
   - Try `"Sameer bhai ka udhaar 49000 se 20000 kar do"` -> creates an automatic `₹29,000` Wasooli adjustment draft.

4. **Test Ask AI, Dark Mode & UPI QR Thermal Bill:**
   - Open **`Ask AI`** -> ask `"Chawal kitna baki hai?"` or command `"Stock par jao"`.
   - Toggle **🌙 Dark Mode** -> check readability across `Hisaab`, `Khaata` (sorted MTD cards + customer drilldown), `Stock`, and `Setup`.
   - Set Merchant UPI ID under **Setup** (`example@okaxis`), then open **Bill / Print** on a confirmed card -> inspect the offline ISO 18004 `upi://pay` QR, `58mm`/`80mm`/`A4` print layout, and `1520 px` PNG download.

---

## Verification Commands

```bash
npm run typecheck
npm run build
npm run eval -- http://127.0.0.1:3000                 # 96/96 exact-match
node scripts/preflight.mjs http://127.0.0.1:3000      # 7/7 pass
node scripts/test-p0.mjs http://127.0.0.1:3000        # 19/19 pass
node scripts/test-providers.mjs http://127.0.0.1:3000 # 6/6 pass
npm run test:browser -- http://127.0.0.1:3000         # 12/12 Playwright suites
node scripts/eval-audio.mjs --transcripts http://127.0.0.1:3000  # 6/6 audio clips
npm --prefix forge-app test && npm --prefix forge-app run build  # 5/5 Forge checks
```
