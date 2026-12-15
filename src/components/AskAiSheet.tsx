"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  answerLocalAskAi,
  type AskAiAction,
  type AskAiContext,
  type AskAiResult,
} from "@/lib/local-ask-ai";
import { formatMtdMonthLabel } from "@/lib/mtd";
import type { ParsedEntry } from "@/lib/schema";
import type { Entry } from "@/lib/store";
import {
  ArrowRightIcon,
  AskAiIcon,
  CloseIcon,
  MicIcon,
  VolumeIcon,
} from "@/components/Icons";

export type CounterScreen = "all" | "khata" | "stock" | "setup";

type VoiceAnswerState = {
  question: string;
  answer: string;
  kind: NonNullable<ParsedEntry["queryKind"]> | "action";
  missingSku?: string;
  needsClarification?: boolean;
  needsSkuPrompt?: boolean;
  learnedMatch?: boolean;
} | null;

type Props = {
  open: boolean;
  onToggle: (next: boolean) => void;
  disabled: boolean;
  listening: boolean;
  parsing: boolean;
  latestDraft: Entry | null;
  latestConfirmed: Entry | null;
  topPartyName: string;
  mtdBilling: number;
  mtdPartyCount: number;
  monthLabel?: string;
  voiceAnswer: VoiceAnswerState;
  askAiContext?: AskAiContext;
  apiUrlPrefix?: string;
  hideFloatingTrigger?: boolean;
  onRunCommand: (utterance: string) => void;
  onAskAiAction?: (action: AskAiAction) => void;
  onStartVoice: () => void;
  onNavigateTab: (tab: CounterScreen) => void;
  onOpenAddSku: (prefillName?: string) => void;
  onSpeakAnswer: (text: string, opts?: { rearmIfHandsFree?: boolean }) => void;
  onLearnAskAiFollowUp?: (params: {
    unclearQuestion: string;
    resolvedQuestion: string;
    result: AskAiResult;
  }) => void;
};

