import { NextRequest, NextResponse } from "next/server";
import { APICallError, RetryError } from "ai";
import { z } from "zod";
import {
  ProviderHttpError,
  parseWithProvider,
  resolveEnvProvider,
  resolveLocalLlmProvider,
  resolveLocalWhisperConfig,
  resolveServerProvider,
  sanitizeSecretText,
  type ResolvedProvider,
} from "@/lib/ai-provider";
import {
  buildSystemPrompt,
  getIstTodayIso,
  parsedEntrySchema,
  type ParsedEntry,
} from "@/lib/schema";
import { findCanonicalPartyName } from "@/lib/store";
import {
  mergeLocalClarification,
  parseLocalUtterance,
  type ExistingDraftInput,
} from "@/lib/local-nlu";
import type { CompactLearningHints } from "@/lib/learning-memory";

export const runtime = "nodejs";

const VOICE_BUDGET_MS = 2400;
const MODEL_TIMEOUT_MS = 15000;
const TOTAL_BUDGET_MS = 25000;
const MIN_RETRY_ATTEMPT_MS = 1200;
const MAX_429_RETRIES = 2;
const MAX_TRANSIENT_RETRIES = 1;
const TRANSIENT_BACKOFF_MS = 250;
const BASE_BACKOFF_MS = 600;
const LEGACY_KEY_HEADER = "x-openai-key";
const KEY_HEADER = "x-api-key";
const PROVIDER_HEADER = "x-ai-provider";

const existingEntrySchema = parsedEntrySchema
  .partial()
  .extend({
    source: z.string().max(500).optional(),
  })
  .optional();

const knownPartySchema = z.object({
  party: z.string().min(1).max(120),
  netBalance: z.number().finite().optional(),
});

const learnedContextSchema = z
  .object({
    skuAliases: z
      .array(
        z.object({
          spoken: z.string().min(1).max(80),
          target: z.string().min(1).max(120),
          hits: z.number().finite().optional(),
        }),
      )
      .max(20)
      .optional(),
    partyAliases: z
      .array(
        z.object({
          spoken: z.string().min(1).max(80),
          target: z.string().min(1).max(120),
          hits: z.number().finite().optional(),
        }),
      )
      .max(20)
      .optional(),
    scenarios: z
      .array(
        z.object({
          utterance: z.string().min(1).max(240),
          type: z.enum(["order", "ledger"]),
          ledgerAction: z.enum(["credit_given", "payment_received"]).nullable(),
          billToKhata: z.boolean().optional(),
          party: z.string().max(120),
          items: z
            .array(
              z.object({
                product: z.string().min(1).max(100),
                quantity: z.number().nonnegative(),
                unit: z.string().max(24),
              }),
            )
            .max(10),
          amount: z.number().nullable(),
          hits: z.number().finite().optional(),
        }),
      )
      .max(12)
      .optional(),
  })
  .optional();

