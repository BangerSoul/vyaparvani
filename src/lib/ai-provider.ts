import { createOpenAI } from "@ai-sdk/openai";
import { generateObject } from "ai";
import {
  coerceParsedResponse,
  parsedResponseSchema,
  type ParsedEntry,
} from "@/lib/schema";

export type AiProvider = "groq" | "gemini" | "openai";

export type ResolvedProvider = {
  provider: AiProvider;
  apiKey: string;
  source: "env" | "session";
  model: string;
  transcribeModel: string;
};

/** Redacts API keys or bearer tokens from upstream error text before logging or returning. */
export function sanitizeSecretText(raw: string): string {
  if (!raw) return "";
  let out = raw
    .replace(/\b(gsk_|AIza|sk-)[A-Za-z0-9_-]{3,}/g, "[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]");
  for (const envKey of [
    process.env.GROQ_API_KEY,
    process.env.GEMINI_API_KEY,
    process.env.OPENAI_API_KEY,
  ]) {
    const trimmed = envKey?.trim();
    if (trimmed && trimmed.length >= 4 && out.includes(trimmed)) {
      out = out.split(trimmed).join("[REDACTED]");
    }
  }
  return out;
}

export class ProviderHttpError extends Error {
  statusCode: number;
  responseBody: string;

  constructor(statusCode: number, message: string, responseBody = "") {
    super(sanitizeSecretText(message));
    this.name = "ProviderHttpError";
    this.statusCode = statusCode;
    this.responseBody = sanitizeSecretText(responseBody);
  }
}

export function detectProviderFromKey(rawKey: string): AiProvider | null {
  const key = rawKey.trim();
  if (!key) return null;
  if (/^gsk_[A-Za-z0-9_-]{3,}$/.test(key)) return "groq";
  if (/^AIza[A-Za-z0-9_-]{8,}$/.test(key)) return "gemini";
  if (/^sk-[A-Za-z0-9_-]{3,}$/.test(key)) return "openai";
  return null;
}

export function isValidApiKeyFormat(rawKey: string): boolean {
  return detectProviderFromKey(rawKey) !== null;
}

export function providerDisplayName(provider: AiProvider | "demo"): string {
  switch (provider) {
    case "groq":
      return "Groq";
    case "gemini":
      return "Gemini";
    case "openai":
      return "OpenAI";
    default:
      return "Local Mode";
  }
}

const GROQ_FALLBACK_MODELS = [
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-120b",
  "llama-3.3-70b-versatile",
] as const;

function defaultsFor(provider: AiProvider): { model: string; transcribeModel: string } {
  if (provider === "groq") {
    return {
      model: process.env.GROQ_MODEL?.trim() || GROQ_FALLBACK_MODELS[0],
      transcribeModel: process.env.GROQ_TRANSCRIBE_MODEL?.trim() || "whisper-large-v3-turbo",
    };
  }
  if (provider === "gemini") {
    return {
      model: process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash",
      transcribeModel: process.env.GEMINI_TRANSCRIBE_MODEL?.trim() || "gemini-2.5-flash",
    };
  }
  return {
    model: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
    transcribeModel: process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || "whisper-1",
  };
}

export function resolveEnvProvider(preferred?: string | null): ResolvedProvider | null {
  const groqKey = process.env.GROQ_API_KEY?.trim() || "";
  const geminiKey = process.env.GEMINI_API_KEY?.trim() || "";
  const openaiKey = process.env.OPENAI_API_KEY?.trim() || "";

  const candidates: Array<{ provider: AiProvider; apiKey: string }> = [];
  if (groqKey) candidates.push({ provider: "groq", apiKey: groqKey });
  if (geminiKey) candidates.push({ provider: "gemini", apiKey: geminiKey });
  if (openaiKey) candidates.push({ provider: "openai", apiKey: openaiKey });
  if (candidates.length === 0) return null;

  const pref = (preferred || process.env.AI_PROVIDER || "").trim().toLowerCase();
  const match = candidates.find((c) => c.provider === pref) ?? candidates[0];
  return {
    provider: match.provider,
    apiKey: match.apiKey,
    source: "env",
    ...defaultsFor(match.provider),
  };
}

