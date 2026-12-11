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
          "mt-2 min-h-[2.75rem] leading-snug transition-all",
          listening
            ? "text-xl font-extrabold text-ink"
            : transcript
              ? "text-lg font-bold text-ink"
              : "text-base font-medium text-inkSoft",
        ].join(" ")}
      >
        {transcript ? `“${transcript}”` : "Bolna shuru kijiye… (jaise: 5 kg chawal Gupta Store)"}
      </p>

      {hint && (
        <p
          role="status"
          className="mt-2 rounded-lg border border-[#E4C88A] bg-[#FBF3DF] px-3 py-2 text-sm leading-5 text-[#7A5A12]"
        >
          {hint}
        </p>
      )}

      {transcript && (
        <button
          type="button"
          onClick={() => onSubmit(transcript)}
          disabled={disabled}
          className="mt-2.5 min-h-12 w-full rounded-xl bg-saffron px-4 py-3 text-base font-bold text-white hover:bg-saffronDeep disabled:opacity-40"
        >
          {parsing ? "Samajh raha hoon…" : "Samajh ke likh dijiye"}
        </button>
      )}
    </>
  );
});

export default TranscriptDisplay;
