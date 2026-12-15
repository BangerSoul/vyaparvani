"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import MicControl from "@/components/MicControl";
import EntryCard from "@/components/EntryCard";
import BillModal from "@/components/BillModal";
import TranscriptDisplay, { type TranscriptDisplayHandle } from "@/components/TranscriptDisplay";
import AskAiSheet, { type CounterScreen } from "@/components/AskAiSheet";
import VoiceCheatSheetModal from "@/components/VoiceCheatSheetModal";
import HeldBillsDock from "@/components/counter/HeldBillsDock";
import KhaataTab from "@/components/counter/KhaataTab";
import StockTab from "@/components/counter/StockTab";
import SetupTab from "@/components/counter/SetupTab";
import {
  AskAiIcon,
  BookIcon,
  ChevronDownIcon,
  CloseIcon,
  GlobeIcon,
  HelpCircleIcon,
  MicIcon,
  MoonIcon,
  PackageIcon,
  ReceiptIcon,
  SearchIcon,
  SlidersIcon,
  SunIcon,
  VolumeIcon,
  WaveIcon,
} from "@/components/Icons";
import {
  computeConfirmedOrderValue,
  computeMtdAndTillDate,
  formatMtdMonthLabel,
} from "@/lib/mtd";
import {
  buildWasooliEntry,
  computePartyBalances,
  findCanonicalPartyName,
  loadEntries,
  saveEntries,
  toDraft,
  type Entry,
} from "@/lib/store";
import {
  buildDayCloseCsv,
  buildDistributorCsv,
  buildEntryWhatsAppUrl,
  normalizeWhatsAppPhone,
} from "@/lib/share";
import {
  DEFAULT_STOCK,
  addCustomSku,
  adjustSkuQuantity,
  applyOrderStockDeduction,
  applyOrderStockRollback,
  applyRestock,
  buildReorderWhatsAppUrl,
  computeOrderBill,
  findCatalogStockItem,
  getLowStockItems,
  loadStock,
  parseStockOperation,
  removeCustomSku,
  removeSkuItem,
  saveStock,
  snapshotOrderItems,
  updateSkuLowThreshold,
  updateSkuPrice,
  type StockItem,
} from "@/lib/inventory";
import {
  createHeldBillSession,
  holdBillSession,
  loadHeldBills,
  MAX_HELD_BILLS,
  removeHeldBill,
  resumeHeldBill,
  saveHeldBills,
  type HeldBillSession,
} from "@/lib/held-bills";
import {
  hydrateAllFromLocalDb,
  syncLearningMemoryToLocalDb,
  syncPartyPhonesToLocalDb,
  syncWorkspaceSettingsToLocalDb,
} from "@/lib/local-db";
import {
  createEmptyLearningMemory,
  learnAskAiResolution,
  learnFromConfirmedEntry,
  learnFromCustomSku,
  learnFromEntryCorrection,
  loadLearningMemory,
  selectPromptLearningHints,
  type LearningMemorySnapshot,
} from "@/lib/learning-memory";
import { getQueuedVoiceNoteCount, retryQueuedVoiceNotes, type QueuedVoiceNote } from "@/lib/local-asr";
import { mergeLocalClarification, parseLocalUtterance } from "@/lib/local-nlu";
import { answerLocalAskAi, type AskAiAction, type AskAiResult } from "@/lib/local-ask-ai";
import { extractPhoneDigits, parseVoiceCommand } from "@/lib/voice-commands";
import { getIstDate, type ParsedEntry } from "@/lib/schema";
import {
  LANG_STORAGE_KEY,
  SUPPORTED_LANGUAGES,
  getLanguageSpec,
  pickSpeechVoice,
  type LanguageId,
} from "@/lib/languages";
import {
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
type StoreSyncStatus = "idle" | "syncing" | "synced" | "pending" | "offline";
const COUNTER_TABS: CounterScreen[] = ["all", "khata", "stock", "setup"];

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

const QUICK_PHRASE_SNIPPETS = [
  "5 kg chawal Gupta store ko bhej do",
  "1 drib tel Verma store ke liye",
  "8 kalawa agarbatti Sharma kirana ko",
  "Sharma kirana se 300 wasooli",
];

function getEntryIstDate(createdAt: string): string {
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return "";
  return getIstDate(0, d);
}

export default function Home() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [stock, setStock] = useState<StockItem[]>([]);
  const [stockHydrated, setStockHydrated] = useState(false);
  const [heldBills, setHeldBills] = useState<HeldBillSession[]>([]);
  const [activeHeldBillId, setActiveHeldBillId] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [toast, setToast] = useState("");
  const [filter, setFilter] = useState<CounterScreen>("all");
  const [tabDirection, setTabDirection] = useState<"right" | "left">("right");
  const prevTabIdxRef = useRef(0);
  const [subFilter, setSubFilter] = useState<"all" | "order" | "ledger">("all");
  const [entrySearch, setEntrySearch] = useState("");
  const [askAiOpen, setAskAiOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [showVoiceOptions, setShowVoiceOptions] = useState(false);
  const [showLangMenu, setShowLangMenu] = useState(false);
  const [selectedPartyKey, setSelectedPartyKey] = useState<string | null>(null);
  const [shopCode, setShopCode] = useState(DEFAULT_SHOP_CODE);
  const [shopName, setShopName] = useState("Apni Dukaan");
  const [shopLogo, setShopLogo] = useState("");
  const [shopPhone, setShopPhone] = useState("");
  const [shopAddress, setShopAddress] = useState("");
  const [upiId, setUpiId] = useState("");
  const [writeToken, setWriteToken] = useState("");
  const [syncStatus, setSyncStatus] = useState<StoreSyncStatus>("idle");
  const [syncDetail, setSyncDetail] = useState("");
  const [syncRetry, setSyncRetry] = useState(0);
  const [storeBackend, setStoreBackend] = useState("local-json");
  const [billEntryId, setBillEntryId] = useState<string | null>(null);
  const [showAddSku, setShowAddSku] = useState(false);
  const [newSkuName, setNewSkuName] = useState("");
  const [newSkuQty, setNewSkuQty] = useState("");
  const [newSkuUnit, setNewSkuUnit] = useState("kg");
  const [newSkuPrice, setNewSkuPrice] = useState("");
  const [newSkuError, setNewSkuError] = useState("");
  const [mounted, setMounted] = useState(false);
  const [cloudAiEnabled, setCloudAiEnabled] = useState(false);
  const [clarifyingEntryId, setClarifyingEntryId] = useState<string | null>(null);
  const [voiceAnswer, setVoiceAnswer] = useState<{
    question: string;
    answer: string;
    kind: NonNullable<ParsedEntry["queryKind"]> | "action";
    missingSku?: string;
    needsClarification?: boolean;
    needsSkuPrompt?: boolean;
    learnedMatch?: boolean;
  } | null>(null);
  const [learningMemory, setLearningMemory] = useState<LearningMemorySnapshot>(() =>
    createEmptyLearningMemory(),
  );
  const [pendingMissingSku, setPendingMissingSku] = useState<{ sku: string; at: number } | null>(null);
  const [awaitingStockSkuQuery, setAwaitingStockSkuQuery] = useState<{ at: number } | null>(null);
  const [partyPhones, setPartyPhones] = useState<Record<string, string>>({});
  const [pendingWhatsAppConfirm, setPendingWhatsAppConfirm] = useState<{
    party: string;
    amount: number | null;
    entry: Entry;
    billTotal: number | null;
    phone: string;
  } | null>(null);
  const [blockedWhatsAppUrl, setBlockedWhatsAppUrl] = useState<string>("");
  const [handsFree, setHandsFree] = useState(false);
  const [showDictionary, setShowDictionary] = useState(false);
  const [useWhisperFallback, setUseWhisperFallback] = useState(false);
  const [autoStartMicKey, setAutoStartMicKey] = useState(0);
  const [micRearmNonce, setMicRearmNonce] = useState(0);
  const [queuedVoiceCount, setQueuedVoiceCount] = useState(0);
  const [dictationPending, setDictationPending] = useState(false);
  const [selectedLangId, setSelectedLangId] = useState<LanguageId>("hinglish");
  const selectedLangIdRef = useRef(selectedLangId);
  selectedLangIdRef.current = selectedLangId;
  const [langMicHint, setLangMicHint] = useState("");
  const [muted, setMuted] = useState(false);
  const [lastParseMs, setLastParseMs] = useState<number | null>(null);
  const [lastDegraded, setLastDegraded] = useState(false);
  const [lastDraftMeta, setLastDraftMeta] = useState<{ id: string; at: number } | null>(null);
  const [highlightedEntryId, setHighlightedEntryId] = useState<string | null>(null);
  const [stockUndo, setStockUndo] = useState<{ prevStock: StockItem[] } | null>(null);
  const [wasooliUndo, setWasooliUndo] = useState<{ entryId: string; party: string } | null>(null);
  const [headerLogoFallback, setHeaderLogoFallback] = useState(false);

  const shopId = useMemo(
    () => (writeToken ? deriveShopId(shopCode, writeToken) : ""),
    [shopCode, writeToken],
  );
  const textRef = useRef<HTMLInputElement>(null);
  const counterTabRefs = useRef<Record<CounterScreen, HTMLButtonElement | null>>({
    all: null,
    khata: null,
    stock: null,
    setup: null,
  });
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const dictationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dictationTrackerRef = useRef({ prevLen: 0, lastAt: 0, fastStreak: 0, burst: false });
  const parsingLockRef = useRef(false);
  const hasSyncedStoreRef = useRef(false);
  const lastSyncedStoreSigRef = useRef<string | null>(null);
  const syncAttemptRef = useRef(0);
  const syncRevisionRef = useRef(0);
  const transcriptBoxRef = useRef<TranscriptDisplayHandle>(null);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const stockRef = useRef(stock);
  stockRef.current = stock;
  const heldBillsRef = useRef(heldBills);
  heldBillsRef.current = heldBills;
  const learningMemoryRef = useRef(learningMemory);
  learningMemoryRef.current = learningMemory;
  const pendingUnclearAskRef = useRef<string | null>(null);
  const askAiVoiceModeRef = useRef(false);
  const lastInputOriginRef = useRef<"voice" | "text">("text");
  const parseAndAddRef = useRef<
    (
      text: string,
      options?: { resetClarify?: boolean; targetClarifyEntry?: Entry; fromVoice?: boolean },
    ) => Promise<void>
  >(async () => {});
  const updateEntryRef = useRef<(id: string, patch: Partial<Entry>) => void>(() => {});
  const deleteEntryRef = useRef<(id: string) => void>(() => {});
  const confirmEntryRef = useRef<(id: string) => void>(() => {});
  const clarifyRef = useRef<(entry: Entry) => void>(() => {});
  const speakEntryRef = useRef<(entry: Entry) => void>(() => {});
  const handsFreeRef = useRef(handsFree);
  handsFreeRef.current = handsFree;

  const clearDictationTimer = useCallback(() => {
    if (dictationTimerRef.current) {
      clearTimeout(dictationTimerRef.current);
      dictationTimerRef.current = null;
    }
    setDictationPending(false);
  }, []);

  const applyTheme = useCallback((next: "light" | "dark") => {
    setTheme(next);
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", next === "dark");
      document.documentElement.style.colorScheme = next;
    }
    try {
      localStorage.setItem("vv.theme", next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const clarifyingEntry = useMemo(
    () => entries.find((e) => e.id === clarifyingEntryId) ?? null,
    [entries, clarifyingEntryId],
  );

  useEffect(() => {
    setHeaderLogoFallback(false);
  }, [shopLogo]);

  useEffect(() => {
    setMounted(true);
    fetch("/api/parse", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        setCloudAiEnabled(Boolean(d.cloudAiEnabled ?? d.whisperFallbackEnabled ?? d.hasServerKey));
      })
      .catch(() => {
        setCloudAiEnabled(false);
      });
    fetch("/api/health", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (
          d &&
          (d.storeBackend === "upstash" ||
            d.storeBackend === "turso" ||
            d.storeBackend === "local-sqlite" ||
            d.storeBackend === "local-json")
        ) {
          setStoreBackend(d.storeBackend);
        }
      })
      .catch(() => {
        // Keep current backend label when offline.
      });
  }, []);

  const selectedLang = useMemo(() => getLanguageSpec(selectedLangId), [selectedLangId]);

  const webSpeechSupported = useMemo(
    () => (mounted ? new WebSpeechAdapter(selectedLang.speechLang).isSupported() : true),
    [mounted, selectedLang.speechLang],
  );

  const speechAdapter = useMemo<SpeechInputAdapter>(() => {
    if (mounted && cloudAiEnabled && (!webSpeechSupported || useWhisperFallback)) {
      return new WhisperApiAdapter({
        getLanguage: () => selectedLangIdRef.current,
      });
    }
    return new WebSpeechAdapter(selectedLang.speechLang);
  }, [mounted, cloudAiEnabled, webSpeechSupported, useWhisperFallback, selectedLang.speechLang]);

  const usingWhisper = mounted && cloudAiEnabled && (!webSpeechSupported || useWhisperFallback);

  useEffect(() => () => clearDictationTimer(), [clearDictationTimer]);

  // Synchronous localStorage hydration + async IndexedDB recovery
  useEffect(() => {
    const lsEntries = loadEntries();
    const lsStock = loadStock();
    const lsHeldBills = loadHeldBills();
    setEntries(lsEntries);
    setStock(lsStock);
    setHeldBills(lsHeldBills);
    setHydrated(true);
    setStockHydrated(true);

    let active = true;
    let resolvedCode = DEFAULT_SHOP_CODE;
    let resolvedToken = "";
    try {
      const savedTheme = localStorage.getItem("vv.theme");
      if (savedTheme === "dark") {
        applyTheme("dark");
      } else {
        applyTheme("light");
      }

      const savedLang = localStorage.getItem(LANG_STORAGE_KEY);
      if (savedLang) {
        setSelectedLangId(getLanguageSpec(savedLang).id);
      }
      setMuted(localStorage.getItem("vv.muted") === "true");
      setLearningMemory(loadLearningMemory());

      const savedName =
        localStorage.getItem("vyaparvani.shopName.v1") || localStorage.getItem("vv.shopName.v1");
      if (savedName && savedName.trim()) setShopName(savedName.trim());

      const savedLogo = localStorage.getItem("vyaparvani.shopLogo.v1");
      if (savedLogo && savedLogo.startsWith("data:image/")) setShopLogo(savedLogo);

      const savedPhone = localStorage.getItem("vv.shopPhone.v1");
      if (savedPhone) setShopPhone(savedPhone);
      const savedAddress = localStorage.getItem("vv.shopAddress.v1");
      if (savedAddress) setShopAddress(savedAddress);
      const savedUpi = localStorage.getItem("vv.upiId.v1");
      if (savedUpi) setUpiId(savedUpi);

      const savedPhones = localStorage.getItem("vv.partyPhones.v1");
      if (savedPhones) {
        const parsedPhones = JSON.parse(savedPhones);
        if (parsedPhones && typeof parsedPhones === "object" && !Array.isArray(parsedPhones)) {
          setPartyPhones(parsedPhones as Record<string, string>);
        }
      }

      const savedToken = localStorage.getItem("vyaparvani.writeToken.v1");
      resolvedToken = (savedToken && savedToken.trim()) || generateWriteToken();
      setWriteToken(resolvedToken);
      localStorage.setItem("vyaparvani.writeToken.v1", resolvedToken);

      const savedCode = localStorage.getItem("vyaparvani.shopCode.v1");
      const legacyId = localStorage.getItem("vyaparvani.shopId.v1");
      resolvedCode = sanitizeShopCode(savedCode || (legacyId ? splitShopId(legacyId).code : ""));
      setShopCode(resolvedCode);
    } catch {
      // ignore storage errors
    }

    const derivedId = resolvedToken ? deriveShopId(resolvedCode, resolvedToken) : "default";
    void hydrateAllFromLocalDb(derivedId).then((idbData) => {
      if (!active) return;
      if (lsEntries.length === 0 && idbData.entries.length > 0) {
        setEntries(idbData.entries);
      }
      if (idbData.stock.length > 0 && !localStorage.getItem("vyaparvani.stock.v1")) {
        setStock(idbData.stock);
      }
      if (
        Object.keys(idbData.partyPhones).length > 0 &&
        !localStorage.getItem("vv.partyPhones.v1")
      ) {
        setPartyPhones(idbData.partyPhones);
      }
      if (lsHeldBills.length === 0 && idbData.heldBills.length > 0) {
        setHeldBills(idbData.heldBills);
      }
      if (idbData.workspace) {
        if (!localStorage.getItem("vyaparvani.shopName.v1") && idbData.workspace.shopName) {
          setShopName(idbData.workspace.shopName);
        }
        if (!localStorage.getItem(LANG_STORAGE_KEY) && idbData.workspace.language) {
          setSelectedLangId(getLanguageSpec(idbData.workspace.language).id);
        }
        if (!localStorage.getItem("vv.upiId.v1") && idbData.workspace.upiId) {
          setUpiId(idbData.workspace.upiId);
        }
      }
      if (
        idbData.learningMemory &&
        (idbData.learningMemory.totalLearningEvents > 0 ||
          Object.keys(idbData.learningMemory.skuAliases).length > 0 ||
          Object.keys(idbData.learningMemory.partyAliases).length > 0 ||
          idbData.learningMemory.scenarios.length > 0)
      ) {
        setLearningMemory((cur) =>
          cur.totalLearningEvents >= idbData.learningMemory.totalLearningEvents
            ? cur
            : idbData.learningMemory,
        );
      }
      setQueuedVoiceCount(idbData.voiceQueueCount);
    });

    return () => {
      active = false;
    };
  }, [applyTheme]);

  // Retry queued offline voice notes and store sync when browser returns online
  const runOfflineVoiceRetry = useCallback(async () => {
    const res = await retryQueuedVoiceNotes({
      onTranscribed: async (_note, text) => {
        if (text.trim()) {
          await parseAndAddRef.current(text);
        }
      },
    });
    setQueuedVoiceCount(res.remaining);
    if (res.succeeded > 0) {
      setToast(`${res.succeeded} offline voice note process ho gaye.`);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOnline = () => {
      setSyncRetry((v) => v + 1);
      void runOfflineVoiceRetry();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [runOfflineVoiceRetry]);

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
      localStorage.setItem("vv.shopName.v1", shopName);
    } catch {
      // ignore
    }
  }, [shopName, mounted]);

  useEffect(() => {
    if (!mounted) return;
    try {
      if (shopLogo) {
        localStorage.setItem("vyaparvani.shopLogo.v1", shopLogo);
      } else {
        localStorage.removeItem("vyaparvani.shopLogo.v1");
      }
    } catch {
      // ignore
    }
  }, [shopLogo, mounted]);

  useEffect(() => {
    if (!mounted) return;
    try {
      localStorage.setItem("vv.shopPhone.v1", shopPhone);
      localStorage.setItem("vv.shopAddress.v1", shopAddress);
      localStorage.setItem("vv.upiId.v1", upiId);
    } catch {
      // ignore
    }
  }, [shopPhone, shopAddress, upiId, mounted]);

  useEffect(() => {
    if (!mounted) return;
    try {
      localStorage.setItem("vyaparvani.shopCode.v1", shopCode);
    } catch {
      // ignore
    }
  }, [shopCode, mounted]);

  // Mirror workspace metadata cleanly to IndexedDB
  useEffect(() => {
    if (!mounted || !hydrated) return;
    const t = setTimeout(() => {
      void syncWorkspaceSettingsToLocalDb({
        shopId: shopId || "default",
        shopName,
        language: selectedLangId,
        muted,
        theme,
        ...(upiId.trim() ? { upiId: upiId.trim() } : {}),
        shopCode,
        updatedAt: new Date().toISOString(),
      });
    }, 250);
    return () => clearTimeout(t);
  }, [mounted, hydrated, shopId, shopName, selectedLangId, muted, theme, upiId, shopCode]);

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

    const syncSig = `${shopId}|${shopName}|${selectedLangId}|${entries.length}|${entries[0]?.id ?? ""}|${entries[0]?.status ?? ""}|${entries[0]?.edited ? 1 : 0}|${entries[0]?.amount ?? ""}|${stock.length}|${stock.map((s) => `${s.sku}:${s.quantity}:${s.unitPrice}:${s.lowThreshold}`).join(",")}|${syncRetry}`;
    if (lastSyncedStoreSigRef.current === syncSig) {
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
          lastSyncedStoreSigRef.current = syncSig;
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
    if (hydrated) saveHeldBills(heldBills);
  }, [heldBills, hydrated]);

  useEffect(() => {
    if (hydrated && mounted) {
      void syncLearningMemoryToLocalDb(learningMemory, shopId || "default");
    }
  }, [learningMemory, hydrated, mounted, shopId]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 12000);
    return () => clearTimeout(t);
  }, [toast]);

  const partyBalances = useMemo(() => computePartyBalances(entries), [entries]);
  const lowStockItems = useMemo(() => getLowStockItems(stock), [stock]);
  const mtdSummary = useMemo(
    () => computeMtdAndTillDate(entries, stock, partyBalances),
    [entries, stock, partyBalances],
  );
  const latestDraft = useMemo(
    () => entries.find((e) => e.status === "draft") ?? null,
    [entries],
  );
  const latestConfirmed = useMemo(
    () => entries.find((e) => e.status === "confirmed") ?? null,
    [entries],
  );

  const dailySummary = useMemo(() => {
    const todayIso = getIstDate(0);
    const todayConfirmed = entries.filter(
      (e) => e.status === "confirmed" && getEntryIstDate(e.createdAt) === todayIso,
    );
    const ordersToday = todayConfirmed.filter((e) => e.type === "order");
    const billTotalsById: Record<string, number> = {};
    let salesBilledToday = 0;
    for (const e of ordersToday) {
      const total = computeConfirmedOrderValue(e, stock);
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

  const billPreviousBalance = useMemo(() => {
    if (!billEntry || !billEntry.party.trim()) return null;
    const key = billEntry.party.trim().toLowerCase();
    const partyRow = partyBalances.find((p) => p.partyKey === key);
    if (!partyRow) return null;
    const thisEntryCredit =
      billEntry.status === "confirmed" &&
      billEntry.ledgerAction === "credit_given" &&
      billEntry.amount
        ? billEntry.amount
        : 0;
    const prev = Math.max(0, partyRow.netBalance - thisEntryCredit);
    return prev > 0 ? prev : null;
  }, [billEntry, partyBalances]);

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

  const filtered = useMemo(() => {
    const q = entrySearch.trim().toLowerCase();
    return entries
      .filter((e) => {
        if (filter === "all" && subFilter !== "all") {
          if (subFilter === "order" && e.type !== "order") return false;
          if (subFilter === "ledger" && e.type !== "ledger" && !e.ledgerAction) return false;
        }
        if (selectedPartyKey && (e.party || "").trim().toLowerCase() !== selectedPartyKey) {
          return false;
        }
        if (q) {
          const hay = [
            e.party,
            e.source,
            ...e.items.map((it) => it.product),
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [entries, filter, subFilter, selectedPartyKey, entrySearch]);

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

  function speakHinglishSummary(text: string, opts?: { rearmIfHandsFree?: boolean }) {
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
          // fallback cleanly when mock voice objects fail WebIDL checks
        }
      }
      utter.rate = 1;
      if (opts?.rearmIfHandsFree) {
        utter.onend = () => {
          if (handsFreeRef.current && !mutedRef.current) {
            setMicRearmNonce((n) => n + 1);
          }
        };
      }
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore speechSynthesis failures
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

  function persistPartyPhone(party: string, phone: string) {
    const cleanPhone = normalizeWhatsAppPhone(phone);
    const key = party.trim().toLowerCase();
    if (!key || !cleanPhone) return;
    setPartyPhones((prev) => {
      const next = { ...prev, [key]: cleanPhone };
      void syncPartyPhonesToLocalDb(next);
      return next;
    });
  }

  function openConfirmedWhatsApp(
    target: { party: string; entry: Entry; billTotal: number | null; phone: string },
    overridePhone?: string,
  ) {
    const finalPhone = (overridePhone ?? target.phone).trim();
    if (finalPhone) {
      persistPartyPhone(target.party, finalPhone);
    }
    const url = buildEntryWhatsAppUrl(target.entry, target.billTotal, finalPhone, upiId);
    setPendingWhatsAppConfirm(null);
    let opened: Window | null = null;
    try {
      opened = window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      opened = null;
    }
    if (opened) {
      setBlockedWhatsAppUrl("");
      setToast(`${target.party} ke liye WhatsApp khul gaya.`);
    } else {
      setBlockedWhatsAppUrl(url);
      setToast(`${target.party} WhatsApp link ready hai — neeche link par tap karein.`);
    }
    speakHinglishSummary(`WhatsApp par ${target.party} ka bill bhejne ke liye taiyaar hai.`);
  }

  function findStockMatch(rawProduct: string): StockItem | undefined {
    return findCatalogStockItem(rawProduct, stockRef.current);
  }

  function buildVoiceQueryAnswer(query: ParsedEntry): {
    answer: string;
    missingSku?: string;
    needsSkuPrompt?: boolean;
  } {
    const kind = query.queryKind ?? "general";

    if (kind === "party_balance") {
      const target = query.party.trim();
      if (target) {
        const knownNames = Array.from(
          new Set([
            ...partyBalances.map((p) => p.party),
            ...entriesRef.current.map((e) => e.party.trim()).filter(Boolean),
          ]),
        );
        const canonical = findCanonicalPartyName(target, knownNames) || target;
        const lower = canonical.toLowerCase();
        const match =
          partyBalances.find((p) => p.partyKey === lower) ??
          partyBalances.find(
            (p) => p.party.toLowerCase().includes(lower) || lower.includes(p.party.toLowerCase()),
          );
        const confirmedForParty = entriesRef.current
          .filter(
            (e) =>
              e.status === "confirmed" &&
              (e.party.trim().toLowerCase() === lower ||
                (match && e.party.trim().toLowerCase() === match.partyKey)),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        const draftCount = entriesRef.current.filter(
          (e) => e.status === "draft" && e.party.trim().toLowerCase() === lower,
        ).length;

        if (!match && confirmedForParty.length === 0) {
          return {
            answer:
              draftCount > 0
                ? `${canonical} ka abhi koi confirmed khata nahi hai (${draftCount} unconfirmed draft pending hai).`
                : `${canonical} ka abhi tak koi bill ya khata record nahi hai.`,
          };
        }

        const snippets = confirmedForParty.slice(0, 3).map((e) => {
          if (e.type === "order" && e.items.length > 0) {
            const bill = computeOrderBill(e.items, stockRef.current).total || e.amount || 0;
            const itemStr = e.items
              .map((it) => [it.quantity, it.unit, it.product].filter(Boolean).join(" "))
              .join(", ");
            return bill > 0 ? `${itemStr} (₹${bill})` : itemStr;
          }
          if (e.ledgerAction === "payment_received") return `Wasooli ₹${e.amount ?? 0}`;
          return `Udhaar ₹${e.amount ?? 0}`;
        });

        const bal = match?.netBalance ?? 0;
        const creditTotal = match?.creditTotal ?? 0;
        const paidTotal = match?.paidTotal ?? 0;
        const balStr =
          bal > 0
            ? `₹${bal} baki hai`
            : bal < 0
              ? `₹${Math.abs(bal)} advance jama hai`
              : "hisaab clear hai (₹0 baki)";
        const historyPart = snippets.length > 0 ? ` — ${snippets.join("; ")}` : "";
        return {
          answer: `${canonical}: ab tak ${confirmedForParty.length} entries${historyPart}. Kul udhaar ₹${creditTotal}, wasooli ₹${paidTotal}, ${balStr}.`,
        };
      }
      const pending = partyBalances.filter((p) => p.netBalance > 0);
      const totalPending = pending.reduce((sum, p) => sum + p.netBalance, 0);
      if (pending.length === 0) {
        return { answer: "Abhi kisi bhi party par udhaar baki nahi hai." };
      }
      return { answer: `Kul ${pending.length} parties par ₹${totalPending} baki hai.` };
    }

    if (kind === "stock_level") {
      const rawProd = query.items[0]?.product?.trim() ?? "";
      if (rawProd) {
        const found = findStockMatch(rawProd);
        if (found) {
          return {
            answer: `${found.label} stock mein ${found.quantity} ${found.unit} bacha hai (₹${found.unitPrice}/${found.unit})${
              found.quantity <= found.lowThreshold ? " — Low stock alert!" : "."
            }`,
          };
        }
        return {
          answer: `Nahi, '${rawProd}' abhi stock list mein nahi hai. Kya naya SKU add karna hai — kitna quantity aur rate rakhna hai? Boliye (jaise: '10 kg rate 45'), ya neeche Add SKU dabayein.`,
          missingSku: rawProd,
        };
      }
      const preview = stockRef.current
        .slice(0, 4)
        .map((s) => `${s.sku}: ${s.quantity} ${s.unit}`)
        .join(", ");
      const lowStr =
        lowStockItems.length > 0
          ? ` Low stock (${lowStockItems.length}): ${lowStockItems
              .map((i) => `${i.sku} ${i.quantity} ${i.unit}`)
              .join(", ")}.`
          : "";
      return {
        answer: `Kul ${stockRef.current.length} SKUs tracked hain (${preview}${
          stockRef.current.length > 4 ? ", ..." : ""
        }).${lowStr} Kaunsa product ya SKU check karna hai? Naam boliye.`,
        needsSkuPrompt: true,
      };
    }

    return {
      answer: `Aaj ${dailySummary.confirmedCount} confirmed entries hain: kul sale ₹${dailySummary.salesBilledToday}, udhaar ₹${dailySummary.creditToday}, wasooli ₹${dailySummary.wasooliToday}. Kul baki ₹${dailySummary.totalOutstanding}, low stock: ${lowStockItems.length} SKUs.`,
    };
  }

  function navigateTab(next: CounterScreen) {
    const nextIdx = COUNTER_TABS.indexOf(next);
    const prevIdx = prevTabIdxRef.current;
    setTabDirection(nextIdx >= prevIdx ? "right" : "left");
    prevTabIdxRef.current = nextIdx;
    setFilter(next);
  }

  function handleHoldDraft(draftEntry: Entry) {
    if (draftEntry.status !== "draft") return;
    const session = createHeldBillSession(
      {
        id: activeHeldBillId ?? undefined,
        party: draftEntry.party,
        items: draftEntry.items,
        draftText: draftEntry.source,
        entryId: draftEntry.id,
        amount: draftEntry.amount,
        billToKhata: draftEntry.billToKhata,
      },
      stockRef.current,
    );
    const res = holdBillSession(heldBillsRef.current, session);
    if (!res.ok) {
      setToast(res.error || `Max ${MAX_HELD_BILLS} held bills reached.`);
      return;
    }
    heldBillsRef.current = res.bills;
    setHeldBills(res.bills);
    const remainingEntries = entriesRef.current.filter((e) => e.id !== draftEntry.id);
    entriesRef.current = remainingEntries;
    setEntries(remainingEntries);
    if (clarifyingEntryId === draftEntry.id) setClarifyingEntryId(null);
    if (lastDraftMeta?.id === draftEntry.id) setLastDraftMeta(null);
    setActiveHeldBillId(null);
    setWasooliUndo(null);
    setStockUndo(null);
    setToast(`Bill hold par rakha: ${session.label}`);
  }

  function handleHoldCurrentDraft() {
    const target =
      clarifyingEntry ?? entriesRef.current.find((e) => e.status === "draft") ?? null;
    if (!target) {
      setToast("Hold karne ke liye abhi koi active draft nahi hai.");
      return;
    }
    handleHoldDraft(target);
  }

  function handleSelectHeldBill(id: string) {
    const { resumed, remaining } = resumeHeldBill(heldBillsRef.current, id);
    if (!resumed) return;

    let nextHeld = remaining;
    const currentDraft = entriesRef.current.find((e) => e.status === "draft") ?? null;
    let workingEntries = entriesRef.current;

    if (currentDraft && currentDraft.id !== resumed.entryId) {
      if (nextHeld.length < MAX_HELD_BILLS) {
        const parkedCurrent = createHeldBillSession(
          {
            party: currentDraft.party,
            items: currentDraft.items,
            draftText: currentDraft.source,
            entryId: currentDraft.id,
            amount: currentDraft.amount,
            billToKhata: currentDraft.billToKhata,
          },
          stockRef.current,
        );
        const holdRes = holdBillSession(nextHeld, parkedCurrent);
        if (holdRes.ok) {
          nextHeld = holdRes.bills;
          workingEntries = workingEntries.filter((e) => e.id !== currentDraft.id);
        }
      }
    }

    const restoredDraft = toDraft(
      {
        intent: "entry",
        queryKind: null,
        language: selectedLangIdRef.current,
        billToKhata: Boolean(resumed.billToKhata),
        type: resumed.items.length > 0 ? "order" : "ledger",
        ledgerAction: resumed.billToKhata ? "credit_given" : null,
        items: resumed.items,
        party: resumed.party,
        dueDate: "",
        amount: resumed.amount,
        confidence: resumed.party && (resumed.items.length > 0 || resumed.amount !== null) ? 0.9 : 0.55,
        missing: [
          ...(!resumed.party ? ["party"] : []),
          ...(resumed.items.length === 0 && resumed.amount === null ? ["items"] : []),
        ],
        clarification: "",
      },
      resumed.draftText || `${resumed.party || "Customer"} bill`,
      "local",
    );
    const withPreservedId: Entry = resumed.entryId
      ? { ...restoredDraft, id: resumed.entryId }
      : restoredDraft;

    heldBillsRef.current = nextHeld;
    setHeldBills(nextHeld);
    setActiveHeldBillId(resumed.id);

    const deduped = workingEntries.filter((e) => e.id !== withPreservedId.id);
    const updatedEntries = [withPreservedId, ...deduped];
    entriesRef.current = updatedEntries;
    setEntries(updatedEntries);
    setLastDraftMeta({ id: withPreservedId.id, at: Date.now() });
    setHighlightedEntryId(withPreservedId.id);
    setTimeout(() => {
      setHighlightedEntryId((cur) => (cur === withPreservedId.id ? null : cur));
    }, 2500);
    navigateTab("all");
    setToast(`Held bill khul gaya: ${resumed.label}`);
  }

  function handleRemoveHeldBill(id: string) {
    const next = removeHeldBill(heldBillsRef.current, id);
    heldBillsRef.current = next;
    setHeldBills(next);
    if (activeHeldBillId === id) setActiveHeldBillId(null);
    setToast("Held bill hata diya gaya.");
  }

  function handleUndoLastAction() {
    if (stockUndo) {
      setStock(stockUndo.prevStock);
      setStockUndo(null);
      setToast("Stock change wapas ho gaya.");
      return true;
    }
    if (wasooliUndo) {
      const next = entriesRef.current.filter((e) => e.id !== wasooliUndo.entryId);
      entriesRef.current = next;
      setEntries(next);
      setWasooliUndo(null);
      setToast(`${wasooliUndo.party} ki wasooli wapas (undo) ho gayi.`);
      return true;
    }
    const latest = entriesRef.current[0];
    if (latest) {
      deleteEntryFn(latest.id);
      return true;
    }
    return false;
  }

  async function parseAndAdd(
    text: string,
    options?: { resetClarify?: boolean; targetClarifyEntry?: Entry; fromVoice?: boolean },
  ) {
    clearDictationTimer();
    dictationTrackerRef.current = { prevLen: 0, lastAt: 0, fastStreak: 0, burst: false };
    const utterance = text.trim();
    if (!utterance || parsingLockRef.current) return;
    const isVoiceTurn = Boolean(options?.fromVoice);
    lastInputOriginRef.current = isVoiceTurn ? "voice" : "text";
    const isAskVoiceTurn = askAiVoiceModeRef.current && isVoiceTurn;
    askAiVoiceModeRef.current = false;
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

    const clearInputAndReset = () => {
      transcriptBoxRef.current?.clear();
      if (textRef.current) textRef.current.value = "";
      setStatus("idle");
      parsingLockRef.current = false;
    };

    if (!activeClarify && !options?.resetClarify) {
      if (pendingWhatsAppConfirm) {
        if (/^(?:nahi|cancel|mat\s*bhejo|ruko|band\s*karo)$/i.test(utterance)) {
          setPendingWhatsAppConfirm(null);
          clearInputAndReset();
          setToast("WhatsApp bhejna cancel ho gaya.");
          speakHinglishSummary("WhatsApp send cancel ho gaya.");
          return;
        }
        const spokenDigits = extractPhoneDigits(utterance);
        const hasSendConfirmWord = /\b(?:confirm|haan|han|yes|ok|bhej|bhejo|send|karo|kar\s*do)\b/i.test(
          utterance,
        );
        if (spokenDigits && !hasSendConfirmWord && !pendingWhatsAppConfirm.phone) {
          persistPartyPhone(pendingWhatsAppConfirm.party, spokenDigits);
          setPendingWhatsAppConfirm((prev) => (prev ? { ...prev, phone: spokenDigits } : null));
          clearInputAndReset();
          setToast(`Number ${spokenDigits} set ho gaya — bhejne ke liye 'confirm' bolein.`);
          speakHinglishSummary(
            `${pendingWhatsAppConfirm.party} ka number ${spokenDigits} set ho gaya. Bhejne ke liye confirm bolein.`,
          );
          return;
        }
        if (hasSendConfirmWord || (spokenDigits && pendingWhatsAppConfirm.phone)) {
          openConfirmedWhatsApp(pendingWhatsAppConfirm, spokenDigits || undefined);
          clearInputAndReset();
          return;
        }
      }

      if (pendingMissingSku && Date.now() - pendingMissingSku.at <= 45_000) {
        if (/^(?:nahi|no|cancel|mat\s*add|rehne\s*do)$/i.test(utterance)) {
          setPendingMissingSku(null);
          clearInputAndReset();
          setToast("SKU add cancel ho gaya.");
          speakHinglishSummary("Theek hai, SKU add nahi kiya.");
          return;
        }
        const followupAdd = parseVoiceCommand(
          `add sku ${pendingMissingSku.sku} ${utterance}`,
          { knownSkus: stockRef.current.map((s) => s.sku) },
        );
        if (followupAdd?.kind === "add_sku" && followupAdd.quantity !== null && followupAdd.price !== null) {
          const skuName = pendingMissingSku.sku;
          setStockUndo({ prevStock: stockRef.current.map((s) => ({ ...s })) });
          setStock((prev) =>
            addCustomSku(prev, {
              label: skuName,
              quantity: followupAdd.quantity!,
              unit: followupAdd.unit,
              unitPrice: followupAdd.price!,
            }),
          );
          setLearningMemory((prev) => learnFromCustomSku(prev, skuName, skuName));
          setPendingMissingSku(null);
          setVoiceAnswer(null);
          clearInputAndReset();
          const msg = `SKU added: ${skuName} (${followupAdd.quantity} ${followupAdd.unit} @ ₹${followupAdd.price})`;
          setToast(msg);
          speakHinglishSummary(
            `Naya SKU ${skuName} add ho gaya — ${followupAdd.quantity} ${followupAdd.unit}, rate ₹${followupAdd.price}.`,
          );
          return;
        }
      }

      if (awaitingStockSkuQuery && Date.now() - awaitingStockSkuQuery.at <= 30_000) {
        const cleanReply = utterance.replace(/[?!।]+/g, "").trim();
        const wordCount = cleanReply.split(/\s+/).filter(Boolean).length;
        const looksLikeBareItem =
          wordCount >= 1 &&
          wordCount <= 3 &&
          !/\d/.test(cleanReply) &&
          !/\b(?:confirm|whatsapp|delete|add|rate|price|udhaar|wasooli|khata|bhej|karo)\b/i.test(
            cleanReply,
          );
        if (looksLikeBareItem) {
          setAwaitingStockSkuQuery(null);
          const syntheticQuery: ParsedEntry = {
            intent: "query",
            queryKind: "stock_level",
            language: selectedLangIdRef.current,
            billToKhata: false,
            type: "order",
            ledgerAction: null,
            items: [{ product: cleanReply, quantity: 0, unit: "" }],
            party: "",
            dueDate: "",
            amount: null,
            confidence: 0.9,
            missing: [],
            clarification: "",
          };
          const resQ = buildVoiceQueryAnswer(syntheticQuery);
          if (resQ.missingSku) {
            setPendingMissingSku({ sku: resQ.missingSku, at: Date.now() });
          } else {
            setPendingMissingSku(null);
          }
          setVoiceAnswer({
            question: utterance,
            answer: resQ.answer,
            kind: "stock_level",
            ...(resQ.missingSku ? { missingSku: resQ.missingSku } : {}),
          });
          clearInputAndReset();
          speakHinglishSummary(resQ.answer);
          return;
        }
      }

      const voiceCmd = parseVoiceCommand(utterance, {
        knownSkus: stockRef.current.map((s) => s.sku),
      });
      if (voiceCmd) {
        if (voiceCmd.kind === "undo_last") {
          clearInputAndReset();
          const didUndo = handleUndoLastAction();
          if (!didUndo) {
            setToast("Abhi undo karne ke liye koi action nahi hai.");
          }
          return;
        }

        if (voiceCmd.kind === "cancel_draft") {
          clearInputAndReset();
          if (clarifyingEntry) {
            setClarifyingEntryId(null);
            setToast("Clarify cancel ho gaya.");
            return;
          }
          const topDraft = entriesRef.current.find((e) => e.status === "draft");
          if (topDraft) {
            deleteEntryFn(topDraft.id);
          } else {
            setToast("Abhi cancel karne ke liye koi draft nahi hai.");
          }
          return;
        }

        if (voiceCmd.kind === "navigate_tab") {
          clearInputAndReset();
          navigateTab(voiceCmd.tab);
          return;
        }

        if (voiceCmd.kind === "hold_bill") {
          clearInputAndReset();
          handleHoldCurrentDraft();
          return;
        }

        if (voiceCmd.kind === "set_theme") {
          clearInputAndReset();
          applyTheme(voiceCmd.theme);
          setToast(voiceCmd.theme === "dark" ? "Dark mode chalu ho gaya." : "Light mode chalu ho gaya.");
          return;
        }

        if (voiceCmd.kind === "confirm_latest") {
          const targetDraft =
            clarifyingEntry ?? entriesRef.current.find((e) => e.status === "draft") ?? null;
          clearInputAndReset();
          if (!targetDraft) {
            setToast("Abhi confirm karne ke liye koi pending draft nahi hai.");
            speakHinglishSummary("Abhi confirm karne ke liye koi pending draft nahi hai.");
            return;
          }
          if (targetDraft.confidence < 0.6 || targetDraft.missing.length > 0) {
            clarify(targetDraft);
            return;
          }
          confirmEntry(targetDraft.id);
          return;
        }

        if (voiceCmd.kind === "update_price") {
          const match = findStockMatch(voiceCmd.product);
          clearInputAndReset();
          if (!match) {
            const msg = `${voiceCmd.product} stock list mein nahi hai — 'add sku ${voiceCmd.product} 10 kg rate ${voiceCmd.price}' bolein.`;
            setPendingMissingSku({ sku: voiceCmd.product, at: Date.now() });
            setVoiceAnswer({
              question: utterance,
              answer: msg,
              kind: "stock_level",
              missingSku: voiceCmd.product,
            });
            speakHinglishSummary(msg);
            return;
          }
          setStockUndo({ prevStock: stockRef.current.map((s) => ({ ...s })) });
          setStock((prev) => updateSkuPrice(prev, match.sku, voiceCmd.price));
          setToast(`Rate updated: ${match.sku} ₹${match.unitPrice} -> ₹${voiceCmd.price}/${match.unit}`);
          speakHinglishSummary(`${match.sku} ka rate ₹${voiceCmd.price} per ${match.unit} kar diya.`);
          return;
        }

        if (voiceCmd.kind === "add_sku") {
          clearInputAndReset();
          if (voiceCmd.quantity !== null && voiceCmd.price !== null) {
            setStockUndo({ prevStock: stockRef.current.map((s) => ({ ...s })) });
            setStock((prev) =>
              addCustomSku(prev, {
                label: voiceCmd.name,
                quantity: voiceCmd.quantity!,
                unit: voiceCmd.unit,
                unitPrice: voiceCmd.price!,
              }),
            );
            setPendingMissingSku(null);
            setToast(
              `SKU added: ${voiceCmd.name} (${voiceCmd.quantity} ${voiceCmd.unit} @ ₹${voiceCmd.price})`,
            );
            speakHinglishSummary(
              `Naya SKU ${voiceCmd.name} add ho gaya — ${voiceCmd.quantity} ${voiceCmd.unit}, rate ₹${voiceCmd.price}.`,
            );
          } else {
            navigateTab("stock");
            setShowAddSku(true);
            setNewSkuName(voiceCmd.name);
            setNewSkuQty(voiceCmd.quantity !== null ? String(voiceCmd.quantity) : "");
            setNewSkuPrice(voiceCmd.price !== null ? String(voiceCmd.price) : "");
            setNewSkuUnit(voiceCmd.unit);
            setNewSkuError("");
            setPendingMissingSku({ sku: voiceCmd.name, at: Date.now() });
            const askTxt = `${voiceCmd.name} add karne ke liye kitna quantity aur rate rakhna hai? Boliye ya neeche bhariye.`;
            setToast(askTxt);
            speakHinglishSummary(askTxt);
          }
          return;
        }

        if (voiceCmd.kind === "delete_sku") {
          const { nextStock, removed } = removeSkuItem(stockRef.current, voiceCmd.product);
          clearInputAndReset();
          if (removed) {
            setStockUndo({ prevStock: stockRef.current.map((s) => ({ ...s })) });
            setStock(nextStock);
            setToast(`SKU removed: ${removed.sku}`);
            speakHinglishSummary(`${removed.sku} stock list se hata diya.`);
          } else {
            setToast(`${voiceCmd.product} stock list mein nahi mila.`);
            speakHinglishSummary(`${voiceCmd.product} stock list mein nahi mila.`);
          }
          return;
        }

        if (voiceCmd.kind === "whatsapp_bill") {
          clearInputAndReset();
          const allKnownNames = Array.from(
            new Set([
              ...partyBalances.map((p) => p.party),
              ...entriesRef.current.map((e) => e.party.trim()).filter(Boolean),
            ]),
          );
          const resolvedParty = voiceCmd.party
            ? findCanonicalPartyName(voiceCmd.party, allKnownNames) || voiceCmd.party
            : "";
          const targetEntry = resolvedParty
            ? entriesRef.current.find(
                (e) =>
                  e.status === "confirmed" &&
                  e.party.trim().toLowerCase() === resolvedParty.toLowerCase(),
              ) ??
              entriesRef.current.find(
                (e) => e.party.trim().toLowerCase() === resolvedParty.toLowerCase(),
              )
            : entriesRef.current.find((e) => e.status === "confirmed") ?? entriesRef.current[0];

          if (!targetEntry) {
            const msg = `${resolvedParty || "Customer"} ka abhi koi bill ya khata entry nahi mili.`;
            setToast(msg);
            speakHinglishSummary(msg);
            return;
          }
          const finalParty = targetEntry.party.trim() || resolvedParty || "Customer";
          const billTotal =
            targetEntry.type === "order" && targetEntry.items.length > 0
              ? computeOrderBill(targetEntry.items, stockRef.current).total || targetEntry.amount
              : targetEntry.amount;
          const savedPhone =
            voiceCmd.phone || partyPhones[finalParty.toLowerCase()] || "";
          if (voiceCmd.phone) persistPartyPhone(finalParty, voiceCmd.phone);
          setPendingWhatsAppConfirm({
            party: finalParty,
            amount: billTotal,
            entry: targetEntry,
            billTotal: billTotal ?? null,
            phone: savedPhone,
          });
          const confirmSpeech = savedPhone
            ? `${finalParty} ka ${billTotal ? `₹${billTotal} bill` : "parchi"} number ${savedPhone} par WhatsApp karne ke liye confirm bolein ya button dabayein.`
            : `${finalParty} ka ${billTotal ? `₹${billTotal} bill` : "parchi"} WhatsApp par bhejna hai. Contact number bataiye ya confirm bolein.`;
          setToast(`${finalParty} WhatsApp bill confirm kijiye.`);
          speakHinglishSummary(confirmSpeech);
          return;
        }
      }
    }

    const runAskAiTurn = async (questionText: string) => {
      const ctxPayload = {
        ...askAiContext,
        learned: selectPromptLearningHints(learningMemoryRef.current, questionText),
      };
      let resQ: AskAiResult | null = null;
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        try {
          const askRes = await fetch("/api/ask", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question: questionText, context: ctxPayload }),
          });
          if (askRes.ok) {
            const parsedAsk = (await askRes.json().catch(() => null)) as AskAiResult | null;
            if (parsedAsk && typeof parsedAsk.answer === "string") {
              resQ = parsedAsk;
            }
          }
        } catch {
          // fallback cleanly to Local Ask AI below
        }
      }
      if (!resQ) {
        resQ = answerLocalAskAi(questionText, ctxPayload);
      }
      if (resQ.needsClarification) {
        pendingUnclearAskRef.current = questionText;
      } else if (pendingUnclearAskRef.current) {
        const unclearQ = pendingUnclearAskRef.current;
        pendingUnclearAskRef.current = null;
        setLearningMemory((prev) =>
          learnAskAiResolution(prev, {
            unclearQuestion: unclearQ,
            resolvedQuestion: questionText,
            kind: resQ!.kind,
            targetParty: resQ!.referencedParties?.[0],
            targetSku: resQ!.referencedSkus?.[0],
          }).nextMemory,
        );
      }
      if (resQ.action) {
        handleAskAiAction(resQ.action);
      }
      if (resQ.missingSku) {
        setPendingMissingSku({ sku: resQ.missingSku, at: Date.now() });
      } else {
        setPendingMissingSku(null);
      }
      if (resQ.needsSkuPrompt) {
        setAwaitingStockSkuQuery({ at: Date.now() });
      } else {
        setAwaitingStockSkuQuery(null);
      }
      setVoiceAnswer({
        question: questionText,
        answer: resQ.answer,
        kind: resQ.kind,
        ...(resQ.missingSku ? { missingSku: resQ.missingSku } : {}),
        ...(resQ.needsClarification ? { needsClarification: true } : {}),
        ...(resQ.needsSkuPrompt ? { needsSkuPrompt: true } : {}),
        ...(resQ.learnedMatch ? { learnedMatch: true } : {}),
      });
      clearInputAndReset();
      speakHinglishSummary(resQ.answer, { rearmIfHandsFree: true });
    };

    if (isAskVoiceTurn && !activeClarify) {
      await runAskAiTurn(utterance);
      return;
    }

    const stockOp = !activeClarify ? parseStockOperation(utterance) : null;
    const isRestock = stockOp !== null;
    const parseInput = stockOp ? stockOp.cleanUtterance || utterance : utterance;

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

    const knownPartyNames = (() => {
      const seen = new Set<string>();
      for (const p of partyBalances) seen.add(p.party);
      for (const en of entries) {
        const nm = en.party.trim();
        if (nm) seen.add(nm);
      }
      return Array.from(seen);
    })();
    const knownPartiesPayload = knownPartyNames.slice(0, 25).map((nm) => ({
      party: nm,
      netBalance: partyBalances.find((p) => p.party.toLowerCase() === nm.toLowerCase())?.netBalance ?? 0,
    }));
    const knownSkusPayload = stock.map((s) => s.sku).slice(0, 30);
    const learnedHints = selectPromptLearningHints(learningMemoryRef.current, parseInput);

    const runClientLocalParse = (existing: Entry | null) => {
      const t0 = performance.now();
      const ctx = {
        knownParties: knownPartyNames,
        knownSkus: knownSkusPayload,
        languageHint: selectedLangIdRef.current,
        learned: learnedHints,
      };
      const entriesOut = existing
        ? [mergeLocalClarification(parseInput, buildExistingPayload(existing), ctx)]
        : parseLocalUtterance(parseInput, ctx);
      const durationMs = Math.max(1, Math.round(performance.now() - t0));
      return {
        headerMs: durationMs,
        body: {
          entries: entriesOut,
          mode: "local" as const,
          durationMs,
          degraded: true,
        },
      };
    };

    try {
      const requestParse = async (existing: Entry | null) => {
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          return runClientLocalParse(existing);
        }

        let res: Response;
        try {
          res = await fetch("/api/parse", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify(
              existing
                ? {
                    utterance: parseInput,
                    existingEntry: buildExistingPayload(existing),
                    languageHint: selectedLangIdRef.current,
                    knownParties: knownPartiesPayload,
                    knownSkus: knownSkusPayload,
                    learned: learnedHints,
                  }
                : {
                    utterance: parseInput,
                    languageHint: selectedLangIdRef.current,
                    knownParties: knownPartiesPayload,
                    knownSkus: knownSkusPayload,
                    learned: learnedHints,
                  },
            ),
          });
        } catch (netErr) {
          // ONLY fall back in-browser on genuine network errors (TypeError), NOT HTTP 4xx/5xx.
          if (netErr instanceof TypeError || (typeof navigator !== "undefined" && !navigator.onLine)) {
            return runClientLocalParse(existing);
          }
          throw netErr;
        }

        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.detail || body.error || `Server ne ${res.status} bheja`);
        }
        const headerMs = Number(res.headers.get("x-parse-ms"));
        const body: {
          entries: ParsedEntry[];
          mode?: "local" | "model" | "demo";
          durationMs?: number;
          degraded?: boolean;
        } = await res.json();
        return { headerMs, body };
      };

      let { headerMs, body: parsed } = await requestParse(activeTarget);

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

      const mode: "local" | "model" = parsed.mode === "model" ? "model" : "local";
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
        const useRichAskAi =
          queryEntry.queryKind === "general" ||
          /\b(?:rate|price|bhav|top\s*debtor|sabse\s*(?:zyada|kam)|low\s*stock|help|madad|kya\s+kar|kaun)\b/i.test(
            utterance,
          );
        if (useRichAskAi) {
          await runAskAiTurn(utterance);
          return;
        }
        const queryResult = buildVoiceQueryAnswer(queryEntry);
        if (pendingUnclearAskRef.current) {
          const unclearQ = pendingUnclearAskRef.current;
          pendingUnclearAskRef.current = null;
          setLearningMemory((prev) =>
            learnAskAiResolution(prev, {
              unclearQuestion: unclearQ,
              resolvedQuestion: utterance,
              kind: queryEntry.queryKind ?? "general",
              targetParty: queryEntry.party || undefined,
              targetSku: queryEntry.items[0]?.product || undefined,
            }).nextMemory,
          );
        }
        if (queryResult.missingSku) {
          setPendingMissingSku({ sku: queryResult.missingSku, at: Date.now() });
        } else {
          setPendingMissingSku(null);
        }
        if (queryResult.needsSkuPrompt) {
          setAwaitingStockSkuQuery({ at: Date.now() });
        } else {
          setAwaitingStockSkuQuery(null);
        }
        setVoiceAnswer({
          question: utterance,
          answer: queryResult.answer,
          kind: queryEntry.queryKind ?? "general",
          ...(queryResult.missingSku ? { missingSku: queryResult.missingSku } : {}),
          ...(queryResult.needsSkuPrompt ? { needsSkuPrompt: true } : {}),
        });
        transcriptBoxRef.current?.clear();
        if (textRef.current) {
          textRef.current.value = "";
        }
        setStatus("idle");
        speakHinglishSummary(queryResult.answer, { rearmIfHandsFree: true });
        return;
      }

      if (isRestock && stockOp) {
        const restockItems = parsed.entries.flatMap((e) => e.items);
        const { nextStock, updated } = applyRestock(stock, restockItems, stockOp.mode);
        transcriptBoxRef.current?.clear();
        if (textRef.current) {
          textRef.current.value = "";
        }
        setStatus("idle");
        if (updated.length > 0) {
          setStockUndo({ prevStock: stock.map((s) => ({ ...s })) });
          setWasooliUndo(null);
          setStock(nextStock);
          const summary = updated
            .map((u) =>
              u.mode === "set"
                ? `${u.sku} (${u.prevQuantity} -> ${u.quantity} ${u.unit})`
                : `${u.sku} (+${u.added} -> ${u.quantity} ${u.unit})`,
            )
            .join(", ");
          const spokenStock = updated
            .map((u) =>
              u.mode === "set"
                ? `${u.sku} stock ${u.quantity} ${u.unit} kar diya`
                : `${u.sku} mein ${u.added} ${u.unit} add hua, total ${u.quantity} ${u.unit}`,
            )
            .join(", ");
          setToast(`Stock updated: ${summary}`);
          speakHinglishSummary(spokenStock, { rearmIfHandsFree: true });
        } else {
          setStockUndo(null);
          const errStockTxt =
            "Stock update ke liye item aur matra bataiye (jaise '10 kg chawal stock mein add karo' ya 'chawal ka stock 200 kg kar do').";
          setToast(errStockTxt);
          speakHinglishSummary(errStockTxt);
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
        }
        setStatus("idle");
        const stillUnsure = patched.confidence < 0.6 || (patched.missing?.length ?? 0) > 0;
        let learnedNote = "";
        if (!stillUnsure && activeClarify) {
          const learnedRes = learnFromEntryCorrection(learningMemoryRef.current, {
            sourceUtterance: activeClarify.source,
            originalParty: activeClarify.party,
            originalItems: activeClarify.items,
            correctedType: patched.type,
            correctedLedgerAction:
              patched.ledgerAction ??
              (activeClarify.billToKhata || patched.billToKhata
                ? "credit_given"
                : patched.type === "ledger"
                  ? "credit_given"
                  : null),
            correctedBillToKhata: activeClarify.billToKhata || patched.billToKhata,
            correctedParty: patched.party,
            correctedItems: patched.items,
            correctedAmount: mergedBillAmount,
            scenario: "clarify_merge",
          });
          setLearningMemory(learnedRes.nextMemory);
          learnedNote = learnedRes.learnedSummary;
        }
        setToast(
          isContinuation
            ? "Order update ho gaya — item add ho gaya."
            : stillUnsure
              ? "Entry update hui — ek aur sawaal baaki hai."
              : learnedNote || "Entry clear ho gayi, confirm kijiye.",
        );
        if (stillUnsure || handsFreeRef.current || isVoiceTurn) {
          speakHinglishSummary(summarizeEntryForSpeech(patched, { stockSnapshot: stock }), {
            rearmIfHandsFree: true,
          });
        }
        return;
      }

      const drafts = parsed.entries.map((rawParsed) => {
        const canonicalParty = rawParsed.party.trim()
          ? findCanonicalPartyName(rawParsed.party, knownPartyNames)
          : rawParsed.party;
        let resolvedEntry: ParsedEntry = { ...rawParsed, party: canonicalParty };

        if (
          resolvedEntry.type === "ledger" &&
          typeof resolvedEntry.balanceTarget === "number" &&
          (resolvedEntry.balanceFrom === undefined || resolvedEntry.balanceFrom === null) &&
          canonicalParty
        ) {
          const existingBal =
            partyBalances.find((p) => p.partyKey === canonicalParty.toLowerCase())?.netBalance ?? 0;
          if (existingBal > 0) {
            const delta = resolvedEntry.balanceTarget - existingBal;
            if (delta < 0) {
              resolvedEntry = {
                ...resolvedEntry,
                ledgerAction: "payment_received",
                amount: Math.abs(delta),
                balanceFrom: existingBal,
              };
            } else if (delta > 0) {
              resolvedEntry = {
                ...resolvedEntry,
                ledgerAction: "credit_given",
                amount: delta,
                balanceFrom: existingBal,
              };
            }
          }
        }

        const draft = toDraft(resolvedEntry, utterance, mode);
        const withTiming: Entry = {
          ...draft,
          ...(typeof parseMs === "number" ? { parseMs } : {}),
          ...(degraded ? { degraded: true } : {}),
        };
        if (resolvedEntry.billToKhata && withTiming.amount === null && withTiming.items.length > 0) {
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
      setStockUndo(null);
      setWasooliUndo(null);
      setEntries((prev) => [...drafts, ...prev]);
      setLastDraftMeta(drafts.length > 0 ? { id: drafts[0].id, at: Date.now() } : null);
      transcriptBoxRef.current?.clear();
      if (textRef.current) {
        textRef.current.value = "";
      }
      setStatus("idle");
      const unsure = drafts.some((d) => d.confidence < 0.6 || d.missing.length > 0);
      setToast(unsure ? "Entry bani hai — ek sawaal poochhna hai." : "Entry ban gayi, confirm kijiye.");
      if ((unsure || handsFreeRef.current || isVoiceTurn) && parsed.entries.length > 0) {
        speakHinglishSummary(summarizeEntryForSpeech(parsed.entries[0]), {
          rearmIfHandsFree: true,
        });
      }
    } catch (err) {
      const errTxt = err instanceof Error ? err.message : "Kuch galat ho gaya";
      setErrorMsg(errTxt);
      setStatus("error");
      speakHinglishSummary("Maaf kijiye, main abhi process nahi kar paaya — kripya phir se boliye.");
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
    if (patch.edited) {
      const learnedRes = learnFromEntryCorrection(learningMemoryRef.current, {
        sourceUtterance: target.source,
        originalParty: target.party,
        originalItems: target.items,
        correctedType: nextEntry.type,
        correctedLedgerAction: nextEntry.ledgerAction,
        correctedBillToKhata: nextEntry.billToKhata,
        correctedParty: nextEntry.party,
        correctedItems: nextEntry.items,
        correctedAmount: nextEntry.amount,
        scenario: "manual_edit",
      });
      setLearningMemory(learnedRes.nextMemory);
      if (learnedRes.learnedSummary) {
        setToast(learnedRes.learnedSummary);
      }
    }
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

  const handleToggleBillToKhata = useCallback((entry: Entry) => {
    if (entry.status === "confirmed" || entry.type !== "order") return;
    const isCurrentlyCredit = entry.billToKhata === true || entry.ledgerAction === "credit_given";
    if (isCurrentlyCredit) {
      updateEntryRef.current(entry.id, {
        ledgerAction: null,
        billToKhata: false,
        amount: entry.amountOrigin === "catalog" ? null : entry.amount,
        amountOrigin: entry.amountOrigin === "catalog" ? undefined : entry.amountOrigin,
      });
      setToast(`${entry.party || "Order"} Cash bill mein badal gaya.`);
    } else {
      const billTotal = computeOrderBill(entry.items, stockRef.current).total;
      if (billTotal > 0) {
        addBillToKhata(entry.id, billTotal);
      } else {
        updateEntryRef.current(entry.id, {
          ledgerAction: "credit_given",
          billToKhata: true,
        });
        setToast(`${entry.party || "Order"} Udhaar / Khata mein mark ho gaya.`);
      }
    }
  }, [addBillToKhata]);

  const handleSetEntryItemRate = useCallback((entry: Entry, idx: number, unitPrice: number) => {
    const targetItem = entry.items[idx];
    if (!targetItem || !Number.isFinite(unitPrice) || unitPrice <= 0) return;
    const cleanPrice = Math.round(unitPrice);
    const currentStock = stockRef.current;
    const matched = findCatalogStockItem(targetItem.product, currentStock);
    setStockUndo({ prevStock: currentStock.map((s) => ({ ...s })) });
    setWasooliUndo(null);
    const nextStock = matched
      ? updateSkuPrice(currentStock, matched.sku, cleanPrice)
      : addCustomSku(currentStock, {
          label: targetItem.product,
          quantity: 0,
          unit: targetItem.unit || "unit",
          unitPrice: cleanPrice,
        });
    stockRef.current = nextStock;
    setStock(nextStock);

    const nextItems = entry.items.map((it, i) =>
      i === idx ? { ...it, unitPrice: cleanPrice } : it,
    );
    const nextBill = computeOrderBill(nextItems, nextStock).total;
    const syncCredit =
      (entry.billToKhata || entry.ledgerAction === "credit_given") &&
      entry.amountOrigin === "catalog" &&
      nextBill > 0;
    updateEntryRef.current(entry.id, {
      items: nextItems,
      ...(syncCredit ? { amount: nextBill } : {}),
    });
    setToast(`Rate updated: ${targetItem.product} ₹${cleanPrice}/${targetItem.unit || "unit"}`);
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
      const msg = "Party / dukaan ka naam zaroori hai — Edit ya Clarify kijiye.";
      setToast(msg);
      speakHinglishSummary("Kis customer ya dukaan ke naam par likhna hai? Naam bataiye.", {
        rearmIfHandsFree: true,
      });
      return;
    }
    if (entry.items.some((it) => !Number.isFinite(it.quantity) || it.quantity <= 0)) {
      const msg = "Har item ki matra 0 se zyada honi chahiye — Edit karke sahi matra daaliye.";
      setToast(msg);
      speakHinglishSummary("Kitni matra deni hai? Sahi matra bataiye.", {
        rearmIfHandsFree: true,
      });
      return;
    }
    if (entry.confidence < 0.6 || entry.missing.length > 0) {
      setToast("Entry adhuri hai — pehle Edit ya Clarify kijiye.");
      speakHinglishSummary(entry.clarification || "Ye entry adhuri hai — kripya poori jaankari bataiye.", {
        rearmIfHandsFree: true,
      });
      return;
    }
    if (entry.items.length === 0 && (entry.amount === null || entry.amount <= 0)) {
      setToast("Koi item ya raqam daaliye pehle.");
      speakHinglishSummary("Koi saaman ya raqam bataiye pehle.", {
        rearmIfHandsFree: true,
      });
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
    if (heldBillsRef.current.some((b) => b.entryId === id || b.id === activeHeldBillId)) {
      const cleanedHeld = heldBillsRef.current.filter(
        (b) => b.entryId !== id && b.id !== activeHeldBillId,
      );
      heldBillsRef.current = cleanedHeld;
      setHeldBills(cleanedHeld);
      setActiveHeldBillId(null);
    }
    if (clarifyingEntryId === id) setClarifyingEntryId(null);
    if (lastDraftMeta?.id === id) setLastDraftMeta(null);
    setLearningMemory((prev) =>
      learnFromConfirmedEntry(prev, {
        source: entry.source,
        type: entry.type,
        ledgerAction: entry.ledgerAction,
        billToKhata: entry.billToKhata,
        party: entry.party,
        items: frozenItems,
        amount: entry.amount,
        edited: entry.edited,
      }),
    );
    setToast(`Entry save ho gayi.${lowAlert}`);
    speakHinglishSummary(
      summarizeEntryForSpeech(
        { ...entry, items: frozenItems },
        { confirmed: true, stockSnapshot: currentStock },
      ),
      { rearmIfHandsFree: true },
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
    speakHinglishSummary(promptMsg, { rearmIfHandsFree: true });
  }

  function handleRecordWasooli(party: string, partyKey: string, amount: number) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const current = computePartyBalances(entriesRef.current).find((p) => p.partyKey === partyKey);
    if (!current || current.netBalance <= 0) return;
    const capped = Math.min(Math.round(amount), current.netBalance);
    if (capped <= 0) return;
    const wasooli = buildWasooliEntry(current.party || party, capped);
    const nextEntries = [wasooli, ...entriesRef.current];
    entriesRef.current = nextEntries;
    setEntries(nextEntries);
    setStockUndo(null);
    setWasooliUndo({ entryId: wasooli.id, party: current.party || party });
    setToast(`${current.party || party} ka ₹${capped} wasooli record ho gaya.`);
  }

  function handleAskAiAction(action: AskAiAction) {
    if (action.type === "undo_last") {
      handleUndoLastAction();
      return;
    }
    if (action.type === "confirm_draft") {
      const target =
        (action.entryId ? entriesRef.current.find((e) => e.id === action.entryId) : null) ??
        entriesRef.current.find((e) => e.status === "draft") ??
        null;
      if (!target) {
        setToast("Abhi confirm karne ke liye koi pending draft nahi hai.");
        return;
      }
      if (target.confidence < 0.6 || target.missing.length > 0) {
        clarify(target);
        return;
      }
      confirmEntry(target.id);
      return;
    }
    if (action.type === "switch_tab") {
      navigateTab(action.tab);
      return;
    }
    if (action.type === "toggle_theme") {
      const next = action.theme ?? (theme === "dark" ? "light" : "dark");
      applyTheme(next);
      return;
    }
    if (action.type === "hold_bill") {
      handleHoldCurrentDraft();
      return;
    }
    if (action.type === "open_bill") {
      const target =
        (action.entryId ? entriesRef.current.find((e) => e.id === action.entryId) : null) ??
        (action.party
          ? entriesRef.current.find(
              (e) =>
                e.type === "order" &&
                e.items.length > 0 &&
                e.party.trim().toLowerCase() === action.party!.trim().toLowerCase(),
            )
          : null) ??
        entriesRef.current.find((e) => e.type === "order" && e.items.length > 0) ??
        null;
      if (target) {
        setBillEntryId(target.id);
      } else {
        setToast("Bill kholne ke liye koi itemized order nahi mila.");
      }
      return;
    }
    if (action.type === "open_stock_add") {
      navigateTab("stock");
      setShowAddSku(true);
      setNewSkuName(action.skuName ?? "");
      setNewSkuQty("");
      setNewSkuPrice("");
      setNewSkuUnit("kg");
      setNewSkuError("");
      return;
    }
    if (action.type === "search_party") {
      setSelectedPartyKey(action.party.trim().toLowerCase());
      setSubFilter("all");
      navigateTab("all");
    }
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
  const handleQuickClarify = useCallback(
    (target: Entry, reply: string) => void parseAndAddRef.current(reply, { targetClarifyEntry: target }),
    [],
  );
  const handleTranscriptSubmit = useCallback(
    (text: string) => void parseAndAddRef.current(text),
    [],
  );
  const handleOfflineAudioQueued = useCallback((_note: QueuedVoiceNote) => {
    void getQueuedVoiceNoteCount().then((c) => setQueuedVoiceCount(c));
    setToast("Offline voice note save ho gaya — online hone par sync hoga.");
  }, []);

  function handleCounterTabKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    current: CounterScreen,
  ) {
    const index = COUNTER_TABS.indexOf(current);
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % COUNTER_TABS.length;
    if (event.key === "ArrowLeft") nextIndex = (index + COUNTER_TABS.length - 1) % COUNTER_TABS.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = COUNTER_TABS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = COUNTER_TABS[nextIndex];
    navigateTab(next);
    counterTabRefs.current[next]?.focus();
  }

  async function handleLogoUpload(file: File | null) {
    if (!file || !file.type.startsWith("image/")) {
      setToast("Kripya valid image file chuniye.");
      return;
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Read failed"));
        reader.readAsDataURL(file);
      });
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Invalid image"));
        img.src = dataUrl;
      });
      const size = 96;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      const scale = Math.max(size / img.width, size / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, (size - dw) / 2, (size - dh) / 2, dw, dh);
      setShopLogo(canvas.toDataURL("image/png"));
      setToast("Shop logo save ho gaya.");
    } catch {
      setToast("Shop logo load nahi ho paya.");
    }
  }

  function triggerSingleMicControl() {
    const btn = document.querySelector<HTMLButtonElement>(
      '[aria-label="Start recording"], [aria-label="Stop recording"]',
    );
    if (btn && !btn.disabled) {
      btn.click();
    } else {
      setAutoStartMicKey((k) => k + 1);
    }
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

  const effectiveHeaderLogo = !headerLogoFallback && shopLogo ? shopLogo : "/vyaparvani-logo.png";

  const tabHeading =
    filter === "all"
      ? "Orders & Voice Counter"
      : filter === "khata"
        ? "Udhaar & Wasooli Ledger"
        : filter === "stock"
          ? "Dukaan Ka Stock"
          : "Dukaan Setup";

  const dockedMicLabel = listening
    ? "Sun Raha Hoon..."
    : filter === "khata"
      ? "Bolke Udhaar Likho"
      : filter === "stock"
        ? "Bolke Stock Badhao"
        : filter === "setup"
          ? "Bolke Setup Badlo"
          : "Bolke Likho";

  const syncStatusText =
    syncStatus === "syncing"
      ? "Saving to cloud…"
      : syncStatus === "synced"
        ? "Saved to cloud"
        : syncStatus === "pending"
          ? syncDetail.toLowerCase().includes("cloud storage is not configured")
            ? "Saved on this device; cloud sync not set up."
            : "Saved on this device; cloud sync pending."
          : syncStatus === "offline"
            ? "Cloud sync failed; saved on this device."
            : "Saved on this device";

  const showRetrySyncButton =
    syncStatus === "offline" ||
    (syncStatus === "pending" &&
      !syncDetail.toLowerCase().includes("cloud storage is not configured"));

  const askAiContext = useMemo(
    () => ({
      entries,
      stock,
      partyBalances,
      mtdSummary,
      dailySummary,
      heldBills,
      languageHint: selectedLangId,
      todayIst: dailySummary.todayIso,
      learned: selectPromptLearningHints(learningMemory, ""),
    }),
    [entries, stock, partyBalances, mtdSummary, dailySummary, heldBills, selectedLangId, learningMemory],
  );

  return (
    <main className="min-h-screen bg-gradient-to-br from-light-surface via-light-surface-variant/35 to-light-surface-container-low dark:from-dark-surface dark:via-dark-surface-container-low dark:to-dark-surface-container pb-44 text-light-on-surface dark:text-dark-on-surface lg:pb-0 print:min-h-0 print:bg-white print:pb-0">
      <div className={billEntry ? "print:hidden lg:flex lg:min-h-screen" : "lg:flex lg:min-h-screen"}>
        {/* Unified Responsive Navigation Shell: Fixed Frosted Bottom Dock (< lg) / Persistent w-72 Left Sidebar (>= lg) */}
        <aside
          className="fixed inset-x-0 bottom-0 z-30 flex flex-col gap-2 border-t-2 border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-lowest/90 px-3 py-2 shadow-lg backdrop-blur-lg lg:sticky lg:top-0 lg:bottom-auto lg:inset-x-auto lg:h-screen lg:w-72 lg:shrink-0 lg:justify-between lg:border-t-0 lg:border-r-2 lg:p-6 lg:shadow-none print:hidden"
        >
          <div className="flex flex-col gap-2 lg:gap-6">
            {/* Desktop Sidebar Store Branding */}
            <div className="hidden items-center gap-3 lg:flex">
              <img
                src={effectiveHeaderLogo}
                alt={`${shopName || "Apni Dukaan"} logo`}
                onError={() => setHeaderLogoFallback(true)}
                className="h-12 w-12 shrink-0 rounded-full border-2 border-light-primary dark:border-dark-primary bg-white object-cover"
              />
              <div className="min-w-0">
                <p className="truncate font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  {shopName || "Apni Dukaan"}
                </p>
                <p className="truncate font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  VyaparVani · {cloudAiEnabled ? "Voice Ready" : "Local Ready"}
                </p>
              </div>
            </div>

            {/* Mobile Bottom Dock Row 1: Giant Mic CTA + Ask AI Pill */}
            <div className="flex items-center gap-2 lg:hidden">
              <button
                type="button"
                onClick={triggerSingleMicControl}
                aria-label={listening ? "Stop voice entry" : "Bolke Likho"}
                className={[
                  "inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-bold shadow-sm transition-transform active:scale-95",
                  listening
                    ? "bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary"
                    : "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary",
                ].join(" ")}
              >
                <MicIcon size={18} />
                <span className="truncate">{dockedMicLabel}</span>
              </button>
              <button
                type="button"
                aria-label="Ask AI"
                aria-expanded={askAiOpen}
                onClick={() => setAskAiOpen((v) => !v)}
                className="inline-flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-full border-2 border-light-secondary dark:border-dark-secondary bg-light-secondary-container dark:bg-dark-secondary-container px-4 py-2 text-sm font-extrabold text-light-on-secondary-container dark:text-dark-on-secondary-container shadow-sm active:scale-95"
              >
                <AskAiIcon size={17} />
                <span>Ask AI</span>
              </button>
            </div>

            {/* Single 4-Tab Nav (ONLY 4 role="tab" elements in DOM) */}
            <nav
              role="tablist"
              aria-label="Filter entries"
              className="grid grid-cols-4 gap-1 lg:flex lg:flex-col lg:gap-2"
            >
              {(
                [
                  { id: "all", label: "Hisaab", Icon: ReceiptIcon },
                  { id: "khata", label: "Khaata", Icon: BookIcon },
                  { id: "stock", label: "Stock", Icon: PackageIcon },
                  { id: "setup", label: "Setup", Icon: SlidersIcon },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = filter === id;
                return (
                  <button
                    key={id}
                    type="button"
                    ref={(element) => {
                      counterTabRefs.current[id] = element;
                    }}
                    id={`counter-tab-${id}`}
                    data-counter-tab={id}
                    role="tab"
                    aria-controls="counter-tabpanel"
                    aria-selected={active}
                    tabIndex={active ? 0 : -1}
                    onKeyDown={(event) => handleCounterTabKeyDown(event, id)}
                    onClick={() => navigateTab(id)}
                    className={[
                      "flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl border px-2 py-1.5 text-base font-bold transition-colors lg:flex-row lg:justify-start lg:gap-3 lg:px-4",
                      active
                        ? "border-light-primary dark:border-dark-primary bg-light-surface-variant dark:bg-dark-secondary-container text-light-primary dark:text-dark-on-secondary-container shadow-sm"
                        : "border-transparent text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high",
                    ].join(" ")}
                  >
                    <Icon size={18} />
                    <span className="text-[12px] font-bold leading-none lg:text-[15px]">{label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Desktop Sidebar Bottom Docked Mic CTA */}
          <div className="hidden flex-col gap-2 lg:flex">
            <button
              type="button"
              onClick={triggerSingleMicControl}
              aria-label={listening ? "Stop voice entry" : "Bolke Likho"}
              className={[
                "inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-base font-bold shadow-sm transition-transform active:scale-95",
                listening
                  ? "bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary"
                  : "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary",
              ].join(" ")}
            >
              <MicIcon size={20} />
              <span>{dockedMicLabel}</span>
            </button>
          </div>
        </aside>

        {/* Right Main Content Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* 1. Sticky Frosted Glass Header */}
          <header className="sticky top-0 z-20 border-b-2 border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-lowest/85 px-3 py-2.5 shadow-sm backdrop-blur-lg sm:px-6 lg:px-8 print:hidden">
            <div className="mx-auto flex max-w-5xl items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <img
                  src={effectiveHeaderLogo}
                  alt={`${shopName || "Apni Dukaan"} logo`}
                  onError={() => setHeaderLogoFallback(true)}
                  className="h-11 w-11 shrink-0 rounded-full border-2 border-light-primary dark:border-dark-primary bg-white object-cover lg:hidden"
                />
                <div className="min-w-0 flex-1 overflow-hidden">
                  <h1 className="truncate font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface lg:hidden">
                    {shopName || "Apni Dukaan"}
                  </h1>
                  <h2 className="hidden truncate font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface lg:block">
                    {tabHeading}
                  </h2>
                  <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span className="flex min-w-0 max-w-full items-center gap-1.5 font-semibold">
                      <span
                        className={[
                          "h-2 w-2 shrink-0 rounded-full",
                          syncStatus === "synced"
                            ? "bg-light-primary dark:bg-dark-secondary"
                            : syncStatus === "offline"
                              ? "bg-light-error dark:bg-dark-error"
                              : "bg-light-secondary dark:bg-dark-tertiary",
                        ].join(" ")}
                      />
                      <span
                        role="status"
                        aria-live="polite"
                        aria-label="Store synchronization status"
                        title={syncDetail || undefined}
                        className="block min-w-0 truncate font-semibold"
                      >
                        {syncStatusText}
                      </span>
                    </span>
                    <span className="hidden rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container px-2 py-0.5 text-[11px] font-bold text-light-primary dark:text-dark-primary sm:inline-block">
                      {storeBackend === "upstash"
                        ? "Cloud · Upstash"
                        : storeBackend === "turso"
                          ? "Cloud · Turso"
                          : storeBackend === "local-sqlite"
                            ? "Local · SQLite"
                            : "Local"}
                    </span>
                    {showRetrySyncButton && (
                      <button
                        type="button"
                        onClick={() => setSyncRetry((value) => value + 1)}
                        className="min-h-[44px] rounded-full border border-light-secondary dark:border-dark-tertiary bg-light-secondary-container dark:bg-dark-surface-container-high px-3 py-1 text-sm font-bold text-light-on-secondary-container dark:text-dark-tertiary"
                      >
                        Retry sync
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  aria-label="Toggle dark mode"
                  aria-pressed={theme === "dark"}
                  onClick={() => applyTheme(theme === "dark" ? "light" : "dark")}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high text-sm font-bold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
                >
                  {theme === "dark" ? <SunIcon size={18} /> : <MoonIcon size={18} />}
                </button>

                <div ref={langPopoverRef} className="relative">
                  <button
                    type="button"
                    aria-label="Select counter language"
                    aria-expanded={showLangMenu}
                    onClick={() => setShowLangMenu((v) => !v)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-2.5 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface sm:px-3"
                  >
                    <GlobeIcon size={15} />
                    <span className="max-w-[54px] truncate sm:max-w-none">{selectedLang.label}</span>
                    <ChevronDownIcon size={14} className="text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                  </button>
                  {showLangMenu && (
                    <div
                      role="radiogroup"
                      aria-label="Counter language"
                      className="absolute right-0 top-full z-40 mt-2 w-56 max-w-[calc(100vw-1.5rem)] space-y-1 rounded-xl border-2 border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-1.5 shadow-xl"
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
                              "flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors",
                              active
                                ? "bg-light-surface-variant dark:bg-dark-secondary-container font-extrabold text-light-primary dark:text-dark-on-secondary-container"
                                : "font-medium text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high",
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

                <button
                  type="button"
                  onClick={() => setGuideOpen(true)}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-2.5 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface sm:px-3"
                >
                  <HelpCircleIcon size={16} />
                  <span>Guide</span>
                </button>

                <button
                  type="button"
                  aria-label="Ask AI"
                  aria-expanded={askAiOpen}
                  onClick={() => setAskAiOpen((v) => !v)}
                  className="hidden min-h-[44px] items-center gap-1.5 rounded-full border border-light-secondary dark:border-dark-secondary bg-light-secondary-container dark:bg-dark-secondary-container px-4 py-2 text-sm font-extrabold text-light-on-secondary-container dark:text-dark-on-secondary-container shadow-sm hover:opacity-95 lg:inline-flex"
                >
                  <AskAiIcon size={16} />
                  <span>Ask AI</span>
                </button>
              </div>
            </div>
          </header>

          {/* 2. ABOVE MIC: Aaj + Till Date Summary Strip */}
          <div className="mx-auto w-full max-w-5xl px-3.5 pt-3 sm:px-6 lg:px-8 print:hidden">
            <div className="mb-1.5 flex items-center justify-between px-0.5">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Aaj + Till Date Summary
              </span>
              <span className="text-[11px] font-bold text-light-primary dark:text-dark-secondary">
                {hydrated && entries.length > 0 ? "Counter Active" : "Counter Ready"}
              </span>
            </div>
            {hydrated && (
              <section aria-label="Aaj ka Hisaab" className="grid grid-cols-3 gap-2 sm:gap-3">
                <div className="min-w-0 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low/90 px-2.5 py-2.5 shadow-sm backdrop-blur-md sm:px-4 sm:py-3">
                  <div className="flex items-center justify-between gap-1">
                    <p className="truncate text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant sm:text-sm">
                      Aaj Billed
                    </p>
                    <span className="h-2 w-2 shrink-0 rounded-full bg-light-primary dark:bg-dark-primary" />
                  </div>
                  <p className="mt-0.5 truncate font-mono text-lg font-extrabold tabular-nums text-light-on-surface dark:text-dark-on-surface sm:text-2xl">
                    ₹{dailySummary.salesBilledToday}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant sm:text-xs">
                    Till Date ₹{mtdSummary.salesBilledTillDate}
                  </p>
                </div>
                <div className="min-w-0 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low/90 px-2.5 py-2.5 shadow-sm backdrop-blur-md sm:px-4 sm:py-3">
                  <div className="flex items-center justify-between gap-1">
                    <p className="truncate text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant sm:text-sm">
                      Aaj Udhaar
                    </p>
                    <span className="h-2 w-2 shrink-0 rounded-full bg-light-secondary dark:bg-dark-tertiary" />
                  </div>
                  <p className="mt-0.5 truncate font-mono text-lg font-extrabold tabular-nums text-light-secondary dark:text-dark-tertiary sm:text-2xl">
                    ₹{dailySummary.creditToday}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] font-bold text-light-on-surface dark:text-dark-on-surface sm:text-xs">
                    Kul Baki: <span className="font-mono">₹{dailySummary.totalOutstanding}</span>
                  </p>
                  <p className="truncate text-[11px] font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant sm:text-xs">
                    Till Date ₹{mtdSummary.creditTillDate}
                  </p>
                </div>
                <div className="min-w-0 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low/90 px-2.5 py-2.5 shadow-sm backdrop-blur-md sm:px-4 sm:py-3">
                  <div className="flex items-center justify-between gap-1">
                    <p className="truncate text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant sm:text-sm">
                      Aaj Wasooli
                    </p>
                    <span className="h-2 w-2 shrink-0 rounded-full bg-emeraldPop dark:bg-dark-secondary" />
                  </div>
                  <p className="mt-0.5 truncate font-mono text-lg font-extrabold tabular-nums text-light-primary dark:text-dark-secondary sm:text-2xl">
                    ₹{dailySummary.wasooliToday}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant sm:text-xs">
                    Till Date ₹{mtdSummary.wasooliTillDate}
                  </p>
                </div>
              </section>
            )}
          </div>

          {/* 3. VOICE ENTRY & HELD BILLS WORKSPACE */}
          <div className="mx-auto w-full max-w-5xl px-3.5 pt-3 sm:px-6 lg:px-8 print:hidden">
            <section
              aria-label="Voice entry"
              className="w-full rounded-xl border-2 border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low/90 p-3.5 shadow-sm backdrop-blur-md sm:p-4"
            >
              <div className="flex items-start gap-3 sm:gap-4">
                <div className="shrink-0 pt-0.5">
                  <MicControl
                    listening={listening}
                    disabled={!mounted || status === "parsing"}
                    adapter={speechAdapter}
                    speechLang={selectedLang.speechLang}
                    autoStartKey={autoStartMicKey}
                    rearmNonce={micRearmNonce}
                    autoStopSilence
                    muted={muted}
                    onOfflineAudioQueued={handleOfflineAudioQueued}
                    onStart={() => {
                      setStatus("listening");
                      setErrorMsg("");
                    }}
                    onStop={() => setStatus((s) => (s === "listening" ? "idle" : s))}
                    onResult={(final, interim) => transcriptBoxRef.current?.set((final + interim).trim())}
                    onSessionEnd={(finalText) => {
                      if (finalText.trim()) {
                        void parseAndAdd(finalText, { fromVoice: true });
                      } else {
                        askAiVoiceModeRef.current = false;
                      }
                    }}
                    onError={(m) => {
                      askAiVoiceModeRef.current = false;
                      const browserMicUnavailable =
                        m === "network" ||
                        m === "service-not-allowed" ||
                        m === "audio-capture" ||
                        m === "language-not-supported" ||
                        m === "speech-recognition-unsupported" ||
                        (!cloudAiEnabled && m === "not-allowed");
                      if (browserMicUnavailable) {
                        if (m === "language-not-supported" || !webSpeechSupported) {
                          setLangMicHint(
                            `${selectedLang.label} (${selectedLang.speechLang}) ka browser mic support nahi hai — neeche type karein ya device dictation use karein.`,
                          );
                        }
                        if (cloudAiEnabled) {
                          setErrorMsg("");
                          setStatus("idle");
                          setUseWhisperFallback(true);
                          setAutoStartMicKey((k) => k + 1);
                          setToast("Browser voice unavailable — Whisper fallback chalu ho raha hai.");
                        } else {
                          setErrorMsg(
                            m === "not-allowed"
                              ? "Microphone permission was denied. Allow it in browser site settings, reload, or type below."
                              : m === "language-not-supported"
                                ? `${selectedLang.label} (${selectedLang.speechLang}) ka browser mic support nahi hai — neeche type karein ya device dictation use karein`
                                : `Browser speech (${m}) uplabdh nahi hai — Whisper fallback offline hai, neeche type karke entry banayein`,
                          );
                          setStatus("error");
                          if (m === "not-allowed") {
                            speakHinglishSummary("Mic ki permission band hai — allow karein ya neeche type kijiye.");
                          } else {
                            speakHinglishSummary("Browser mic uplabdh nahi hai — neeche type karke ok dabayein.");
                          }
                        }
                        return;
                      }
                      if (m === "no-speech") {
                        setErrorMsg("");
                        setToast("Aawaz saaf sunai nahi di — phir se boliye.");
                        speakHinglishSummary("Aawaz saaf sunai nahi di, kripya phir se boliye.", {
                          rearmIfHandsFree: true,
                        });
                        return;
                      }
                      setErrorMsg(
                        m === "not-allowed"
                          ? "Microphone permission was denied. Allow it in browser site settings, reload, or type below."
                          : `Voice input failed (${m}). Check your connection and microphone permission, then retry or type below.`,
                      );
                      setStatus("error");
                      speakHinglishSummary("Aawaz samajhne mein dikkat hui — phir se boliye ya type kijiye.");
                    }}
                  />
                </div>

                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-2">
                      <span className="text-sm font-extrabold text-light-on-surface dark:text-dark-on-surface">
                        {listening
                          ? "Sun raha hoon · Bolke ruk jaiye"
                          : status === "parsing"
                            ? "Samajh raha hoon…"
                            : "Auto-Voice Ready"}
                      </span>
                      <WaveIcon
                        size={16}
                        className={
                          listening
                            ? "text-light-secondary dark:text-dark-tertiary"
                            : "text-light-primary dark:text-dark-secondary opacity-80"
                        }
                      />
                    </div>
                    <span className="rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container px-2.5 py-0.5 text-xs font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      7 Languages
                    </span>
                  </div>

                  <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-3 py-2">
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
              </div>

              <form
                className="mt-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  clearDictationTimer();
                  dictationTrackerRef.current = { prevLen: 0, lastAt: 0, fastStreak: 0, burst: false };
                  void parseAndAdd(readTyped());
                }}
              >
                {clarifyingEntry && (
                  <div
                    role="status"
                    className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-light-secondary dark:border-dark-tertiary bg-light-secondary-container dark:bg-dark-surface-container-high px-3.5 py-2.5 text-sm font-medium text-light-on-secondary-container dark:text-dark-tertiary"
                  >
                    <span>
                      Clarifying draft:{" "}
                      <strong className="font-bold">“{clarifyingEntry.source}”</strong>
                      {clarifyingEntry.clarification ? ` — ${clarifyingEntry.clarification}` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => setClarifyingEntryId(null)}
                      className="min-h-[44px] shrink-0 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-4 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface"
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
                        : dictationPending
                          ? "Speech recognize hua — pause par auto-process hoga"
                          : "Boliye ya type karke OK dabayein"}
                    </label>
                    <input
                      id="typed"
                      ref={textRef}
                      onChange={(e) => {
                        clearDictationTimer();
                        const raw = e.target.value;
                        const trimmed = raw.trim();
                        if (!trimmed) {
                          dictationTrackerRef.current = { prevLen: 0, lastAt: 0, fastStreak: 0, burst: false };
                          return;
                        }
                        const now = performance.now();
                        const prev = dictationTrackerRef.current;
                        const delta = raw.length - prev.prevLen;
                        const dt = prev.lastAt > 0 ? now - prev.lastAt : 999;
                        const inputType = (e.nativeEvent as InputEvent | undefined)?.inputType ?? "";
                        const isBulkOrDictationInsert =
                          inputType === "insertFromDictation" ||
                          inputType === "insertFromPaste" ||
                          inputType === "insertReplacementText" ||
                          inputType === "insertCompositionText" ||
                          delta >= 4;
                        let nextStreak = prev.fastStreak;
                        if (delta > 0 && delta <= 3 && dt <= 42) {
                          nextStreak += delta;
                        } else if (dt > 120 && !isBulkOrDictationInsert) {
                          nextStreak = 0;
                        }
                        const burst =
                          isBulkOrDictationInsert ||
                          (prev.burst && delta !== 0) ||
                          nextStreak >= 8;
                        dictationTrackerRef.current = {
                          prevLen: raw.length,
                          lastAt: now,
                          fastStreak: nextStreak,
                          burst,
                        };
                        if (status === "parsing" || !burst) return;
                        const words = trimmed.split(/\s+/).filter(Boolean).length;
                        const endsSentence = /[.!?।]$/.test(trimmed);
                        if (clarifyingEntry ? words >= 1 : words >= 2 || endsSentence) {
                          setDictationPending(true);
                          const delayMs = endsSentence ? 700 : clarifyingEntry ? 1100 : 1200;
                          dictationTimerRef.current = setTimeout(() => {
                            const current = readTyped();
                            if (current) {
                              dictationTrackerRef.current = { prevLen: 0, lastAt: 0, fastStreak: 0, burst: false };
                              void parseAndAdd(current);
                            }
                          }, delayMs);
                        }
                      }}
                      className="min-h-[48px] w-full rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-4 py-2.5 text-base text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary"
                      placeholder={
                        clarifyingEntry
                          ? "Jawaab likhein (jaise: 5 kg Verma store)..."
                          : `Boliye ya type karein (${selectedLang.sample})...`
                      }
                      defaultValue=""
                    />
                    <button
                      type="submit"
                      aria-label="OK"
                      title="Type ki hui entry process karein"
                      disabled={!mounted || status === "parsing"}
                      className="inline-flex h-12 min-h-[44px] w-14 min-w-[44px] shrink-0 items-center justify-center rounded-full bg-light-primary dark:bg-dark-primary px-3 py-2 text-base font-extrabold text-light-on-primary dark:text-dark-on-primary shadow-sm hover:opacity-90 disabled:opacity-40"
                    >
                      OK
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-expanded={showVoiceOptions}
                    onClick={() => setShowVoiceOptions((v) => !v)}
                    className="min-h-[48px] shrink-0 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
                  >
                    {showVoiceOptions ? "Hide voice options" : "More voice options"}
                  </button>
                </div>

                {dictationPending && (
                  <p className="mt-1.5 text-sm font-semibold text-light-secondary dark:text-dark-tertiary">
                    Voice dictation detect hua — rukne par apne aap process hoga (turant karne ke liye OK dabayein)
                  </p>
                )}

                {showVoiceOptions && (
                  <div className="mt-3 space-y-3 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container p-4 text-sm">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <span className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-light-primary/30 dark:border-dark-secondary/40 bg-light-surface-variant dark:bg-dark-secondary-container px-3.5 py-2 font-bold text-light-primary dark:text-dark-on-secondary-container">
                        Voice &amp; keyboard dictation: Auto-active
                      </span>

                      <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-3 font-semibold text-light-on-surface dark:text-dark-on-surface">
                        <input
                          type="checkbox"
                          checked={handsFree}
                          onChange={(e) => setHandsFree(e.target.checked)}
                          className="h-6 w-6 rounded border-light-outline accent-light-primary dark:accent-dark-primary"
                        />
                        <span>Hands-free mode</span>
                      </label>

                      <button
                        type="button"
                        aria-expanded={showDictionary}
                        onClick={() => setShowDictionary((v) => !v)}
                        className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3.5 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface"
                      >
                        Kirana voice dictionary
                      </button>

                      {mounted && cloudAiEnabled && (
                        <button
                          type="button"
                          aria-pressed={usingWhisper}
                          onClick={() => setUseWhisperFallback((v) => !v)}
                          disabled={!webSpeechSupported}
                          className={[
                            "min-h-[44px] rounded-full border px-3.5 py-2 text-sm font-bold transition-colors",
                            usingWhisper
                              ? "border-light-secondary dark:border-dark-tertiary bg-light-secondary-container dark:bg-dark-tertiary-container text-light-on-secondary-container dark:text-dark-on-tertiary-container"
                              : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high text-light-on-surface-variant dark:text-dark-on-surface-variant",
                          ].join(" ")}
                        >
                          {usingWhisper ? "Whisper fallback ON" : "Whisper fallback"}
                        </button>
                      )}
                    </div>

                    <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Box Mic upar hai, ya input box mein device dictation se seedha bolein — speech pause hone par apne aap process hogi. Manual typing ke liye OK dabayein.
                    </p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <span>
                        Whisper fallback:{" "}
                        <strong className="text-light-on-surface dark:text-dark-on-surface">
                          {!mounted ? "Checking…" : usingWhisper ? "On" : cloudAiEnabled ? "Ready" : "Offline"}
                        </strong>
                      </span>
                      <span>
                        Offline fallback:{" "}
                        <strong className="text-light-on-surface dark:text-dark-on-surface">
                          {lastDegraded ? "Active" : "Ready"}
                        </strong>
                      </span>
                      {queuedVoiceCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void runOfflineVoiceRetry()}
                          className="min-h-[44px] rounded-full bg-light-secondary dark:bg-dark-secondary px-3.5 py-1.5 text-sm font-bold text-light-on-secondary dark:text-dark-on-secondary"
                        >
                          Retry Offline Voice ({queuedVoiceCount})
                        </button>
                      )}
                    </div>

                    {showDictionary && (
                      <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold text-light-on-surface dark:text-dark-on-surface">
                            Common Hinglish &amp; regional kirana terms
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(KIRANA_DICTIONARY_TERMS.join(", "));
                              setToast("Kirana dictionary copied.");
                            }}
                            className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container px-3.5 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface"
                          >
                            Copy dictionary
                          </button>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {KIRANA_DICTIONARY_TERMS.map((term) => (
                            <span
                              key={term}
                              className="rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container px-2.5 py-0.5 text-xs font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant"
                            >
                              {term}
                            </span>
                          ))}
                        </div>
                        <p className="mt-2 font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          Quick dictation snippets:
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {QUICK_PHRASE_SNIPPETS.map((snippet) => (
                            <button
                              key={snippet}
                              type="button"
                              onClick={() => {
                                clearDictationTimer();
                                dictationTrackerRef.current = { prevLen: 0, lastAt: 0, fastStreak: 0, burst: false };
                                if (textRef.current) {
                                  textRef.current.value = snippet;
                                  textRef.current.focus();
                                }
                              }}
                              className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container px-3.5 py-2 text-left text-sm font-semibold text-light-on-surface dark:text-dark-on-surface"
                            >
                              {snippet}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </form>

              <HeldBillsDock
                bills={heldBills}
                activeBillId={activeHeldBillId}
                canHoldCurrent={Boolean(latestDraft)}
                maxHeldBills={MAX_HELD_BILLS}
                onSelectBill={handleSelectHeldBill}
                onRemoveBill={handleRemoveHeldBill}
                onHoldCurrent={handleHoldCurrentDraft}
              />

              {status === "error" && (
                <div
                  role="alert"
                  className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container p-3 text-sm font-semibold text-light-on-error-container dark:text-dark-on-error-container"
                >
                  <span>{errorMsg} — dobara koshish kijiye.</span>
                </div>
              )}
            </section>
          </div>

          {/* 4. LOWER DYNAMIC SCREEN WORKSPACE */}
          <div className="mx-auto w-full max-w-5xl px-3.5 pt-4 sm:px-6 lg:px-8 print:max-w-none print:p-0">
            {voiceAnswer && (
              <section
                role="region"
                aria-label="Voice assistant answer"
                className="mb-3.5 rounded-xl border-2 border-light-primary dark:border-dark-primary bg-light-surface-container-lowest/95 dark:bg-dark-surface-container-low/95 p-4 shadow-sm backdrop-blur-md print:hidden"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold uppercase tracking-wider text-light-primary dark:text-dark-primary">
                      Voice Q&amp;A •{" "}
                      {voiceAnswer.kind === "party_balance"
                        ? "Khata Balance"
                        : voiceAnswer.kind === "stock_level"
                          ? "Stock Check"
                          : voiceAnswer.kind === "daily_summary"
                            ? "Daily Hisaab"
                            : "Voice Reply"}
                      {voiceAnswer.learnedMatch ? " · Learned" : ""}
                    </p>
                    <p className="mt-1 text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      &ldquo;{voiceAnswer.question}&rdquo;
                    </p>
                    <p className="mt-1 text-base font-extrabold text-light-on-surface dark:text-dark-on-surface">
                      {voiceAnswer.answer}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {voiceAnswer.missingSku && (
                      <button
                        type="button"
                        onClick={() => {
                          const skuTarget = voiceAnswer.missingSku!;
                          navigateTab("stock");
                          setShowAddSku(true);
                          setNewSkuName(skuTarget);
                          setNewSkuQty("");
                          setNewSkuPrice("");
                          setNewSkuUnit("kg");
                          setNewSkuError("");
                          setVoiceAnswer(null);
                        }}
                        className="min-h-[44px] rounded-full bg-light-secondary dark:bg-dark-secondary px-4 py-2 text-sm font-bold text-light-on-secondary dark:text-dark-on-secondary shadow-sm"
                      >
                        + Add &ldquo;{voiceAnswer.missingSku}&rdquo; SKU
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => speakHinglishSummary(voiceAnswer.answer)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface"
                    >
                      <VolumeIcon size={15} />
                      <span>Speak</span>
                    </button>
                    {(voiceAnswer.needsClarification ||
                      voiceAnswer.needsSkuPrompt ||
                      voiceAnswer.missingSku) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (voiceAnswer.needsClarification) {
                            askAiVoiceModeRef.current = true;
                            pendingUnclearAskRef.current = voiceAnswer.question;
                          }
                          setAutoStartMicKey((k) => k + 1);
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-bold text-light-on-primary dark:text-dark-on-primary shadow-sm"
                      >
                        <MicIcon size={15} />
                        <span>Bolke Jawaab</span>
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Dismiss voice answer"
                      onClick={() => {
                        setVoiceAnswer(null);
                        setPendingMissingSku(null);
                        setAwaitingStockSkuQuery(null);
                      }}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-3 py-2 text-base font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    >
                      <CloseIcon size={16} />
                    </button>
                  </div>
                </div>
              </section>
            )}

            {pendingWhatsAppConfirm && (
              <section
                role="region"
                aria-label="Confirm WhatsApp contact"
                className="mb-3.5 rounded-xl border-2 border-light-primary dark:border-dark-secondary bg-light-surface-variant/85 dark:bg-dark-secondary-container/60 p-4 shadow-sm print:hidden"
              >
                <p className="text-xs font-extrabold uppercase tracking-wider text-light-primary dark:text-dark-on-secondary-container">
                  WhatsApp Bill Confirmation
                </p>
                <p className="mt-1 text-base font-extrabold text-light-on-surface dark:text-dark-on-surface">
                  {pendingWhatsAppConfirm.party}
                  {pendingWhatsAppConfirm.amount ? ` · ₹${pendingWhatsAppConfirm.amount}` : ""}
                </p>
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <div className="min-w-[180px] flex-1">
                    <label
                      htmlFor="wa-contact-phone"
                      className="block text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    >
                      Contact number (optional 10-digit WhatsApp mobile)
                    </label>
                    <input
                      id="wa-contact-phone"
                      type="tel"
                      inputMode="numeric"
                      value={pendingWhatsAppConfirm.phone}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPendingWhatsAppConfirm((prev) => (prev ? { ...prev, phone: val } : null));
                      }}
                      placeholder="10-digit number ya seedha confirm karein"
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-2 text-sm text-light-on-surface dark:text-dark-on-surface"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => openConfirmedWhatsApp(pendingWhatsAppConfirm)}
                    className="min-h-[44px] rounded-full bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-extrabold text-light-on-primary dark:text-dark-on-primary shadow-sm"
                  >
                    Confirm &amp; Open WhatsApp ↗
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingWhatsAppConfirm(null)}
                    className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-4 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface"
                  >
                    Cancel
                  </button>
                </div>
              </section>
            )}

            {blockedWhatsAppUrl && (
              <div
                role="status"
                className="mb-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-light-primary dark:border-dark-secondary bg-light-surface-variant dark:bg-dark-secondary-container px-4 py-2.5 text-sm font-semibold text-light-primary dark:text-dark-on-secondary-container print:hidden"
              >
                <span>Popup block hua — WhatsApp yahan se kholein:</span>
                <div className="flex items-center gap-2">
                  <a
                    href={blockedWhatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setBlockedWhatsAppUrl("")}
                    className="inline-flex min-h-[44px] items-center rounded-full bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-bold text-light-on-primary dark:text-dark-on-primary"
                  >
                    Open WhatsApp ↗
                  </a>
                  <button
                    type="button"
                    aria-label="Close WhatsApp link"
                    onClick={() => setBlockedWhatsAppUrl("")}
                    className="min-h-[44px] min-w-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface"
                  >
                    ×
                  </button>
                </div>
              </div>
            )}

            {stockHydrated && lowStockItems.length > 0 && filter !== "stock" && filter !== "setup" && (
              <div
                aria-label="Low stock alert"
                className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-light-secondary/60 dark:border-dark-tertiary/60 bg-light-secondary-container/80 dark:bg-dark-surface-container-high px-4 py-3 text-sm print:hidden"
              >
                <div className="flex flex-wrap items-center gap-2 font-bold text-light-on-secondary-container dark:text-dark-tertiary">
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
                    className="inline-flex min-h-[44px] items-center rounded-full bg-light-surface-variant dark:bg-dark-secondary-container px-4 py-2 text-sm font-bold text-light-primary dark:text-dark-on-secondary-container hover:opacity-95"
                  >
                    Reorder on WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={() => navigateTab("stock")}
                    className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-4 py-2 text-sm font-bold text-light-secondary dark:text-dark-tertiary"
                  >
                    Manage stock →
                  </button>
                </div>
              </div>
            )}

            <section
              id="counter-tabpanel"
              role="tabpanel"
              tabIndex={0}
              aria-labelledby={`counter-tab-${filter}`}
              aria-label={
                filter === "all"
                  ? "Hisaab"
                  : filter === "khata"
                    ? "Khaata"
                    : filter === "stock"
                      ? "Stock"
                      : "Setup"
              }
            >
              <div
                key={filter}
                className={tabDirection === "right" ? "animate-screen-right" : "animate-screen-left"}
              >
                {filter === "all" && (entries.length > 0 || selectedPartyKey) && (
                  <div className="mb-3 space-y-2.5 print:hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="sr-only">Entries</h2>
                      <div className="flex flex-wrap items-center gap-2">
                        {(["all", "order", "ledger"] as const).map((sf) => (
                          <button
                            key={sf}
                            type="button"
                            onClick={() => setSubFilter(sf)}
                            className={[
                              "min-h-[44px] rounded-full border px-4 py-2 text-sm font-bold transition-colors",
                              subFilter === sf
                                ? "border-light-primary dark:border-dark-primary bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary shadow-sm"
                                : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant",
                            ].join(" ")}
                          >
                            {sf === "all" ? "Sab" : sf === "order" ? "Orders" : "Udhaar / Wasooli"}
                          </button>
                        ))}
                      </div>
                      {selectedPartyKey && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-light-secondary/40 dark:border-dark-tertiary/40 bg-light-secondary-container dark:bg-dark-tertiary-container py-0.5 pl-3.5 pr-1 text-sm font-bold text-light-on-secondary-container dark:text-dark-on-tertiary-container">
                          <span>
                            Party: {partyBalances.find((p) => p.partyKey === selectedPartyKey)?.party ?? selectedPartyKey}
                          </span>
                          <button
                            type="button"
                            aria-label="Clear party filter"
                            onClick={() => setSelectedPartyKey(null)}
                            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-base font-bold hover:opacity-75"
                          >
                            ×
                          </button>
                        </span>
                      )}
                    </div>

                    <label className="relative flex w-full items-center">
                      <span className="sr-only">Search entries</span>
                      <SearchIcon
                        size={17}
                        className="pointer-events-none absolute left-4 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      />
                      <input
                        type="search"
                        aria-label="Search entries"
                        value={entrySearch}
                        onChange={(e) => setEntrySearch(e.target.value)}
                        placeholder="Entry, customer ya item khojein..."
                        className="min-h-[44px] w-full rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/90 dark:bg-dark-surface-container pl-11 pr-4 py-2 text-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant"
                      />
                    </label>
                  </div>
                )}

                {status === "parsing" && (
                  <div
                    role="status"
                    aria-label="Parsing draft"
                    className="mb-4 animate-pulse space-y-2 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low p-4"
                  >
                    <div className="flex items-center justify-between">
                      <div className="h-4 w-28 rounded bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                      <span className="text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Aapki baat samajh raha hoon…
                      </span>
                    </div>
                    <div className="h-5 w-3/4 rounded bg-light-surface-container dark:bg-dark-surface-container-high" />
                    <div className="h-4 w-1/2 rounded bg-light-surface-container dark:bg-dark-surface-container" />
                  </div>
                )}

                {!hydrated ? null : filter === "setup" ? (
                  <SetupTab
                    shopName={shopName}
                    onChangeShopName={setShopName}
                    shopLogo={shopLogo}
                    onUploadLogo={(file) => void handleLogoUpload(file)}
                    onRemoveLogo={() => setShopLogo("")}
                    shopPhone={shopPhone}
                    onChangeShopPhone={setShopPhone}
                    shopAddress={shopAddress}
                    onChangeShopAddress={setShopAddress}
                    upiId={upiId}
                    onChangeUpiId={setUpiId}
                    shopCode={shopCode}
                    onChangeShopCode={setShopCode}
                    shopId={shopId}
                    writeToken={writeToken}
                    selectedLangId={selectedLangId}
                    onSelectLanguage={(id) => {
                      setSelectedLangId(id);
                      setLangMicHint("");
                      setErrorMsg("");
                    }}
                    theme={theme}
                    onToggleTheme={() => applyTheme(theme === "dark" ? "light" : "dark")}
                    muted={muted}
                    onToggleMuted={() => {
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
                    handsFree={handsFree}
                    onToggleHandsFree={setHandsFree}
                    mounted={mounted}
                    cloudAiEnabled={cloudAiEnabled}
                    usingWhisper={usingWhisper}
                    lastParseMs={lastParseMs}
                    lastDegraded={lastDegraded}
                    hydrated={hydrated}
                    noEditMetrics={noEditMetrics}
                    storeBackend={storeBackend}
                    syncDetail={syncDetail}
                    queuedVoiceCount={queuedVoiceCount}
                    learningMemory={learningMemory}
                    onResetLearningMemory={() => {
                      const empty = createEmptyLearningMemory();
                      setLearningMemory(empty);
                      void syncLearningMemoryToLocalDb(empty, shopId || "default");
                      setToast("Learned patterns reset ho gaye.");
                    }}
                    onRetryQueuedVoice={() => void runOfflineVoiceRetry()}
                    onSaveProfileToast={() => setToast("Store profile save ho gaya.")}
                    onCopySyncPin={() => {
                      if (!writeToken) return;
                      navigator.clipboard?.writeText(writeToken);
                      setToast("Sync PIN copy ho gaya.");
                    }}
                  />
                ) : filter === "stock" ? (
                  <StockTab
                    stock={stock}
                    stockHydrated={stockHydrated}
                    lowStockItems={lowStockItems}
                    dailySummary={dailySummary}
                    confirmedOrderItemsCount={confirmedOrderItemsCount}
                    showAddSku={showAddSku}
                    setShowAddSku={setShowAddSku}
                    newSkuName={newSkuName}
                    setNewSkuName={setNewSkuName}
                    newSkuQty={newSkuQty}
                    setNewSkuQty={setNewSkuQty}
                    newSkuUnit={newSkuUnit}
                    setNewSkuUnit={setNewSkuUnit}
                    newSkuPrice={newSkuPrice}
                    setNewSkuPrice={setNewSkuPrice}
                    newSkuError={newSkuError}
                    setNewSkuError={setNewSkuError}
                    onAddSkuSubmit={({ label, quantity, unit, unitPrice }) => {
                      setStockUndo({ prevStock: stock.map((s) => ({ ...s })) });
                      setWasooliUndo(null);
                      setStock((prev) =>
                        addCustomSku(prev, {
                          label,
                          quantity,
                          unit,
                          unitPrice,
                        }),
                      );
                      setLearningMemory((prev) => learnFromCustomSku(prev, label));
                      setToast(`${label} SKU rate card mein add ho gaya.`);
                    }}
                    onUpdatePrice={(sku, price) => {
                      setStock((prev) => updateSkuPrice(prev, sku, price));
                    }}
                    onUpdateLowThreshold={(sku, threshold) => {
                      setStock((prev) => updateSkuLowThreshold(prev, sku, threshold));
                    }}
                    onAdjustQty={(sku, delta) => {
                      setStockUndo({ prevStock: stock.map((s) => ({ ...s })) });
                      setWasooliUndo(null);
                      setStock((prev) => adjustSkuQuantity(prev, sku, delta));
                      const item = stock.find((s) => s.sku === sku);
                      const unit = item?.unit ?? "";
                      setToast(
                        delta >= 0
                          ? `${sku} mein +${delta} ${unit} add hua.`
                          : `Stock updated: ${sku} (${delta} ${unit})`,
                      );
                    }}
                    onDeleteCustomSku={(sku) => {
                      const { nextStock, removed } = removeCustomSku(stock, sku);
                      if (!removed) return;
                      setStockUndo({ prevStock: stock.map((s) => ({ ...s })) });
                      setWasooliUndo(null);
                      setStock(nextStock);
                      setToast(`SKU removed: ${removed.sku}`);
                    }}
                    onResetStock={() => {
                      setStockUndo({ prevStock: stock.map((s) => ({ ...s })) });
                      setWasooliUndo(null);
                      setStock(DEFAULT_STOCK.map((s) => ({ ...s })));
                      setToast("Stock updated: Default kirana stock & rates reset ho gaye.");
                    }}
                    onDownloadDayCloseCsv={downloadDayCloseCsv}
                    onDownloadDistributorCsv={downloadDistributorCsv}
                    onCopyDistributorCsv={copyDistributorCsv}
                  />
                ) : filter === "khata" ? (
                  <KhaataTab
                    partyBalances={partyBalances}
                    mtdSummary={mtdSummary}
                    entries={entries}
                    stock={stock}
                    partyPhones={partyPhones}
                    upiId={upiId}
                    totalOutstanding={dailySummary.totalOutstanding}
                    wasooliToday={dailySummary.wasooliToday}
                    onRecordWasooli={handleRecordWasooli}
                    onSavePartyPhone={(party, phone) => {
                      persistPartyPhone(party, phone);
                      setToast(`${party} ka phone number save ho gaya.`);
                    }}
                    onViewPartyEntries={(partyKey) => {
                      setSelectedPartyKey(partyKey);
                      setSubFilter("all");
                      navigateTab("all");
                    }}
                    onOpenBill={handleOpenBill}
                    onStartVoice={() => setAutoStartMicKey((k) => k + 1)}
                  />
                ) : filtered.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/80 dark:bg-dark-surface-container-low/80 py-10 text-center">
                    <div className="grid h-12 w-12 place-items-center rounded-full border border-light-primary/30 dark:border-dark-primary/40 bg-light-surface-variant dark:bg-dark-surface-container-high text-light-primary dark:text-dark-primary">
                      <WaveIcon size={22} />
                    </div>
                    <p className="mt-3 text-base font-extrabold text-light-on-surface dark:text-dark-on-surface">
                      Counter Ready
                    </p>
                    <p className="mt-1 max-w-xs text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Box Mic dabake boliye — ya Ask AI se bill, khaata aur stock action chuniye.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {todayEntries.length > 0 && (
                      <section aria-label="Aaj ki entries" className="space-y-3">
                        <div className="flex items-center justify-between border-b border-light-outline-variant dark:border-dark-outline-variant pb-1.5">
                          <h3 className="text-xs font-extrabold uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Aaj
                          </h3>
                          <span className="text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {todayEntries.length}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2 lg:items-start">
                          {todayEntries.map((entry) => (
                            <EntryCard
                              key={entry.id}
                              entry={entry}
                              stock={stock}
                              isClarifying={entry.id === clarifyingEntryId}
                              isHighlighted={entry.id === highlightedEntryId}
                              partyPhone={partyPhones[(entry.party || "").trim().toLowerCase()] ?? ""}
                              upiId={upiId}
                              onUpdate={updateEntry}
                              onDelete={deleteEntry}
                              onConfirm={handleConfirmEntry}
                              onClarify={handleClarifyEntry}
                              onOpenBill={handleOpenBill}
                              onAddBillToKhata={addBillToKhata}
                              onToggleBillToKhata={handleToggleBillToKhata}
                              onSetItemRate={(idx, price) => handleSetEntryItemRate(entry, idx, price)}
                              onHoldDraft={handleHoldDraft}
                              onSpeak={handleSpeakEntry}
                              onQuickClarify={handleQuickClarify}
                            />
                          ))}
                        </div>
                      </section>
                    )}
                    {earlierEntries.length > 0 && (
                      <section aria-label="Pichhle din ki entries" className="space-y-3">
                        <div className="flex items-center justify-between border-b border-light-outline-variant dark:border-dark-outline-variant pb-1.5">
                          <h3 className="text-xs font-extrabold uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Pichhle din
                          </h3>
                          <span className="text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {earlierEntries.length}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2 lg:items-start">
                          {earlierEntries.map((entry) => (
                            <EntryCard
                              key={entry.id}
                              entry={entry}
                              stock={stock}
                              isClarifying={entry.id === clarifyingEntryId}
                              isHighlighted={entry.id === highlightedEntryId}
                              partyPhone={partyPhones[(entry.party || "").trim().toLowerCase()] ?? ""}
                              upiId={upiId}
                              onUpdate={updateEntry}
                              onDelete={deleteEntry}
                              onConfirm={handleConfirmEntry}
                              onClarify={handleClarifyEntry}
                              onOpenBill={handleOpenBill}
                              onAddBillToKhata={addBillToKhata}
                              onToggleBillToKhata={handleToggleBillToKhata}
                              onSetItemRate={(idx, price) => handleSetEntryItemRate(entry, idx, price)}
                              onHoldDraft={handleHoldDraft}
                              onSpeak={handleSpeakEntry}
                              onQuickClarify={handleQuickClarify}
                            />
                          ))}
                        </div>
                      </section>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>

        {/* 5. Ask AI Assistant Sheet (trigger placed cleanly in bottom dock Row 1 on mobile & header on desktop) */}
        <AskAiSheet
          open={askAiOpen}
          onToggle={setAskAiOpen}
          disabled={!mounted}
          listening={listening}
          parsing={status === "parsing"}
          latestDraft={latestDraft}
          latestConfirmed={latestConfirmed}
          topPartyName={mtdSummary.customers[0]?.party ?? ""}
          mtdBilling={mtdSummary.billingMtd}
          mtdPartyCount={mtdSummary.customers.length}
          monthLabel={mtdSummary.monthLabel || formatMtdMonthLabel()}
          voiceAnswer={voiceAnswer}
          askAiContext={askAiContext}
          apiUrlPrefix=""
          hideFloatingTrigger={true}
          onRunCommand={(cmd) => void parseAndAdd(cmd)}
          onAskAiAction={handleAskAiAction}
          onStartVoice={() => {
            askAiVoiceModeRef.current = true;
            setAutoStartMicKey((k) => k + 1);
          }}
          onNavigateTab={navigateTab}
          onOpenAddSku={(prefillName) => {
            navigateTab("stock");
            setShowAddSku(true);
            setNewSkuName(prefillName ?? "");
            setNewSkuQty("");
            setNewSkuPrice("");
            setNewSkuUnit("kg");
            setNewSkuError("");
          }}
          onSpeakAnswer={speakHinglishSummary}
          onLearnAskAiFollowUp={({ unclearQuestion, resolvedQuestion, result }) => {
            setLearningMemory((prev) =>
              learnAskAiResolution(prev, {
                unclearQuestion,
                resolvedQuestion,
                kind: result.kind,
                targetParty: result.referencedParties?.[0],
                targetSku: result.referencedSkus?.[0],
              }).nextMemory,
            );
          }}
        />

        {/* 6. Voice Cheat Sheet Modal */}
        <VoiceCheatSheetModal
          open={guideOpen}
          onClose={() => setGuideOpen(false)}
          onSpeakSample={(sample) => speakHinglishSummary(sample)}
          onTrySample={(sample) => void parseAndAdd(sample)}
          onStartVoice={() => setAutoStartMicKey((k) => k + 1)}
        />

        {/* 7. Fixed Toast with Stock / Wasooli Undo */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="fixed bottom-[136px] left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-2 rounded-xl border-2 border-light-primary dark:border-dark-primary bg-light-inverse-surface dark:bg-dark-surface-container-highest px-4 py-3 text-sm font-semibold text-light-inverse-on-surface dark:text-dark-on-surface shadow-xl lg:bottom-6 print:hidden"
          >
            <span className="flex-1 text-center">{toast}</span>
            {stockUndo &&
              (toast.startsWith("Stock updated:") ||
                toast.startsWith("Rate updated:") ||
                toast.startsWith("SKU ")) && (
                <button
                  type="button"
                  aria-label="Undo stock change"
                  onClick={() => {
                    setStock(stockUndo.prevStock);
                    setStockUndo(null);
                    setToast("Stock change wapas ho gaya.");
                  }}
                  className="min-h-[44px] shrink-0 rounded-full bg-light-secondary dark:bg-dark-secondary px-3.5 py-1.5 text-sm font-bold text-light-on-secondary dark:text-dark-on-secondary"
                >
                  Undo
                </button>
              )}
            {wasooliUndo && toast.includes("wasooli record ho gaya") && (
              <button
                type="button"
                aria-label="Undo wasooli"
                onClick={() => {
                  const next = entriesRef.current.filter((e) => e.id !== wasooliUndo.entryId);
                  entriesRef.current = next;
                  setEntries(next);
                  setWasooliUndo(null);
                  setToast(`${wasooliUndo.party} ki wasooli wapas (undo) ho gayi.`);
                }}
                className="min-h-[44px] shrink-0 rounded-full bg-light-secondary dark:bg-dark-secondary px-3.5 py-1.5 text-sm font-bold text-light-on-secondary dark:text-dark-on-secondary"
              >
                Undo
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => {
                setStockUndo(null);
                setWasooliUndo(null);
                setToast("");
              }}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full px-2.5 py-1.5 text-base font-bold opacity-85 hover:opacity-100"
            >
              ×
            </button>
          </div>
        )}
      </div>

      {billEntry && (
        <BillModal
          entry={billEntry}
          bill={computeOrderBill(billEntry.items, stock)}
          shopName={shopName}
          shopLogo={shopLogo}
          shopPhone={shopPhone}
          shopAddress={shopAddress}
          upiId={upiId}
          partyPhone={partyPhones[(billEntry.party || "").trim().toLowerCase()] ?? ""}
          previousBalance={billPreviousBalance}
          onClose={() => setBillEntryId(null)}
        />
      )}
    </main>
  );
}