export function resolveServerProvider(
  headerKey?: string | null,
  preferred?: string | null,
): ResolvedProvider | null {
  const envResolved = resolveEnvProvider(preferred);
  if (envResolved) return envResolved;

  const key = (headerKey || "").trim();
  if (!key) return null;
  const detected = detectProviderFromKey(key);
  const provider: AiProvider =
    detected ??
    (preferred === "groq" || preferred === "gemini" || preferred === "openai"
      ? preferred
      : "openai");

  return {
    provider,
    apiKey: key,
    source: "session",
    ...defaultsFor(provider),
  };
}

const JSON_RESPONSE_CONTRACT = `
Return ONLY a valid JSON object (no markdown fences, no commentary) matching:
{
  "entries": [
    {
      "intent": "entry" | "query",
      "queryKind": "party_balance" | "stock_level" | "daily_summary" | "general" | null,
      "language": "hinglish" | "hindi" | "kannada" | "tamil" | "telugu" | "marathi" | "english",
      "billToKhata": boolean,
      "type": "order" | "ledger",
      "ledgerAction": "credit_given" | "payment_received" | null,
      "items": [{ "product": string, "quantity": number, "unit": string }],
      "party": string,
      "dueDate": "YYYY-MM-DD" | "",
      "amount": number | null,
      "confidence": number (0..1),
      "missing": string[],
      "clarification": string
    }
  ]
}
`.trim();

function extractJsonObject(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned);
}

export type ParseModelResult = {
  entries: ParsedEntry[];
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
  };
};

