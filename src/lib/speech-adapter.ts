import { enqueueOfflineVoiceNote, type QueuedVoiceNote } from "./local-asr";

export type { QueuedVoiceNote };

export type SpeechInputCallbacks = {
  onInterim?: (text: string) => void;
  onFinal?: (text: string) => void;
  onResult?: (finalChunk: string, interimText: string) => void;
  onMediaStream?: (stream: MediaStream) => void;
  onOfflineQueued?: (note: QueuedVoiceNote) => void;
  onError?: (message: string) => void;
  onEnd?: () => void;
};

export interface SpeechInputAdapter {
  readonly managesOwnMicStream?: boolean;
  isSupported(): boolean;
  start(callbacks: SpeechInputCallbacks): void;
  stop(): void;
}

type SpeechRecognitionCtor = new () => {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionResultEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
};

type SpeechRecognitionResultEventLike = {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
};

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function canUseWebSpeech(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export class WebSpeechAdapter implements SpeechInputAdapter {
  readonly managesOwnMicStream = false;
  private rec: InstanceType<SpeechRecognitionCtor> | null = null;
  private lang: string;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(lang = "hi-IN") {
    this.lang = lang;
  }

  private clearStopTimer() {
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
  }

  isSupported(): boolean {
    return getSpeechRecognitionCtor() !== null;
  }

  start(callbacks: SpeechInputCallbacks): void {
    const SR = getSpeechRecognitionCtor();
    if (!SR) {
      callbacks.onError?.("speech-recognition-unsupported");
      callbacks.onEnd?.();
      return;
    }

    if (this.rec) {
      this.clearStopTimer();
      const prev = this.rec;
      this.rec = null;
      prev.onresult = null;
      prev.onend = null;
      prev.onerror = null;
      try {
        prev.abort ? prev.abort() : prev.stop();
      } catch {
        // ignore cleanup failure
      }
    }

    const rec = new SR();
    rec.lang = this.lang;
    rec.interimResults = true;
    rec.continuous = true;
    this.rec = rec;

    rec.onresult = (e: SpeechRecognitionResultEventLike) => {
      if (this.rec !== rec) return;
      let finalChunk = "";
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        const t = result?.[0]?.transcript ?? "";
        if (!t) continue;
        if (result.isFinal) {
          finalChunk += t + " ";
        } else {
          interim += t;
        }
      }
      if (finalChunk.trim()) callbacks.onFinal?.(finalChunk.trim());
      if (interim) callbacks.onInterim?.(interim);
      callbacks.onResult?.(finalChunk, interim);
    };

    rec.onend = () => {
      if (this.rec === rec) {
        this.clearStopTimer();
        this.rec = null;
        callbacks.onEnd?.();
      }
    };

    rec.onerror = (e: { error?: string }) => {
      const msg = e?.error || "speech error";
      this.clearStopTimer();
      callbacks.onError?.(msg);
      if (this.rec === rec) {
        this.rec = null;
        callbacks.onEnd?.();
      }
    };

    try {
      rec.start();
    } catch (err: unknown) {
      const name = err instanceof Error ? err.name : "";
      if (name !== "InvalidStateError") {
        this.clearStopTimer();
        this.rec = null;
        callbacks.onError?.(err instanceof Error ? err.message : "speech start failed");
        callbacks.onEnd?.();
      }
    }
  }

  stop(): void {
    const rec = this.rec;
    if (!rec) return;
    this.clearStopTimer();
    const callbacksRef = rec.onend;
    this.stopTimer = setTimeout(() => {
      if (this.rec === rec) {
        this.rec = null;
        callbacksRef?.();
      }
    }, 1200);
    try {
      rec.stop();
    } catch {
      // ignore if already stopped
    }
  }
}

export type WhisperAdapterOptions = {
  getLanguage?: () => string;
  endpoint?: string;
  mimeType?: string;
  offlineQueue?: boolean;
};

function pickRecorderMimeType(preferred?: string): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = [
    preferred,
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
  ].filter((v): v is string => Boolean(v));
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // ignore probe failure
    }
  }
  return undefined;
}

export class WhisperApiAdapter implements SpeechInputAdapter {
  readonly managesOwnMicStream = true;
  private getLanguage?: () => string;
  private endpoint: string;
  private preferredMimeType?: string;
  private offlineQueue: boolean;
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private uploadController: AbortController | null = null;
  private cancelled = false;
  private recordingId = 0;

  constructor(options: WhisperAdapterOptions = {}) {
    this.getLanguage = options.getLanguage;
    this.endpoint = options.endpoint ?? "/api/transcribe";
    this.preferredMimeType = options.mimeType;
    this.offlineQueue = options.offlineQueue ?? true;
  }

  isSupported(): boolean {
    return (
      typeof window !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== "undefined"
    );
  }

