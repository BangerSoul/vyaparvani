import { getLanguageSpec, SUPPORTED_LANGUAGES, type LanguageId } from "./languages";
import {
  IDB_STORES,
  idbClearStore,
  idbDelete,
  idbGetAll,
  idbPut,
  isIndexedDbAvailable,
} from "./local-db";

export const MAX_QUEUED_VOICE_NOTES = 25;

export type QueuedVoiceNote = {
  id: string;
  createdAt: string;
  language: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  attempts: number;
  lastError?: string;
  status: "pending" | "failed";
};

export type AsrLanguageDiagnostic = {
  languageId: LanguageId;
  label: string;
  speechLang: string;
  webSpeechSupported: boolean;
  mediaRecorderSupported: boolean;
  offlineLocalParserSupported: boolean;
};

export type VoiceCaptureCapabilities = {
  webSpeechAvailable: boolean;
  mediaRecorderAvailable: boolean;
  indexedDbAvailable: boolean;
  online: boolean;
};

function newVoiceQueueId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `vq-${crypto.randomUUID().slice(0, 10)}`;
  }
  return `vq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function inferAudioFilename(mimeType: string): string {
  const mime = (mimeType || "").toLowerCase();
  if (mime.includes("mp4") || mime.includes("m4a")) return "voice-note.mp4";
  if (mime.includes("wav")) return "voice-note.wav";
  if (mime.includes("ogg")) return "voice-note.ogg";
  return "voice-note.webm";
}

export function getVoiceCaptureCapabilities(): VoiceCaptureCapabilities {
  if (typeof window === "undefined") {
    return {
      webSpeechAvailable: false,
      mediaRecorderAvailable: false,
      indexedDbAvailable: false,
      online: false,
    };
  }
  const win = window as unknown as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  return {
    webSpeechAvailable: Boolean(win.SpeechRecognition || win.webkitSpeechRecognition),
    mediaRecorderAvailable: Boolean(
      typeof navigator !== "undefined" &&
        typeof navigator.mediaDevices?.getUserMedia === "function" &&
        typeof MediaRecorder !== "undefined",
    ),
    indexedDbAvailable: isIndexedDbAvailable(),
    online: typeof navigator !== "undefined" ? navigator.onLine !== false : true,
  };
}

export function getAsrDiagnostics(activeLangId: LanguageId = "hinglish"): {
  capabilities: VoiceCaptureCapabilities;
  preferredSpeechLang: string;
  languages: AsrLanguageDiagnostic[];
} {
  const capabilities = getVoiceCaptureCapabilities();
  const preferred = getLanguageSpec(activeLangId);
  const languages: AsrLanguageDiagnostic[] = SUPPORTED_LANGUAGES.map((spec) => ({
    languageId: spec.id,
    label: spec.label,
    speechLang: spec.speechLang,
    webSpeechSupported: capabilities.webSpeechAvailable,
    mediaRecorderSupported: capabilities.mediaRecorderAvailable,
    offlineLocalParserSupported: true,
  }));

  return {
    capabilities,
    preferredSpeechLang: preferred.speechLang,
    languages,
  };
}

export async function listQueuedVoiceNotes(): Promise<QueuedVoiceNote[]> {
  const rows = await idbGetAll<QueuedVoiceNote>(IDB_STORES.voiceQueue);
  return rows.sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
}

export async function getQueuedVoiceNoteCount(): Promise<number> {
  const rows = await listQueuedVoiceNotes();
  return rows.length;
}

export async function enqueueOfflineVoiceNote(input: {
  blob: Blob;
  language: string;
  lastError?: string;
}): Promise<QueuedVoiceNote | null> {
  if (!isIndexedDbAvailable() || !(input.blob instanceof Blob) || input.blob.size <= 0) {
    return null;
  }

  const existing = await listQueuedVoiceNotes();
  if (existing.length >= MAX_QUEUED_VOICE_NOTES) {
    // Evict oldest note so offline queue never grows unbounded.
    const oldest = existing[0];
    if (oldest) await idbDelete(IDB_STORES.voiceQueue, oldest.id);
  }

  const note: QueuedVoiceNote = {
    id: newVoiceQueueId(),
    createdAt: new Date().toISOString(),
    language: (input.language || "hinglish").trim(),
    mimeType: input.blob.type || "audio/webm",
    sizeBytes: input.blob.size,
    blob: input.blob,
    attempts: 0,
    ...(input.lastError ? { lastError: input.lastError.slice(0, 200) } : {}),
    status: "pending",
  };

  const ok = await idbPut(IDB_STORES.voiceQueue, note);
  return ok ? note : null;
}

export async function removeQueuedVoiceNote(id: string): Promise<boolean> {
  return idbDelete(IDB_STORES.voiceQueue, id);
}

export async function clearQueuedVoiceNotes(): Promise<boolean> {
  return idbClearStore(IDB_STORES.voiceQueue);
}

export async function retryQueuedVoiceNotes(opts?: {
  endpoint?: string;
  maxItems?: number;
  fetchFn?: typeof fetch;
  onTranscribed?: (note: QueuedVoiceNote, text: string) => void | Promise<void>;
}): Promise<{
  processed: number;
  succeeded: number;
  failed: number;
  remaining: number;
  results: Array<{ id: string; ok: boolean; text?: string; error?: string }>;
}> {
  const notes = await listQueuedVoiceNotes();
  if (notes.length === 0) {
    return { processed: 0, succeeded: 0, failed: 0, remaining: 0, results: [] };
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return {
      processed: 0,
      succeeded: 0,
      failed: 0,
      remaining: notes.length,
      results: [],
    };
  }

  const endpoint = opts?.endpoint ?? "/api/transcribe";
  const fetchImpl = opts?.fetchFn ?? fetch;
  const maxItems = Math.max(1, opts?.maxItems ?? MAX_QUEUED_VOICE_NOTES);
  const batch = notes.slice(0, maxItems);

  let succeeded = 0;
  let failed = 0;
  const results: Array<{ id: string; ok: boolean; text?: string; error?: string }> = [];

  for (const note of batch) {
    try {
      const form = new FormData();
      form.append("audio", note.blob, inferAudioFilename(note.mimeType));
      if (note.language) {
        form.append("language", note.language);
      }

      const res = await fetchImpl(endpoint, { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };

      if (!res.ok) {
        const errMsg = data.error || `Transcription error (${res.status})`;
        failed += 1;
        await idbPut(IDB_STORES.voiceQueue, {
          ...note,
          attempts: note.attempts + 1,
          lastError: errMsg,
          status: "failed" as const,
        });
        results.push({ id: note.id, ok: false, error: errMsg });
        if (res.status === 400 || res.status === 401) {
          // Server ASR is unconfigured or invalid credentials — stop retrying remaining items.
          break;
        }
        continue;
      }

      const text = typeof data.text === "string" ? data.text.trim() : "";
      await idbDelete(IDB_STORES.voiceQueue, note.id);
      succeeded += 1;
      if (text && opts?.onTranscribed) {
        await opts.onTranscribed(note, text);
      }
      results.push({ id: note.id, ok: true, text });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : "Network error while retrying voice note";
      failed += 1;
      await idbPut(IDB_STORES.voiceQueue, {
        ...note,
        attempts: note.attempts + 1,
        lastError: errMsg,
        status: "failed" as const,
      });
      results.push({ id: note.id, ok: false, error: errMsg });
    }
  }

  const remaining = await getQueuedVoiceNoteCount();
  return {
    processed: results.length,
    succeeded,
    failed,
    remaining,
    results,
  };
}