export async function parseWithProvider(opts: {
  resolved: ResolvedProvider;
  system: string;
  prompt: string;
  abortSignal: AbortSignal;
}): Promise<ParseModelResult> {
  const { resolved, system, prompt, abortSignal } = opts;

  if (resolved.provider === "openai") {
    const openai = createOpenAI({ apiKey: resolved.apiKey });
    const res = await generateObject({
      model: openai(resolved.model),
      schema: parsedResponseSchema,
      system,
      prompt,
      maxRetries: 0,
      abortSignal,
    });
    return {
      entries: coerceParsedResponse({ entries: res.object.entries }).entries,
      usage: {
        promptTokens: res.usage.inputTokens,
        completionTokens: res.usage.outputTokens,
      },
    };
  }

  if (resolved.provider === "groq") {
    const pinnedModel = Boolean(process.env.GROQ_MODEL?.trim());
    const candidateModels = pinnedModel
      ? [resolved.model]
      : [resolved.model, ...GROQ_FALLBACK_MODELS.filter((m) => m !== resolved.model)];

    let lastErr: ProviderHttpError | null = null;
    for (let idx = 0; idx < candidateModels.length; idx++) {
      const modelId = candidateModels[idx];
      const upstream = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resolved.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: modelId,
          temperature: 0.1,
          response_format: { type: "json_object" },
          ...(modelId.startsWith("openai/gpt-oss-") ? { reasoning_effort: "low" } : {}),
          messages: [
            { role: "system", content: `${system}\n\n${JSON_RESPONSE_CONTRACT}` },
            { role: "user", content: prompt },
          ],
        }),
        signal: abortSignal,
      });

      const rawText = await upstream.text();
      if (!upstream.ok) {
        const err = new ProviderHttpError(
          upstream.status,
          `Groq API error (${upstream.status})`,
          rawText,
        );
        if ((upstream.status === 404 || upstream.status === 429) && idx < candidateModels.length - 1) {
          lastErr = err;
          continue;
        }
        throw err;
      }

      const body = JSON.parse(rawText) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const content = body?.choices?.[0]?.message?.content ?? "";
      const parsed = coerceParsedResponse(extractJsonObject(content));
      return {
        entries: parsed.entries,
        usage: {
          promptTokens: body.usage?.prompt_tokens,
          completionTokens: body.usage?.completion_tokens,
        },
      };
    }

    throw lastErr ?? new ProviderHttpError(404, "Groq API error (404)", "No available Groq model");
  }

  // Gemini REST JSON mode (zero extra dependencies, works in Docker standalone & Vercel)
  const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(resolved.model)}:generateContent`;
  const upstream = await fetch(geminiUrl, {
    method: "POST",
    headers: {
      "x-goog-api-key": resolved.apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: `${system}\n\n${JSON_RESPONSE_CONTRACT}` }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: prompt }],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json",
      },
    }),
    signal: abortSignal,
  });

  const rawText = await upstream.text();
  if (!upstream.ok) {
    const mappedStatus =
      (upstream.status === 400 || upstream.status === 403) &&
      /API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(rawText)
        ? 401
        : upstream.status;
    throw new ProviderHttpError(
      mappedStatus,
      `Gemini API error (${upstream.status})`,
      rawText,
    );
  }

  const body = JSON.parse(rawText) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const content =
    body?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join("") ?? "";
  const parsed = coerceParsedResponse(extractJsonObject(content));
  return {
    entries: parsed.entries,
    usage: {
      promptTokens: body.usageMetadata?.promptTokenCount,
      completionTokens: body.usageMetadata?.candidatesTokenCount,
    },
  };
}

export async function transcribeWithProvider(opts: {
  resolved: ResolvedProvider;
  audio: Blob;
  filename: string;
  prompt: string;
  language?: string;
  abortSignal: AbortSignal;
}): Promise<{ text: string }> {
  const { resolved, audio, filename, prompt, language, abortSignal } = opts;

  if (resolved.provider === "gemini") {
    const buf = Buffer.from(await audio.arrayBuffer());
    const mimeType = (audio.type || "audio/webm").split(";")[0] || "audio/webm";
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(resolved.transcribeModel)}:generateContent`;
    const upstream = await fetch(geminiUrl, {
      method: "POST",
      headers: {
        "x-goog-api-key": resolved.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `Transcribe this Indian kirana shopkeeper audio accurately. Keep product names, numbers, units, rupee amounts, and store names exact. Context hints: ${prompt}. Return ONLY the spoken transcript text with no quotes or explanation.`,
              },
              {
                inlineData: {
                  mimeType,
                  data: buf.toString("base64"),
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
        },
      }),
      signal: abortSignal,
    });

    const rawText = await upstream.text();
    if (!upstream.ok) {
      const mappedStatus =
        (upstream.status === 400 || upstream.status === 403) &&
        /API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(rawText)
          ? 401
          : upstream.status;
      throw new ProviderHttpError(
        mappedStatus,
        `Gemini transcription failed (${upstream.status})`,
        rawText,
      );
    }

    const data = JSON.parse(rawText) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (
      data?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? ""
    ).trim();
    return { text };
  }

  const endpoint =
    resolved.provider === "groq"
      ? "https://api.groq.com/openai/v1/audio/transcriptions"
      : "https://api.openai.com/v1/audio/transcriptions";

  const outbound = new FormData();
  outbound.append("file", audio, filename);
  outbound.append("model", resolved.transcribeModel);
  outbound.append("prompt", prompt);
  if (language) {
    outbound.append("language", language);
  }

  const upstream = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resolved.apiKey}`,
    },
    body: outbound,
    signal: abortSignal,
  });

  if (!upstream.ok) {
    const detail = sanitizeSecretText(await upstream.text().catch(() => ""));
    throw new ProviderHttpError(
      upstream.status,
      `Speech transcription failed (${upstream.status})`,
      detail,
    );
  }

  const data = (await upstream.json()) as { text?: unknown };
  const text = typeof data?.text === "string" ? data.text.trim() : "";
  return { text };
}
