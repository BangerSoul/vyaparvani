"use client";

import { useEffect, useRef, useState } from "react";
import { WebSpeechAdapter, type SpeechInputAdapter } from "@/lib/speech-adapter";
import { playChime } from "@/lib/sound-chimes";

// Voice Activity Detection (VAD) tuning for noisy counter environments.
const VAD_SPEECH_RMS_THRESHOLD = 0.022; // RMS level above ambient noise floor required to detect speech
const VAD_SILENCE_MS = 1200; // Auto-stop recording after 1.2s of post-speech silence

type Props = {
  listening: boolean;
  onStart: () => void;
  onStop: () => void;
  onResult: (finalText: string, interimText: string) => void;
  onSessionEnd?: (finalTranscript: string) => void;
  onError: (message: string) => void;
  disabled?: boolean;
  adapter?: SpeechInputAdapter;
  speechLang?: string;
  autoStartKey?: number;
  autoStopSilence?: boolean;
  muted?: boolean;
};

type WindowWithWebkitAudio = Window & {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
};

export default function MicControl({
  listening,
  onStart,
  onStop,
  onResult,
  onSessionEnd,
  onError,
  disabled,
  adapter,
  speechLang = "hi-IN",
  autoStartKey = 0,
  autoStopSilence = true,
  muted = false,
}: Props) {
  const [supported, setSupported] = useState(true);
  const [transcribing, setTranscribing] = useState(false);
  const [rmsLevel, setRmsLevel] = useState(0);
  const [silenceProgress, setSilenceProgress] = useState(0);
  const adapterRef = useRef<SpeechInputAdapter | null>(null);
  const finalTextRef = useRef("");
  const latestInterimRef = useRef("");
  const sessionActiveRef = useRef(false);
  const sessionIdRef = useRef(0);
  const lastAutoStartKeyRef = useRef(0);
  const vadCleanupRef = useRef<(() => void) | null>(null);

  const autoStopRef = useRef(autoStopSilence);
  autoStopRef.current = autoStopSilence;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  // Latest callbacks without re-creating the recognition adapter on re-render.
  const cbRef = useRef({ onResult, onStop, onSessionEnd, onError, onStart });
  cbRef.current = { onResult, onStop, onSessionEnd, onError, onStart };

  function stopVadMonitor() {
    if (vadCleanupRef.current) {
      try {
        vadCleanupRef.current();
      } catch {
        // ignore cleanup errors
      }
      vadCleanupRef.current = null;
    }
    setRmsLevel(0);
    setSilenceProgress(0);
  }

  function startVadMonitor(sid: number) {
    stopVadMonitor();
    if (!autoStopRef.current || typeof window === "undefined") return;
    const w = window as WindowWithWebkitAudio;
    const AudioCtx = w.AudioContext ?? w.webkitAudioContext;
    if (!AudioCtx || !navigator.mediaDevices?.getUserMedia) return;

    let cancelled = false;
    let rafId = 0;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;

    const cleanup = () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        for (const t of stream.getTracks()) {
          try {
            t.stop();
          } catch {
            // ignore
          }
        }
        stream = null;
      }
      if (ctx) {
        void ctx.close().catch(() => {});
        ctx = null;
      }
    };
    vadCleanupRef.current = cleanup;

    void navigator.mediaDevices
      .getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      })
      .then((s) => {
        if (cancelled || sid !== sessionIdRef.current || !sessionActiveRef.current) {
          for (const t of s.getTracks()) t.stop();
          return;
        }
        stream = s;
        ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(s);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);

        const buf = new Uint8Array(analyser.fftSize);
        let speechDetected = false;
        let lastSpeechAt = performance.now();
        let lastUiUpdate = 0;

        const tick = () => {
          if (cancelled || sid !== sessionIdRef.current || !sessionActiveRef.current) return;
          analyser.getByteTimeDomainData(buf);
          let sumSq = 0;
          for (let i = 0; i < buf.length; i++) {
            const norm = (buf[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / buf.length);
          const now = performance.now();

          if (rms >= VAD_SPEECH_RMS_THRESHOLD) {
            speechDetected = true;
            lastSpeechAt = now;
          }

          const quietFor = speechDetected ? Math.max(0, now - lastSpeechAt) : 0;
          const progress = speechDetected ? Math.min(1, quietFor / VAD_SILENCE_MS) : 0;

          if (now - lastUiUpdate >= 60) {
            lastUiUpdate = now;
            setRmsLevel(Math.min(1, rms * 8));
            setSilenceProgress(progress);
          }

          if (speechDetected && quietFor >= VAD_SILENCE_MS) {
            stop();
            return;
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      })
      .catch(() => {
        // Headless or denied mic: fail open, manual tap/fallback still works cleanly
        cleanup();
      });
  }

  function beginSession(impl: SpeechInputAdapter) {
    if (!impl || !impl.isSupported()) return;
    // Barge-in: cancel ongoing readback immediately when shopkeeper taps mic
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }

    const sid = ++sessionIdRef.current;
    finalTextRef.current = "";
    latestInterimRef.current = "";
    sessionActiveRef.current = true;
    setTranscribing(false);
    playChime("start", mutedRef.current);
    cbRef.current.onStart();
    startVadMonitor(sid);

    impl.start({
      onInterim: (interim) => {
        if (sid !== sessionIdRef.current) return;
        cbRef.current.onResult(finalTextRef.current, interim);
      },
      onResult: (finalChunk, interim) => {
        if (sid !== sessionIdRef.current) return;
        if (finalChunk) {
          const clean = finalChunk.trim();
          if (clean) {
            finalTextRef.current = finalTextRef.current
              ? `${finalTextRef.current.trimEnd()} ${clean} `
              : `${clean} `;
          }
        }
        latestInterimRef.current = interim || "";
        cbRef.current.onResult(finalTextRef.current, interim);
      },
      onEnd: () => {
        if (sid !== sessionIdRef.current || !sessionActiveRef.current) return;
        sessionActiveRef.current = false;
        stopVadMonitor();
        setTranscribing(false);
        const combined = `${finalTextRef.current} ${latestInterimRef.current}`
          .replace(/\s+/g, " ")
          .trim();
        cbRef.current.onStop();
        cbRef.current.onSessionEnd?.(combined);
      },
      onError: (msg) => {
        if (sid !== sessionIdRef.current) return;
        sessionActiveRef.current = false;
        stopVadMonitor();
        setTranscribing(false);
        playChime("error", mutedRef.current);
        cbRef.current.onError(msg);
      },
    });
  }

  useEffect(() => {
    const impl = adapter ?? new WebSpeechAdapter(speechLang);
    adapterRef.current = impl;
    setSupported(impl.isSupported());
    if (autoStartKey > 0 && autoStartKey !== lastAutoStartKeyRef.current) {
      lastAutoStartKeyRef.current = autoStartKey;
      beginSession(impl);
    }
    return () => {
      sessionIdRef.current += 1;
      sessionActiveRef.current = false;
      stopVadMonitor();
      setTranscribing(false);
      impl.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter, speechLang, autoStartKey]);

  function start() {
    if (transcribing) return;
    const impl = adapterRef.current;
    if (!impl || !impl.isSupported()) return;
    beginSession(impl);
  }

  function stop() {
    stopVadMonitor();
    if (sessionActiveRef.current) {
      playChime("stop", mutedRef.current);
      setTranscribing(true);
    }
    adapterRef.current?.stop();
    cbRef.current.onStop();
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <button
        type="button"
        onClick={listening ? stop : start}
        disabled={disabled || !supported || transcribing}
        aria-pressed={listening}
        aria-label={listening ? "Stop recording" : "Start recording"}
        className={[
          "flex h-28 w-28 items-center justify-center rounded-full text-white transition-colors",
          listening ? "bg-saffronDeep mic-listening" : "bg-saffron hover:bg-saffronDeep",
          "disabled:opacity-40 disabled:cursor-not-allowed",
        ].join(" ")}
      >
        <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
          <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
          <line x1="12" y1="19" x2="12" y2="22" />
        </svg>
      </button>

      {listening && (
        <div
          role="meter"
          aria-label="Mic audio level"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(rmsLevel * 100)}
          className="w-36 space-y-1"
        >
          <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
            <div
              className="h-full rounded-full bg-saffron transition-[width] duration-75"
              style={{ width: `${Math.max(8, Math.round(rmsLevel * 100))}%` }}
            />
          </div>
          {autoStopSilence && silenceProgress > 0.08 && (
            <div className="h-1 w-full overflow-hidden rounded-full bg-[#EFEAE0]">
              <div
                className="h-full rounded-full bg-[#2E6B2E] transition-[width] duration-75"
                style={{ width: `${Math.round(silenceProgress * 100)}%` }}
              />
            </div>
          )}
        </div>
      )}

      <p className="text-center text-sm text-inkSoft" role="status">
        {!supported
          ? "Is browser mein voice nahi chalta — neeche type karke bhi try kijiye."
          : transcribing
            ? "Audio samajh raha hoon…"
            : listening
              ? autoStopSilence
                ? "Sun raha hoon… bolna band kijiye, apne aap ruk jayega."
                : "Sun raha hoon… bolte rahiye"
              : "Mic dabaake boliye"}
      </p>
    </div>
  );
}
