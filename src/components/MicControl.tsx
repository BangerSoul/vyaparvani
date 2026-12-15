"use client";

import { useEffect, useRef, useState } from "react";
import {
  WebSpeechAdapter,
  type QueuedVoiceNote,
  type SpeechInputAdapter,
} from "@/lib/speech-adapter";
import { playChime } from "@/lib/sound-chimes";
import { MicIcon } from "@/components/Icons";

// Voice Activity Detection (VAD) tuning for counter environments.
const VAD_MIN_SPEECH_RMS = 0.016; // Minimum RMS level above ambient noise floor required to detect speech
const VAD_MAX_SPEECH_RMS = 0.048; // Upper clamp so loud shops don't block speech triggers
const VAD_SILENCE_MS = 1200; // Auto-stop recording after 1.2s of post-speech silence
const WEBSPEECH_FINAL_PAUSE_MS = 1400; // Auto-finalize continuous Web Speech after 1.4s pause on a finalized phrase
const WEBSPEECH_INTERIM_PAUSE_MS = 2100; // Auto-finalize if interim speech stops changing for 2.1s
const WEBSPEECH_STALL_MS = 3200; // Fail over if speech audio is detected but Web Speech returns zero transcripts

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
  rearmNonce?: number;
  autoStopSilence?: boolean;
  muted?: boolean;
  variant?: "compact" | "hero-pill";
  label?: string;
  onOfflineAudioQueued?: (note: QueuedVoiceNote) => void;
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
  rearmNonce = 0,
  autoStopSilence = true,
  muted = false,
  variant = "compact",
  label,
  onOfflineAudioQueued,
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
  const lastRearmNonceRef = useRef(0);
  const vadCleanupRef = useRef<(() => void) | null>(null);
  const speechPauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const webSpeechStallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasTranscriptRef = useRef(false);

  const autoStopRef = useRef(autoStopSilence);
  autoStopRef.current = autoStopSilence;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const disabledRef = useRef(Boolean(disabled));
  disabledRef.current = Boolean(disabled);
  const transcribingRef = useRef(transcribing);
  transcribingRef.current = transcribing;

  // Latest callbacks without re-creating the recognition adapter on re-render.
  const cbRef = useRef({
    onResult,
    onStop,
    onSessionEnd,
    onError,
    onStart,
    onOfflineAudioQueued,
  });
  cbRef.current = {
    onResult,
    onStop,
    onSessionEnd,
    onError,
    onStart,
    onOfflineAudioQueued,
  };

  function clearSpeechTimers() {
    if (speechPauseTimerRef.current) {
      clearTimeout(speechPauseTimerRef.current);
      speechPauseTimerRef.current = null;
    }
    if (webSpeechStallTimerRef.current) {
      clearTimeout(webSpeechStallTimerRef.current);
      webSpeechStallTimerRef.current = null;
    }
  }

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

  function attachVadStream(sid: number, s: MediaStream, ownedByVad: boolean, impl: SpeechInputAdapter) {
    if (sid !== sessionIdRef.current || !sessionActiveRef.current) {
      if (ownedByVad) {
        for (const t of s.getTracks()) t.stop();
      }
      return;
    }
    const w = window as WindowWithWebkitAudio;
    const AudioCtx = w.AudioContext ?? w.webkitAudioContext;
    const hasAudioTrack = typeof s.getAudioTracks === "function" ? s.getAudioTracks().length > 0 : true;
    if (!AudioCtx || !hasAudioTrack) {
      if (ownedByVad) {
        for (const t of s.getTracks()) t.stop();
      }
      return;
    }

    stopVadMonitor();
    let cancelled = false;
    let rafId = 0;
    let ctx: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;

    const cleanup = () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (source) {
        try {
          source.disconnect();
        } catch {
          // ignore
        }
        source = null;
      }
      if (ownedByVad) {
        for (const t of s.getTracks()) {
          try {
            t.stop();
          } catch {
            // ignore
          }
        }
      }
      if (ctx) {
        void ctx.close().catch(() => {});
        ctx = null;
      }
    };
    vadCleanupRef.current = cleanup;

    try {
      ctx = new AudioCtx();
      source = ctx.createMediaStreamSource(s);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);

      const buf = new Uint8Array(analyser.fftSize);
      let ambientFloor = 0.012;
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

        if (!speechDetected && rms < ambientFloor * 1.8) {
          ambientFloor = ambientFloor * 0.92 + rms * 0.08;
        }
        const speechThreshold = Math.max(
          VAD_MIN_SPEECH_RMS,
          Math.min(VAD_MAX_SPEECH_RMS, ambientFloor * 2.2),
        );
        const silenceThreshold = Math.max(0.009, speechThreshold * 0.62);

        if (rms >= speechThreshold) {
          if (!speechDetected && !impl.managesOwnMicStream && !webSpeechStallTimerRef.current) {
            webSpeechStallTimerRef.current = setTimeout(() => {
              if (
                sid === sessionIdRef.current &&
                sessionActiveRef.current &&
                !hasTranscriptRef.current
              ) {
                sessionActiveRef.current = false;
                clearSpeechTimers();
                stopVadMonitor();
                setTranscribing(false);
                impl.stop();
                playChime("error", mutedRef.current);
                cbRef.current.onError("network");
              }
            }, WEBSPEECH_STALL_MS);
          }
          speechDetected = true;
          lastSpeechAt = now;
        }

        const quietFor = speechDetected && rms < silenceThreshold ? Math.max(0, now - lastSpeechAt) : 0;
        const progress = speechDetected ? Math.min(1, quietFor / VAD_SILENCE_MS) : 0;

        if (now - lastUiUpdate >= 60) {
          lastUiUpdate = now;
          setRmsLevel(Math.min(1, rms * 8));
          setSilenceProgress(progress);
        }

        if (speechDetected && rms < silenceThreshold && quietFor >= VAD_SILENCE_MS) {
          stop();
          return;
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    } catch {
      cleanup();
    }
  }

  function startVadMonitor(sid: number, impl: SpeechInputAdapter) {
    stopVadMonitor();
    if (!autoStopRef.current || typeof window === "undefined") return;
    if (impl.managesOwnMicStream) return;
    const w = window as WindowWithWebkitAudio;
    const AudioCtx = w.AudioContext ?? w.webkitAudioContext;
    if (!AudioCtx || !navigator.mediaDevices?.getUserMedia) return;

    let cancelled = false;
    vadCleanupRef.current = () => {
      cancelled = true;
    };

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
        attachVadStream(sid, s, true, impl);
      })
      .catch(() => {
        // Headless or denied mic: fail open, manual tap/fallback still works cleanly
        stopVadMonitor();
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

    clearSpeechTimers();
    const sid = ++sessionIdRef.current;
    finalTextRef.current = "";
    latestInterimRef.current = "";
    hasTranscriptRef.current = false;
    sessionActiveRef.current = true;
    setTranscribing(false);
    playChime("start", mutedRef.current);
    cbRef.current.onStart();
    startVadMonitor(sid, impl);

    impl.start({
      onMediaStream: (stream) => {
        if (sid !== sessionIdRef.current || !sessionActiveRef.current || !autoStopRef.current) {
          return;
        }
        attachVadStream(sid, stream, false, impl);
      },
      onOfflineQueued: (note) => {
        if (sid !== sessionIdRef.current) return;
        cbRef.current.onOfflineAudioQueued?.(note);
      },
      onInterim: (interim) => {
        if (sid !== sessionIdRef.current) return;
        cbRef.current.onResult(finalTextRef.current, interim);
      },
      onResult: (finalChunk, interim) => {
        if (sid !== sessionIdRef.current) return;
        const hadChunk = Boolean(finalChunk.trim() || interim.trim());
        if (hadChunk) {
          hasTranscriptRef.current = true;
          if (webSpeechStallTimerRef.current) {
            clearTimeout(webSpeechStallTimerRef.current);
            webSpeechStallTimerRef.current = null;
          }
        }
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

        if (hadChunk && autoStopRef.current && !impl.managesOwnMicStream) {
          if (speechPauseTimerRef.current) clearTimeout(speechPauseTimerRef.current);
          const hasText = Boolean(finalTextRef.current.trim() || latestInterimRef.current.trim());
          if (hasText) {
            const delayMs = interim.trim() ? WEBSPEECH_INTERIM_PAUSE_MS : WEBSPEECH_FINAL_PAUSE_MS;
            speechPauseTimerRef.current = setTimeout(() => {
              if (sid === sessionIdRef.current && sessionActiveRef.current) {
                stop();
              }
            }, delayMs);
          }
        }
      },
      onEnd: () => {
        if (sid !== sessionIdRef.current || !sessionActiveRef.current) return;
        sessionActiveRef.current = false;
        clearSpeechTimers();
        stopVadMonitor();
        setTranscribing(false);
        const combined = `${finalTextRef.current} ${latestInterimRef.current}`
          .replace(/\s+/g, " ")
          .trim();
        cbRef.current.onStop();
        cbRef.current.onSessionEnd?.(combined);
      },
      onError: (msg) => {
        if (sid !== sessionIdRef.current || !sessionActiveRef.current) return;
        const combined = `${finalTextRef.current} ${latestInterimRef.current}`
          .replace(/\s+/g, " ")
          .trim();
        sessionActiveRef.current = false;
        clearSpeechTimers();
        stopVadMonitor();
        setTranscribing(false);
        if ((msg === "no-speech" || msg === "aborted") && combined) {
          cbRef.current.onStop();
          cbRef.current.onSessionEnd?.(combined);
          return;
        }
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
      clearSpeechTimers();
      stopVadMonitor();
      setTranscribing(false);
      impl.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter, speechLang, autoStartKey]);

  useEffect(() => {
    if (rearmNonce > 0 && rearmNonce !== lastRearmNonceRef.current) {
      lastRearmNonceRef.current = rearmNonce;
      if (
        adapterRef.current &&
        adapterRef.current.isSupported() &&
        !sessionActiveRef.current &&
        !transcribingRef.current &&
        !disabledRef.current
      ) {
        beginSession(adapterRef.current);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rearmNonce]);

  function start() {
    if (transcribing) return;
    const impl = adapterRef.current;
    if (!impl || !impl.isSupported()) return;
    beginSession(impl);
  }

  function stop() {
    clearSpeechTimers();
    stopVadMonitor();
    if (sessionActiveRef.current) {
      playChime("stop", mutedRef.current);
      setTranscribing(true);
    }
    adapterRef.current?.stop();
    cbRef.current.onStop();
  }

  const isHero = variant === "hero-pill";
  const heroLabel =
    label ??
    (listening ? "Sun Raha Hoon... (Listening)" : "Bolke Likho • Tap to Speak");

  return (
    <div className={isHero ? "flex w-full flex-col items-center gap-2" : "flex flex-col items-center gap-2"}>
      <button
        type="button"
        onClick={listening ? stop : start}
        disabled={disabled || !supported || transcribing}
        aria-pressed={listening}
        aria-label={listening ? "Stop recording" : "Start recording"}
        className={[
          isHero
            ? "inline-flex min-h-[56px] w-full items-center justify-center gap-2.5 rounded-full border-2 border-ink border-light-primary dark:border-dark-primary px-6 py-3 text-base font-bold shadow-sm transition-all active:scale-95"
            : "flex h-[68px] w-[68px] flex-col items-center justify-center gap-1 rounded-xl border-[1.5px] border-ink border-light-outline dark:border-dark-outline text-sm font-extrabold shadow-sm transition-all active:translate-x-[1px] active:translate-y-[1px]",
          listening
            ? "bg-cobalt bg-light-secondary text-white text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary mic-listening"
            : "bg-saffron bg-light-primary text-white text-light-on-primary hover:bg-saffronDeep dark:bg-dark-primary dark:text-dark-on-primary",
          "disabled:cursor-not-allowed disabled:opacity-40",
        ].join(" ")}
      >
        <MicIcon size={isHero ? 24 : 24} />
        {isHero ? (
          <span className="truncate">{heroLabel}</span>
        ) : (
          <span className="text-[11px] font-bold leading-none tracking-wider">
            {listening ? "STOP" : "BOX MIC"}
          </span>
        )}
      </button>

      {listening && (
        <div
          role="meter"
          aria-label="Mic audio level"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(rmsLevel * 100)}
          className={isHero ? "w-full max-w-[220px] space-y-1" : "w-[68px] space-y-1"}
        >
          <div className="h-1.5 w-full overflow-hidden rounded-full border border-ink/30 border-light-outline-variant dark:border-dark-outline-variant bg-surface bg-light-surface-container dark:bg-dark-surface-container">
            <div
              className="h-full rounded-full bg-cobalt bg-light-primary dark:bg-dark-primary transition-[width] duration-75"
              style={{ width: `${Math.max(10, Math.round(rmsLevel * 100))}%` }}
            />
          </div>
          {autoStopSilence && silenceProgress > 0.08 && (
            <div className="h-1 w-full overflow-hidden rounded-full bg-lineSoft bg-light-surface-container-high dark:bg-dark-surface-container-high">
              <div
                className="h-full rounded-full bg-emeraldPop bg-light-secondary dark:bg-dark-secondary transition-[width] duration-75"
                style={{ width: `${Math.round(silenceProgress * 100)}%` }}
              />
            </div>
          )}
        </div>
      )}

      <p className="sr-only" role="status">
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
