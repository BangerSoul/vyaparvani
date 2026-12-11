# VyaparVani - Hackathon Demonstration, Repository, and Q&A Guide

## 1. Before the stage

- Open [the live app](https://vyaparvani-iota.vercel.app) on Wi-Fi and mobile data.
- Open the repository and final commit.
- Use a fictional shop name and fictional parties.
- Disable notifications and browser extensions.
- Zoom to 125% or use the largest comfortable mobile/desktop layout.
- Keep one backup tab at the app homepage.
- Verify `/api/health` if the team has access.
- Do not show API keys, environment variables, Redis values, signed URL tokens, or browser session data.
- If the network is uncertain, use the typed workflow instead of microphone-only entry.
- Keep the Kaccha Bill wording visible: it is not a tax invoice.

## 2. 30-second repository story

> VyaparVani is a voice-first kirana counter OS. We started with a pan-India parser, then added Khata, stock, billing, WhatsApp, live QR sharing, and a senior-friendly interface. Groq and Whisper run server-side, while a deterministic parser provides a fallback. Upstash stores shop snapshots and Vercel caches read-only Live View traffic. We validated the final build locally and on isolated Vercel Preview and Production.

## 3. 90-second live walkthrough

### A. Introduce the shopkeeper problem

Say:

> Counter staff must hear a customer, calculate the items, update Khata, and avoid losing stock. Forms interrupt that workflow.

### B. Enter naturally

Use:

```text
5 kilo chawal Gupta Store ko udhaar pe bhej do
```

Point out:

- Product
- Quantity
- Party
- Credit/Khata intent
- The editable draft

### C. Clarify or edit

Use an incomplete sentence if a judge asks for uncertainty handling:

```text
Chawal bhej do
```

Demonstrate the Clarify flow. Explain that the app does not silently save uncertain voice input.

### D. Confirm

Confirm the entry and show:

- Daily billed sales
- Credit/Udhaar
- Outstanding balance
- Stock deduction

### E. Customer and stock views

Open Customers (Khata) and Stock & Galla. Explain that one confirmed entry updates both views and that confirmed stock changes are not duplicated.

### F. Bill and share

Open Kaccha Bill or WhatsApp sharing. State clearly:

> This is an estimate or entered amount and is not a tax invoice.

### G. Live View

Open Share Live View and show the privacy preview. Scan or open the link only with an fictional shop. Explain that new links are signed, read-only, and expire after seven days.

## 4. 2-minute judge sequence

1. 20 seconds: state the problem.
2. 20 seconds: show the clean counter interface.
3. 30 seconds: speak/type and review a draft.
4. 20 seconds: confirm and show daily totals.
5. 20 seconds: show Khata and stock.
6. 20 seconds: show Kaccha Bill and Live View.
7. 10 seconds: state the final architecture and free-tier choice.

## 5. Recommended demo data

Use fictional values:

- Shop: `Neha Kirana Demo`
- Party: `Asha Kirana`
- Party: `Rohan Mart`
- Product: `Chawal`
- Quantity: `5 kg`
- Estimated amount: use the displayed rate card value
- Transaction: Udhaar

Do not use real addresses, phone numbers, payment details, or personal information.

## 6. Judge Q&A

### What does it solve?

It reduces typing and form navigation for fast counter operations while still showing the user a reviewable draft.

### Which languages does it support?

Hinglish and supported Hindi, Kannada, Tamil, Telugu, Marathi, and English speech/text flows.

### How does voice entry work?

The app first uses browser or server voice capture. Server-side Groq Whisper can transcribe audio, and the server-side Groq model parses natural language into the Zod-validated entry contract. A deterministic offline parser provides fallback.

### Does it require the shopkeeper to enter an API key?

No. Groq and Whisper run through server-managed environment configuration. The interface does not ask for a personal API key.

### What happens offline or during a provider failure?

The app falls back to the local parser and keeps a local browser copy. Cloud sync status is shown clearly and can be retried when cloud storage is unavailable.

### Is Live View writeable?

No. New Live View links are read-only and capability-based. They expose party and transaction details only to the link viewer.

### Do Live View links expire?

New signed links expire after seven days. Existing legacy `/live?shop=...` links remain public and do not expire for compatibility.

### What is Upstash used for?

Upstash stores shop snapshots for cross-instance and Live View sync. Preview and Production use environment-isolated key prefixes in the same free-tier database.

### Why Edge caching?

Multiple Live View phones can poll the same snapshot. Vercel Edge caching coalesces repeated reads and reduces upstream Redis requests.

### Is this a tax invoice?

No. It generates a Kaccha Bill, estimate, or entered amount. It is not presented as a formal GST/tax invoice.

### Is the app ready for every shop immediately?

It is ready for hackathon demonstration and the verified flows. Real deployment readiness still depends on actual field noise, provider quotas, production credentials, data migration, and the shop's recovery/backup process.

## 7. Repository walkthrough

- `src/app/page.tsx` - main counter workspace
- `src/components/EntryCard.tsx` - review, edit, confirm, and share entry
- `src/components/BillModal.tsx` - Kaccha Bill
- `src/components/QrSyncModal.tsx` - Live View preview and QR
- `src/components/LiveCounterClient.tsx` - read-only live monitor
- `src/lib/ai-provider.ts` - server-side Groq/provider adapter
- `src/lib/demo-parser.ts` - offline fallback parser
- `src/lib/server-store.ts` - local/Upstash/Turso persistence
- `src/lib/share.ts` - WhatsApp and CSV output
- `scripts/test-*.mjs` - E2E verification
- `.github/workflows/ci.yml` - build and test automation

## 8. Important links

- Live app: https://vyaparvani-iota.vercel.app
- Repository: https://github.com/BangerSoul/vyaparvani
- Verification commit: https://github.com/BangerSoul/vyaparvani/commit/3bc5101b35817d9346a6d6bf098f23af07bb12ad
- Real UI walkthrough: https://github.com/BangerSoul/vyaparvani/blob/master/docs/hero.gif
