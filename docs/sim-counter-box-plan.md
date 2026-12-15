# VyaparVani SIM Counter Box — Brief Plan

## Goal

Build a dedicated Android counter device with a microphone, speaker, optional touchscreen, and SIM/LTE. Store entries locally so billing, Khata, stock, and review/undo keep working without coverage; sync changes when the connection returns. The first version covers VyaparVani's counter workflows and UPI QR billing. Payment acceptance and settlement integration are a separate product decision.

## What the repo already provides

- Seven-language deterministic parser and review-first entry flow in `src/lib/local-nlu.ts` and the counter UI.
- Offline browser database in `src/lib/local-db.ts` for entries, inventory, held bills, and voice clips.
- Next.js APIs and server storage/sync paths, including revision checks.
- Optional Ollama support in `src/lib/ai-provider.ts`; this runs beside the app server, not on an Android device.

The voice queue saves audio for later retry; offline speech recognition still needs to be added and tested.

## Delivery steps

1. **Pilot on existing hardware.** Use an affordable Android 4G terminal/tablet with mic and speaker before designing custom hardware. Test in real counter noise and choose a minimum memory/storage profile from results.
2. **Make the counter offline-first.** Package the client UI for Android. Keep the local parser and draft confirmation flow; move durable device storage behind a local database layer. Save each change locally and queue it for sync.
3. **Add offline voice.** Integrate Android-compatible speech recognition for the seven supported languages. Keep typing available and retain captured clips when speech recognition is unavailable.
4. **Use SIM for sync.** Send queued changes to the existing backend with retry, duplicate protection, and conflict handling. The device must not wait for cellular service to save an entry.
5. **Trial an on-device model.** Benchmark a quantized Qwen3 0.6B build through an Android runtime such as [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/docs/android.md) or [LiteRT-LM](https://developers.google.com/edge/litert-lm/android). Keep it optional and use it to help with ambiguous phrasing; validate its output with the existing schema and review flow. Retain the rules parser as the low-resource path.
6. **Run a small field pilot.** Measure per-language parsing/ASR accuracy, response time, memory, battery/heat, and successful sync after outages before locking the hardware spec.

## First release gate

In airplane mode, a shopkeeper can create and review entries, update stock and Khata, and recover saved work after restarting the device. After reconnecting, queued changes sync without loss or duplication. Voice and model support must meet agreed accuracy and performance targets on the actual pilot device.
