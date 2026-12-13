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
  onSubmit: (text: string) => void;
};

const TranscriptDisplay = forwardRef<TranscriptDisplayHandle, Props>(function TranscriptDisplay(
  { listening, parsing, disabled, hint, onSubmit },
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

  return (
    <>
      <p
        aria-live="polite"
        className={[
          "mt-1 min-h-[1.75rem] leading-snug transition-all",
          listening
            ? "text-lg font-extrabold text-ink"
            : transcript
              ? "text-base font-bold text-ink"
              : "text-sm font-medium text-inkSoft",
        ].join(" ")}
      >
        {transcript ? `“${transcript}”` : "Bolna shuru kijiye… (jaise: 5 kg chawal Gupta Store)"}
      </p>

      {hint && (
        <p
          role="status"
          className="mt-2 rounded-lg border-[1.5px] border-ink bg-[#FEF3C7] px-3 py-2 text-sm font-medium leading-5 text-[#92400E]"
        >
          {hint}
        </p>
      )}

      {transcript && !listening && !parsing && (
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            aria-label="Process spoken text"
            onClick={() => onSubmit(transcript)}
            disabled={disabled}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border-[1.5px] border-ink bg-ink px-4 py-2 text-sm font-extrabold text-white shadow-neo-sm hover:opacity-90 disabled:opacity-40"
          >
            OK
          </button>
        </div>
      )}
    </>
  );
});

export default TranscriptDisplay;
