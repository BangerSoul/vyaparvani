import { createOpenAI } from "@ai-sdk/openai";
import { generateObject } from "ai";
import {
  coerceParsedResponse,
  parsedResponseSchema,
  type ParsedEntry,
} from "@/lib/schema";

export type CloudAiProvider = "groq" | "gemini" | "openai";
export type AiProvider = CloudAiProvider | "ollama";

export type ResolvedProvider = {
  provider: AiProvider;
  apiKey: string;
  source: "env" | "session";
  model: string;
  transcribeModel: string;
  baseUrl?: string;
};

export type LocalWhisperConfig = {
  baseUrl: string;
  model: string;
  apiKey?: string;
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

export function providerDisplayName(
  provider: AiProvider | "local-nlu" | "local-whisper" | "local-ask-ai" | "local" | "demo",
): string {
  switch (provider) {
    case "groq":
      return "Groq";
    case "gemini":
      return "Gemini";
    case "openai":
      return "OpenAI";
    case "ollama":
      return "Ollama (Local)";
    case "local-whisper":
      return "Local Whisper";
    case "local-nlu":
    case "local-ask-ai":
    case "local":
    case "demo":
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

export function resolveLocalLlmProvider(): ResolvedProvider | null {
  const rawUrl = (process.env.LOCAL_LLM_URL || process.env.OLLAMA_BASE_URL || "").trim();
  if (!rawUrl) return null;
  const baseUrl = rawUrl.replace(/\/+$/, "");
  const model = (
    process.env.LOCAL_LLM_MODEL ||
    process.env.OLLAMA_MODEL ||
    "qwen2.5:3b"
  ).trim();
  return {
    provider: "ollama",
    apiKey: process.env.LOCAL_LLM_API_KEY?.trim() || "ollama",
    source: "env",
    model,
    transcribeModel: "",
    baseUrl,
  };
}

export function resolveLocalWhisperConfig(): LocalWhisperConfig | null {
  const rawUrl = (process.env.LOCAL_WHISPER_URL || "").trim();
  if (!rawUrl) return null;
  return {
    baseUrl: rawUrl.replace(/\/+$/, ""),
    model: (process.env.LOCAL_WHISPER_MODEL || "whisper-1").trim(),
    ...(process.env.LOCAL_WHISPER_API_KEY?.trim()
      ? { apiKey: process.env.LOCAL_WHISPER_API_KEY.trim() }
      : {}),
  };
}

export function resolveEnvProvider(preferred?: string | null): ResolvedProvider | null {
  const groqKey = process.env.GROQ_API_KEY?.trim() || "";
  const geminiKey = process.env.GEMINI_API_KEY?.trim() || "";
  const openaiKey = process.env.OPENAI_API_KEY?.trim() || "";

  const candidates: Array<{ provider: CloudAiProvider; apiKey: string }> = [];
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
  const provider: CloudAiProvider =
    detected && detected !== "ollama"
      ? detected
      : preferred === "groq" || preferred === "gemini" || preferred === "openai"
        ? preferred
        : "openai";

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

function buildOpenAiChatCompletionsUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  if (clean.endsWith("/v1")) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

function buildLocalWhisperUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, "");
  if (clean.endsWith("/audio/transcriptions")) return clean;
  if (clean.endsWith("/v1")) return `${clean}/audio/transcriptions`;
  return `${clean}/v1/audio/transcriptions`;
}

export async function parseWithProvider(opts: {
  resolved: ResolvedProvider;
  system: string;
  prompt: string;
  abortSignal: AbortSignal;
}): Promise<ParseModelResult> {
  const { resolved, system, prompt, abortSignal } = opts;

  if (resolved.provider === "ollama") {
    const endpoint = buildOpenAiChatCompletionsUrl(
      resolved.baseUrl || "http://127.0.0.1:11434",
    );
    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(resolved.apiKey && resolved.apiKey !== "ollama"
          ? { Authorization: `Bearer ${resolved.apiKey}` }
          : {}),
      },
      body: JSON.stringify({
        model: resolved.model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: `${system}\n\n${JSON_RESPONSE_CONTRACT}` },
          { role: "user", content: prompt },
        ],
      }),
      signal: abortSignal,
    });
    const rawText = await upstream.text();
    if (!upstream.ok) {
      throw new ProviderHttpError(
        upstream.status,
        `Local LLM error (${upstream.status})`,
        rawText,
      );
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

export async function transcribeWithLocalWhisper(opts: {
  config: LocalWhisperConfig;
  audio: Blob;
  filename: string;
  prompt: string;
  language?: string;
  abortSignal: AbortSignal;
}): Promise<{ text: string }> {
  const { config, audio, filename, prompt, language, abortSignal } = opts;
  const endpoint = buildLocalWhisperUrl(config.baseUrl);
  const outbound = new FormData();
  outbound.append("file", audio, filename);
  outbound.append("model", config.model);
  outbound.append("prompt", prompt);
  if (language) {
    outbound.append("language", language);
  }

  const upstream = await fetch(endpoint, {
    method: "POST",
    headers: config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : undefined,
    body: outbound,
    signal: abortSignal,
  });

  if (!upstream.ok) {
    const detail = sanitizeSecretText(await upstream.text().catch(() => ""));
    throw new ProviderHttpError(
      upstream.status,
      `Local Whisper transcription failed (${upstream.status})`,
      detail,
    );
  }

  const data = (await upstream.json()) as { text?: unknown };
  const text = typeof data?.text === "string" ? data.text.trim() : "";
  return { text };
}

export async function synthesizeAskWithProvider(opts: {
  resolved: ResolvedProvider;
  question: string;
  groundingJson: string;
  languageHint?: string;
  abortSignal: AbortSignal;
}): Promise<{ answer: string }> {
  const { resolved, question, groundingJson, languageHint, abortSignal } = opts;
  const systemPrompt = `You are VyaparVani's Kirana Counter Assistant. Answer the shopkeeper's question crisply (1-3 short sentences, natural Hinglish or ${languageHint || "hinglish"}) using ONLY the verified numbers, customer balances, and SKU stock facts provided in GroundedContext JSON. Never invent numbers, SKUs, or balances. If GroundedContext already has an exact answer in deterministicBaseline, keep all numbers 100% consistent.`;
  const userPrompt = `GroundedContext:\n${groundingJson}\n\nShopkeeper question: ${question}`;

  if (resolved.provider === "ollama" || resolved.provider === "groq") {
    const endpoint =
      resolved.provider === "ollama"
        ? buildOpenAiChatCompletionsUrl(resolved.baseUrl || "http://127.0.0.1:11434")
        : "https://api.groq.com/openai/v1/chat/completions";
    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(resolved.apiKey && resolved.apiKey !== "ollama"
          ? { Authorization: `Bearer ${resolved.apiKey}` }
          : {}),
      },
      body: JSON.stringify({
        model: resolved.model,
        temperature: 0.1,
        max_tokens: 220,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: abortSignal,
    });
    const rawText = await upstream.text();
    if (!upstream.ok) {
      throw new ProviderHttpError(upstream.status, `Ask AI upstream error (${upstream.status})`, rawText);
    }
    const body = JSON.parse(rawText) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const answer = (body?.choices?.[0]?.message?.content ?? "").trim();
    if (!answer) throw new Error("Empty Ask AI answer");
    return { answer };
  }

  if (resolved.provider === "gemini") {
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(resolved.model)}:generateContent`;
    const upstream = await fetch(geminiUrl, {
      method: "POST",
      headers: {
        "x-goog-api-key": resolved.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 220 },
      }),
      signal: abortSignal,
    });
    const rawText = await upstream.text();
    if (!upstream.ok) {
      throw new ProviderHttpError(upstream.status, `Gemini Ask AI error (${upstream.status})`, rawText);
    }
    const body = JSON.parse(rawText) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const answer = (
      body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? ""
    ).trim();
    if (!answer) throw new Error("Empty Gemini Ask AI answer");
    return { answer };
  }

  const openai = createOpenAI({ apiKey: resolved.apiKey });
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resolved.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: resolved.model || openai.name,
      temperature: 0.1,
      max_tokens: 220,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    }),
    signal: abortSignal,
  });
  const rawText = await res.text();
  if (!res.ok) {
    throw new ProviderHttpError(res.status, `OpenAI Ask AI error (${res.status})`, rawText);
  }
  const body = JSON.parse(rawText) as { choices?: Array<{ message?: { content?: string } }> };
  const answer = (body?.choices?.[0]?.message?.content ?? "").trim();
  if (!answer) throw new Error("Empty OpenAI Ask AI answer");
  return { answer };
}