  private stopStream(stream: MediaStream | null) {
    if (!stream) return;
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // ignore track stop errors
      }
    }
    if (this.stream === stream) {
      this.stream = null;
    }
  }

  private stopTracks() {
    this.stopStream(this.stream);
  }

  start(callbacks: SpeechInputCallbacks): void {
    if (!this.isSupported()) {
      callbacks.onError?.("whisper-recording-unsupported");
      callbacks.onEnd?.();
      return;
    }

    const sessionId = ++this.recordingId;
    if (this.uploadController) {
      this.uploadController.abort();
      this.uploadController = null;
    }

    if (this.recorder && this.recorder.state !== "inactive") {
      const prevRecorder = this.recorder;
      prevRecorder.ondataavailable = null;
      prevRecorder.onerror = null;
      prevRecorder.onstop = null;
      try {
        prevRecorder.stop();
      } catch {
        // ignore cleanup error
      }
    }
    this.stopTracks();
    this.recorder = null;
    this.cancelled = false;

    void this.beginRecording(callbacks, sessionId);
  }

  private async beginRecording(
    callbacks: SpeechInputCallbacks,
    sessionId: number,
  ): Promise<void> {
    let localStream: MediaStream | null = null;
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      localStream = stream;
      if (sessionId !== this.recordingId) {
        this.stopStream(stream);
        return;
      }
      if (this.cancelled) {
        this.stopStream(stream);
        callbacks.onEnd?.();
        return;
      }
      this.stream = stream;
      callbacks.onMediaStream?.(stream);

      const chosenMime = pickRecorderMimeType(this.preferredMimeType);
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
      this.recorder = recorder;

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e: BlobEvent) => {
        if (sessionId !== this.recordingId) return;
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      recorder.onerror = () => {
        this.stopStream(stream);
        if (this.recorder === recorder) this.recorder = null;
        if (sessionId !== this.recordingId) return;
        callbacks.onError?.("audio-recording-error");
        callbacks.onEnd?.();
      };

      recorder.onstop = async () => {
        const activeMime = recorder.mimeType || chosenMime || "audio/webm";
        this.stopStream(stream);
        if (this.recorder === recorder) this.recorder = null;

        if (sessionId !== this.recordingId) {
          return;
        }
        if (this.cancelled || chunks.length === 0) {
          callbacks.onEnd?.();
          return;
        }

        const ext = activeMime.includes("mp4")
          ? "mp4"
          : activeMime.includes("wav")
            ? "wav"
            : "webm";
        const blob = new Blob(chunks, { type: activeMime });
        const lang = this.getLanguage?.().trim() || "";

        if (this.offlineQueue && typeof navigator !== "undefined" && navigator.onLine === false) {
          const queued = await enqueueOfflineVoiceNote({
            blob,
            language: lang || "hinglish",
            lastError: "offline",
          });
          if (sessionId !== this.recordingId || this.cancelled) return;
          if (queued) {
            callbacks.onInterim?.("Offline voice note save ho gaya — online hone par sync hoga.");
            callbacks.onOfflineQueued?.(queued);
            callbacks.onEnd?.();
            return;
          }
          callbacks.onError?.("offline");
          callbacks.onEnd?.();
          return;
        }

        callbacks.onInterim?.("Whisper se audio samajh raha hoon…");

        const controller = new AbortController();
        this.uploadController = controller;
        try {
          const form = new FormData();
          form.append("audio", blob, `recording.${ext}`);
          if (lang) {
            form.append("language", lang);
          }
          const res = await fetch(this.endpoint, {
            method: "POST",
            body: form,
            signal: controller.signal,
          });
          if (sessionId !== this.recordingId || this.cancelled) return;
          const payload = (await res.json().catch(() => ({}))) as {
            text?: string;
            error?: string;
          };
          if (sessionId !== this.recordingId || this.cancelled) return;
          if (!res.ok) {
            callbacks.onError?.(payload.error || `Whisper error (${res.status})`);
            return;
          }
          const text = typeof payload.text === "string" ? payload.text.trim() : "";
          if (text) {
            callbacks.onFinal?.(text);
            callbacks.onResult?.(text, "");
          }
        } catch (err: unknown) {
          if (sessionId !== this.recordingId || this.cancelled) return;
          if (this.offlineQueue && err instanceof TypeError) {
            const queued = await enqueueOfflineVoiceNote({
              blob,
              language: lang || "hinglish",
              lastError: err.message,
            });
            if (sessionId !== this.recordingId || this.cancelled) return;
            if (queued) {
              callbacks.onInterim?.("Offline voice note save ho gaya — online hone par sync hoga.");
              callbacks.onOfflineQueued?.(queued);
              return;
            }
          }
          callbacks.onError?.(
            err instanceof Error ? err.message : "Whisper upload failed",
          );
        } finally {
          if (this.uploadController === controller) {
            this.uploadController = null;
          }
          if (sessionId === this.recordingId) {
            callbacks.onEnd?.();
          }
        }
      };

      recorder.start();
      if (sessionId === this.recordingId) {
        callbacks.onInterim?.("Audio record ho raha hai…");
      }
    } catch (err: unknown) {
      this.stopStream(localStream);
      this.recorder = null;
      if (sessionId !== this.recordingId) return;
      const name = err instanceof Error ? err.name : "";
      callbacks.onError?.(
        name === "NotAllowedError"
          ? "not-allowed"
          : err instanceof Error
            ? err.message
            : "audio-capture-failed",
      );
      callbacks.onEnd?.();
    }
  }

  stop(): void {
    if (this.recorder && this.recorder.state !== "inactive") {
      try {
        this.recorder.stop();
        return;
      } catch {
        // fall through to cleanup
      }
    }
    this.cancelled = true;
    this.stopTracks();
  }
}
