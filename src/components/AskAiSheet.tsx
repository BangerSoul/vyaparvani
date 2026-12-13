"use client";

import { useEffect, useRef, useState } from "react";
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
  kind: NonNullable<ParsedEntry["queryKind"]>;
  missingSku?: string;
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
  voiceAnswer: VoiceAnswerState;
  onRunCommand: (utterance: string) => void;
  onStartVoice: () => void;
  onNavigateTab: (tab: CounterScreen) => void;
  onOpenAddSku: (prefillName?: string) => void;
  onSpeakAnswer: (text: string) => void;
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
  voiceAnswer,
  onRunCommand,
  onStartVoice,
  onNavigateTab,
  onOpenAddSku,
  onSpeakAnswer,
}: Props) {
  const [prompt, setPrompt] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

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

  function runAndCloseOrKeep(cmd: string, keepOpen = true) {
    if (!keepOpen) onToggle(false);
    onRunCommand(cmd);
  }

  const suggestions = [
    latestDraft
      ? {
          id: "confirm-draft",
          title: "Confirm Pending Draft",
          subtitle: `${latestDraft.party || "Draft"} · Save & update`,
          onClick: () => runAndCloseOrKeep("confirm", false),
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
      onClick: () => onRunCommand("Chawal Kithna Baki he ?"),
    },
    {
      id: "khata-mtd",
      title: "Khaata & Dec MTD",
      subtitle:
        mtdPartyCount > 0
          ? `${topPartyName || "Parties"} · MTD ₹${mtdBilling}`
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
          className="fixed inset-0 z-30 bg-ink/40 backdrop-blur-[2px] print:hidden"
        />
      )}

      {open && (
        <section
          role="dialog"
          aria-label="Ask AI Actions and Suggestions"
          className="animate-sheet-up fixed bottom-[82px] right-3 left-3 z-40 mx-auto max-w-lg rounded-[18px] border-2 border-ink bg-white/[0.98] p-4 shadow-neo-lg backdrop-blur-lg print:hidden sm:left-auto sm:w-[430px]"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border-[1.5px] border-ink bg-cobalt text-white shadow-neo-sm">
                <AskAiIcon size={16} />
              </span>
              <div>
                <h2 className="text-sm font-extrabold text-ink">
                  Ask AI · Actions &amp; Suggestions
                </h2>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close Ask AI"
              onClick={() => onToggle(false)}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border-[1.5px] border-ink bg-surface text-sm font-bold text-ink hover:bg-white"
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
              onRunCommand(clean);
              setPrompt("");
            }}
          >
            <input
              ref={inputRef}
              type="text"
              aria-label="Ask AI command or question"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Boliye ya likhein (jaise: Chawal rate, Confirm)…"
              disabled={disabled || parsing}
              className="min-h-11 flex-1 rounded-xl border-[1.5px] border-ink bg-surface px-3 py-2 text-sm font-medium text-ink placeholder:text-inkSoft"
            />
            <button
              type="button"
              aria-label="Ask AI by voice"
              disabled={disabled || listening || parsing}
              onClick={() => {
                onToggle(false);
                onStartVoice();
              }}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border-[1.5px] border-ink bg-saffron px-3 text-sm font-bold text-white shadow-neo-sm hover:bg-saffronDeep disabled:opacity-40"
            >
              <MicIcon size={18} />
            </button>
            <button
              type="submit"
              disabled={disabled || parsing || !prompt.trim()}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border-[1.5px] border-ink bg-ink px-3.5 text-sm font-extrabold text-white hover:opacity-90 disabled:opacity-40"
            >
              Go
            </button>
          </form>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {suggestions.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className="flex min-h-12 flex-col items-start justify-center rounded-xl border-[1.5px] border-ink bg-surface/90 px-3 py-2 text-left text-sm transition-transform hover:-translate-y-0.5 hover:bg-white"
              >
                <span className="font-bold text-ink">{item.title}</span>
                <span className="w-full truncate text-xs font-medium text-inkSoft">
                  {item.subtitle}
                </span>
              </button>
            ))}
          </div>

          {voiceAnswer ? (
            <div className="mt-3 rounded-xl border-[1.5px] border-cobalt bg-[#EFF6FF] p-3">
              <p className="text-sm font-bold text-ink">{voiceAnswer.answer}</p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSpeakAnswer(voiceAnswer.answer)}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border-[1.5px] border-ink bg-white px-3 py-2 text-sm font-bold text-ink"
                >
                  <VolumeIcon size={15} />
                  <span>Speak</span>
                </button>
                {voiceAnswer.missingSku && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenAddSku(voiceAnswer.missingSku);
                      onToggle(false);
                    }}
                    className="min-h-11 rounded-xl border-[1.5px] border-ink bg-saffron px-3 py-2 text-sm font-bold text-white shadow-neo-sm"
                  >
                    + Add {voiceAnswer.missingSku}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onNavigateTab(
                      voiceAnswer.kind === "party_balance"
                        ? "khata"
                        : voiceAnswer.kind === "stock_level"
                          ? "stock"
                          : "all",
                    );
                    onToggle(false);
                  }}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border-[1.5px] border-ink bg-cobalt px-3 py-2 text-sm font-bold text-white shadow-neo-sm"
                >
                  <span>
                    {voiceAnswer.kind === "party_balance"
                      ? "Open Khaata"
                      : voiceAnswer.kind === "stock_level"
                        ? "Open Stock"
                        : "View Hisaab"}
                  </span>
                  <ArrowRightIcon size={14} />
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-lineSoft bg-surface px-3 py-2.5">
              <span className="text-xs font-semibold text-inkSoft">
                MTD summary &amp; customer sorting inside Khaata
              </span>
              <button
                type="button"
                onClick={() => {
                  onNavigateTab("khata");
                  onToggle(false);
                }}
                className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl border-[1.5px] border-ink bg-saffron px-3 py-2 text-sm font-bold text-white shadow-neo-sm hover:bg-saffronDeep"
              >
                <span>Open Khaata</span>
                <ArrowRightIcon size={14} />
              </button>
            </div>
          )}
        </section>
      )}

      {!open && (
        <button
          type="button"
          aria-label="Ask AI"
          aria-expanded={open}
          onClick={() => onToggle(true)}
          className="fixed bottom-[82px] right-4 z-40 inline-flex min-h-12 items-center gap-2 rounded-full border-[1.5px] border-ink bg-cobalt px-4 py-2.5 text-sm font-extrabold text-white shadow-neo transition-transform hover:-translate-y-0.5 hover:opacity-95 print:hidden"
        >
          <AskAiIcon size={18} />
          <span>Ask AI</span>
        </button>
      )}
    </>
  );
}
