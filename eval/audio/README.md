# VyaparVani Audio Evaluation Suite (`eval/audio`)

This folder benchmarks end-to-end **ASR (`/api/transcribe`) + Parser (`/api/parse`)** accuracy, Word Error Rate (WER), and latency across Hinglish, Hindi, Kannada, Tamil, Telugu, and Marathi audio clips.

## Current Fixtures
`manifest.json` currently ships with **6 synthetic formant WAV placeholders** (`synthetic: true`) under `clips/01-*.wav` .. `clips/06-*.wav` so CI verifies the entire manifest, file validation, `--transcripts` parser pipeline, and `eval/audio/last-run.json` output without needing an API key or audio driver.

## Adding 20 Real Phone Recordings Before Stage
1. Record ~20 natural 2–5 second kirana utterances on your phone (mixed quiet counter + ambient street/store noise) covering Hinglish, Hindi, Kannada, Tamil, Telugu, and Marathi.
2. Name clips sequentially:
   - `clips/07-hinglish-order.wav` (or `.m4a` / `.webm` / `.mp3` — max 10 MB per file; `.wav` 16kHz mono PCM or `.m4a` recommended)
   - `clips/08-kannada-udhaar.wav`, ...
3. Add matching entries in `eval/audio/manifest.json` with `"synthetic": false`, accurate `"transcript"` ground truth, and `"expected"` target JSON matching `eval/golden.json`.
4. Run full live ASR + Parse eval against your running server:
   ```bash
   GROQ_API_KEY=gsk_... node scripts/eval-audio.mjs http://127.0.0.1:3000
   ```
5. To verify only parsing & manifest structure offline without an API key:
   ```bash
   node scripts/eval-audio.mjs --transcripts http://127.0.0.1:3000
   ```
6. Check generated machine-readable metrics in `eval/audio/last-run.json` and paste your measured WER + accuracy into the main `README.md`.
