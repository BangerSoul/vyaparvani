import { NextRequest, NextResponse } from "next/server";
import {
  ProviderHttpError,
  resolveLocalWhisperConfig,
  resolveServerProvider,
  sanitizeSecretText,
  transcribeWithLocalWhisper,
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
      "5 kg chawal Gupta Store ko bhej do, chawal ka stock 200 kg kar do, Samir Bhai ka udhaar 49000 se 20000 kar do, Ashok account minus 7000, atta, dal, chini, tel, namak, surf, packet, peti, darjan, udhaar, wasooli, khata.",
  },
  hindi: {
    prompt:
      "५ किलो चावल गुप्ता स्टोर को भेज दो, चावल का स्टॉक 200 kg कर दो, समीर भाई का उधार 49000 से 20000 कर दो, अकाउंट में से 7000 माइनस कर दो, आटा, दाल, चीनी, तेल, नमक, सर्फ, उधार, वसूली, खाता।",
    whisperLang: "hi",
  },
  kannada: {
    prompt:
      "ಅಕ್ಕಿ, ಬೇಳೆ, ಸಕ್ಕರೆ, ಎಣ್ಣೆ, ಉಪ್ಪು, ಹಾಲು, ತುಪ್ಪ, ಕಿಲೋ, ಪ್ಯಾಕೆಟ್, ಖಾತೆ, ಅಕೌಂಟ್, ಸಾಲ, ಉಧಾರ್, ಬಾಕಿ, ವಸೂಲಿ, ಪ್ಲಸ್, ಮೈನಸ್, ಸ್ಟಾಕ್ 200 ಕಿಲೋ, ಅಣ್ಣ, ಅಂಗಡಿ, Gupta Store, Sharma Kirana, ಕಳುಹಿಸಿ, ಕೊಡಿ.",
    whisperLang: "kn",
  },
  tamil: {
    prompt:
      "அரிசி, சர்க்கரை, பருப்பு, எண்ணெய், உப்பு, பால், கிலோ, பாக்கெட், கடன், பாக்கி, வசூல், கணக்கு, ஸ்டாக், Sharma Store, Verma Store, அனுப்புங்க.",
    whisperLang: "ta",
  },
  telugu: {
    prompt:
      "బియ్యం, పంచదార, పప్పు, నూనె, ఉప్పు, పాలు, కిలో, ప్యాకెట్, ఖాతా, అకౌంట్, ఖాతాలో ప్లస్ చేయి, అప్పు, బాకీ, వసూలి, తీసేయి, తగ్గించు, స్టాక్, అన్న, గారు, Gupta Store, Reddy Kirana, Khizar anna khata lo 10000 plus cheyi, పంపండి.",
    whisperLang: "te",
  },
  marathi: {
    prompt:
      "तांदूळ, साखर, डाळ, तेल, किलो, खाते, उधार, वसूली, स्टॉक, Sharma Store, Patel Mart, पाठवा, द्या.",
    whisperLang: "mr",
  },
  english: {
    prompt:
      "2 kg rice and 1 litre oil to Patel Mart, set rice stock to 200 kg, sugar, flour, soap, khata credit, minus 7000, payment received.",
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
  const localWhisper = !resolved ? resolveLocalWhisperConfig() : null;
  if (!resolved && !localWhisper) {
    return NextResponse.json(
      { error: "Server voice transcription is not configured" },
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

  try {
    const { text } = resolved
      ? await transcribeWithProvider({
          resolved,
          audio,
          filename: inferFilename(audio),
          prompt,
          language: whisperLang,
          abortSignal: controller.signal,
        })
      : await transcribeWithLocalWhisper({
          config: localWhisper!,
          audio,
          filename: inferFilename(audio),
          prompt,
          language: whisperLang,
          abortSignal: controller.signal,
        });
    const providerLabel = resolved ? resolved.provider : "local-whisper";
    const durationMs = Math.max(1, Math.round(performance.now() - started));
    return NextResponse.json(
      { text, durationMs, provider: providerLabel },
      {
        headers: {
          "X-Transcribe-Ms": String(durationMs),
          "X-Transcribe-Provider": providerLabel,
        },
      },
    );
  } catch (err: unknown) {
    if (err instanceof ProviderHttpError) {
      if (err.statusCode === 401) {
        return NextResponse.json(
          { error: "Voice transcription authentication failed" },
          { status: 401 },
        );
      }
      if (err.statusCode === 429) {
        return NextResponse.json(
          { error: "Voice transcription busy hai — thodi der baad try karein" },
          { status: 429 },
        );
      }
      return NextResponse.json(
        {
          error: "Voice transcription failed",
          detail: sanitizeSecretText(err.responseBody).slice(0, 300),
        },
        { status: 502 },
      );
    }
    const msg = sanitizeSecretText(err instanceof Error ? err.message : String(err));
    return NextResponse.json(
      { error: "Voice transcription request failed", detail: msg },
      { status: 502 },
    );
  } finally {
    clearTimeout(timer);
  }
}
