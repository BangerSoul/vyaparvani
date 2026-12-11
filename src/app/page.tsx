"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import MicControl from "@/components/MicControl";
import EntryCard from "@/components/EntryCard";
import BillModal from "@/components/BillModal";
import QrSyncModal from "@/components/QrSyncModal";
import TranscriptDisplay, { type TranscriptDisplayHandle } from "@/components/TranscriptDisplay";
import {
  buildSeededDemoData,
  buildWasooliEntry,
  computePartyBalances,
  loadEntries,
  saveEntries,
  toDraft,
  type Entry,
} from "@/lib/store";
import {
  buildDayCloseCsv,
  buildDistributorCsv,
  buildKhataWhatsAppUrl,
} from "@/lib/share";
import {
  DEFAULT_STOCK,
  addCustomSku,
  applyOrderStockDeduction,
  applyOrderStockRollback,
  applyRestock,
  buildReorderWhatsAppUrl,
  computeOrderBill,
  getLowStockItems,
  loadStock,
  normalizeSkuKey,
  parseRestockIntent,
  saveStock,
  snapshotOrderItems,
  stripRestockBoilerplate,
  updateSkuPrice,
  type StockItem,
} from "@/lib/inventory";
import { getIstDate, type ParsedEntry } from "@/lib/schema";
import {
  detectProviderFromKey,
  providerDisplayName,
  type AiProvider,
} from "@/lib/ai-provider";
import {
  LANG_STORAGE_KEY,
  SUPPORTED_LANGUAGES,
  getLanguageSpec,
  pickSpeechVoice,
  type LanguageId,
} from "@/lib/languages";
import {
  DEMO_VOICE_PHRASES,
  DemoVoiceAdapter,
  WebSpeechAdapter,
  WhisperApiAdapter,
  type SpeechInputAdapter,
} from "@/lib/speech-adapter";
import {
  DEFAULT_SHOP_CODE,
  deriveShopId,
  generateWriteToken,
  sanitizeShopCode,
  splitShopId,
} from "@/lib/shop-identity";

type Status = "idle" | "listening" | "parsing" | "error";
type CounterTab = "all" | "khata" | "stock";
type StoreSyncStatus = "idle" | "syncing" | "synced" | "pending" | "offline";
const COUNTER_TABS: CounterTab[] = ["all", "khata", "stock"];

const KIRANA_DICTIONARY_TERMS = [
  "drib",
  "kalawa",
  "peti",
  "darjan",
  "wasooli",
  "udhaar",
  "chawal",
  "atta",
  "Gupta Store",
  "Sharma Kirana",
];

const WISPR_SNIPPETS = [
  "5 kg chawal Gupta store ko bhej do",
  "1 drib tel Verma store ke liye",
  "8 kalawa agarbatti Sharma kirana ko",
  "Sharma kirana se 300 wasooli",
];

const SAMPLE_CHIPS = [
  "5 kg chawal Gupta store ko bhej do",
  "Sharma kirana se 300 wasooli",
  "chawal bhej do",
  "Shyam Trader ko 5 peti tel aur Suresh ka 500 udhaar",
] as const;

function getEntryIstDate(createdAt: string): string {
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return "";
  return getIstDate(0, d);
}

/** Accept a pasted full shop id (CODE-<tag>) as just the code part. */
function stripOwnTag(input: string, currentShopId: string): string {
  const cleaned = input.trim();
  const { tag } = splitShopId(currentShopId);
  const suffix = tag ? `-${tag}` : "";
  return suffix && cleaned.endsWith(suffix) ? cleaned.slice(0, -suffix.length) : cleaned;
}