export default function AskAiSheet({
  open,
  onToggle,
  disabled,
  listening,
  parsing,
  latestDraft,
  latestConfirmed,
  topPartyName,
  mtdBilling,
  mtdPartyCount,
  monthLabel,
  voiceAnswer,
  askAiContext,
  apiUrlPrefix,
  hideFloatingTrigger = false,
  onRunCommand,
  onAskAiAction,
  onStartVoice,
  onNavigateTab,
  onOpenAddSku,
  onSpeakAnswer,
  onLearnAskAiFollowUp,
}: Props) {
  const [prompt, setPrompt] = useState("");
  const [askBusy, setAskBusy] = useState(false);
  const [localAnswer, setLocalAnswer] = useState<VoiceAnswerState>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingUnclearQuestionRef = useRef<string | null>(null);

  const resolvedMonthLabel = useMemo(
    () => (monthLabel && monthLabel.trim() ? monthLabel.trim() : formatMtdMonthLabel()),
    [monthLabel],
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onToggle(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onToggle]);

  useEffect(() => {
    if (open) {
      const t = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 40);
      return () => clearTimeout(t);
    }
  }, [open]);

  function dispatchActionFallback(action: AskAiAction, rawQuestion: string) {
    if (onAskAiAction) {
      onAskAiAction(action);
      return;
    }
    if (action.type === "switch_tab") {
      onNavigateTab(action.tab);
      return;
    }
    if (action.type === "open_stock_add") {
      onOpenAddSku(action.skuName);
      return;
    }
    if (action.type === "confirm_draft") {
      onRunCommand("confirm");
      return;
    }
    onRunCommand(rawQuestion);
  }

  async function submitQuestionOrAction(raw: string) {
    const clean = raw.trim();
    if (!clean) return;

    if (!askAiContext) {
      onRunCommand(clean);
      return;
    }

    setAskBusy(true);
    let result: AskAiResult | null = null;
    try {
      const canUseServer =
        apiUrlPrefix !== undefined &&
        (typeof navigator === "undefined" || navigator.onLine !== false);
      if (canUseServer) {
        const res = await fetch(`${apiUrlPrefix}/api/ask`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question: clean,
            context: askAiContext,
          }),
        });
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as AskAiResult | null;
          if (data && typeof data.answer === "string") {
            result = data;
          }
        }
      }
    } catch {
      // Automatic fallback to in-process Local RAG below
    }

    if (!result) {
      result = answerLocalAskAi(clean, askAiContext);
    }
    setAskBusy(false);

    if (result.needsClarification) {
      pendingUnclearQuestionRef.current = clean;
    } else if (pendingUnclearQuestionRef.current) {
      onLearnAskAiFollowUp?.({
        unclearQuestion: pendingUnclearQuestionRef.current,
        resolvedQuestion: clean,
        result,
      });
      pendingUnclearQuestionRef.current = null;
    }

    const answerPayload: VoiceAnswerState = {
      question: clean,
      answer: result.answer,
      kind: result.kind,
      missingSku: result.missingSku,
      needsClarification: result.needsClarification,
      needsSkuPrompt: result.needsSkuPrompt,
      learnedMatch: result.learnedMatch,
    };

    if (result.action !== undefined) {
      dispatchActionFallback(result.action, clean);
      setLocalAnswer(answerPayload);
      onSpeakAnswer(result.answer);
      onToggle(false);
      return;
    }

    setLocalAnswer(answerPayload);
    onSpeakAnswer(result.answer, {
      rearmIfHandsFree: Boolean(
        result.needsClarification || result.needsSkuPrompt || result.missingSku,
      ),
    });
  }

  function runAndCloseOrKeep(cmd: string, keepOpen = true) {
    if (!keepOpen) onToggle(false);
    onRunCommand(cmd);
  }

  const displayedAnswer = voiceAnswer ?? localAnswer;

  const suggestions = [
    latestDraft
      ? {
          id: "confirm-draft",
          title: "Confirm Pending Draft",
          subtitle: `${latestDraft.party || "Draft"} · Save & update`,
          onClick: () =>
            askAiContext && onAskAiAction
              ? (() => {
                  onAskAiAction({ type: "confirm_draft", entryId: latestDraft.id });
                  onToggle(false);
                })()
              : runAndCloseOrKeep("confirm", false),
        }
      : {
          id: "create-bill",
          title: "Billing & Udhaar",
          subtitle: "5 kg chawal Gupta store ko",
          onClick: () => runAndCloseOrKeep("5 kg chawal Gupta store ko bhej do", false),
        },
    {
      id: "stock-check",
      title: "Stock Check / Rate",
      subtitle: "Chawal Kithna Baki he ?",
      onClick: () => void submitQuestionOrAction("Chawal Kithna Baki he ?"),
    },
    {
      id: "khata-mtd",
      title: `Khaata & ${resolvedMonthLabel} MTD`,
      subtitle:
        mtdPartyCount > 0
          ? `${topPartyName || "Parties"} · MTD ₹${mtdBilling.toLocaleString("en-IN")}`
          : "Open customer MTD ledger",
      onClick: () => {
        onNavigateTab("khata");
        onToggle(false);
      },
    },
    latestConfirmed
      ? {
          id: "wa-bill",
          title: "WhatsApp Bill",
          subtitle: `${latestConfirmed.party || "Customer"} — confirm contact`,
          onClick: () =>
            runAndCloseOrKeep(
              `${latestConfirmed.party || "Gupta store"} ko bill WhatsApp pe bhejo`,
              false,
            ),
        }
      : {
          id: "add-sku",
          title: "Add New SKU",
          subtitle: "Open Stock & Rate Card",
          onClick: () => {
            onOpenAddSku();
            onToggle(false);
          },
        },
  ];

  return (
    <>
      {open && (
        <div
          aria-hidden="true"
          onClick={() => onToggle(false)}
          className="fixed inset-0 z-30 bg-ink/35 backdrop-blur-sm print:hidden"
        />
      )}

      {open && (
        <section
          role="dialog"
          aria-label="Ask AI Actions and Suggestions"
          className="animate-sheet-up fixed bottom-[82px] right-3 left-3 z-40 mx-auto max-w-lg rounded-xl border-2 border-light-primary dark:border-dark-primary bg-light-surface-container-lowest/95 dark:bg-dark-surface-container-low/95 p-4 text-light-on-surface dark:text-dark-on-surface shadow-xl backdrop-blur-lg print:hidden sm:left-auto sm:w-[430px]"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-light-primary/40 dark:border-dark-primary/40 bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary shadow-sm">
                <AskAiIcon size={16} />
              </span>
              <div>
                <h2 className="text-sm font-extrabold text-light-on-surface dark:text-dark-on-surface">
                  Ask AI · Actions &amp; Suggestions
                </h2>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close Ask AI"
              onClick={() => onToggle(false)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high text-sm font-bold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
            >
              <CloseIcon size={16} />
            </button>
          </div>

          <form
            className="mt-3 flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const clean = prompt.trim();
              if (!clean) return;
              void submitQuestionOrAction(clean);
              setPrompt("");
            }}
          >
            <input
              ref={inputRef}
              type="text"
              aria-label="Ask AI command or question"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Boliye ya likhein (jaise: Top debtors, Low stock)…"
              disabled={disabled || parsing || askBusy}
              className="min-h-[44px] flex-1 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-3 py-2 text-sm font-medium text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary"
            />
            <button
              type="button"
              aria-label="Ask AI by voice"
              disabled={disabled || listening || parsing || askBusy}
              onClick={() => {
                onToggle(false);
                onStartVoice();
              }}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-light-secondary dark:border-dark-secondary bg-light-secondary dark:bg-dark-secondary px-3 text-sm font-bold text-light-on-secondary dark:text-dark-on-secondary shadow-sm hover:opacity-90 disabled:opacity-40"
            >
              <MicIcon size={18} />
            </button>
            <button
              type="submit"
              disabled={disabled || parsing || askBusy || !prompt.trim()}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-light-primary dark:border-dark-primary bg-light-primary dark:bg-dark-primary px-4 text-sm font-extrabold text-light-on-primary dark:text-dark-on-primary hover:opacity-90 disabled:opacity-40"
            >
              {askBusy ? "…" : "Go"}
            </button>
          </form>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {suggestions.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className="flex min-h-[48px] flex-col items-start justify-center rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-3 py-2 text-left text-sm transition-colors hover:border-light-primary dark:hover:border-dark-primary"
              >
                <span className="font-bold text-light-on-surface dark:text-dark-on-surface">
                  {item.title}
                </span>
                <span className="w-full truncate text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {item.subtitle}
                </span>
              </button>
            ))}
          </div>

          {displayedAnswer ? (
            <div className="mt-3 rounded-xl border-2 border-light-primary/60 dark:border-dark-primary/60 bg-light-surface-variant/70 dark:bg-dark-surface-container-high p-3">
              {displayedAnswer.learnedMatch && (
                <p className="mb-1 text-[11px] font-extrabold uppercase tracking-wider text-light-primary dark:text-dark-secondary">
                  Learned shortcut match
                </p>
              )}
              <p className="text-sm font-bold text-light-on-surface dark:text-dark-on-surface">
                {displayedAnswer.answer}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSpeakAnswer(displayedAnswer.answer)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3.5 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
                >
                  <VolumeIcon size={15} />
                  <span>Speak</span>
                </button>
                {(displayedAnswer.needsClarification ||
                  displayedAnswer.needsSkuPrompt ||
                  displayedAnswer.missingSku) && (
                  <button
                    type="button"
                    disabled={disabled || listening || parsing || askBusy}
                    onClick={() => {
                      onToggle(false);
                      onStartVoice();
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-light-secondary dark:border-dark-secondary bg-light-secondary dark:bg-dark-secondary px-3.5 py-2 text-sm font-bold text-light-on-secondary dark:text-dark-on-secondary shadow-sm hover:opacity-90 disabled:opacity-40"
                  >
                    <MicIcon size={15} />
                    <span>Bolke Jawaab</span>
                  </button>
                )}
                {displayedAnswer.missingSku && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenAddSku(displayedAnswer.missingSku);
                      onToggle(false);
                    }}
                    className="min-h-[44px] rounded-full border border-light-secondary dark:border-dark-secondary bg-light-secondary dark:bg-dark-secondary px-3.5 py-2 text-sm font-bold text-light-on-secondary dark:text-dark-on-secondary shadow-sm"
                  >
                    + Add {displayedAnswer.missingSku}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onNavigateTab(
                      displayedAnswer.kind === "party_balance"
                        ? "khata"
                        : displayedAnswer.kind === "stock_level"
                          ? "stock"
                          : "all",
                    );
                    onToggle(false);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-light-primary dark:border-dark-primary bg-light-primary dark:bg-dark-primary px-3.5 py-2 text-sm font-bold text-light-on-primary dark:text-dark-on-primary shadow-sm"
                >
                  <span>
                    {displayedAnswer.kind === "party_balance"
                      ? "Open Khaata"
                      : displayedAnswer.kind === "stock_level"
                        ? "Open Stock"
                        : "View Hisaab"}
                  </span>
                  <ArrowRightIcon size={14} />
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-3 py-2">
              <span className="text-xs font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                MTD summary &amp; customer sorting inside Khaata
              </span>
              <button
                type="button"
                onClick={() => {
                  onNavigateTab("khata");
                  onToggle(false);
                }}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-full border border-light-secondary dark:border-dark-secondary bg-light-secondary dark:bg-dark-secondary px-3.5 py-2 text-sm font-bold text-light-on-secondary dark:text-dark-on-secondary shadow-sm hover:opacity-90"
              >
                <span>Open Khaata</span>
                <ArrowRightIcon size={14} />
              </button>
            </div>
          )}
        </section>
      )}

      {!open && !hideFloatingTrigger && (
        <button
          type="button"
          aria-label="Ask AI"
          aria-expanded={open}
          onClick={() => onToggle(true)}
          className="fixed bottom-[82px] right-4 lg:bottom-6 lg:right-6 z-40 inline-flex min-h-[48px] items-center gap-2 rounded-full border-2 border-light-surface-container-lowest dark:border-dark-outline-variant bg-light-secondary dark:bg-dark-tertiary px-4 py-2.5 text-sm font-extrabold text-light-on-secondary dark:text-dark-on-tertiary shadow-lg transition-transform hover:-translate-y-0.5 hover:opacity-95 print:hidden"
        >
          <AskAiIcon size={18} />
          <span>Ask AI</span>
        </button>
      )}
    </>
  );
}