// Lets the UI check whether server-side cloud AI / Whisper fallback are active.
// Never returns any secret key or exposes upstream provider names in UI status payloads.
export async function GET() {
  const envResolved = resolveEnvProvider();
  const localLlm = resolveLocalLlmProvider();
  const localWhisper = resolveLocalWhisperConfig();
  const cloudAiEnabled = Boolean(envResolved);
  const whisperFallbackEnabled = Boolean(envResolved || localWhisper);
  return NextResponse.json(
    {
      cloudAiEnabled,
      whisperFallbackEnabled,
      hasServerKey: cloudAiEnabled,
      localLlmEnabled: Boolean(localLlm),
      localWhisperEnabled: Boolean(localWhisper),
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

export async function POST(req: NextRequest) {
  let utterance = "";
  let existingEntry: ExistingDraftInput | undefined;
  let rawBudgetMs: number | undefined;
  let languageHint: string | undefined;
  let knownParties: Array<{ party: string; netBalance?: number }> = [];
  let knownSkus: string[] = [];
  let learned: CompactLearningHints | undefined;
  try {
    const body = await req.json();
    utterance = String(body?.utterance ?? "").slice(0, 500);
    if (typeof body?.languageHint === "string" && body.languageHint.trim()) {
      languageHint = body.languageHint.trim().slice(0, 32);
    }
    if (Array.isArray(body?.knownParties)) {
      knownParties = body.knownParties
        .slice(0, 25)
        .map((p: unknown) => knownPartySchema.safeParse(p))
        .filter((r: { success: boolean }): r is { success: true; data: { party: string; netBalance?: number } } => r.success)
        .map((r: { data: { party: string; netBalance?: number } }) => r.data);
    }
    if (Array.isArray(body?.knownSkus)) {
      knownSkus = body.knownSkus
        .filter((s: unknown): s is string => typeof s === "string" && s.trim().length > 0)
        .slice(0, 30);
    }
    if (body?.learned !== undefined) {
      const parsedLearned = learnedContextSchema.safeParse(body.learned);
      if (parsedLearned.success) {
        learned = parsedLearned.data;
      }
    }
    if (body?.budgetMs !== undefined && Number.isFinite(Number(body.budgetMs))) {
      rawBudgetMs = Number(body.budgetMs);
    } else if (req.nextUrl.searchParams.has("budgetMs")) {
      const q = Number(req.nextUrl.searchParams.get("budgetMs"));
      if (Number.isFinite(q)) rawBudgetMs = q;
    }
    if (body?.existingEntry !== undefined && body?.existingEntry !== null) {
      const parsedExisting = existingEntrySchema.safeParse(body.existingEntry);
      if (!parsedExisting.success) {
        return NextResponse.json(
          { error: "Invalid existingEntry", detail: parsedExisting.error.message },
          { status: 400 },
        );
      }
      existingEntry = parsedExisting.data;
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!utterance.trim()) {
    return NextResponse.json({ error: "utterance is required" }, { status: 400 });
  }

  const voiceBudgetMs =
    rawBudgetMs !== undefined
      ? Math.max(1, Math.min(TOTAL_BUDGET_MS, Math.round(rawBudgetMs)))
      : VOICE_BUDGET_MS;

  // Prioritize server env keys (GROQ_API_KEY first) via resolveServerProvider;
  // optional request headers exist only for headless CLI benchmark scripts.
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
  const started = Date.now();
  const perfStart = performance.now();

  const knownPartyNames = knownParties.map((p) => p.party);
  const localNluContext = {
    knownParties: knownPartyNames,
    knownSkus,
    languageHint,
    ...(learned ? { learned } : {}),
  };
  const reconcileEntries = (list: ParsedEntry[]): ParsedEntry[] => {
    const localFallback = !existingEntry
      ? parseLocalUtterance(utterance, localNluContext)[0]
      : null;
    return list.map((entry, idx) => {
      let next = entry;
      // Backfill party deterministically if the cloud model omitted a clear single-entry customer name.
      if (
        list.length === 1 &&
        idx === 0 &&
        localFallback &&
        !next.party.trim() &&
        localFallback.party.trim() &&
        next.type === localFallback.type &&
        localFallback.confidence >= 0.7
      ) {
        const remainingMissing = next.missing.filter((m) => m !== "party");
        next = {
          ...next,
          party: localFallback.party,
          missing: remainingMissing,
          confidence:
            remainingMissing.length === 0
              ? Math.max(next.confidence, localFallback.confidence)
              : next.confidence,
          clarification: remainingMissing.length === 0 ? "" : next.clarification,
        };
      }
      if (knownPartyNames.length > 0 && next.party.trim()) {
        const canonical = findCanonicalPartyName(next.party, knownPartyNames);
        if (canonical && canonical !== next.party) {
          next = { ...next, party: canonical };
        }
      }
      // Enforce deterministic "from A se B kar do" adjustment math if the phrase explicitly gave a range.
      if (
        idx === 0 &&
        localFallback &&
        localFallback.balanceFrom !== undefined &&
        localFallback.balanceFrom !== null &&
        localFallback.balanceTarget !== undefined &&
        localFallback.balanceTarget !== null &&
        next.type === "ledger"
      ) {
        next = {
          ...next,
          ledgerAction: localFallback.ledgerAction,
          amount: localFallback.amount,
          balanceFrom: localFallback.balanceFrom,
          balanceTarget: localFallback.balanceTarget,
        };
      }
      // Keep stock-level queries deterministic when a product/stock phrase like "Chawal Kithna Baki he ?" or
      // "total Stocks Kithne he ?" was phrased with "baki" or "kitne" and misclassified as party_balance.
      if (
        idx === 0 &&
        localFallback &&
        localFallback.intent === "query" &&
        localFallback.queryKind === "stock_level" &&
        next.intent === "query" &&
        next.queryKind !== "stock_level" &&
        knownPartyNames.every((kp) => kp.toLowerCase() !== next.party.trim().toLowerCase())
      ) {
        next = {
          ...next,
          queryKind: "stock_level",
          type: "order",
          party: "",
          items: next.items.length > 0 ? next.items : localFallback.items,
        };
      }
      return next;
    });
  };

  const runLocalEntries = () =>
    reconcileEntries(
      existingEntry
        ? [mergeLocalClarification(utterance, existingEntry, localNluContext)]
        : parseLocalUtterance(utterance, localNluContext),
    );

  if (!resolved) {
    // Local mode: zero-key 2-stage local NLU parser.
    try {
      const entries = runLocalEntries();
      const durationMs = Math.max(1, Math.round(performance.now() - perfStart));
      console.log(JSON.stringify({
        mode: "local",
        provider: "local-nlu",
        model: "local-nlu-2stage",
        clarify: Boolean(existingEntry),
        latencyMs: durationMs,
        utteranceLength: utterance.length,
        entries: entries.length,
      }));
      return NextResponse.json(
        { entries, mode: "local", provider: "local-nlu", durationMs },
        {
          headers: {
            "X-Parse-Ms": String(durationMs),
            "X-Parse-Provider": "local-nlu",
          },
        },
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return NextResponse.json(
        { error: "Local parsing failed", detail: msg },
        { status: 422 },
      );
    }
  }

  const systemPrompt = buildSystemPrompt(getIstTodayIso(), {
    languageHint,
    knownParties,
    knownSkus,
    ...(learned ? { learned } : {}),
  });
  const prompt = existingEntry
    ? `Existing draft entry JSON:\n${JSON.stringify(existingEntry)}\n\nUser clarification or continuation reply: "${utterance}"\nReturn a single merged entry in "entries" with missing fields patched or additional items unioned by SKU (sum quantities if SKU matches) while keeping party.`
    : utterance;

  const budgetController = new AbortController();
  const combinedController = new AbortController();
  const onReqAbort = () => combinedController.abort();
  const onBudgetAbort = () => combinedController.abort();
  req.signal.addEventListener("abort", onReqAbort, { once: true });
  budgetController.signal.addEventListener("abort", onBudgetAbort, { once: true });

  const buildDegradedResponse = () => {
    try {
      const entries = runLocalEntries();
      const durationMs = Math.max(1, Math.round(performance.now() - perfStart));
      return NextResponse.json(
        {
          entries,
          mode: "local",
          provider: "local-nlu",
          degraded: true,
          degradedFrom: resolved.provider,
          durationMs,
        },
        {
          headers: {
            "X-Parse-Ms": String(durationMs),
            "X-Parse-Provider": "local-nlu-fallback",
          },
        },
      );
    } catch {
      return NextResponse.json(
        { error: "Model request timed out — thodi der baad dobara koshish kijiye." },
        { status: 504 },
      );
    }
  };

  let budgetTimer: ReturnType<typeof setTimeout> | null = null;
  const budgetTimeoutPromise = new Promise<"budget_timeout">((resolve) => {
    budgetTimer = setTimeout(() => {
      budgetController.abort();
      resolve("budget_timeout");
    }, voiceBudgetMs);
  });

  // A provider 404 is usually a transient upstream/router fault (seen under parallel load),
  // not a bad request. Retry it once, then degrade to the local parser instead of a 502.
  let transientRetries = 0;

  const modelWork = (async (): Promise<NextResponse> => {
    for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt++) {
      const remainingBudget = Math.min(TOTAL_BUDGET_MS, voiceBudgetMs) - (Date.now() - started);
      if (remainingBudget <= 0) {
        return buildDegradedResponse();
      }

      const timeoutMs = Math.max(1, Math.min(MODEL_TIMEOUT_MS, remainingBudget));
      try {
        const { entries: rawEntries, usage } = await callModelOnce({
          resolved,
          system: systemPrompt,
          prompt,
          timeoutMs,
          outerSignal: combinedController.signal,
        });
        const entries = reconcileEntries(rawEntries);
        const durationMs = Math.max(1, Math.round(performance.now() - perfStart));
        const responseMode = resolved.provider === "ollama" ? "local" : "model";
        console.log(JSON.stringify({
          mode: responseMode,
          provider: resolved.provider,
          model: attempt > 0 ? `${resolved.model} (retry ${attempt})` : resolved.model,
          clarify: Boolean(existingEntry),
          latencyMs: durationMs,
          promptTokens: usage?.promptTokens,
          completionTokens: usage?.completionTokens,
          entries: entries.length,
        }));
        return NextResponse.json(
          {
            entries,
            mode: responseMode,
            provider: resolved.provider,
            durationMs,
            ...(usage ? { usage } : {}),
          },
          {
            headers: {
              "X-Parse-Ms": String(durationMs),
              "X-Parse-Provider": resolved.provider,
            },
          },
        );
      } catch (err: unknown) {
        if (budgetController.signal.aborted && !req.signal.aborted) {
          return buildDegradedResponse();
        }
        if (isAbortError(err) || resolved.provider === "ollama") {
          return buildDegradedResponse();
        }

        const { statusCode, message, responseBody } = extractErrorInfo(err);
        const combinedText = `${message}\n${responseBody}`;

        if (
          statusCode === 401 ||
          /invalid_api_key|incorrect api key|unauthorized|api_key_invalid/i.test(combinedText)
        ) {
          if (resolved.source === "env") {
            return buildDegradedResponse();
          }
          return NextResponse.json(
            {
              error: "Cloud AI authentication failed — local offline parser available.",
            },
            { status: 401 },
          );
        }

        if (
          statusCode === 429 ||
          /rate.?limit|too many requests|\b429\b|resource_exhausted/i.test(combinedText)
        ) {
          if (/insufficient_quota/i.test(combinedText) || attempt >= MAX_429_RETRIES) {
            return buildDegradedResponse();
          }

          const backoffMs = BASE_BACKOFF_MS * 2 ** attempt;
          const remainingAfterWait =
            Math.min(TOTAL_BUDGET_MS, voiceBudgetMs) - (Date.now() - started) - backoffMs;
          if (remainingAfterWait < MIN_RETRY_ATTEMPT_MS) {
            return buildDegradedResponse();
          }

          try {
            await sleepWithAbort(backoffMs, combinedController.signal);
          } catch {
            return buildDegradedResponse();
          }
          continue;
        }

        if (statusCode === 404 || statusCode === 408) {
          if (transientRetries < MAX_TRANSIENT_RETRIES) {
            transientRetries += 1;
            const remainingAfterWait =
              Math.min(TOTAL_BUDGET_MS, voiceBudgetMs) -
              (Date.now() - started) -
              TRANSIENT_BACKOFF_MS;
            if (remainingAfterWait >= MIN_RETRY_ATTEMPT_MS) {
              try {
                await sleepWithAbort(TRANSIENT_BACKOFF_MS, combinedController.signal);
              } catch {
                return buildDegradedResponse();
              }
              continue;
            }
          }
          console.warn(
            JSON.stringify({
              event: "provider_transient_error",
              provider: resolved.provider,
              statusCode,
              retries: transientRetries,
              degraded: true,
            }),
          );
          return buildDegradedResponse();
        }

        return NextResponse.json(
          { error: "Parsing failed", detail: sanitizeSecretText(message) },
          { status: 502 },
        );
      }
    }

    return buildDegradedResponse();
  })();

  try {
    const raced = await Promise.race([modelWork, budgetTimeoutPromise]);
    if (raced === "budget_timeout") {
      return buildDegradedResponse();
    }
    return raced;
  } finally {
    if (budgetTimer) clearTimeout(budgetTimer);
    req.signal.removeEventListener("abort", onReqAbort);
    budgetController.signal.removeEventListener("abort", onBudgetAbort);
  }
}

async function callModelOnce(opts: {
  resolved: ResolvedProvider;
  system: string;
  prompt: string;
  timeoutMs: number;
  outerSignal?: AbortSignal;
}) {
  const { resolved, system, prompt, timeoutMs, outerSignal } = opts;
  if (outerSignal?.aborted) {
    const abortErr = new Error("Request aborted");
    abortErr.name = "AbortError";
    throw abortErr;
  }

  const controller = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => controller.abort();
  outerSignal?.addEventListener("abort", onOuterAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await parseWithProvider({
      resolved,
      system,
      prompt,
      abortSignal: controller.signal,
    });
  } catch (err: unknown) {
    if (timedOut && !isAbortError(err)) {
      const timeoutErr = new Error(`Timed out after ${timeoutMs}ms`);
      timeoutErr.name = "AbortError";
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener("abort", onOuterAbort);
  }
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const record = err as { name?: unknown; cause?: { name?: unknown } };
  return (
    record.name === "AbortError" ||
    record.name === "TimeoutError" ||
    record.cause?.name === "AbortError" ||
    record.cause?.name === "TimeoutError"
  );
}

function extractErrorInfo(err: unknown): {
  statusCode?: number;
  message: string;
  responseBody: string;
} {
  if (err instanceof ProviderHttpError) {
    return {
      statusCode: err.statusCode,
      message: err.message,
      responseBody: err.responseBody,
    };
  }
  const target = RetryError.isInstance(err) && err.lastError ? err.lastError : err;
  if (APICallError.isInstance(target)) {
    return {
      statusCode: target.statusCode,
      message: target.message,
      responseBody: target.responseBody ?? "",
    };
  }
  const obj = target as {
    statusCode?: unknown;
    status?: unknown;
    message?: unknown;
    responseBody?: unknown;
    cause?: { statusCode?: unknown; status?: unknown };
  } | null;
  const rawStatus =
    obj?.statusCode ?? obj?.status ?? obj?.cause?.statusCode ?? obj?.cause?.status;
  const statusCode = typeof rawStatus === "number" ? rawStatus : undefined;
  const message =
    target instanceof Error
      ? target.message
      : typeof obj?.message === "string"
        ? obj.message
        : String(target);
  const responseBody = typeof obj?.responseBody === "string" ? obj.responseBody : "";
  return { statusCode, message, responseBody };
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    const abortErr = new Error("Aborted during backoff");
    abortErr.name = "AbortError";
    return Promise.reject(abortErr);
  }
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const onAbort = () => {
      clearTimeout(timer);
      const abortErr = new Error("Aborted during backoff");
      abortErr.name = "AbortError";
      reject(abortErr);
    };
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
