import { NextRequest, NextResponse } from "next/server";
import {
  ProviderHttpError,
  providerDisplayName,
  resolveServerProvider,
  transcribeWithProvider,
} from "@/lib/ai-provider";

export const runtime = "nodejs";

const KEY_HEADER = "x-api-key";
const LEGACY_KEY_HEADER = "x-openai-key";
const PROVIDER_HEADER = "x-ai-provider";
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const TRANSCRIBE_TIMEOUT_MS = 20000;
const KIRANA_WHISPER_PROMPT =
  "Indian kirana retail order, khata, and stock in Hinglish, Hindi, Kannada, Tamil, Telugu, Marathi: chawal, akki, arisi, biyyam, tandul, atta, dal, bele, chini, sakkare, tel, enne, drib, kalawa, peti, darjan, udhaar, wasooli, Gupta store, Sharma kirana.";

function inferFilename(audio: Blob): string {
  const named = typeof (audio as File).name === "string" ? (audio as File).name.trim() : "";
  if (named && named !== "blob") return named;
  const mime = (audio.type || "").toLowerCase();
  if (mime.includes("mp4") || mime.includes("m4a")) return "recording.mp4";
  if (mime.includes("wav")) return "recording.wav";
  if (mime.includes("ogg")) return "recording.ogg";
  return "recording.webm";
}

export async function POST(req: NextRequest) {
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json(
      { error: "Invalid multipart form data; 'audio' file required" },
      { status: 400 },
    );
  }

  const audio = formData.get("audio");
  if (!(audio instanceof Blob) || audio.size <= 0 || audio.size > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      { error: "Valid audio file (0 < size <= 10MB) is required" },
      { status: 400 },
    );
  }

  const headerKey = (
    req.headers.get(KEY_HEADER) ||
    req.headers.get(LEGACY_KEY_HEADER) ||
    ""
  ).trim();
  const resolved = resolveServerProvider(headerKey, req.headers.get(PROVIDER_HEADER));
  if (!resolved) {
    return NextResponse.json(
      { error: "Groq, Gemini, or OpenAI API key required for audio transcription" },
      { status: 400 },
    );
  }

  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRANSCRIBE_TIMEOUT_MS);
  const label = providerDisplayName(resolved.provider);

  try {
    const { text } = await transcribeWithProvider({
      resolved,
      audio,
      filename: inferFilename(audio),
      prompt: KIRANA_WHISPER_PROMPT,
      abortSignal: controller.signal,
    });
    const durationMs = Math.max(1, Math.round(performance.now() - started));
    return NextResponse.json(
      { text, provider: resolved.provider, durationMs },
      { headers: { "X-Transcribe-Ms": String(durationMs) } },
    );
  } catch (err: unknown) {
    if (err instanceof ProviderHttpError) {
      if (err.statusCode === 401) {
        return NextResponse.json(
          { error: `${label} API key galat hai` },
          { status: 401 },
        );
      }
      if (err.statusCode === 429) {
        return NextResponse.json(
          { error: `${label} audio rate limit — thodi der baad try karein` },
          { status: 429 },
        );
      }
      return NextResponse.json(
        { error: `${label} transcription failed`, detail: err.responseBody.slice(0, 300) },
        { status: 502 },
      );
    }
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: `${label} transcription request failed`, detail: msg },
      { status: 502 },
    );
  } finally {
    clearTimeout(timer);
  }
}
