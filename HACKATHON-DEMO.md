# VyaparVani - Hackathon Final Demonstration

## One-line story

VyaparVani is a voice-first kirana counter that turns a shopkeeper's natural Hinglish or regional-language sentence into a reviewed draft, confirmed sale, Khata entry, stock update, bill, and live read-only view.

**Live app:** https://vyaparvani-iota.vercel.app
**Verified release:** `3bc5101b35817d9346a6d6bf098f23af07bb12ad`
**Repository:** https://github.com/BangerSoul/vyaparvani

## The problem

Neighborhood kirana shops manage fast counter conversations, credit, inventory, and bills at the same time. Most digital tools require a shopkeeper to stop, navigate forms, and enter fields one by one. A simpler interface is not enough; the system must understand the shopkeeper's language and let them review uncertain details before saving.

## The solution

VyaparVani combines:

- Voice or typed entry in Hinglish and supported regional languages
- Server-side Groq parsing and Whisper speech fallback
- A deterministic offline parser when the network or AI budget is unavailable
- Editable draft cards instead of direct, irreversible data entry
- Sales, Khata, stock, cash, and credit views
- Kaccha Bill and WhatsApp sharing
- A signed, read-only, expiring Live View QR
- Senior-friendly text, spacing, touch targets, keyboard navigation, and mobile layouts

## What we built

| Area | Working capability |
|---|---|
| Counter entry | Speech, text, language selection, clarifying drafts, confirm/edit/delete |
| Daily Hisaab | Billed sales, Udhaar, Wasooli, and total outstanding |
| Customers | Party credit, payments received, balances, and WhatsApp sharing |
| Stock & Galla | SKU quantities, rate card, low-stock alerts, restock, and CSV export |
| Billing | SKU estimate, entered cash or Khata amount, Kaccha Bill, and WhatsApp |
| Live View | Read-only signed QR links that expire after seven days |
| Sync | Local browser copy, cloud confirmation, retry, timeout, and stale-write protection |
| Accessibility | Large controls, roving keyboard tabs, mobile fit, and reduced-motion support |

## Real UI walkthrough

The live capture below shows the counter experience through the main daily workflow:

![VyaparVani live counter walkthrough](docs/hero.gif)

### 1. Start from the counter

The first screen keeps the microphone, text entry, language control, and primary counter sections visible. The primary sections are:

- **Aaj ka Hisaab**
- **Customers (Khata)**
- **Stock & Galla**

Secondary controls such as readback and advanced provider status are moved out of the way in Settings and voice options.

### 2. Speak or type a shop sentence

Example:

```text
5 kilo chawal Gupta store ko udhaar pe bhej do
```

VyaparVani turns this into a draft with party, quantity, product, transaction type, and an estimated or entered amount. Ambiguous drafts are highlighted for clarification instead of being silently saved.

### 3. Review before confirming

The shopkeeper can:

- Confirm the draft
- Edit a party or item
- Clarify missing quantity or party information
- Choose cash or Khata behavior
- Delete an unwanted entry

This keeps voice input fast without making voice transcription authoritative.

### 4. View the daily picture

**Aaj ka Hisaab** shows the daily billed value, credit given, payments received, and outstanding balance. A low-stock strip can lead directly to reorder or stock management.

### 5. Share a Kaccha Bill

The bill clearly distinguishes:

- A SKU/rate-card estimate
- An amount entered by the shopkeeper
- A non-tax Kaccha Bill rather than a formal tax invoice

The WhatsApp action opens a prewritten share message for the party.

### 6. Share a read-only Live View

**Share Live View** opens the QR preview and explains what is visible before the link is created. New links are signed, read-only, and expire after seven days. Existing public legacy links remain public and do not expire.

> For a judge demonstration, use a fictional shop and fictional party names. The  Live View link should be treated as sensitive because it exposes party names and transaction details.

## Tools and technology

| Tool | Use |
|---|---|
| Next.js 15 | App, server routes, and production build |
| React 19 | Counter workspace and live UI |
| TypeScript | Shared application types and validation |
| Tailwind CSS | Simple, consistent visual system |
| Groq | Server-managed natural-language parsing and Whisper ASR |
| Zod | Response and input schema validation |
| Upstash Redis | Free-tier shop snapshot persistence |
| Vercel Edge | CDN caching and read coalescing for Live View |
| Vercel | Production and Preview deployments |
| Playwright | Desktop, mobile, keyboard, voice, sync, and Live View E2E tests |
| GitHub Actions | Build and automated verification |
| PWA APIs | Offline manifest, icons, service worker, and app-like behavior |

