"use client";

import { forwardRef, useImperativeHandle, useState } from "react";

export type TranscriptDisplayHandle = {
  set: (value: string) => void;
  clear: () => void;
};

type Props = {
  listening: boolean;
  parsing: boolean;
  disabled: boolean;
  hint?: string;
  onSubmit?: (text: string) => void;
  onTranscriptSubmit?: (text: string) => void;
};

const TranscriptDisplay = forwardRef<TranscriptDisplayHandle, Props>(function TranscriptDisplay(
  { listening, parsing, disabled, hint, onSubmit, onTranscriptSubmit },
  ref,
) {
  const [transcript, setTranscript] = useState("");

  useImperativeHandle(
    ref,
    () => ({
      set(value: string) {
        setTranscript(value);
      },
      clear() {
        setTranscript("");
      },
    }),
    [],
  );

  const handleConfirm = (text: string) => {
    if (onTranscriptSubmit) {
      onTranscriptSubmit(text);
      return;
    }
    onSubmit?.(text);
  };

  return (
    <>
      <p
        aria-live="polite"
        className={[
          "mt-1 min-h-[1.75rem] leading-snug transition-all",
          listening
            ? "text-lg font-extrabold text-ink text-light-on-surface dark:text-dark-on-surface"
            : transcript
              ? "text-base font-bold text-ink text-light-on-surface dark:text-dark-on-surface"
              : "text-sm font-medium text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant",
        ].join(" ")}
      >
        {transcript ? `“${transcript}”` : "Bolna shuru kijiye… (jaise: 5 kg chawal Gupta Store)"}
      </p>

      {hint && (
        <p
          role="status"
          className="mt-2 rounded-xl border border-[#F59E0B] border-light-secondary dark:border-dark-tertiary bg-[#FFFBEB] bg-light-secondary-container dark:bg-dark-surface-container-high px-3 py-2 text-sm font-medium leading-5 text-[#92400E] text-light-on-secondary-container dark:text-dark-tertiary"
        >
          {hint}
        </p>
      )}

      {transcript && !listening && !parsing && (
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            aria-label="Process spoken text"
            onClick={() => handleConfirm(transcript)}
            disabled={disabled}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border-[1.5px] border-ink border-light-primary dark:border-dark-primary bg-ink bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-extrabold text-white text-light-on-primary dark:text-dark-on-primary shadow-sm hover:opacity-90 disabled:opacity-40"
          >
            OK
          </button>
        </div>
      )}
    </>
  );
});

export default TranscriptDisplay;
