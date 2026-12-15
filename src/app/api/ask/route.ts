import { NextRequest, NextResponse } from "next/server";
import {
  resolveLocalLlmProvider,
  resolveServerProvider,
  synthesizeAskWithProvider,
} from "@/lib/ai-provider";
import { normalizeHeldBillsList } from "@/lib/held-bills";
import { DEFAULT_STOCK } from "@/lib/inventory";
import {
  answerLocalAskAi,
  buildAskAiGroundingContext,
  type AskAiContext,
} from "@/lib/local-ask-ai";
import { type CompactLearningHints } from "@/lib/learning-memory";
import { sanitizeStoredEntries, sanitizeStoredStock } from "@/lib/server-store";

export const runtime = "nodejs";

const VOICE_BUDGET_MS = 2400;
const TOTAL_BUDGET_MS = 15000;
const KEY_HEADER = "x-api-key";
const LEGACY_KEY_HEADER = "x-openai-key";
const PROVIDER_HEADER = "x-ai-provider";

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const body =
    rawBody && typeof rawBody === "object" ? (rawBody as Record<string, unknown>) : {};
  const question = typeof body.question === "string" ? body.question.trim().slice(0, 500) : "";
  if (!question) {
    return NextResponse.json({ error: "question is required" }, { status: 400 });
  }

  const rawContext =
    body.context && typeof body.context === "object"
      ? (body.context as Record<string, unknown>)
      : {};
  const entries = sanitizeStoredEntries(rawContext.entries);
  const stock = Array.isArray(rawContext.stock)
    ? sanitizeStoredStock(rawContext.stock)
    : DEFAULT_STOCK.map((s) => ({ ...s }));
  const heldBills = normalizeHeldBillsList(rawContext.heldBills);
  const languageHint =
    typeof rawContext.languageHint === "string"
      ? rawContext.languageHint.trim().slice(0, 32)
      : undefined;
  const todayIst =
    typeof rawContext.todayIst === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawContext.todayIst)
      ? rawContext.todayIst
      : undefined;
  const learned =
    rawContext.learned && typeof rawContext.learned === "object" && !Array.isArray(rawContext.learned)
      ? (rawContext.learned as CompactLearningHints)
      : undefined;

  const askContext: AskAiContext = {
    entries,
    stock,
    heldBills,
    languageHint,
    todayIst,
    ...(learned ? { learned } : {}),
  };

  const perfStart = performance.now();
  const localResult = answerLocalAskAi(question, askContext);

  // Instant counter UI actions always resolve deterministically without waiting on an LLM.
  if (localResult.kind === "action") {
    const durationMs = Math.max(1, Math.round(performance.now() - perfStart));
    return NextResponse.json(
      { ...localResult, durationMs },
      {
        headers: {
          "X-Ask-Ms": String(durationMs),
          "X-Ask-Provider": "local-ask-ai",
        },
      },
    );
  }

  const rawBudget =
    body.budgetMs !== undefined && Number.isFinite(Number(body.budgetMs))
      ? Number(body.budgetMs)
      : VOICE_BUDGET_MS;
  const budgetMs = Math.max(1, Math.min(TOTAL_BUDGET_MS, Math.round(rawBudget)));

  const headerKey = (
    req.headers.get(KEY_HEADER) ||
    req.headers.get(LEGACY_KEY_HEADER) ||
    ""
  ).trim();
  const preferredProvider = req.headers.get(PROVIDER_HEADER);
  const cloudOrHeader = resolveServerProvider(headerKey, preferredProvider);
  const localLlm = resolveLocalLlmProvider();
  const resolved =
    preferredProvider?.trim().toLowerCase() === "ollama" && localLlm
      ? localLlm
      : cloudOrHeader ?? localLlm;

  if (!resolved) {
    const durationMs = Math.max(1, Math.round(performance.now() - perfStart));
    return NextResponse.json(
      { ...localResult, durationMs },
      {
        headers: {
          "X-Ask-Ms": String(durationMs),
          "X-Ask-Provider": "local-ask-ai",
        },
      },
    );
  }

  const controller = new AbortController();
  const onReqAbort = () => controller.abort();
  req.signal.addEventListener("abort", onReqAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), budgetMs);

  try {
    const groundingJson = buildAskAiGroundingContext(question, askContext);
    const { answer } = await synthesizeAskWithProvider({
      resolved,
      question,
      groundingJson,
      languageHint,
      abortSignal: controller.signal,
    });
    const durationMs = Math.max(1, Math.round(performance.now() - perfStart));
    const mode = resolved.provider === "ollama" ? "local" : "model";
    return NextResponse.json(
      {
        ...localResult,
        answer,
        mode,
        provider: resolved.provider,
        durationMs,
      },
      {
        headers: {
          "X-Ask-Ms": String(durationMs),
          "X-Ask-Provider": resolved.provider,
        },
      },
    );
  } catch {
    const durationMs = Math.max(1, Math.round(performance.now() - perfStart));
    return NextResponse.json(
      {
        ...localResult,
        degraded: true,
        degradedFrom: resolved.provider,
        durationMs,
      },
      {
        headers: {
          "X-Ask-Ms": String(durationMs),
          "X-Ask-Provider": "local-ask-ai-fallback",
        },
      },
    );
  } finally {
    clearTimeout(timer);
    req.signal.removeEventListener("abort", onReqAbort);
  }
}
