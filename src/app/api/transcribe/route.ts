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
const WHISPER_PROMPTS: Record<string, { prompt: string; whisperLang?: string }> = {
  hinglish: {
    prompt:
      "5 kg chawal Gupta Store ko bhej do, atta, dal, chini, tel, namak, surf, packet, peti, darjan, udhaar, wasooli, bhejo.",
  },
  hindi: {
    prompt:
      "५ किलो चावल गुप्ता स्टोर को भेज दो, आटा, दाल, चीनी, तेल, नमक, सर्फ, उधार, वसूली।",
    whisperLang: "hi",
  },
  kannada: {
    prompt:
      "akki, sakkare, bele, enne, uppu, haalu, tuppa, kg, packet, Gupta Store, Sharma Kirana, kalisi, kodi.",
    whisperLang: "kn",
  },
  tamil: {
    prompt:
      "arisi, sakkarai, paruppu, ennai, uppu, paal, kg, packet, Sharma Store, Verma Store, anuppunga.",
    whisperLang: "ta",
  },
  telugu: {
    prompt:
      "biyyam, panchadara, pappu, noone, uppu, paalu, kg, Gupta Store, Reddy Kirana, pampandi.",
    whisperLang: "te",
  },
  marathi: {
    prompt:
      "tandul, sakhar, dal, tel, kg, Sharma Store, Patel Mart, pathva, dya.",
    whisperLang: "mr",
  },
  english: {
    prompt:
      "2 kg rice and 1 litre oil to Patel Mart, sugar, flour, soap, credit, payment received.",
    whisperLang: "en",
  },
};

const DEFAULT_WHISPER_PROMPT = WHISPER_PROMPTS.hinglish.prompt;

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

  const rawLang = String(formData.get("language") ?? "").trim().toLowerCase();
  const langConfig = WHISPER_PROMPTS[rawLang];
  const prompt = langConfig?.prompt ?? DEFAULT_WHISPER_PROMPT;
  const whisperLang = langConfig?.whisperLang;

  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRANSCRIBE_TIMEOUT_MS);
  const label = providerDisplayName(resolved.provider);

  try {
    const { text } = await transcribeWithProvider({
      resolved,
      audio,
      filename: inferFilename(audio),
      prompt,
      language: whisperLang,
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
