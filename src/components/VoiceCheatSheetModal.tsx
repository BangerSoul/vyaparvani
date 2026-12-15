"use client";

import { useEffect } from "react";
import { CloseIcon, MicIcon, SpeakerIcon } from "@/components/Icons";

export type VoiceCheatSheetModalProps = {
  open: boolean;
  onClose: () => void;
  onSpeakSample?: (text: string) => void;
  onTrySample?: (text: string) => void;
  onStartVoice?: () => void;
};

type CheatSheetExample = {
  id: string;
  sectionTitle: string;
  accent: "primary" | "secondary";
  quote: string;
  speakText: string;
  helper: string;
};

const CHEAT_SHEET_CARDS: readonly CheatSheetExample[] = [
  {
    id: "orders-billing",
    sectionTitle: "1. Orders & Billing",
    accent: "primary",
    quote: "“2 kg Aata aur 1 L Tel cash bill”",
    speakText: "2 kg Aata aur 1 litre Tel cash bill",
    helper: "Creates instant paid bill",
  },
  {
    id: "stock-update",
    sectionTitle: "2. Stock Update",
    accent: "primary",
    quote: "“10 packet Maggi stock mein jodo”",
    speakText: "10 packet Maggi stock mein jodo",
    helper: "Updates inventory count",
  },
  {
    id: "udhaar-wasooli",
    sectionTitle: "3. Udhaar & Wasooli",
    accent: "secondary",
    quote: "“Sunita ji se ₹500 wasooli jama”",
    speakText: "Sunita ji se 500 rupaye wasooli jama",
    helper: "Deducts payment from udhaar",
  },
  {
    id: "counter-commands",
    sectionTitle: "4. Counter Commands",
    accent: "primary",
    quote: "“Gupta Store ka baki batao · Open khata”",
    speakText: "Gupta Store ka kitna baki hai",
    helper: "Checks balance, switches tabs, or holds a bill",
  },
];

export default function VoiceCheatSheetModal({
  open,
  onClose,
  onSpeakSample,
  onTrySample,
  onStartVoice,
}: VoiceCheatSheetModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  function speakExample(text: string) {
    if (onSpeakSample) {
      onSpeakSample(text);
      return;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = "hi-IN";
        window.speechSynthesis.speak(utter);
      } catch {
        // ignore speech synthesis errors
      }
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="voice-cheat-sheet-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm print:hidden"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border-2 border-light-outline-variant dark:border-dark-outline-variant bg-white/95 bg-light-surface-container-lowest/95 dark:bg-dark-surface-container-low/95 p-5 text-ink text-light-on-surface dark:text-dark-on-surface shadow-xl backdrop-blur-lg">
        {/* Header */}
        <header className="flex items-center justify-between gap-3 border-b-2 border-lineSoft border-light-outline-variant dark:border-dark-outline-variant pb-3">
          <div className="min-w-0">
            <h2
              id="voice-cheat-sheet-title"
              className="text-xl font-extrabold text-ink text-light-on-surface dark:text-dark-on-surface"
            >
              Bolne Ka Tarika
            </h2>
            <p className="text-sm text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Easy voice guide for elders &amp; helpers
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1 rounded-full border-2 border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container dark:bg-dark-surface-container-high px-3 text-sm font-bold text-ink text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
          >
            <CloseIcon size={16} />
            <span>Close</span>
          </button>
        </header>

        {/* 4 Structured Kirana Example Cards */}
        <div className="mt-4 flex flex-col gap-3.5">
          {CHEAT_SHEET_CARDS.map((card) => {
            const isSecondary = card.accent === "secondary";
            return (
              <section key={card.id} className="flex flex-col gap-1.5">
                <h3
                  className={[
                    "text-sm font-bold",
                    isSecondary
                      ? "text-saffronDeep text-light-secondary dark:text-dark-tertiary"
                      : "text-emeraldPop text-light-primary dark:text-dark-primary",
                  ].join(" ")}
                >
                  {card.sectionTitle}
                </h3>
                <div className="flex items-center justify-between gap-3 rounded-xl border-2 border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-white bg-light-surface-container-lowest dark:bg-dark-surface-container p-3.5 shadow-sm">
                  <div className="min-w-0 flex-1">
                    {onTrySample ? (
                      <button
                        type="button"
                        onClick={() => {
                          onTrySample(card.speakText);
                          onClose();
                        }}
                        className="min-h-[44px] w-full text-left text-base font-bold text-ink text-light-on-surface dark:text-dark-on-surface hover:underline"
                      >
                        {card.quote}
                      </button>
                    ) : (
                      <p className="text-base font-bold text-ink text-light-on-surface dark:text-dark-on-surface">
                        {card.quote}
                      </p>
                    )}
                    <p className="mt-0.5 text-sm text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {card.helper}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Suniye: ${card.sectionTitle}`}
                    onClick={() => speakExample(card.speakText)}
                    className={[
                      "inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-bold transition-transform active:scale-95",
                      isSecondary
                        ? "bg-[#FFEDD5] bg-light-secondary-container dark:bg-dark-surface-container-high text-saffronDeep text-light-on-secondary-container dark:text-dark-tertiary"
                        : "bg-[#DCFCE7] bg-light-surface-variant dark:bg-dark-secondary-container text-emeraldPop text-light-primary dark:text-dark-on-secondary-container",
                    ].join(" ")}
                  >
                    <SpeakerIcon size={18} />
                    <span>Suniye</span>
                  </button>
                </div>
              </section>
            );
          })}
        </div>

        {/* Bottom Primary CTA */}
        <div className="mt-5 pt-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onStartVoice?.();
            }}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-emeraldPop bg-light-primary dark:bg-dark-primary px-6 py-3 text-base font-bold text-white text-light-on-primary dark:text-dark-on-primary shadow-sm transition-transform hover:opacity-95 active:scale-95"
          >
            <MicIcon size={20} />
            <span>Try Speaking Now</span>
          </button>
        </div>
      </div>
    </div>
  );
}
