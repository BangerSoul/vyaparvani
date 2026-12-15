# Local voice testing

## Browser microphone access

The built-in microphone (`MicControl.tsx`) is the primary voice path: it captures live Web Speech transcripts across 7 languages (with adaptive RMS VAD pause auto-stop and TTS barge-in) and creates a reviewable draft card before mutating Khata or stock.

Browser speech recognition or microphone capture requires browser support and permission on `http://localhost` or HTTPS. When Web Speech is unavailable or blocked (`network`, `not-allowed`, or Safari/Firefox), `MicControl` fails over to server Whisper (`/api/transcribe` via Groq Whisper or optional `LOCAL_WHISPER_URL`), or queues captured audio locally into IndexedDB (`vyaparvani-db` → `voiceQueue` via `src/lib/local-asr.ts`) for retry when back online. Typed counter entry and OS dictation into `#typed` remain available at all times (`OK` button or `Enter` for manual typing; utterance bursts/pauses auto-submit cleanly). Hands-free readback and `Voice & counter diagnostics` live inside `Setup` (`Guide` / `VoiceCheatSheetModal` showcases spoken formats).

## Automated Verification Suites

The Playwright suites use the package-pinned Chromium binary (`npm run test:browser:install`):

- `scripts/test-p3.mjs`: Direct Web Speech transcript-to-draft flow, blocked microphone recovery, muted readback (`vv.muted`), `OK` fallback, and `No-edit accuracy` checks.
- `scripts/test-provider-modes.mjs`: Cloud provider selection, zero-BYOK UI checks, timeout degradation to `local` / `local-nlu`, and recovery.
- `scripts/test-whisper-language.mjs`: Mocked microphone recorder forwarding the selected regional language hint to `/api/transcribe`.
- `scripts/test-local-upgrades.mjs`: Stitch Light/Dark mode persistence (`vv.theme`), 5-tab `HeldBillsBar`, offline `local-nlu` (`context.setOffline(true)`), IndexedDB (`vyaparvani-db`), `>= ₹1,000` / unpriced guardrails + inline `Rate daalein` + `Switch to Cash`, ISO 18004 `upi://pay` QR + light-forced `58mm` thermal print + `1520px` PNG, `Guide`, Customer Detail drilldown, Stock `-1`/Undo, `AskAiSheet` dynamic MTD label & actions, and `390×844` mobile layout.
- `node scripts/test-forge-ui.mjs`: Atlassian Forge Custom UI mobile + desktop, Issue Panel, Ask AI, Khaata, empty Add SKU, and zero-BYOK verification.

For live server smoke tests, configure keys only in the server environment — never place keys in client bundles, fixtures, or screenshots.