export default function Home() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [stock, setStock] = useState<StockItem[]>([]);
  const [stockHydrated, setStockHydrated] = useState(false);
  const [showStockDrawer, setShowStockDrawer] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [toast, setToast] = useState("");
  const [filter, setFilter] = useState<"all" | "khata" | "stock">("all");
  const [subFilter, setSubFilter] = useState<"all" | "order" | "ledger">("all");
  const [showSetup, setShowSetup] = useState(false);
  const [showVoiceOptions, setShowVoiceOptions] = useState(false);
  const [showLangMenu, setShowLangMenu] = useState(false);
  const [selectedPartyKey, setSelectedPartyKey] = useState<string | null>(null);
  const [shopCode, setShopCode] = useState(DEFAULT_SHOP_CODE);
  const [shopName, setShopName] = useState("Apni Dukaan");
  const [writeToken, setWriteToken] = useState("");
  const [isSeedDemo, setIsSeedDemo] = useState(false);
  const [syncStatus, setSyncStatus] = useState<StoreSyncStatus>("idle");
  const [syncDetail, setSyncDetail] = useState("");
  const [syncRetry, setSyncRetry] = useState(0);
  const [storeBackend, setStoreBackend] = useState("local-json");
  const [showQrModal, setShowQrModal] = useState(false);
  const [billEntryId, setBillEntryId] = useState<string | null>(null);
  const [showAddSku, setShowAddSku] = useState(false);
  const [newSkuName, setNewSkuName] = useState("");
  const [newSkuQty, setNewSkuQty] = useState("10");
  const [newSkuUnit, setNewSkuUnit] = useState("kg");
  const [newSkuPrice, setNewSkuPrice] = useState("50");
  const [mounted, setMounted] = useState(false);
  const [hasServerKey, setHasServerKey] = useState(false);
  const [serverProvider, setServerProvider] = useState<AiProvider | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [keyError, setKeyError] = useState("");
  const [clarifyingEntryId, setClarifyingEntryId] = useState<string | null>(null);
  const [voiceAnswer, setVoiceAnswer] = useState<{
    question: string;
    answer: string;
    kind: NonNullable<ParsedEntry["queryKind"]>;
  } | null>(null);
  const [wisprMode, setWisprMode] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [showDictionary, setShowDictionary] = useState(false);
  const [useWhisperFallback, setUseWhisperFallback] = useState(false);
  const [demoVoiceMode, setDemoVoiceMode] = useState(false);
  const [demoPhraseIdx, setDemoPhraseIdx] = useState(0);
  const [autoStartMicKey, setAutoStartMicKey] = useState(0);
  const [wisprPending, setWisprPending] = useState(false);
  const [selectedLangId, setSelectedLangId] = useState<LanguageId>("hinglish");
  const selectedLangIdRef = useRef(selectedLangId);
  selectedLangIdRef.current = selectedLangId;
  const [langMicHint, setLangMicHint] = useState("");
  const [muted, setMuted] = useState(false);
  const [lastParseMs, setLastParseMs] = useState<number | null>(null);
  const [lastDegraded, setLastDegraded] = useState(false);
  const [lastDraftMeta, setLastDraftMeta] = useState<{ id: string; at: number } | null>(null);
  const [highlightedEntryId, setHighlightedEntryId] = useState<string | null>(null);
  // The shop id is always code + tag of the write token, so it is derived, not stored.
  const shopId = useMemo(
    () => (writeToken ? deriveShopId(shopCode, writeToken) : ""),
    [shopCode, writeToken],
  );
  const textRef = useRef<HTMLInputElement>(null);
  const counterTabRefs = useRef<Record<CounterTab, HTMLButtonElement | null>>({
    all: null,
    khata: null,
    stock: null,
  });
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const wisprTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const parsingLockRef = useRef(false);
  const hasSyncedStoreRef = useRef(false);
  const lastSyncedStoreKeyRef = useRef<string | null>(null);
  const syncAttemptRef = useRef(0);
  const syncRevisionRef = useRef(0);
  const transcriptBoxRef = useRef<TranscriptDisplayHandle>(null);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const stockRef = useRef(stock);
  stockRef.current = stock;
  const parseAndAddRef = useRef<
    (text: string, options?: { resetClarify?: boolean; targetClarifyEntry?: Entry }) => Promise<void>
  >(async () => {});
  const updateEntryRef = useRef<(id: string, patch: Partial<Entry>) => void>(() => {});
  const deleteEntryRef = useRef<(id: string) => void>(() => {});
  const confirmEntryRef = useRef<(id: string) => void>(() => {});
  const clarifyRef = useRef<(entry: Entry) => void>(() => {});
  const speakEntryRef = useRef<(entry: Entry) => void>(() => {});
  const handsFreeRef = useRef(handsFree);
  handsFreeRef.current = handsFree;
  const apiKeyRef = useRef(apiKey);
  apiKeyRef.current = apiKey;

  const clearWisprTimer = useCallback(() => {
    if (wisprTimerRef.current) {
      clearTimeout(wisprTimerRef.current);
      wisprTimerRef.current = null;
    }
    setWisprPending(false);
  }, []);

  const clarifyingEntry = useMemo(
    () => entries.find((e) => e.id === clarifyingEntryId) ?? null,
    [entries, clarifyingEntryId],
  );

  const demoVoicePhrase = useMemo(() => {
    if (clarifyingEntry) {
      if (clarifyingEntry.missing.includes("quantity") && clarifyingEntry.party) {
        return "5 kg";
      }
      if (clarifyingEntry.type === "ledger" && clarifyingEntry.missing.includes("amount")) {
        return "500 rupaye";
      }
      if (clarifyingEntry.missing.includes("party")) {
        return "Verma store";
      }
      return "5 kg Verma store";
    }
    return DEMO_VOICE_PHRASES[demoPhraseIdx % DEMO_VOICE_PHRASES.length];
  }, [clarifyingEntry, demoPhraseIdx]);

  const demoVoicePhraseRef = useRef(demoVoicePhrase);
  demoVoicePhraseRef.current = demoVoicePhrase;

  useEffect(() => {
    setMounted(true);
    try {
      setApiKey(sessionStorage.getItem("vyaparvani.key") || "");
    } catch {
      setApiKey("");
    }
    fetch("/api/parse")
      .then((r) => r.json())
      .then((d) => {
        setHasServerKey(Boolean(d.hasServerKey));
        setServerProvider(d.serverProvider ?? null);
      })
      .catch(() => {
        setHasServerKey(false);
        setServerProvider(null);
      });
  }, []);

  const activeProvider: AiProvider | "demo" =
    serverProvider ?? (apiKey ? detectProviderFromKey(apiKey) ?? "openai" : "demo");
  const keyReady = Boolean(apiKey) || hasServerKey;

  const selectedLang = useMemo(() => getLanguageSpec(selectedLangId), [selectedLangId]);

  const webSpeechSupported = useMemo(
    () => (mounted ? new WebSpeechAdapter(selectedLang.speechLang).isSupported() : true),
    [mounted, selectedLang.speechLang],
  );

  const speechAdapter = useMemo<SpeechInputAdapter>(() => {
    if (mounted && keyReady && (!webSpeechSupported || useWhisperFallback)) {
      return new WhisperApiAdapter({
        getApiKey: () => apiKeyRef.current,
        getLanguage: () => selectedLangIdRef.current,
      });
    }
    if (mounted && !keyReady && (demoVoiceMode || !webSpeechSupported)) {
      return new DemoVoiceAdapter(() => demoVoicePhraseRef.current);
    }
    return new WebSpeechAdapter(selectedLang.speechLang);
  }, [mounted, keyReady, webSpeechSupported, useWhisperFallback, demoVoiceMode, selectedLang.speechLang]);

  const usingWhisper = mounted && keyReady && (!webSpeechSupported || useWhisperFallback);
  const usingDemoVoice = mounted && !keyReady && (demoVoiceMode || !webSpeechSupported);

  useEffect(() => {
    if (wisprMode) {
      textRef.current?.focus();
    } else {
      clearWisprTimer();
    }
  }, [wisprMode, clearWisprTimer]);

  useEffect(() => () => clearWisprTimer(), [clearWisprTimer]);

  function saveKey(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const key = keyInput.trim();
    if (!key) {
      const msg = "API key daaliye (Groq gsk_..., Gemini AIza..., ya OpenAI sk-...).";
      setKeyError(msg);
      setToast(msg);
      return;
    }
    const detected = detectProviderFromKey(key);
    if (!detected) {
      const msg =
        "Galat API key — Groq ('gsk_...'), Gemini ('AIza...'), ya OpenAI ('sk-...') key daaliye (demo ke liye key zaroori nahi hai).";
      setKeyError(msg);
      setToast(msg);
      return;
    }
    setKeyError("");
    try {
      sessionStorage.setItem("vyaparvani.key", key);
    } catch {
      // session-only key is best-effort; keep it in memory regardless
    }
    setApiKey(key);
    setKeyInput("");
    setToast(`${providerDisplayName(detected)} key set — ab real model se parsing hogi.`);
  }

  function removeKey() {
    try {
      sessionStorage.removeItem("vyaparvani.key");
    } catch {
      // ignore
    }
    setApiKey("");
    setKeyError("");
    setToast("API key hatadi — demo parser wapas chal raha hai.");
  }

  useEffect(() => {
    const search =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const explicitDemo = search?.get("demo") === "1";

    if (explicitDemo) {
      const seeded = buildSeededDemoData();
      setIsSeedDemo(true);
      setEntries(seeded.entries);
      setStock(seeded.stock);
      setShopName(seeded.shopName);
    } else {
      setEntries(loadEntries());
      setStock(loadStock());
    }
    setHydrated(true);
    setStockHydrated(true);
    try {
      const savedLang = localStorage.getItem(LANG_STORAGE_KEY);
      if (savedLang) {
        setSelectedLangId(getLanguageSpec(savedLang).id);
      }
      setMuted(localStorage.getItem("vv.muted") === "true");

      if (!explicitDemo) {
        const savedName = localStorage.getItem("vyaparvani.shopName.v1");
        if (savedName && savedName.trim()) setShopName(savedName.trim());
      }

      const savedToken = localStorage.getItem("vyaparvani.writeToken.v1");
      const finalToken = (savedToken && savedToken.trim()) || generateWriteToken();
      setWriteToken(finalToken);
      localStorage.setItem("vyaparvani.writeToken.v1", finalToken);

      // Older builds saved only a full shop id; keep its code part.
      const savedCode = localStorage.getItem("vyaparvani.shopCode.v1");
      const legacyId = localStorage.getItem("vyaparvani.shopId.v1");
      setShopCode(sanitizeShopCode(savedCode || (legacyId ? splitShopId(legacyId).code : "")));
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const syncVoices = () => {
      try {
        voicesRef.current = window.speechSynthesis.getVoices();
      } catch {
        voicesRef.current = [];
      }
    };
    syncVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", syncVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", syncVoices);
    };
  }, []);

  useEffect(() => {
    if (!mounted) return;
    try {
      localStorage.setItem(LANG_STORAGE_KEY, selectedLangId);
    } catch {
      // ignore
    }
  }, [selectedLangId, mounted]);

  useEffect(() => {
    if (!mounted) return;
    try {
      localStorage.setItem("vv.muted", muted ? "true" : "false");
    } catch {
      // ignore
    }
  }, [muted, mounted]);

  useEffect(() => {
    if (!mounted) return;
    try {
      localStorage.setItem("vyaparvani.shopName.v1", shopName);
    } catch {
      // ignore
    }
  }, [shopName, mounted]);

  useEffect(() => {
    if (!mounted) return;
    try {
      localStorage.setItem("vyaparvani.shopCode.v1", shopCode);
    } catch {
      // ignore
    }
  }, [shopCode, mounted]);

  useEffect(() => {
    if (!hydrated || !stockHydrated || !mounted || !shopId) return;

    const isDefaultUnmodified =
      entries.length === 0 &&
      shopName === "Apni Dukaan" &&
      selectedLangId === "hinglish" &&
      shopCode === DEFAULT_SHOP_CODE &&
      stock.length === DEFAULT_STOCK.length &&
      stock.every((item, idx) => {
        const def = DEFAULT_STOCK[idx];
        return (
          item.sku === def.sku &&
          item.label === def.label &&
          item.quantity === def.quantity &&
          item.unit === def.unit &&
          item.lowThreshold === def.lowThreshold &&
          item.unitPrice === def.unitPrice
        );
      });

    if (!hasSyncedStoreRef.current && isDefaultUnmodified) {
      return;
    }

    const syncKey = JSON.stringify([shopId, shopName, selectedLangId, entries, stock]);
    if (lastSyncedStoreKeyRef.current === syncKey) {
      return;
    }

    const ctrl = new AbortController();
    const attempt = ++syncAttemptRef.current;
    const revision = Math.max(Date.now(), syncRevisionRef.current + 1);
    syncRevisionRef.current = revision;
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, 10_000);
    setSyncStatus("syncing");
    setSyncDetail("Syncing entries and stock…");
    const timer = setTimeout(() => {
      void fetch("/api/store", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(writeToken ? { "x-shop-token": writeToken } : {}),
        },
        body: JSON.stringify({
          shopId,
          shopName,
          language: selectedLangId,
          ...(writeToken ? { writeToken } : {}),
          revision,
          entries,
          stock,
        }),
        signal: ctrl.signal,
      })
        .then(async (res) => {
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            backend?: string;
            durableSync?: boolean;
            localBackup?: { stored?: boolean; mode?: string };
            stale?: boolean;
            currentRevision?: number;
            error?: string;
          };
          if (ctrl.signal.aborted || attempt !== syncAttemptRef.current) return;
          if (data.backend) setStoreBackend(data.backend);
          if (res.status === 409 && data.stale) {
            if (typeof data.currentRevision === "number") {
              syncRevisionRef.current = Math.max(syncRevisionRef.current, data.currentRevision);
            }
            setSyncStatus("pending");
            setSyncDetail("A newer cloud snapshot exists. Retry to sync these local entries and stock.");
            return;
          }
          if (!res.ok || !data.ok) {
            if (data.localBackup?.stored) {
              setSyncStatus("pending");
              setSyncDetail(
                data.backend === "upstash"
                  ? "Entries and stock saved locally; Upstash sync is pending."
                  : "Entries and stock saved locally; cloud sync is pending.",
              );
            } else {
              setSyncStatus("offline");
              setSyncDetail(data.error || "Sync failed; the local browser backup remains available.");
            }
            return;
          }
          lastSyncedStoreKeyRef.current = syncKey;
          if (data.durableSync) {
            hasSyncedStoreRef.current = true;
            setSyncStatus("synced");
            setSyncDetail(`Entries and stock confirmed in ${data.backend ?? "cloud"}.`);
          } else {
            setSyncStatus("pending");
            setSyncDetail(
              data.localBackup?.stored
                ? "Saved locally; cloud storage is not configured."
                : "Cloud storage is unavailable; browser backup is retained.",
            );
          }
        })
        .catch(() => {
          if (attempt !== syncAttemptRef.current) return;
          setSyncStatus("offline");
          setSyncDetail(
            timedOut
              ? "Entries and stock sync timed out; browser backup is saved locally."
              : "Entries and stock sync failed or are offline; browser backup is saved locally.",
          );
        })
        .finally(() => {
          window.clearTimeout(timeout);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      window.clearTimeout(timeout);
      syncAttemptRef.current += 1;
      ctrl.abort();
    };
  }, [entries, stock, shopId, shopCode, shopName, selectedLangId, writeToken, hydrated, stockHydrated, mounted, syncRetry]);

  useEffect(() => {
    if (hydrated) saveEntries(entries);
  }, [entries, hydrated]);

  useEffect(() => {
    if (stockHydrated) saveStock(stock);
  }, [stock, stockHydrated]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 12000);
    return () => clearTimeout(t);
  }, [toast]);

  const partyBalances = useMemo(() => computePartyBalances(entries), [entries]);
  const lowStockItems = useMemo(() => getLowStockItems(stock), [stock]);

  const dailySummary = useMemo(() => {
    const todayIso = getIstDate(0);
    const todayConfirmed = entries.filter(
      (e) => e.status === "confirmed" && getEntryIstDate(e.createdAt) === todayIso,
    );
    const ordersToday = todayConfirmed.filter((e) => e.type === "order");
    const billTotalsById: Record<string, number> = {};
    let salesBilledToday = 0;
    for (const e of ordersToday) {
      const total = computeOrderBill(e.items, stock).total;
      billTotalsById[e.id] = total;
      salesBilledToday += total;
    }
    const creditToday = todayConfirmed
      .filter((e) => e.ledgerAction === "credit_given" && e.amount)
      .reduce((sum, e) => sum + (e.amount ?? 0), 0);
    const wasooliToday = todayConfirmed
      .filter((e) => e.ledgerAction === "payment_received" && e.amount)
      .reduce((sum, e) => sum + (e.amount ?? 0), 0);
    const totalOutstanding = partyBalances
      .filter((p) => p.netBalance > 0)
      .reduce((sum, p) => sum + p.netBalance, 0);
    return {
      todayIso,
      confirmedCount: todayConfirmed.length,
      ordersCount: ordersToday.length,
      salesBilledToday,
      billTotalsById,
      creditToday,
      wasooliToday,
      totalOutstanding,
      lowStockCount: lowStockItems.length,
      todayConfirmed,
    };
  }, [entries, stock, partyBalances, lowStockItems]);

  const billEntry = useMemo(
    () => (billEntryId ? entries.find((e) => e.id === billEntryId) ?? null : null),
    [billEntryId, entries],
  );

  function downloadDayCloseCsv() {
    const csv = buildDayCloseCsv(dailySummary.todayConfirmed, shopName, dailySummary.todayIso);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vyaparvani-day-close-${dailySummary.todayIso}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setToast("Day Close register CSV download ho gaya.");
  }

  const noEditMetrics = useMemo(() => {
    const confirmed = entries.filter((e) => e.status === "confirmed");
    const total = confirmed.length;
    const unedited = confirmed.filter((e) => !e.edited).length;
    const pct = total > 0 ? Math.round((unedited / total) * 100) : null;
    return { total, unedited, pct };
  }, [entries]);

  const confirmedOrderItemsCount = useMemo(
    () =>
      entries.filter(
        (e) => e.status === "confirmed" && e.type === "order" && e.items.length > 0,
      ).length,
    [entries],
  );

  function downloadDistributorCsv() {
    const csv = buildDistributorCsv(entries);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "vyaparvani-distributor-orders.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setToast("Distributor Order Sheet CSV download ho gaya.");
  }

  function copyDistributorCsv() {
    const csv = buildDistributorCsv(entries);
    navigator.clipboard?.writeText(csv);
    setToast("Distributor Order Sheet CSV copied.");
  }

  const filtered = useMemo(
    () =>
      entries
        .filter((e) => {
          if (filter === "all" && subFilter !== "all") {
            if (subFilter === "order" && e.type !== "order") return false;
            if (subFilter === "ledger" && e.type !== "ledger" && !e.ledgerAction) return false;
          }
          if (selectedPartyKey && (e.party || "").trim().toLowerCase() !== selectedPartyKey) {
            return false;
          }
          return true;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [entries, filter, subFilter, selectedPartyKey],
  );

  const { todayEntries, earlierEntries } = useMemo(() => {
    if (!hydrated) return { todayEntries: [] as Entry[], earlierEntries: [] as Entry[] };
    const todayIst = getIstDate(0);
    const today: Entry[] = [];
    const earlier: Entry[] = [];
    for (const entry of filtered) {
      if (getEntryIstDate(entry.createdAt) === todayIst) {
        today.push(entry);
      } else {
        earlier.push(entry);
      }
    }
    return { todayEntries: today, earlierEntries: earlier };
  }, [filtered, hydrated]);

  const readTyped = () => (textRef.current?.value || "").trim();

  function speakHinglishSummary(text: string) {
    if (mutedRef.current || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = selectedLang.speechLang;
      const voices =
        voicesRef.current.length > 0
          ? voicesRef.current
          : window.speechSynthesis.getVoices?.() ?? [];
      const voice = pickSpeechVoice(voices, selectedLang.speechLang);
      if (voice) {
        try {
          utter.voice = voice;
        } catch {
          // fallback cleanly to browser default voice when synthetic/mock voice objects fail WebIDL checks
        }
      }
      utter.rate = 1;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore speechSynthesis failures in headless/restricted browsers
    }
  }

  function summarizeEntryForSpeech(
    entry: Pick<
      ParsedEntry,
      "party" | "items" | "amount" | "ledgerAction" | "confidence" | "missing" | "clarification"
    >,
    opts?: { confirmed?: boolean; stockSnapshot?: StockItem[] },
  ): string {
    if (!opts?.confirmed && (entry.confidence < 0.6 || (entry.missing?.length ?? 0) > 0)) {
      return entry.clarification || "Kripya entry check kijiye.";
    }
    const party = entry.party.trim() || "Customer";
    const parts: string[] = [];
    if (entry.items.length > 0) {
      parts.push(
        entry.items
          .map((it) => [it.quantity, it.unit, it.product].filter(Boolean).join(" "))
          .join(", "),
      );
      const bill = computeOrderBill(entry.items, opts?.stockSnapshot ?? stock);
      if (bill.total > 0 && (entry.amount === null || entry.amount <= 0)) {
        parts.push(`kul bill ₹${bill.total}`);
      } else if (bill.total > 0 && entry.amount !== null && entry.amount !== bill.total) {
        parts.push(`bill ₹${bill.total}`);
      }
    }
    if (entry.amount !== null && entry.amount > 0) {
      parts.push(
        entry.ledgerAction === "payment_received"
          ? `${entry.amount} rupaye wasooli`
          : `${entry.amount} rupaye udhaar`,
      );
    }
    return opts?.confirmed
      ? `${party}, ${parts.join(" aur ") || "entry"}. Save ho gaya.`
      : `${party}, ${parts.join(" aur ") || "entry"}. Confirm karein?`;
  }

  function buildVoiceQueryAnswer(query: ParsedEntry): string {
    const kind = query.queryKind ?? "general";

    if (kind === "party_balance") {
      const target = query.party.trim();
      if (target) {
        const lower = target.toLowerCase();
        const match =
          partyBalances.find((p) => p.partyKey === lower) ??
          partyBalances.find(
            (p) => p.party.toLowerCase().includes(lower) || lower.includes(p.party.toLowerCase()),
          );
        if (!match) {
          return `${target} ka abhi koi confirmed khata balance nahi hai.`;
        }
        if (match.netBalance > 0) {
          return `${match.party} ka ₹${match.netBalance} baki hai (udhaar ₹${match.creditTotal}, wasooli ₹${match.paidTotal}).`;
        }
        if (match.netBalance < 0) {
          return `${match.party} ke ₹${Math.abs(match.netBalance)} advance jama hain.`;
        }
        return `${match.party} ka hisaab clear hai (₹0 baki).`;
      }
      const pending = partyBalances.filter((p) => p.netBalance > 0);
      const totalPending = pending.reduce((sum, p) => sum + p.netBalance, 0);
      if (pending.length === 0) {
        return "Abhi kisi bhi party par udhaar baki nahi hai.";
      }
      return `Kul ${pending.length} parties par ₹${totalPending} baki hai.`;
    }

    if (kind === "stock_level") {
      const rawProd = query.items[0]?.product?.trim() ?? "";
      if (rawProd) {
        const sku = normalizeSkuKey(rawProd);
        const found =
          stock.find((s) => s.sku === sku) ??
          stock.find(
            (s) =>
              s.label.toLowerCase().includes(rawProd.toLowerCase()) ||
              rawProd.toLowerCase().includes(s.sku),
          );
        if (found) {
          return `${found.label} stock mein ${found.quantity} ${found.unit} bacha hai${
            found.quantity <= found.lowThreshold ? " (Low stock alert!)" : "."
          }`;
        }
        return `${rawProd} abhi Stock Pulse mein tracked nahi hai.`;
      }
      if (lowStockItems.length > 0) {
        return `Low stock alerts (${lowStockItems.length}): ${lowStockItems
          .map((i) => `${i.sku} (${i.quantity} ${i.unit})`)
          .join(", ")}.`;
      }
      return `Sabhi ${stock.length} SKUs stock mein available hain.`;
    }

    return `Aaj ${dailySummary.confirmedCount} confirmed entries hain: kul sale ₹${dailySummary.salesBilledToday}, udhaar ₹${dailySummary.creditToday}, wasooli ₹${dailySummary.wasooliToday}. Kul baki ₹${dailySummary.totalOutstanding}, low stock: ${lowStockItems.length} SKUs.`;
  }

  async function parseAndAdd(
    text: string,
    options?: { resetClarify?: boolean; targetClarifyEntry?: Entry },
  ) {
    clearWisprTimer();
    const utterance = text.trim();
    if (!utterance || parsingLockRef.current) return;
    parsingLockRef.current = true;
    setStatus("parsing");
    setErrorMsg("");
    const activeClarify = options?.resetClarify
      ? null
      : options?.targetClarifyEntry ?? clarifyingEntry;
    if (options?.resetClarify) {
      setClarifyingEntryId(null);
      setLastDraftMeta(null);
    }
    const isRestock = !activeClarify && parseRestockIntent(utterance);
    const parseInput = isRestock ? stripRestockBoilerplate(utterance) || utterance : utterance;

    const recentDraft =
      !activeClarify &&
      !isRestock &&
      !options?.resetClarify &&
      lastDraftMeta &&
      Date.now() - lastDraftMeta.at <= 60_000
        ? entries.find((e) => e.id === lastDraftMeta.id && e.status === "draft") ?? null
        : null;
    const isConnectorStart =
      /^(aur|usme|usmein|isme|ismein|isko|plus|bhi|also|and|और|इसमें|उसमें)\b/i.test(
        parseInput,
      ) &&
      !/\b(store|kirana|shop|trader|traders|mart|bhandar|agency|udhaar|udhar|wasooli|jama|baki|hisaab|sale|kitna|kitni|eshtu)\b/i.test(
        parseInput,
      );
    let isContinuation = Boolean(
      !activeClarify && recentDraft && recentDraft.party.trim() && isConnectorStart,
    );
    let activeTarget: Entry | null = activeClarify ?? (isContinuation ? recentDraft : null);

    const buildExistingPayload = (target: Entry) => ({
      type: target.type,
      ledgerAction: target.ledgerAction,
      items: target.items,
      party: target.party,
      dueDate: target.dueDate,
      amount: target.amount,
      confidence: target.confidence,
      missing: target.missing,
      clarification: target.clarification,
      source: target.source,
    });

    try {
      const requestParse = async (existing: Entry | null) => {
        const res = await fetch("/api/parse", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(apiKey
              ? {
                  "x-api-key": apiKey,
                  "x-openai-key": apiKey,
                }
              : {}),
          },
          body: JSON.stringify(
            existing
              ? { utterance: parseInput, existingEntry: buildExistingPayload(existing) }
              : { utterance: parseInput },
          ),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.detail || body.error || `Server ne ${res.status} bheja`);
        }
        const headerMs = Number(res.headers.get("x-parse-ms"));
        const body: {
          entries: ParsedEntry[];
          mode?: "demo" | "model";
          durationMs?: number;
          degraded?: boolean;
        } = await res.json();
        return { headerMs, body };
      };

      let { headerMs, body: parsed } = await requestParse(activeTarget);

      // Non-connector low-confidence item fragment ("2 kilo chini") while a recent draft exists -> merge
      if (
        !activeTarget &&
        !isRestock &&
        recentDraft &&
        recentDraft.party.trim() &&
        parsed.entries.length === 1 &&
        parsed.entries[0]?.intent !== "query" &&
        parsed.entries[0]?.confidence < 0.6 &&
        parsed.entries[0]?.items.length > 0 &&
        !parsed.entries[0]?.party.trim() &&
        parsed.entries[0]?.ledgerAction === null
      ) {
        isContinuation = true;
        activeTarget = recentDraft;
        const merged = await requestParse(recentDraft);
        headerMs = merged.headerMs;
        parsed = merged.body;
      }

      const mode = parsed.mode === "model" ? "model" : "demo";
      const parseMs = Number.isFinite(headerMs)
        ? headerMs
        : typeof parsed.durationMs === "number"
          ? parsed.durationMs
          : undefined;
      const degraded = Boolean(parsed.degraded);
      setLastParseMs(typeof parseMs === "number" ? parseMs : null);
      setLastDegraded(degraded);

      if (!activeClarify && !isRestock && parsed.entries[0]?.intent === "query") {
        const queryEntry = parsed.entries[0];
        const answerText = buildVoiceQueryAnswer(queryEntry);
        setVoiceAnswer({
          question: utterance,
          answer: answerText,
          kind: queryEntry.queryKind ?? "general",
        });
        transcriptBoxRef.current?.clear();
        if (textRef.current) {
          textRef.current.value = "";
          if (wisprMode) textRef.current.focus();
        }
        setStatus("idle");
        speakHinglishSummary(answerText);
        return;
      }

      if (isRestock) {
        const restockItems = parsed.entries.flatMap((e) => e.items);
        const { nextStock, updated } = applyRestock(stock, restockItems);
        transcriptBoxRef.current?.clear();
        if (textRef.current) {
          textRef.current.value = "";
          if (wisprMode) textRef.current.focus();
        }
        setStatus("idle");
        if (updated.length > 0) {
          setStock(nextStock);
          const summary = updated
            .map((u) => `${u.sku} (+${u.added} -> ${u.quantity} ${u.unit})`)
            .join(", ");
          setToast(`Stock updated: ${summary}`);
          if (handsFreeRef.current) speakHinglishSummary("Stock update ho gaya.");
        } else {
          setToast("Restock ke liye item aur matra bataiye (jaise '10 kg chawal stock mein add karo').");
        }
        return;
      }

      if (activeTarget && parsed.entries.length > 0) {
        const patched = parsed.entries[0];
        const mergedBillAmount =
          (activeTarget.billToKhata || patched.billToKhata) && patched.items.length > 0
            ? computeOrderBill(patched.items, stock).total || patched.amount
            : patched.amount;
        setEntries((prev) =>
          prev.map((e) =>
            e.id === activeTarget!.id
              ? {
                  ...e,
                  type: patched.type,
                  ledgerAction:
                    patched.ledgerAction ??
                    (e.billToKhata || patched.billToKhata
                      ? "credit_given"
                      : patched.type === "ledger"
                        ? "credit_given"
                        : null),
                  items: patched.items,
                  party: patched.party,
                  dueDate: patched.dueDate,
                  amount: mergedBillAmount,
                  ...(patched.amount !== null
                    ? { amountOrigin: "entered" as const }
                    : activeTarget?.billToKhata || patched.billToKhata
                      ? { amountOrigin: "catalog" as const }
                      : { amountOrigin: undefined }),
                  confidence: patched.confidence,
                  missing: Array.isArray(patched.missing) ? patched.missing : [],
                  clarification: patched.clarification,
                  source: isContinuation
                    ? `${e.source} ↳ ${utterance}`
                    : `${e.source} — ${utterance}`,
                  mode,
                  ...(typeof parseMs === "number" ? { parseMs } : {}),
                  ...(degraded ? { degraded: true } : { degraded: false }),
                  status: "draft",
                }
              : e,
          ),
        );
        if (activeClarify) setClarifyingEntryId(null);
        setLastDraftMeta({ id: activeTarget.id, at: Date.now() });
        if (isContinuation) {
          setHighlightedEntryId(activeTarget.id);
          setTimeout(() => {
            setHighlightedEntryId((cur) => (cur === activeTarget!.id ? null : cur));
          }, 3000);
        }
        transcriptBoxRef.current?.clear();
        if (textRef.current) {
          textRef.current.value = "";
          if (wisprMode) textRef.current.focus();
        }
        setStatus("idle");
        const stillUnsure = patched.confidence < 0.6 || (patched.missing?.length ?? 0) > 0;
        setToast(
          isContinuation
            ? "Order update ho gaya — item add ho gaya."
            : stillUnsure
              ? "Entry update hui — ek aur sawaal baaki hai."
              : "Entry clear ho gayi, confirm kijiye.",
        );
        if (handsFreeRef.current) {
          speakHinglishSummary(summarizeEntryForSpeech(patched, { stockSnapshot: stock }));
        }
        return;
      }

      const drafts = parsed.entries.map((e) => {
        const draft = toDraft(e, utterance, mode);
        const withTiming: Entry = {
          ...draft,
          ...(typeof parseMs === "number" ? { parseMs } : {}),
          ...(degraded ? { degraded: true } : {}),
        };
        if (e.billToKhata && withTiming.amount === null && withTiming.items.length > 0) {
          const bill = computeOrderBill(withTiming.items, stock);
          if (bill.total > 0) {
            return {
              ...withTiming,
              amount: bill.total,
              amountOrigin: "catalog" as const,
              ledgerAction: "credit_given" as const,
              billToKhata: true,
            };
          }
        }
        return withTiming;
      });
      setEntries((prev) => [...drafts, ...prev]);
      setLastDraftMeta(drafts.length > 0 ? { id: drafts[0].id, at: Date.now() } : null);
      transcriptBoxRef.current?.clear();
      if (textRef.current) {
        textRef.current.value = "";
        if (wisprMode) textRef.current.focus();
      }
      setStatus("idle");
      const unsure = drafts.some((d) => d.confidence < 0.6 || d.missing.length > 0);
      setToast(unsure ? "Entry bani hai — ek sawaal poochhna hai." : "Entry ban gayi, confirm kijiye.");
      if (handsFreeRef.current && parsed.entries.length > 0) {
        speakHinglishSummary(summarizeEntryForSpeech(parsed.entries[0]));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Kuch galat ho gaya");
      setStatus("error");
    } finally {
      parsingLockRef.current = false;
    }
  }

  function updateEntryFn(id: string, patch: Partial<Entry>) {
    const target = entriesRef.current.find((e) => e.id === id);
    if (!target) return;

    const nextEntryBase: Entry = { ...target, ...patch };
    let nextEntry: Entry = nextEntryBase;
    let workingStock = stockRef.current;
    let stockChanged = false;

    const statusOrTypeInvalidatesStock =
      nextEntryBase.status !== "confirmed" || nextEntryBase.type !== "order";
    const itemsModified = patch.items !== undefined;

    if (target.stockDeducted && (statusOrTypeInvalidatesStock || itemsModified)) {
      const rolled = applyOrderStockRollback(
        workingStock,
        target.items,
        target.stockDeductions,
      );
      workingStock = rolled.nextStock;
      if (rolled.restored.length > 0) stockChanged = true;
      nextEntry = {
        ...nextEntryBase,
        stockDeducted: false,
        stockDeductions: undefined,
      };
    }

    if (
      nextEntry.status === "confirmed" &&
      nextEntry.type === "order" &&
      nextEntry.items.length > 0
    ) {
      if (!nextEntry.stockDeducted) {
        const deductedRes = applyOrderStockDeduction(workingStock, nextEntry.items);
        workingStock = deductedRes.nextStock;
        if (deductedRes.actualDeductions.length > 0) stockChanged = true;
        nextEntry = {
          ...nextEntry,
          items: snapshotOrderItems(nextEntry.items, workingStock),
          stockDeducted: true,
          stockDeductions: deductedRes.actualDeductions,
        };
      }
    } else if (nextEntry.items.length > 0) {
      nextEntry = {
        ...nextEntry,
        items: nextEntry.items.map(({ unitPrice: _u, ...rest }) => rest),
      };
    }

    if (stockChanged) {
      stockRef.current = workingStock;
      setStock(workingStock);
    }
    const nextEntries = entriesRef.current.map((e) => (e.id === id ? nextEntry : e));
    entriesRef.current = nextEntries;
    setEntries(nextEntries);
  }

  const addBillToKhata = useCallback((id: string, billTotal: number) => {
    if (!Number.isFinite(billTotal) || billTotal <= 0) return;
    const nextEntries = entriesRef.current.map((e) =>
      e.id === id
        ? {
            ...e,
            amount: billTotal,
            amountOrigin: "catalog" as const,
            ledgerAction: "credit_given" as const,
            billToKhata: true,
          }
        : e,
    );
    entriesRef.current = nextEntries;
    setEntries(nextEntries);
    setToast(`Bill ₹${billTotal} party ke Khata mein add ho gaya.`);
  }, []);

  function deleteEntryFn(id: string) {
    const target = entriesRef.current.find((e) => e.id === id);
    if (!target) return;

    let restoredCount = 0;
    if (target.stockDeducted && target.type === "order" && target.items.length > 0) {
      const rolled = applyOrderStockRollback(
        stockRef.current,
        target.items,
        target.stockDeductions,
      );
      if (rolled.restored.length > 0) {
        restoredCount = rolled.restored.length;
        stockRef.current = rolled.nextStock;
        setStock(rolled.nextStock);
      }
    }

    const nextEntries = entriesRef.current.filter((e) => e.id !== id);
    entriesRef.current = nextEntries;
    setEntries(nextEntries);
    setClarifyingEntryId((cur) => (cur === id ? null : cur));
    setLastDraftMeta((cur) => (cur?.id === id ? null : cur));
    setToast(
      restoredCount > 0 ? "Entry delete ho gayi — stock wapas add hua." : "Entry delete ho gayi.",
    );
  }

  function confirmEntry(id: string) {
    const entry = entriesRef.current.find((e) => e.id === id);
    if (!entry || entry.status === "confirmed") return;
    if (!entry.party.trim()) {
      setToast("Party / dukaan ka naam zaroori hai — Edit ya Clarify kijiye.");
      return;
    }
    if (entry.items.some((it) => !Number.isFinite(it.quantity) || it.quantity <= 0)) {
      setToast("Har item ki matra 0 se zyada honi chahiye — Edit karke sahi matra daaliye.");
      return;
    }
    if (entry.confidence < 0.6 || entry.missing.length > 0) {
      setToast("Entry adhuri hai — pehle Edit ya Clarify kijiye.");
      return;
    }
    if (entry.items.length === 0 && (entry.amount === null || entry.amount <= 0)) {
      setToast("Koi item ya raqam daaliye pehle.");
      return;
    }
    const currentStock = stockRef.current;
    let lowAlert = "";
    let actualDeductions = entry.stockDeductions;
    const shouldDeductStock =
      entry.type === "order" && entry.items.length > 0 && !entry.stockDeducted;
    if (shouldDeductStock) {
      const { nextStock, deducted, actualDeductions: nextActual } = applyOrderStockDeduction(
        currentStock,
        entry.items,
      );
      if (deducted.length > 0) {
        stockRef.current = nextStock;
        setStock(nextStock);
        actualDeductions = nextActual;
        const lowDeducted = nextStock.filter(
          (s) =>
            s.quantity <= s.lowThreshold &&
            deducted.some((d) => d.sku === s.sku),
        );
        if (lowDeducted.length > 0) {
          lowAlert = ` Low stock: ${lowDeducted.map((s) => `${s.sku} (${s.quantity} ${s.unit} bacha)`).join(", ")}`;
        }
      }
    }
    const frozenItems =
      entry.type === "order" && entry.items.length > 0
        ? snapshotOrderItems(entry.items, currentStock)
        : entry.items;
    const nextEntries = entriesRef.current.map((e) =>
      e.id === id
        ? {
            ...e,
            items: frozenItems,
            status: "confirmed" as const,
            confidence: Math.max(e.confidence, 1),
            missing: [],
            stockDeducted: e.stockDeducted || shouldDeductStock,
            ...(actualDeductions && actualDeductions.length > 0
              ? { stockDeductions: actualDeductions }
              : {}),
          }
        : e,
    );
    entriesRef.current = nextEntries;
    setEntries(nextEntries);
    if (clarifyingEntryId === id) setClarifyingEntryId(null);
    if (lastDraftMeta?.id === id) setLastDraftMeta(null);
    setToast(`Entry save ho gayi.${lowAlert}`);
    speakHinglishSummary(
      summarizeEntryForSpeech(
        { ...entry, items: frozenItems },
        { confirmed: true, stockSnapshot: currentStock },
      ),
    );
  }

  function clarify(entry: Entry) {
    setClarifyingEntryId(entry.id);
    transcriptBoxRef.current?.clear();
    setStatus("idle");
    const el = textRef.current;
    if (el) {
      el.value = "";
      el.focus({ preventScroll: true });
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    const promptMsg = entry.clarification || "Bataiye — kya aur kitna?";
    setToast(promptMsg);
    speakHinglishSummary(promptMsg);
  }

  parseAndAddRef.current = parseAndAdd;
  updateEntryRef.current = updateEntryFn;
  deleteEntryRef.current = deleteEntryFn;
  confirmEntryRef.current = confirmEntry;
  clarifyRef.current = clarify;
  speakEntryRef.current = (entry: Entry) =>
    speakHinglishSummary(
      summarizeEntryForSpeech(entry, {
        confirmed: entry.status === "confirmed",
        stockSnapshot: stock,
      }),
    );

  const updateEntry = useCallback(
    (id: string, patch: Partial<Entry>) => updateEntryRef.current(id, patch),
    [],
  );
  const deleteEntry = useCallback((id: string) => deleteEntryRef.current(id), []);
  const handleConfirmEntry = useCallback((id: string) => confirmEntryRef.current(id), []);
  const handleClarifyEntry = useCallback((entry: Entry) => clarifyRef.current(entry), []);
  const handleOpenBill = useCallback((entry: Entry) => setBillEntryId(entry.id), []);
  const handleSpeakEntry = useCallback((entry: Entry) => speakEntryRef.current(entry), []);
  const generateLiveShare = useCallback(async () => {
    if (!writeToken || !shopId) throw new Error("Wait for the shop write authorization to load.");
    const response = await fetch("/api/store/share", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-shop-token": writeToken },
      body: JSON.stringify({ shopId }),
    });
    const data = (await response.json().catch(() => ({}))) as {
      url?: string;
      expiresAt?: string;
      error?: string;
    };
    if (!response.ok || !data.url || !data.expiresAt) {
      throw new Error(data.error || "Could not generate the read-only link.");
    }
    return { url: data.url, expiresAt: data.expiresAt };
  }, [shopId, writeToken]);
  const handleQuickClarify = useCallback(
    (target: Entry, reply: string) => void parseAndAddRef.current(reply, { targetClarifyEntry: target }),
    [],
  );
  const handleTranscriptSubmit = useCallback(
    (text: string) => void parseAndAddRef.current(text),
    [],
  );

  function handleCounterTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, current: CounterTab) {
    const index = COUNTER_TABS.indexOf(current);
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % COUNTER_TABS.length;
    if (event.key === "ArrowLeft") nextIndex = (index + COUNTER_TABS.length - 1) % COUNTER_TABS.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = COUNTER_TABS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = COUNTER_TABS[nextIndex];
    setFilter(next);
    counterTabRefs.current[next]?.focus();
  }

  const listening = status === "listening";
  const langPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showLangMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowLangMenu(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (langPopoverRef.current && !langPopoverRef.current.contains(e.target as Node)) {
        setShowLangMenu(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [showLangMenu]);

  return (
    <main className="mx-auto max-w-3xl px-4 pb-24 pt-5 sm:px-6">
      {/* Slim Kirana Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-card px-4 py-3 shadow-sm">
        <div className="flex min-w-0 items-center gap-3">
          <div
            aria-hidden="true"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-saffron text-base font-extrabold text-white shadow-sm"
          >
            V
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-base font-extrabold leading-tight text-ink sm:text-lg">
              {shopName || "Apni Dukaan"}
            </h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-inkSoft">
              <span className="inline-flex items-center gap-1 font-medium">
                <span
                  className={[
                    "h-1.5 w-1.5 rounded-full",
                    syncStatus === "synced"
                      ? "bg-[#2E6B2E]"
                      : syncStatus === "offline"
                        ? "bg-[#A03325]"
                        : "bg-saffron",
                  ].join(" ")}
                />
                <span role="status" aria-live="polite" aria-label="Store synchronization status">
                  {syncStatus === "syncing"
                    ? "Syncing entries and stock…"
                    : syncStatus === "synced"
                      ? `Synced to ${storeBackend === "upstash" ? "Upstash" : storeBackend} (${shopId || "…"})`
                      : syncStatus === "pending"
                        ? syncDetail || "Saved locally; cloud sync pending."
                        : syncStatus === "offline"
                          ? syncDetail || "Sync failed; local backup retained."
                          : `Local backup ready (${shopId || "…"})`}
                </span>
              </span>
              {(syncStatus === "offline" ||
                (syncStatus === "pending" && !syncDetail.toLowerCase().includes("cloud storage is not configured"))) && (
                <button
                  type="button"
                  onClick={() => setSyncRetry((value) => value + 1)}
                  className="rounded-full border border-saffron/50 bg-[#FBF1E3] px-2 py-0.5 text-[11px] font-bold text-saffronDeep hover:bg-[#F5E1C7]"
                >
                  Retry sync
                </button>
              )}
              <span>·</span>
              <span>
                {keyReady && activeProvider !== "demo"
                  ? providerDisplayName(activeProvider)
                  : "Demo ₹0 mode"}
              </span>
              {lastParseMs !== null && (
                <>
                  <span>·</span>
                  <span
                    aria-label={`Last parse latency ${lastParseMs}ms`}
                    className="rounded-full bg-[#EFEAE0] px-2 py-0.5 font-mono text-[11px] font-semibold text-inkSoft"
                  >
                    ⚡ {lastParseMs}ms{lastDegraded ? " · fallback" : ""}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {isSeedDemo && (
            <button
              type="button"
              onClick={() => {
                const seeded = buildSeededDemoData();
                setEntries(seeded.entries);
                setStock(seeded.stock);
                setShopName(seeded.shopName);
                setClarifyingEntryId(null);
                setLastDraftMeta(null);
                setToast("Demo store reset ho gaya.");
              }}
              className="rounded-xl border border-saffron/40 bg-[#FBF1E3] px-2.5 py-1.5 text-xs font-bold text-saffronDeep hover:bg-[#F5E1C7]"
            >
              Reset demo
            </button>
          )}
          <button
            type="button"
            aria-pressed={muted}
            aria-label={muted ? "Unmute sound" : "Mute sound"}
            onClick={() => {
              const next = !muted;
              setMuted(next);
              if (next && typeof window !== "undefined" && "speechSynthesis" in window) {
                try {
                  window.speechSynthesis.cancel();
                } catch {
                  // ignore
                }
              }
            }}
            className="rounded-xl border border-line bg-surface px-2.5 py-1.5 text-xs font-bold text-ink hover:bg-[#F3EDE0]"
          >
            {muted ? "🔇 Muted" : "🔊 Sound"}
          </button>
          <button
            type="button"
            aria-label="Live View QR"
            onClick={() => setShowQrModal(true)}
            className="rounded-xl bg-ink px-3 py-1.5 text-xs font-bold text-white hover:opacity-90"
          >
            📱 QR
          </button>
          <button
            type="button"
            aria-expanded={showSetup}
            onClick={() => setShowSetup((v) => !v)}
            className={[
              "rounded-xl border px-2.5 py-1.5 text-xs font-bold transition-colors",
              showSetup
                ? "border-saffron bg-[#FBF1E3] text-saffronDeep"
                : "border-line bg-surface text-ink hover:bg-[#F3EDE0]",
            ].join(" ")}
          >
            ⚙️ Setup{mounted && keyReady ? " · AI" : ""}
          </button>
        </div>
      </header>

      {/* Collapsible Shop, API Key & Judge Telemetry Drawer */}
      {showSetup && (
        <section
          aria-label="Counter setup and AI key"
          className="mt-3 space-y-3 rounded-2xl border border-line bg-card p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs">
              <span className="font-semibold text-inkSoft">Shop:</span>
              <input
                type="text"
                aria-label="Shop name"
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                className="w-36 bg-transparent font-bold text-ink focus:outline-none sm:w-44"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {hydrated && (
                <span
                  aria-label="No-edit accuracy"
                  className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-inkSoft"
                >
                  No-edit accuracy:{" "}
                  {noEditMetrics.pct !== null
                    ? `${noEditMetrics.pct}% (${noEditMetrics.unedited}/${noEditMetrics.total})`
                    : "—"}
                </span>
              )}
            </div>
          </div>

          {mounted && !keyReady && (
            <div
              aria-label="API key setup"
              className="rounded-xl border border-[#E4C88A] bg-[#FBF3DF] p-3.5"
            >
              <p className="text-xs font-bold text-[#7A5A12] sm:text-sm">
                API key set nahi hai — abhi demo parser chal raha hai.
              </p>
              <p className="mt-0.5 text-xs text-[#8A6B22]">
                Bina kisi API key ke saare demo features chal rahe hain. (Optional: Groq{" "}
                <code className="font-mono">gsk_...</code>, Gemini{" "}
                <code className="font-mono">AIza...</code>, ya OpenAI{" "}
                <code className="font-mono">sk-...</code> — sirf is session mein rehti hai.)
              </p>
              <form className="mt-2.5 flex flex-col gap-2 sm:flex-row" onSubmit={saveKey}>
                <input
                  id="api-key"
                  type="password"
                  autoComplete="off"
                  value={keyInput}
                  aria-invalid={Boolean(keyError)}
                  aria-describedby={keyError ? "api-key-error" : undefined}
                  onChange={(e) => {
                    setKeyInput(e.target.value);
                    if (keyError) setKeyError("");
                  }}
                  placeholder="gsk_... (Groq), AIza... (Gemini), ya sk-... (OpenAI)"
                  className="w-full rounded-xl border border-[#E4C88A] bg-white px-3 py-2 text-sm text-ink"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded-xl bg-ink px-4 py-2 text-xs font-bold text-white hover:opacity-90"
                >
                  Key save kijiye
                </button>
              </form>
              {keyError && (
                <p id="api-key-error" role="alert" className="mt-1.5 text-xs font-semibold text-[#A03325]">
                  {keyError}
                </p>
              )}
            </div>
          )}

          {mounted && apiKey && !hasServerKey && (
            <p className="flex items-center justify-between gap-3 rounded-xl border border-[#B9D3B0] bg-[#EFF5EC] p-3 text-xs font-semibold text-[#3C6B2F] sm:text-sm">
              <span>
                API key set — ab real model se parsing hogi. ({providerDisplayName(activeProvider)})
              </span>
              <button
                type="button"
                onClick={removeKey}
                className="shrink-0 text-xs font-bold underline hover:opacity-80"
              >
                Key hatayein
              </button>
            </p>
          )}
        </section>
      )}

      {/* Pinned Voice Counter Dock */}
      <section
        aria-label="Voice entry"
        className="mt-3.5 rounded-2xl border-[1.5px] border-[#EBC194] bg-card p-4 shadow-sm sm:p-5"
      >
        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
          <div className="flex shrink-0 flex-col items-center">
            <MicControl
              listening={listening}
              disabled={!mounted || status === "parsing"}
              adapter={speechAdapter}
              speechLang={selectedLang.speechLang}
              autoStartKey={autoStartMicKey}
              autoStopSilence={!wisprMode && !usingDemoVoice}
              muted={muted}
              onStart={() => {
                setStatus("listening");
                setErrorMsg("");
              }}
              onStop={() => setStatus((s) => (s === "listening" ? "idle" : s))}
              onResult={(final, interim) => transcriptBoxRef.current?.set((final + interim).trim())}
              onSessionEnd={(finalText) => {
                if (usingDemoVoice && !clarifyingEntry && finalText.trim()) {
                  setDemoPhraseIdx((idx) => (idx + 1) % DEMO_VOICE_PHRASES.length);
                }
                if ((handsFreeRef.current || !wisprMode) && finalText.trim()) {
                  void parseAndAdd(finalText);
                }
              }}
              onError={(m) => {
                const browserMicUnavailable =
                  m === "network" ||
                  m === "service-not-allowed" ||
                  m === "audio-capture" ||
                  m === "language-not-supported" ||
                  m === "speech-recognition-unsupported" ||
                  (!keyReady && m === "not-allowed");
                if (browserMicUnavailable) {
                  setErrorMsg("");
                  setStatus("idle");
                  if (m === "language-not-supported" || !webSpeechSupported) {
                    setLangMicHint(
                      `${selectedLang.label} (${selectedLang.speechLang}) ka browser mic support nahi hai — neeche type karein ya Wispr Flow / Whisper ASR use karein.`,
                    );
                  }
                  if (keyReady) {
                    setUseWhisperFallback(true);
                    setAutoStartMicKey((k) => k + 1);
                    setToast("Browser cloud speech blocked — Whisper ASR chalu ho raha hai.");
                  } else {
                    setDemoVoiceMode(true);
                    setAutoStartMicKey((k) => k + 1);
                    setToast(`Browser mic unavailable (${m}) — Demo Voice Mic chalu ho raha hai.`);
                  }
                  return;
                }
                setErrorMsg(m === "not-allowed" ? "Mic ki permission nahi mili." : `Mic error: ${m}`);
                if (m !== "no-speech") setStatus("error");
              }}
            />
          </div>

          {/* Spacious Live Transcript Speech Bubble */}
          <div className="w-full min-w-0 flex-1 rounded-2xl border border-[#F2D8B8] bg-[#FFF9F1] p-3.5">
            <div ref={langPopoverRef} className="relative flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-normal text-saffronDeep sm:text-[11px] sm:tracking-wider">
                {listening
                  ? "Sun raha hoon · Bolke ruk jaiye"
                  : status === "parsing"
                    ? "Samajh raha hoon…"
                    : "Bolo · Ek tap mein bill aur khata"}
              </span>
              <div className="shrink-0">
                <button
                  type="button"
                  aria-label="Select counter language"
                  aria-expanded={showLangMenu}
                  onClick={() => setShowLangMenu((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-xs font-bold text-ink hover:border-saffron"
                >
                  <span>🌐 {selectedLang.label}</span>
                  <span aria-hidden="true" className="text-[10px]">
                    ▾
                  </span>
                </button>
                {showLangMenu && (
                  <div
                    role="radiogroup"
                    aria-label="Counter language"
                    className="absolute right-0 top-full z-30 mt-1.5 w-48 max-w-[calc(100vw-3rem)] space-y-1 rounded-xl border border-line bg-white p-1.5 shadow-lg"
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => {
                      const active = lang.id === selectedLangId;
                      return (
                        <button
                          key={lang.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => {
                            setSelectedLangId(lang.id);
                            setLangMicHint("");
                            setErrorMsg("");
                            setShowLangMenu(false);
                          }}
                          className={[
                            "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors",
                            active
                              ? "bg-[#FBF1E3] font-bold text-saffronDeep"
                              : "font-medium text-ink hover:bg-surface",
                          ].join(" ")}
                        >
                          <span>{lang.label}</span>
                          {active && <span aria-hidden="true">✓</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <TranscriptDisplay
              ref={transcriptBoxRef}
              listening={listening}
              parsing={status === "parsing"}
              disabled={!mounted || status === "parsing"}
              hint={langMicHint}
              onSubmit={handleTranscriptSubmit}
            />
          </div>
        </div>

        {/* Inline Clarify Banner + Type Fallback Bar + Voice Options Toggle */}
        <form
          className="mt-3.5 border-t border-dashed border-line pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            clearWisprTimer();
            parseAndAdd(readTyped());
          }}
        >
          {clarifyingEntry && (
            <div
              role="status"
              className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-saffron bg-[#FBF1E3] px-3 py-2 text-xs font-medium text-saffronDeep"
            >
              <span>
                Clarifying draft:{" "}
                <strong className="font-bold">“{clarifyingEntry.source}”</strong>
                {clarifyingEntry.clarification ? ` — ${clarifyingEntry.clarification}` : ""}
              </span>
              <button
                type="button"
                onClick={() => setClarifyingEntryId(null)}
                className="shrink-0 rounded-lg border border-saffron/40 bg-white px-2.5 py-1 text-xs font-bold text-saffronDeep hover:bg-[#F6EBDD]"
              >
                Cancel
              </button>
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex flex-1 items-center gap-2">
              <label htmlFor="typed" className="sr-only">
                {clarifyingEntry
                  ? "Is entry ka jawaab boliye ya type kijiye"
                  : wisprPending
                    ? "Pause detect hua — rukne par auto-parse hoga"
                    : wisprMode
                      ? "Wispr Flow active — poora vaakya boliye"
                      : "Ya type karke boliye"}
              </label>
              <input
                id="typed"
                ref={textRef}
                onChange={(e) => {
                  clearWisprTimer();
                  if (!wisprMode || status === "parsing") return;
                  const val = e.target.value.trim();
                  const words = val.split(/\s+/).filter(Boolean).length;
                  const endsSentence = /[.!?।]$/.test(val);
                  if (clarifyingEntry ? words >= 1 : words >= 3 || endsSentence) {
                    setWisprPending(true);
                    const delayMs = endsSentence ? 700 : clarifyingEntry ? 1800 : 2600;
                    wisprTimerRef.current = setTimeout(() => {
                      const current = readTyped();
                      if (current) void parseAndAdd(current);
                    }, delayMs);
                  }
                }}
                className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-inkSoft"
                placeholder={
                  clarifyingEntry
                    ? "Jawaab likhein (jaise: 5 kg Verma store)..."
                    : wisprMode
                      ? "Wispr Flow active — poora vaakya boliye..."
                      : `Ya type karein (${selectedLang.sample})...`
                }
                defaultValue=""
              />
              <button
                type="submit"
                disabled={!mounted || status === "parsing"}
                className="shrink-0 rounded-xl bg-ink px-4 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-40"
              >
                Bhejiye
              </button>
            </div>

            <button
              type="button"
              aria-expanded={showVoiceOptions}
              onClick={() => setShowVoiceOptions((v) => !v)}
              className="shrink-0 rounded-xl border border-line bg-surface px-3 py-2 text-xs font-bold text-inkSoft hover:bg-[#F3EDE0] hover:text-ink"
            >
              ⚙️ Voice &amp; Samples {showVoiceOptions ? "▴" : "▾"}
            </button>
          </div>

          {wisprPending && (
            <p className="mt-1.5 text-xs font-semibold text-saffronDeep">
              Pause detect hua — rukne par auto-parse hoga (likhte rahiye ya Enter dabayein)
            </p>
          )}

          {showVoiceOptions && (
            <div className="mt-3 space-y-3 rounded-xl border border-line bg-surface p-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={handsFree}
                    onChange={(e) => setHandsFree(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-line accent-saffron"
                  />
                  <span>Hands-free mode</span>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={wisprMode}
                    onChange={(e) => setWisprMode(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-line accent-saffron"
                  />
                  <span>Wispr Flow Dictation Mode</span>
                </label>

                <button
                  type="button"
                  aria-expanded={showDictionary}
                  onClick={() => setShowDictionary((v) => !v)}
                  className="rounded-lg border border-line bg-white px-2.5 py-1 font-semibold text-ink hover:bg-[#F3EDE0]"
                >
                  Kirana dictionary (Wispr Flow)
                </button>

                {mounted && !keyReady && (
                  <button
                    type="button"
                    aria-pressed={usingDemoVoice}
                    onClick={() => {
                      setErrorMsg("");
                      setStatus("idle");
                      setDemoVoiceMode((v) => !v);
                    }}
                    disabled={!webSpeechSupported}
                    className={[
                      "rounded-full border px-2.5 py-1 font-semibold transition-colors",
                      usingDemoVoice
                        ? "border-saffron bg-[#FBF1E3] text-saffronDeep"
                        : "border-line bg-white text-inkSoft hover:text-ink",
                    ].join(" ")}
                  >
                    {usingDemoVoice ? "Demo Voice Mic ON" : "Demo Voice Mic"}
                  </button>
                )}

                {mounted && keyReady && (
                  <button
                    type="button"
                    aria-pressed={usingWhisper}
                    onClick={() => setUseWhisperFallback((v) => !v)}
                    disabled={!webSpeechSupported}
                    className={[
                      "rounded-full border px-2.5 py-1 font-semibold transition-colors",
                      usingWhisper
                        ? "border-saffron bg-[#FBF1E3] text-saffronDeep"
                        : "border-line bg-white text-inkSoft hover:text-ink",
                    ].join(" ")}
                  >
                    {usingWhisper ? "Whisper ASR ON" : "Whisper ASR"}
                  </button>
                )}
              </div>

              {usingDemoVoice && (
                <div className="rounded-lg border border-line bg-white px-2.5 py-2 text-xs text-inkSoft">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">Demo Voice phrase:</span>
                    <button
                      type="button"
                      onClick={() => setDemoPhraseIdx((i) => (i + 1) % DEMO_VOICE_PHRASES.length)}
                      className="font-semibold text-saffronDeep underline hover:opacity-80"
                    >
                      Next phrase
                    </button>
                  </div>
                  <p className="mt-0.5 truncate text-ink" title={demoVoicePhrase}>
                    “{demoVoicePhrase}”
                  </p>
                </div>
              )}

              {showDictionary && (
                <div className="rounded-lg border border-line bg-white p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-ink">
                      Wispr Flow custom dictionary terms (Hinglish kirana)
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(KIRANA_DICTIONARY_TERMS.join(", "));
                        setToast("Kirana dictionary copied.");
                      }}
                      className="rounded-lg border border-line bg-surface px-2.5 py-1 font-semibold text-ink hover:bg-[#F3EDE0]"
                    >
                      Copy dictionary
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {KIRANA_DICTIONARY_TERMS.map((term) => (
                      <span
                        key={term}
                        className="rounded-full border border-line bg-surface px-2 py-0.5 text-inkSoft"
                      >
                        {term}
                      </span>
                    ))}
                  </div>
                  <p className="mt-2 font-semibold text-inkSoft">Quick dictation snippets:</p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {WISPR_SNIPPETS.map((snippet) => (
                      <button
                        key={snippet}
                        type="button"
                        onClick={() => {
                          clearWisprTimer();
                          if (textRef.current) {
                            textRef.current.value = snippet;
                            textRef.current.focus();
                          }
                        }}
                        className="rounded-lg border border-line bg-surface px-2.5 py-1 text-left text-ink hover:border-saffron hover:bg-[#FBF1E3]"
                      >
                        {snippet}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5" aria-label="Sample Hinglish commands">
                <span className="font-semibold text-inkSoft">Try sample:</span>
                {SAMPLE_CHIPS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    disabled={!mounted || status === "parsing"}
                    onClick={() => {
                      clearWisprTimer();
                      if (textRef.current) {
                        textRef.current.value = sample;
                      }
                      void parseAndAdd(sample, { resetClarify: true });
                    }}
                    className="rounded-full border border-line bg-white px-2.5 py-1 font-medium text-ink hover:border-saffron hover:bg-[#FBF1E3] disabled:opacity-40"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          )}
        </form>

        {status === "error" && (
          <div
            role="alert"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D8A49A] bg-[#F8E9E5] p-3 text-xs font-medium text-[#A03325] sm:text-sm"
          >
            <span>{errorMsg} — dobara koshish kijiye.</span>
            {!keyReady && !usingDemoVoice && (
              <button
                type="button"
                onClick={() => {
                  setErrorMsg("");
                  setStatus("idle");
                  setDemoVoiceMode(true);
                }}
                className="rounded-lg border border-[#A03325]/30 bg-white px-2.5 py-1 text-xs font-semibold text-[#A03325] hover:bg-[#FAF0ED]"
              >
                Use Demo Voice Mic
              </button>
            )}
          </div>
        )}
      </section>

      {voiceAnswer && (
        <section
          role="region"
          aria-label="Voice assistant answer"
          className="mt-3.5 rounded-2xl border-2 border-saffron bg-[#FFF9F2] p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-saffronDeep">
                Voice Q&amp;A •{" "}
                {voiceAnswer.kind === "party_balance"
                  ? "Khata Balance"
                  : voiceAnswer.kind === "stock_level"
                    ? "Stock Check"
                    : "Daily Hisaab"}
              </p>
              <p className="mt-1 text-xs text-inkSoft">&ldquo;{voiceAnswer.question}&rdquo;</p>
              <p className="mt-1 text-base font-bold text-ink">{voiceAnswer.answer}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => speakHinglishSummary(voiceAnswer.answer)}
                className="rounded-lg border border-saffron/40 bg-white px-2.5 py-1 text-xs font-bold text-saffronDeep hover:bg-[#FBF1E3]"
              >
                Speak
              </button>
              <button
                type="button"
                aria-label="Dismiss voice answer"
                onClick={() => setVoiceAnswer(null)}
                className="rounded-lg border border-line bg-white px-2 py-1 text-xs text-inkSoft hover:text-ink"
              >
                ✕
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Slim 3-Card Summary Strip */}
      {hydrated && (
        <section
          aria-label="Aaj ka Hisaab"
          className="mt-4 grid grid-cols-3 gap-2.5"
        >
          <div className="rounded-2xl border border-line bg-card px-3.5 py-2.5 shadow-sm">
            <p className="text-[11px] font-semibold text-inkSoft">Aaj Billed</p>
            <p className="mt-0.5 font-mono text-lg font-extrabold text-ink sm:text-xl">
              ₹{dailySummary.salesBilledToday}
            </p>
          </div>
          <div className="rounded-2xl border border-line bg-card px-3.5 py-2.5 shadow-sm">
            <p className="text-[11px] font-semibold text-inkSoft">Aaj Udhaar</p>
            <p className="mt-0.5 font-mono text-lg font-extrabold text-saffronDeep sm:text-xl">
              ₹{dailySummary.creditToday}
            </p>
            <p className="text-[11px] font-medium text-inkSoft">
              Kul Baki: <span className="font-mono font-bold text-ink">₹{dailySummary.totalOutstanding}</span>
            </p>
          </div>
          <div className="rounded-2xl border border-line bg-card px-3.5 py-2.5 shadow-sm">
            <p className="text-[11px] font-semibold text-inkSoft">Aaj Wasooli</p>
            <p className="mt-0.5 font-mono text-lg font-extrabold text-[#2E6B2E] sm:text-xl">
              ₹{dailySummary.wasooliToday}
            </p>
          </div>
        </section>
      )}

      {/* Conditional 1-line Urgent Low-Stock Strip on Counter */}
      {stockHydrated && lowStockItems.length > 0 && filter !== "stock" && (
        <div
          aria-label="Low stock alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-saffron/70 bg-[#FBF1E3] px-3.5 py-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2 font-semibold text-saffronDeep">
            {lowStockItems.map((item) => (
              <span key={item.sku}>
                Low stock: {item.sku} ({item.quantity} {item.unit} bacha)
              </span>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={buildReorderWhatsAppUrl(lowStockItems)}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-[#B4DABF] bg-[#E5F3E8] px-2.5 py-1 font-bold text-[#1E6B38] hover:opacity-90"
            >
              Reorder on WhatsApp
            </a>
            <button
              type="button"
              onClick={() => setFilter("stock")}
              className="rounded-lg border border-saffron/40 bg-white px-2.5 py-1 font-bold text-saffronDeep hover:bg-[#FFF9F1]"
            >
              Manage stock →
            </button>
          </div>
        </div>
      )}

      {/* 3 Calm Passbook Tabs */}
      <nav
        role="tablist"
        aria-label="Filter entries"
        className="mt-4 grid grid-cols-3 gap-1.5 rounded-2xl border border-line bg-surface p-1.5"
      >
        <button
          type="button"
          ref={(element) => { counterTabRefs.current.all = element; }}
          id="counter-tab-all"
          data-counter-tab="all"
          role="tab"
          aria-controls="counter-tabpanel"
          aria-selected={filter === "all"}
          tabIndex={filter === "all" ? 0 : -1}
          onKeyDown={(event) => handleCounterTabKeyDown(event, "all")}
          onClick={() => setFilter("all")}
          className={[
            "rounded-xl px-2 py-2 text-center text-xs font-bold transition-all sm:text-sm",
            filter === "all"
              ? "bg-card text-ink shadow-sm"
              : "text-inkSoft hover:text-ink",
          ].join(" ")}
        >
          🧾 Aaj ka Hisaab{hydrated && entries.length > 0 ? ` (${entries.length})` : ""}
        </button>
        <button
          type="button"
          ref={(element) => { counterTabRefs.current.khata = element; }}
          id="counter-tab-khata"
          data-counter-tab="khata"
          role="tab"
          aria-controls="counter-tabpanel"
          aria-selected={filter === "khata"}
          tabIndex={filter === "khata" ? 0 : -1}
          onKeyDown={(event) => handleCounterTabKeyDown(event, "khata")}
          onClick={() => setFilter("khata")}
          className={[
            "rounded-xl px-2 py-2 text-center text-xs font-bold transition-all sm:text-sm",
            filter === "khata"
              ? "bg-card text-ink shadow-sm"
              : "text-inkSoft hover:text-ink",
          ].join(" ")}
        >
          📒 Customers (Khata)
        </button>
        <button
          type="button"
          ref={(element) => { counterTabRefs.current.stock = element; }}
          id="counter-tab-stock"
          data-counter-tab="stock"
          role="tab"
          aria-controls="counter-tabpanel"
          aria-selected={filter === "stock"}
          tabIndex={filter === "stock" ? 0 : -1}
          onKeyDown={(event) => handleCounterTabKeyDown(event, "stock")}
          onClick={() => setFilter("stock")}
          className={[
            "rounded-xl px-2 py-2 text-center text-xs font-bold transition-all sm:text-sm",
            filter === "stock"
              ? "bg-card text-ink shadow-sm"
              : "text-inkSoft hover:text-ink",
          ].join(" ")}
        >
          📦 Stock &amp; Galla
        </button>
      </nav>

      {/* Active Tab Content */}
      <section
        id="counter-tabpanel"
        role="tabpanel"
        tabIndex={0}
        aria-labelledby={`counter-tab-${filter}`}
        aria-label="Counter tab content"
        className="mt-4"
      >
        {filter === "all" && (entries.length > 0 || selectedPartyKey) && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="sr-only">Entries</h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", "order", "ledger"] as const).map((sf) => (
                <button
                  key={sf}
                  type="button"
                  onClick={() => setSubFilter(sf)}
                  className={[
                    "rounded-full border px-3 py-1 text-xs font-bold transition-colors",
                    subFilter === sf
                      ? "border-ink bg-ink text-white"
                      : "border-line bg-card text-inkSoft hover:text-ink",
                  ].join(" ")}
                >
                  {sf === "all" ? "Sab" : sf === "order" ? "Orders" : "Udhaar / Wasooli"}
                </button>
              ))}
            </div>
            {selectedPartyKey && (
              <span className="inline-flex items-center gap-2 rounded-full border border-saffron bg-[#FBF1E3] px-3 py-1 text-xs font-semibold text-saffronDeep">
                Party: {partyBalances.find((p) => p.partyKey === selectedPartyKey)?.party ?? selectedPartyKey}
                <button
                  type="button"
                  aria-label="Clear party filter"
                  onClick={() => setSelectedPartyKey(null)}
                  className="font-bold hover:opacity-75"
                >
                  ×
                </button>
              </span>
            )}
          </div>
        )}

        {status === "parsing" && (
          <div
            role="status"
            aria-label="Parsing draft"
            className="mb-4 animate-pulse space-y-2 rounded-2xl border border-line bg-card p-4"
          >
            <div className="flex items-center justify-between">
              <div className="h-4 w-28 rounded bg-[#EAE3D4]" />
              <span className="text-xs font-medium text-inkSoft">Aapki baat samajh raha hoon…</span>
            </div>
            <div className="h-5 w-3/4 rounded bg-[#EFEAE0]" />
            <div className="h-4 w-1/2 rounded bg-[#F3EDE0]" />
          </div>
        )}

        {!hydrated ? null : filter === "stock" ? (
          <div className="space-y-5">
            {/* Stock Pulse + Rate Card inside Stock & Galla tab */}
            {stockHydrated && (
              <section
                aria-label="Stock pulse"
                className="rounded-2xl border border-line bg-card p-4 shadow-sm sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-extrabold text-ink">Stock &amp; Rate Card</h2>
                    <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-semibold text-inkSoft">
                      {stock.length} SKUs tracked
                    </span>
                    {lowStockItems.map((item) => (
                      <span
                        key={item.sku}
                        className="rounded-full border border-saffron bg-[#FBF1E3] px-2.5 py-0.5 text-xs font-semibold text-saffronDeep"
                      >
                        Low stock: {item.sku} ({item.quantity} {item.unit} bacha)
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {lowStockItems.length > 0 && (
                      <a
                        href={buildReorderWhatsAppUrl(lowStockItems)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-xl border border-[#2E6B2E]/30 bg-[#E5F0E4] px-3 py-1 text-xs font-bold text-[#2E6B2E] hover:opacity-90"
                      >
                        Reorder on WhatsApp
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowAddSku((v) => !v)}
                      className="rounded-xl border border-saffron/40 bg-[#FBF1E3] px-2.5 py-1 text-xs font-bold text-saffronDeep hover:bg-[#F5E1C7]"
                    >
                      {showAddSku ? "Close Add SKU" : "+ Add SKU"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStock(DEFAULT_STOCK.map((s) => ({ ...s })));
                        setToast("Default kirana stock & rates reset ho gaye.");
                      }}
                      className="rounded-xl border border-line bg-surface px-2.5 py-1 text-xs font-bold text-ink hover:bg-[#F3EDE0]"
                    >
                      Reset stock
                    </button>
                  </div>
                </div>

                <p className="mt-1.5 text-xs text-inkSoft">
                  Order confirm karne par stock automatically kam hota hai; rates edit karein ya
                  boliye: “10 kg chawal stock mein add karo”.
                </p>

                {showAddSku && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newSkuName.trim()) return;
                      setStock((prev) =>
                        addCustomSku(prev, {
                          label: newSkuName,
                          quantity: Number(newSkuQty) || 0,
                          unit: newSkuUnit,
                          unitPrice: Number(newSkuPrice) || 0,
                        }),
                      );
                      setToast(`${newSkuName.trim()} SKU rate card mein add ho gaya.`);
                      setNewSkuName("");
                      setShowAddSku(false);
                    }}
                    className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-line bg-surface p-2.5 text-xs sm:grid-cols-5"
                  >
                    <input
                      type="text"
                      placeholder="Item (jaise: poha)"
                      value={newSkuName}
                      onChange={(e) => setNewSkuName(e.target.value)}
                      className="rounded-lg border border-line bg-white px-2 py-1 text-ink sm:col-span-2"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      aria-label="New SKU quantity"
                      placeholder="Qty"
                      value={newSkuQty}
                      onChange={(e) => setNewSkuQty(e.target.value)}
                      className="rounded-lg border border-line bg-white px-2 py-1 text-ink"
                    />
                    <input
                      type="number"
                      min="0"
                      aria-label="New SKU rate"
                      placeholder="Rate ₹"
                      value={newSkuPrice}
                      onChange={(e) => setNewSkuPrice(e.target.value)}
                      className="rounded-lg border border-line bg-white px-2 py-1 text-ink"
                    />
                    <div className="flex gap-1">
                      <input
                        type="text"
                        aria-label="New SKU unit"
                        placeholder="kg"
                        value={newSkuUnit}
                        onChange={(e) => setNewSkuUnit(e.target.value)}
                        className="w-16 rounded-lg border border-line bg-white px-2 py-1 text-ink"
                      />
                      <button
                        type="submit"
                        className="flex-1 rounded-lg bg-ink px-2 py-1 font-semibold text-white"
                      >
                        Save
                      </button>
                    </div>
                  </form>
                )}

                <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {stock.map((item) => {
                    const isLow = item.quantity <= item.lowThreshold;
                    return (
                      <div
                        key={item.sku}
                        className={[
                          "rounded-card border p-2.5 text-xs",
                          isLow ? "border-saffron bg-[#FBF1E3]" : "border-line bg-surface",
                        ].join(" ")}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-ink">{item.sku}</span>
                          {isLow && (
                            <span className="rounded bg-saffron px-1.5 py-0.5 text-[10px] font-bold text-white">
                              Low
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-sm font-extrabold text-ink">
                          {item.quantity} {item.unit}
                        </p>
                        <label className="mt-1.5 flex items-center gap-1 text-[11px] text-inkSoft">
                          <span>₹</span>
                          <input
                            type="number"
                            min="0"
                            aria-label={`Rate ${item.sku}`}
                            value={item.unitPrice}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setStock((prev) =>
                                updateSkuPrice(prev, item.sku, Number.isFinite(val) ? val : 0),
                              );
                            }}
                            className="w-16 rounded border border-line bg-white px-1.5 py-0.5 font-mono text-ink"
                          />
                          <span>/{item.unit}</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setStock((prev) =>
                              prev.map((s) =>
                                s.sku === item.sku
                                  ? { ...s, quantity: Number((s.quantity + 5).toFixed(3)) }
                                  : s,
                              ),
                            );
                            setToast(`${item.sku} mein +5 ${item.unit} add hua.`);
                          }}
                          className="mt-2 w-full rounded-lg border border-line bg-white px-2 py-1 font-bold text-ink hover:bg-[#F3EDE0]"
                        >
                          +5 {item.unit}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Day Close & Distributor Exports */}
            <div className="space-y-4 rounded-2xl border border-line bg-card p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
                <div>
                  <h2 className="text-sm font-extrabold uppercase tracking-wider text-ink">
                    Aaj ka Galla Close ({dailySummary.todayIso})
                  </h2>
                  <p className="mt-1 text-xs text-inkSoft">
                    {dailySummary.confirmedCount} confirmed entries ({dailySummary.ordersCount} orders) •{" "}
                    Low stock alerts: {dailySummary.lowStockCount}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={downloadDayCloseCsv}
                    className="rounded-xl bg-ink px-3 py-1.5 text-xs font-bold text-white hover:opacity-90"
                  >
                    Download Day Close CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:bg-[#F3EDE0]"
                  >
                    Print Day Register
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-line bg-surface p-3">
                  <p className="text-xs text-inkSoft">Total Sales Billed</p>
                  <p className="mt-1 font-mono text-lg font-extrabold text-ink">
                    ₹{dailySummary.salesBilledToday}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface p-3">
                  <p className="text-xs text-inkSoft">Total Udhaar Given</p>
                  <p className="mt-1 font-mono text-lg font-extrabold text-saffronDeep">
                    ₹{dailySummary.creditToday}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface p-3">
                  <p className="text-xs text-inkSoft">Total Wasooli</p>
                  <p className="mt-1 font-mono text-lg font-extrabold text-[#2E6B2E]">
                    ₹{dailySummary.wasooliToday}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface p-3">
                  <p className="text-xs text-inkSoft">Net Udhaar Pending</p>
                  <p className="mt-1 font-mono text-lg font-extrabold text-ink">
                    ₹{dailySummary.totalOutstanding}
                  </p>
                </div>
              </div>

              {confirmedOrderItemsCount > 0 && (
                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  <button
                    type="button"
                    onClick={downloadDistributorCsv}
                    className="rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:bg-[#F3EDE0]"
                  >
                    Distributor Order Sheet (CSV)
                  </button>
                  <button
                    type="button"
                    onClick={copyDistributorCsv}
                    className="rounded-xl border border-line bg-white px-3 py-1.5 text-xs font-bold text-inkSoft hover:bg-[#F3EDE0]"
                  >
                    Copy CSV
                  </button>
                </div>
              )}

              {dailySummary.todayConfirmed.length > 0 ? (
                <div className="space-y-2 pt-1">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-inkSoft">
                    Confirmed Entries Today
                  </h3>
                  <ul className="divide-y divide-line rounded-xl border border-line bg-surface text-xs">
                    {dailySummary.todayConfirmed.map((e) => {
                      const billTotal =
                        e.type === "order" ? (dailySummary.billTotalsById[e.id] ?? 0) : 0;
                      return (
                        <li
                          key={e.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                        >
                          <span className="font-semibold text-ink">{e.party || "Cash Customer"}</span>
                          <span className="text-inkSoft">
                            {e.items.length > 0
                              ? e.items.map((it) => `${it.quantity} ${it.unit} ${it.product}`).join(", ")
                              : e.ledgerAction === "payment_received"
                                ? "Wasooli"
                                : "Udhaar"}
                          </span>
                          <span className="font-mono font-bold text-ink">
                            {e.amount !== null
                              ? `₹${e.amount}`
                              : billTotal > 0
                                ? `₹${billTotal} (Bill)`
                                : "—"}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-inkSoft">Aaj abhi koi confirmed entry record nahi hui hai.</p>
              )}
            </div>
          </div>
        ) : filter === "khata" ? (
          <div>
            <h2 className="mb-3 text-lg font-extrabold text-ink">Khata (Parties)</h2>
            {partyBalances.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-card p-8 text-center">
                <p className="text-base font-bold text-ink">
                  Abhi kisi party ka confirmed khata nahi hai.
                </p>
                <p className="mt-1 text-sm text-inkSoft">
                  Udhaar ya wasooli entry confirm karne par party-wise net balance yahan dikhega.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {partyBalances.map((summary) => (
                  <article
                    key={summary.partyKey}
                    aria-label={`Khata summary for ${summary.party}`}
                    className="rounded-2xl border border-line bg-card p-4 shadow-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base font-extrabold text-ink">{summary.party}</h3>
                        <p className="mt-0.5 text-xs text-inkSoft">
                          Udhaar diya: ₹{summary.creditTotal} • Wasooli: ₹{summary.paidTotal} •{" "}
                          {summary.entryCount} confirmed
                        </p>
                      </div>
                      <span
                        className={[
                          "rounded-full px-3 py-1 text-xs font-bold",
                          summary.netBalance > 0
                            ? "bg-[#FBF1E3] text-saffronDeep"
                            : summary.netBalance === 0
                              ? "bg-[#E5F0E4] text-[#2E6B2E]"
                              : "bg-[#EEF3EC] text-ink",
                        ].join(" ")}
                      >
                        {summary.netBalance > 0
                          ? `₹${summary.netBalance} baki`
                          : summary.netBalance === 0
                            ? "Settled"
                            : `₹${Math.abs(summary.netBalance)} advance`}
                      </span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPartyKey(summary.partyKey);
                          setSubFilter("all");
                          setFilter("all");
                        }}
                        className="rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:bg-[#F3EDE0]"
                      >
                        Entries dekhein
                      </button>
                      {summary.netBalance > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setEntries((prev) => {
                              const current = computePartyBalances(prev).find(
                                (p) => p.partyKey === summary.partyKey,
                              );
                              if (!current || current.netBalance <= 0) {
                                return prev;
                              }
                              const wasooli = buildWasooliEntry(
                                current.party || summary.party,
                                current.netBalance,
                              );
                              return [wasooli, ...prev];
                            });
                            setToast(`${summary.party} ka ₹${summary.netBalance} wasooli record ho gaya.`);
                          }}
                          className="rounded-xl bg-ink px-3 py-1.5 text-xs font-bold text-white hover:opacity-90"
                        >
                          Wasooli record karo
                        </button>
                      )}
                      <a
                        href={buildKhataWhatsAppUrl(summary)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-xl border border-[#B4DABF] bg-[#E5F3E8] px-3 py-1.5 text-xs font-bold text-[#1E6B38] hover:opacity-90"
                      >
                        WhatsApp pe bhejein
                      </a>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-card p-8 text-center">
            <p className="text-base font-bold text-ink">Abhi koi entry nahi hai.</p>
            <p className="mt-1 text-sm text-inkSoft">
              Mic dabaake boliye — ‘3 packet surf Gupta store ko bhej do’ — entry yahan dikhegi.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {todayEntries.length > 0 && (
              <section aria-label="Aaj ki entries" className="space-y-3">
                <div className="flex items-center justify-between border-b border-line pb-1.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-inkSoft">Aaj</h3>
                  <span className="text-xs font-semibold text-inkSoft">{todayEntries.length}</span>
                </div>
                <div className="space-y-3.5">
                  {todayEntries.map((entry) => (
                    <EntryCard
                      key={entry.id}
                      entry={entry}
                      stock={stock}
                      isClarifying={entry.id === clarifyingEntryId}
                      isHighlighted={entry.id === highlightedEntryId}
                      onUpdate={updateEntry}
                      onDelete={deleteEntry}
                      onConfirm={handleConfirmEntry}
                      onClarify={handleClarifyEntry}
                      onOpenBill={handleOpenBill}
                      onAddBillToKhata={addBillToKhata}
                      onSpeak={handleSpeakEntry}
                      onQuickClarify={handleQuickClarify}
                    />
                  ))}
                </div>
              </section>
            )}
            {earlierEntries.length > 0 && (
              <section aria-label="Pichhle din ki entries" className="space-y-3">
                <div className="flex items-center justify-between border-b border-line pb-1.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-inkSoft">
                    Pichhle din
                  </h3>
                  <span className="text-xs font-semibold text-inkSoft">{earlierEntries.length}</span>
                </div>
                <div className="space-y-3.5">
                  {earlierEntries.map((entry) => (
                    <EntryCard
                      key={entry.id}
                      entry={entry}
                      stock={stock}
                      isClarifying={entry.id === clarifyingEntryId}
                      isHighlighted={entry.id === highlightedEntryId}
                      onUpdate={updateEntry}
                      onDelete={deleteEntry}
                      onConfirm={handleConfirmEntry}
                      onClarify={handleClarifyEntry}
                      onOpenBill={handleOpenBill}
                      onAddBillToKhata={addBillToKhata}
                      onSpeak={handleSpeakEntry}
                      onQuickClarify={handleQuickClarify}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </section>

      {showQrModal && (
        <QrSyncModal
          shopCode={shopCode}
          shopName={shopName}
          backendLabel={storeBackend}
          entries={entries}
          onGenerateShare={generateLiveShare}
          onChangeShopCode={(nextCode) => setShopCode(sanitizeShopCode(stripOwnTag(nextCode, shopId)))}
          onClose={() => setShowQrModal(false)}
        />
      )}

      {billEntry && (
        <BillModal
          entry={billEntry}
          bill={computeOrderBill(billEntry.items, stock)}
          shopName={shopName}
          onClose={() => setBillEntryId(null)}
        />
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-card bg-ink px-4 py-3 text-sm font-semibold text-white shadow-lg"
        >
          <span className="flex-1 text-center">{toast}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
            className="shrink-0 rounded px-1.5 py-0.5 text-xs font-bold text-white/80 hover:bg-white/10 hover:text-white"
          >
            ×
          </button>
        </div>
      )}
    </main>
  );
}