## How we built it

The product was built in stages:

1. Start with a deterministic parser for common Hindi, Hinglish, regional-language, and shop-counter patterns.
2. Add structured drafts so uncertain transcription is visible and editable.
3. Build Khata, stock, SKU rates, estimates, bills, and WhatsApp sharing around the same entry model.
4. Add server-side Groq and Whisper with no browser API-key requirement.
5. Add cloud sync and signed Live View links.
6. Simplify the interface for older shopkeepers with larger controls and a three-section navigation model.
7. Find production failures through live browser and deployment testing, including IST hydration and signed-link configuration.
8. Validate with local, preview, and production checks before the event.

The exact delivery timeline is tracked through git history and the pull-request/CI record. For a judge answer, describe the work as an iterative build with parser hardening, product flows, accessibility, live deployment, and production verification in successive phases.

## Verification at final release

The verified final commit is `3bc5101b35817d9346a6d6bf098f23af07bb12ad`.

- Parser golden eval: 96/96 exact matches
- Standalone preflight: 7/7
- P0 checks: 16/16
- Provider checks: 6/6
- Audio transcript eval: 6/6
- Browser suites: all 11 passed
- Desktop/mobile touch and font audit: 22/22
- `npm run typecheck`: passed
- `npm run build`: passed
- `npm audit`: 0 reported vulnerabilities
- GitHub Actions: master and feature branch runs passed
- Live Groq parsing and Whisper: passed
- Live Upstash sync and Edge caching: passed
- Hydration and browser console smoke: zero reported errors

These results apply to the documented verification environment. Real field accuracy should still be measured with the shopkeeper's actual microphone, noise level, language, and vocabulary.

## Target users

- Small grocery and provision shops
- Kirana and general stores
- Party/Khata-led shops
- Counter staff with limited typing experience
- Hindi, Hinglish, Kannada, Tamil, Telugu, Marathi, and English-speaking shopkeepers
- Shop owners who need a quick daily picture, low-stock alert, or Live View monitor

## Judging-safe demo script

Use the live app and a fictional shop. Do not enter real customer, payment, or order data.

### 20-second opening

> VyaparVani replaces form-heavy counter entry with a natural shop conversation. A shopkeeper can speak or type an order, review it, confirm the bill or Khata, update stock, and share a read-only live counter.

### 60-second walkthrough

1. Open the live app.
2. Say or type: `5 kilo chawal Gupta Store ko udhaar pe bhej do`
3. Show the draft, clarify the amount or party if needed, and confirm.
4. Open **Aaj ka Hisaab** and point out billed, Udhaar, Wasooli, and outstanding values.
5. Open **Customers (Khata)** and show the party balance.
6. Open **Stock & Galla** and show stock deduction and low-stock behavior.
7. Open **Kaccha Bill** and WhatsApp sharing, explaining that it is not a tax invoice.
8. Open **Share Live View** and show the privacy preview and expiring QR.

### Questions to prepare for

- **Does it work offline?** Basic deterministic parsing and local browser storage work without a cloud AI key.
- **Why not only a POS form?** Voice reduces counter interruption and is more natural for existing shop vocabulary.
- **Is it recording payments?** Khata entries, sales entries, and payments are separate, with confirm/edit review.
- **Is Live View private?** New links are signed, read-only, and expire after seven days. Legacy public links remain public for compatibility.
- **Is the bill a tax invoice?** No. A Kaccha Bill is a lightweight estimate or entered amount, not a tax invoice.
- **What is the cost structure?** The demo uses Vercel, Groq, and Upstash free-tier configurations. Scale should be monitored against provider and database quotas.

## Run locally

```bash
npm ci
npm run dev
```

Open http://localhost:3000.

For a full production-style environment, configure the server-managed Groq, Upstash, and Live View signing values outside the browser. Never paste credentials into chat, documentation, or screenshots.

## Production link

https://vyaparvani-iota.vercel.app
