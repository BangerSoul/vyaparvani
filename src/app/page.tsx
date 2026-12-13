"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import MicControl from "@/components/MicControl";
import EntryCard from "@/components/EntryCard";
import BillModal from "@/components/BillModal";
import TranscriptDisplay, { type TranscriptDisplayHandle } from "@/components/TranscriptDisplay";
import AskAiSheet, { type CounterScreen } from "@/components/AskAiSheet";
import {
  ArrowRightIcon,
  BookIcon,
  ChevronDownIcon,
  CloseIcon,
  GlobeIcon,
  PackageIcon,
  ReceiptIcon,
  ShieldIcon,
  SlidersIcon,
  SortIcon,
  StoreIcon,
  UploadIcon,
  VolumeIcon,
  WaveIcon,
} from "@/components/Icons";
import { computeMtdAndTillDate, type CustomerMtdRow } from "@/lib/mtd";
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
  buildKhataWhatsAppUrl,
  normalizeWhatsAppPhone,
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
  parseStockOperation,
  removeSkuItem,
  saveStock,
  snapshotOrderItems,
  stripRestockBoilerplate,
  updateSkuPrice,
  type StockItem,
} from "@/lib/inventory";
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

const WISPR_SNIPPETS = [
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
  const [showStockDrawer, setShowStockDrawer] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [toast, setToast] = useState("");
  const [filter, setFilter] = useState<CounterScreen>("all");
  const [tabDirection, setTabDirection] = useState<"right" | "left">("right");
  const prevTabIdxRef = useRef(0);
  const [subFilter, setSubFilter] = useState<"all" | "order" | "ledger">("all");
  const [askAiOpen, setAskAiOpen] = useState(false);
  const [khataFilter, setKhataFilter] = useState<"all" | "pending">("all");
  const [khataSortBy, setKhataSortBy] = useState<"baki" | "billing" | "name">("baki");
  const [showVoiceOptions, setShowVoiceOptions] = useState(false);
  const [showLangMenu, setShowLangMenu] = useState(false);
  const [selectedPartyKey, setSelectedPartyKey] = useState<string | null>(null);
  const [shopCode, setShopCode] = useState(DEFAULT_SHOP_CODE);
  const [shopName, setShopName] = useState("Apni Dukaan");
  const [shopLogo, setShopLogo] = useState("");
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
    kind: NonNullable<ParsedEntry["queryKind"]>;
    missingSku?: string;
  } | null>(null);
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
  // The shop id is always code + tag of the write token, so it is derived, not stored.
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

  const clearDictationTimer = useCallback(() => {
    if (dictationTimerRef.current) {
      clearTimeout(dictationTimerRef.current);
      dictationTimerRef.current = null;
    }
    setDictationPending(false);
  }, []);

  const clarifyingEntry = useMemo(
    () => entries.find((e) => e.id === clarifyingEntryId) ?? null,
    [entries, clarifyingEntryId],
  );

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

  useEffect(() => {
    setEntries(loadEntries());
    setStock(loadStock());
    setHydrated(true);
    setStockHydrated(true);
    try {
      const savedLang = localStorage.getItem(LANG_STORAGE_KEY);
      if (savedLang) {
        setSelectedLangId(getLanguageSpec(savedLang).id);
      }
      setMuted(localStorage.getItem("vv.muted") === "true");

      const savedName = localStorage.getItem("vyaparvani.shopName.v1");
      if (savedName && savedName.trim()) setShopName(savedName.trim());

      const savedLogo = localStorage.getItem("vyaparvani.shopLogo.v1");
      if (savedLogo && savedLogo.startsWith("data:image/")) setShopLogo(savedLogo);

      const savedPhones = localStorage.getItem("vv.partyPhones.v1");
      if (savedPhones) {
        const parsedPhones = JSON.parse(savedPhones);
        if (parsedPhones && typeof parsedPhones === "object" && !Array.isArray(parsedPhones)) {
          setPartyPhones(parsedPhones as Record<string, string>);
        }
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
  const displayedMtdCustomers = useMemo(() => {
    const baseList =
      khataFilter === "pending"
        ? mtdSummary.customers.filter((c) => c.netBaki > 0)
        : mtdSummary.customers;
    return [...baseList].sort((a, b) => {
      if (khataSortBy === "billing") {
        if (b.billingMtd !== a.billingMtd) return b.billingMtd - a.billingMtd;
        return b.netBaki - a.netBaki;
      }
      if (khataSortBy === "name") return a.party.localeCompare(b.party);
      if (b.netBaki !== a.netBaki) return b.netBaki - a.netBaki;
      return b.billingMtd - a.billingMtd;
    });
  }, [mtdSummary.customers, khataFilter, khataSortBy]);
  const displayedPartyBalances = useMemo(() => {
    const baseList =
      khataFilter === "pending" ? partyBalances.filter((p) => p.netBalance > 0) : partyBalances;
    const billingMap = new Map(mtdSummary.customers.map((c) => [c.partyKey, c.billingMtd]));
    return [...baseList].sort((a, b) => {
      if (khataSortBy === "billing") {
        const diff = (billingMap.get(b.partyKey) ?? 0) - (billingMap.get(a.partyKey) ?? 0);
        if (diff !== 0) return diff;
      }
      if (khataSortBy === "name") return a.party.localeCompare(b.party);
      if (b.netBalance !== a.netBalance) return b.netBalance - a.netBalance;
      return b.lastUpdated.localeCompare(a.lastUpdated);
    });
  }, [partyBalances, mtdSummary.customers, khataFilter, khataSortBy]);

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

  function persistPartyPhone(party: string, phone: string) {
    const cleanPhone = normalizeWhatsAppPhone(phone);
    const key = party.trim().toLowerCase();
    if (!key || !cleanPhone) return;
    setPartyPhones((prev) => {
      const next = { ...prev, [key]: cleanPhone };
      try {
        localStorage.setItem("vv.partyPhones.v1", JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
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
    const url = buildEntryWhatsAppUrl(target.entry, target.billTotal, finalPhone);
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
    const rawTrim = rawProduct.trim();
    if (!rawTrim) return undefined;
    const sku = normalizeSkuKey(rawTrim);
    const lower = rawTrim.toLowerCase();
    return (
      stockRef.current.find(
        (s) =>
          s.sku === sku ||
          s.sku.toLowerCase() === lower ||
          s.label.toLowerCase() === lower,
      ) ??
      stockRef.current.find(
        (s) =>
          s.label.toLowerCase().includes(lower) ||
          s.sku.toLowerCase().includes(lower),
      )
    );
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

  async function parseAndAdd(
    text: string,
    options?: { resetClarify?: boolean; targetClarifyEntry?: Entry },
  ) {
    clearDictationTimer();
    dictationTrackerRef.current = { prevLen: 0, lastAt: 0, fastStreak: 0, burst: false };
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

    const clearInputAndReset = () => {
      transcriptBoxRef.current?.clear();
      if (textRef.current) textRef.current.value = "";
      setStatus("idle");
      parsingLockRef.current = false;
    };

    // Handle active voice follow-ups & explicit voice action commands locally with zero latency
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

    try {
      const requestParse = async (existing: Entry | null) => {
        const res = await fetch("/api/parse", {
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
                }
              : {
                  utterance: parseInput,
                  languageHint: selectedLangIdRef.current,
                  knownParties: knownPartiesPayload,
                  knownSkus: knownSkusPayload,
                },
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
        const queryResult = buildVoiceQueryAnswer(queryEntry);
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
        });
        transcriptBoxRef.current?.clear();
        if (textRef.current) {
          textRef.current.value = "";
        }
        setStatus("idle");
        speakHinglishSummary(queryResult.answer);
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
          speakHinglishSummary(spokenStock);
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
        setToast(
          isContinuation
            ? "Order update ho gaya — item add ho gaya."
            : stillUnsure
              ? "Entry update hui — ek aur sawaal baaki hai."
              : "Entry clear ho gayi, confirm kijiye.",
        );
        if (stillUnsure || handsFreeRef.current) {
          speakHinglishSummary(summarizeEntryForSpeech(patched, { stockSnapshot: stock }));
        }
        return;
      }

      const drafts = parsed.entries.map((rawParsed) => {
        const canonicalParty = rawParsed.party.trim()
          ? findCanonicalPartyName(rawParsed.party, knownPartyNames)
          : rawParsed.party;
        let resolvedEntry: ParsedEntry = { ...rawParsed, party: canonicalParty };

        // Reconcile single-target balance overrides (e.g. "Samir Bhai ka udhaar 20,000 kar do")
        // against existing confirmed Khata balance without affecting additive phrases ("khata me 7000").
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
      setEntries((prev) => [...drafts, ...prev]);
      setLastDraftMeta(drafts.length > 0 ? { id: drafts[0].id, at: Date.now() } : null);
      transcriptBoxRef.current?.clear();
      if (textRef.current) {
        textRef.current.value = "";
      }
      setStatus("idle");
      const unsure = drafts.some((d) => d.confidence < 0.6 || d.missing.length > 0);
      setToast(unsure ? "Entry bani hai — ek sawaal poochhna hai." : "Entry ban gayi, confirm kijiye.");
      if ((unsure || handsFreeRef.current) && parsed.entries.length > 0) {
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
  const handleQuickClarify = useCallback(
    (target: Entry, reply: string) => void parseAndAddRef.current(reply, { targetClarifyEntry: target }),
    [],
  );
  const handleTranscriptSubmit = useCallback(
    (text: string) => void parseAndAddRef.current(text),
    [],
  );

  function navigateTab(next: CounterScreen) {
    const nextIdx = COUNTER_TABS.indexOf(next);
    const prevIdx = prevTabIdxRef.current;
    setTabDirection(nextIdx >= prevIdx ? "right" : "left");
    prevTabIdxRef.current = nextIdx;
    setFilter(next);
  }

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
    <main className="min-h-screen pb-28 print:min-h-0 print:pb-0">
      <div className={billEntry ? "print:hidden" : ""}>
        {/* 1. Top Business Header */}
        <div className="mx-auto max-w-4xl px-3.5 pt-3.5 sm:px-6 print:hidden">
          <header className="glass-neo-card relative z-20 flex items-start justify-between gap-2 rounded-card px-3 py-3 sm:items-center sm:px-5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
              {shopLogo ? (
                <img
                  src={shopLogo}
                  alt={`${shopName || "Apni Dukaan"} logo`}
                  className="h-10 w-10 shrink-0 rounded-[11px] border-[1.5px] border-ink object-cover shadow-neo-sm"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-[11px] border-[1.5px] border-ink bg-cobalt text-white shadow-neo-sm"
                >
                  <StoreIcon size={20} />
                </div>
              )}
              <div className="min-w-0">
                <h1 className="truncate text-base font-extrabold leading-tight tracking-tight text-ink sm:text-lg">
                  {shopName || "Apni Dukaan"}
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-inkSoft">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <span
                      className={[
                        "h-2 w-2 shrink-0 rounded-full",
                        syncStatus === "synced"
                          ? "bg-emeraldPop"
                          : syncStatus === "offline"
                            ? "bg-[#DC2626]"
                            : "bg-saffron",
                      ].join(" ")}
                    />
                    <span
                      role="status"
                      aria-live="polite"
                      aria-label="Store synchronization status"
                      title={syncDetail || undefined}
                      className="font-semibold text-inkSoft"
                    >
                      {syncStatus === "syncing"
                        ? "Saving to cloud…"
                        : syncStatus === "synced"
                          ? "Saved to cloud"
                          : syncStatus === "pending"
                            ? syncDetail.toLowerCase().includes("cloud storage is not configured")
                              ? "Saved on this device; cloud sync not set up."
                              : "Saved on this device; cloud sync pending."
                            : syncStatus === "offline"
                              ? "Cloud sync failed; saved on this device."
                              : "Saved on this device"}
                    </span>
                  </span>
                  <span className="rounded-full border border-ink/25 bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-bold text-emeraldPop">
                    {storeBackend === "upstash"
                      ? "Cloud · Upstash"
                      : storeBackend === "turso"
                        ? "Cloud · Turso"
                        : "Local"}
                  </span>
                  <span className="rounded-full border border-ink/25 bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-bold text-cobalt">
                    Pro
                  </span>
                  {(syncStatus === "offline" ||
                    (syncStatus === "pending" &&
                      !syncDetail.toLowerCase().includes("cloud storage is not configured"))) && (
                    <button
                      type="button"
                      onClick={() => setSyncRetry((value) => value + 1)}
                      className="min-h-11 rounded-xl border-[1.5px] border-ink bg-[#FFF7ED] px-3 py-2 text-sm font-bold text-saffronDeep shadow-neo-sm hover:bg-white"
                    >
                      Retry sync
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div ref={langPopoverRef} className="relative shrink-0">
              <button
                type="button"
                aria-label="Select counter language"
                aria-expanded={showLangMenu}
                onClick={() => setShowLangMenu((v) => !v)}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border-[1.5px] border-ink bg-white px-3 py-2 text-sm font-bold text-ink shadow-neo-sm hover:bg-surface"
              >
                <GlobeIcon size={15} />
                <span className="max-w-[110px] truncate sm:max-w-none">{selectedLang.label}</span>
                <ChevronDownIcon size={14} className="text-inkSoft" />
              </button>
              {showLangMenu && (
                <div
                  role="radiogroup"
                  aria-label="Counter language"
                  className="absolute right-0 top-full z-40 mt-2 w-56 max-w-[calc(100vw-2rem)] space-y-1 rounded-xl border-[1.5px] border-ink bg-white p-1.5 shadow-neo"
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
                          "flex min-h-11 w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors",
                          active
                            ? "border border-ink bg-[#FFF7ED] font-extrabold text-saffronDeep"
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
          </header>
        </div>

        {/* 2. ABOVE MIC: Aaj + Till Date Summary Strip */}
        <div className="mx-auto max-w-4xl px-3.5 pt-3 sm:px-6 print:hidden">
          <div className="mb-1.5 flex items-center justify-between px-0.5">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-inkSoft">
              Aaj + Till Date Summary
            </span>
            <span className="text-[11px] font-bold text-emeraldPop">
              {hydrated && entries.length > 0 ? "Counter Active" : "Counter Ready"}
            </span>
          </div>
          {hydrated && (
            <section
              aria-label="Aaj ka Hisaab"
              className="grid grid-cols-3 gap-2 sm:gap-3"
            >
              <div className="glass-neo-card min-w-0 rounded-card px-2.5 py-2.5 sm:px-4 sm:py-3">
                <div className="flex items-center justify-between gap-1">
                  <p className="truncate text-xs font-bold text-inkSoft sm:text-sm">Aaj Billed</p>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-cobalt" />
                </div>
                <p className="mt-0.5 truncate font-mono text-lg font-extrabold tabular-nums text-ink sm:text-2xl">
                  ₹{dailySummary.salesBilledToday}
                </p>
                <p className="mt-0.5 truncate text-[11px] font-semibold text-inkSoft sm:text-xs">
                  Till Date ₹{mtdSummary.salesBilledTillDate}
                </p>
              </div>
              <div className="glass-neo-card min-w-0 rounded-card px-2.5 py-2.5 sm:px-4 sm:py-3">
                <div className="flex items-center justify-between gap-1">
                  <p className="text-xs font-bold text-inkSoft sm:text-sm">Aaj Udhaar</p>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-amberPop" />
                </div>
                <p className="mt-0.5 font-mono text-lg font-extrabold tabular-nums text-amberPop sm:text-2xl">
                  ₹{dailySummary.creditToday}
                </p>
                <p className="mt-0.5 text-[11px] font-bold text-ink sm:text-xs">
                  Kul Baki: <span className="font-mono">₹{dailySummary.totalOutstanding}</span>
                </p>
                <p className="text-[11px] font-semibold text-inkSoft sm:text-xs">
                  Till Date ₹{mtdSummary.creditTillDate}
                </p>
              </div>
              <div className="glass-neo-card min-w-0 rounded-card px-2.5 py-2.5 sm:px-4 sm:py-3">
                <div className="flex items-center justify-between gap-1">
                  <p className="truncate text-xs font-bold text-inkSoft sm:text-sm">Aaj Wasooli</p>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-emeraldPop" />
                </div>
                <p className="mt-0.5 truncate font-mono text-lg font-extrabold tabular-nums text-emeraldPop sm:text-2xl">
                  ₹{dailySummary.wasooliToday}
                </p>
                <p className="mt-0.5 truncate text-[11px] font-semibold text-inkSoft sm:text-xs">
                  Till Date ₹{mtdSummary.wasooliTillDate}
                </p>
              </div>
            </section>
          )}
        </div>

        {/* 3. MIDDLE: Full-Width Edge-to-Edge Box Mic Card */}
        <section
          aria-label="Voice entry"
          className="mt-3 w-full border-y-2 border-ink bg-white/90 py-3.5 shadow-[0_4px_0_rgba(17,24,39,0.08)] backdrop-blur-md sm:py-4 print:hidden"
        >
          <div className="mx-auto max-w-4xl px-3.5 sm:px-6">
            <div className="flex items-start gap-3 sm:gap-4">
              <div className="shrink-0 pt-0.5">
                <MicControl
                  listening={listening}
                  disabled={!mounted || status === "parsing"}
                  adapter={speechAdapter}
                  speechLang={selectedLang.speechLang}
                  autoStartKey={autoStartMicKey}
                  autoStopSilence
                  muted={muted}
                  onStart={() => {
                    setStatus("listening");
                    setErrorMsg("");
                  }}
                  onStop={() => setStatus((s) => (s === "listening" ? "idle" : s))}
                  onResult={(final, interim) => transcriptBoxRef.current?.set((final + interim).trim())}
                  onSessionEnd={(finalText) => {
                    if (finalText.trim()) void parseAndAdd(finalText);
                  }}
                  onError={(m) => {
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
                      }
                      return;
                    }
                    setErrorMsg(
                      m === "not-allowed"
                        ? "Microphone permission was denied. Allow it in browser site settings, reload, or type below."
                        : `Voice input failed (${m}). Check your connection and microphone permission, then retry or type below.`,
                    );
                    if (m !== "no-speech") setStatus("error");
                  }}
                />
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2">
                    <span className="text-sm font-extrabold text-ink">
                      {listening
                        ? "Sun raha hoon · Bolke ruk jaiye"
                        : status === "parsing"
                          ? "Samajh raha hoon…"
                          : "Auto-Voice Ready"}
                    </span>
                    <WaveIcon
                      size={16}
                      className={listening ? "text-cobalt" : "text-emeraldPop opacity-70"}
                    />
                  </div>
                  <span className="rounded-md border border-lineSoft bg-surface px-2 py-0.5 text-xs font-semibold text-inkSoft">
                    7 Languages
                  </span>
                </div>

                <div className="rounded-xl border-[1.5px] border-ink/25 bg-surface/85 px-3 py-2">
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
                parseAndAdd(readTyped());
              }}
            >
              {clarifyingEntry && (
                <div
                  role="status"
                  className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border-[1.5px] border-ink bg-[#FFF7ED] px-3.5 py-2.5 text-sm font-medium text-saffronDeep"
                >
                  <span>
                    Clarifying draft:{" "}
                    <strong className="font-bold">“{clarifyingEntry.source}”</strong>
                    {clarifyingEntry.clarification ? ` — ${clarifyingEntry.clarification}` : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => setClarifyingEntryId(null)}
                    className="min-h-11 shrink-0 rounded-xl border-[1.5px] border-ink bg-white px-4 py-2 text-sm font-bold text-ink hover:bg-surface"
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
                    className="min-h-12 w-full rounded-xl border-[1.5px] border-ink bg-white px-3.5 py-2.5 text-base text-ink placeholder:text-inkSoft"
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
                    className="inline-flex h-12 min-h-11 w-14 min-w-11 shrink-0 items-center justify-center rounded-xl border-[1.5px] border-ink bg-ink px-3 py-2 text-base font-extrabold text-white shadow-neo-sm hover:opacity-90 disabled:opacity-40"
                  >
                    OK
                  </button>
                </div>
                <button
                  type="button"
                  aria-expanded={showVoiceOptions}
                  onClick={() => setShowVoiceOptions((v) => !v)}
                  className="min-h-12 shrink-0 rounded-xl border-[1.5px] border-ink bg-surface px-3.5 py-2 text-sm font-bold text-ink hover:bg-white"
                >
                  {showVoiceOptions ? "Hide voice options" : "More voice options"}
                </button>
              </div>

              {dictationPending && (
                <p className="mt-1.5 text-sm font-semibold text-saffronDeep">
                  Voice dictation detect hua — rukne par apne aap process hoga (turant karne ke liye OK dabayein)
                </p>
              )}

              {showVoiceOptions && (
                <div className="mt-3 space-y-3 rounded-xl border-[1.5px] border-ink bg-surface p-4 text-sm">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <span className="inline-flex min-h-11 items-center gap-2 rounded-xl border-[1.5px] border-ink bg-[#DCFCE7] px-3 py-2 font-bold text-[#047857]">
                      Voice &amp; Wispr dictation: Auto-active
                    </span>

                    <label className="inline-flex min-h-11 cursor-pointer items-center gap-3 font-semibold text-ink">
                      <input
                        type="checkbox"
                        checked={handsFree}
                        onChange={(e) => setHandsFree(e.target.checked)}
                        className="h-6 w-6 rounded border-ink accent-saffron"
                      />
                      <span>Hands-free mode</span>
                    </label>

                    <button
                      type="button"
                      aria-expanded={showDictionary}
                      onClick={() => setShowDictionary((v) => !v)}
                      className="min-h-11 rounded-xl border-[1.5px] border-ink bg-white px-3 py-2 text-sm font-bold text-ink hover:bg-surface"
                    >
                      Kirana terms for Wispr Flow
                    </button>

                    {mounted && cloudAiEnabled && (
                      <button
                        type="button"
                        aria-pressed={usingWhisper}
                        onClick={() => setUseWhisperFallback((v) => !v)}
                        disabled={!webSpeechSupported}
                        className={[
                          "min-h-11 rounded-xl border-[1.5px] border-ink px-3 py-2 text-sm font-bold transition-colors",
                          usingWhisper
                            ? "bg-[#FFF7ED] text-saffronDeep shadow-neo-sm"
                            : "bg-white text-inkSoft hover:text-ink",
                        ].join(" ")}
                      >
                        {usingWhisper ? "Whisper fallback ON" : "Whisper fallback"}
                      </button>
                    )}
                  </div>

                  <p className="text-sm text-inkSoft">
                    Box Mic upar hai, ya box mein Wispr Flow / device dictation se seedha bolein — speech pause hone par apne aap process hogi. Manual typing ke liye OK dabayein.
                  </p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-inkSoft">
                    <span>
                      Whisper fallback:{" "}
                      <strong className="text-ink">
                        {!mounted ? "Checking…" : usingWhisper ? "On" : cloudAiEnabled ? "Ready" : "Offline"}
                      </strong>
                    </span>
                    <span>
                      Offline fallback:{" "}
                      <strong className="text-ink">{lastDegraded ? "Active" : "Ready"}</strong>
                    </span>
                  </div>

                  {showDictionary && (
                    <div className="rounded-xl border-[1.5px] border-ink bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-ink">
                          Copy these Hinglish kirana terms into Wispr Flow yourself
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(KIRANA_DICTIONARY_TERMS.join(", "));
                            setToast("Kirana dictionary copied.");
                          }}
                          className="min-h-11 rounded-xl border-[1.5px] border-ink bg-surface px-3.5 py-2 text-sm font-bold text-ink hover:bg-white"
                        >
                          Copy dictionary
                        </button>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {KIRANA_DICTIONARY_TERMS.map((term) => (
                          <span
                            key={term}
                            className="rounded-full border border-ink/30 bg-surface px-2.5 py-0.5 text-xs font-semibold text-inkSoft"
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
                              clearDictationTimer();
                              dictationTrackerRef.current = { prevLen: 0, lastAt: 0, fastStreak: 0, burst: false };
                              if (textRef.current) {
                                textRef.current.value = snippet;
                                textRef.current.focus();
                              }
                            }}
                            className="min-h-11 rounded-xl border-[1.5px] border-ink bg-surface px-3.5 py-2 text-left text-sm font-semibold text-ink hover:bg-[#FFF7ED]"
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

            {status === "error" && (
              <div
                role="alert"
                className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border-[1.5px] border-[#DC2626] bg-[#FEF2F2] p-3 text-sm font-semibold text-[#991B1B]"
              >
                <span>{errorMsg} — dobara koshish kijiye.</span>
              </div>
            )}
          </div>
        </section>

        {/* 4. LOWER DYNAMIC SCREEN WORKSPACE */}
        <div className="mx-auto max-w-4xl px-3.5 pt-4 sm:px-6 print:max-w-none print:p-0">
          {voiceAnswer && (
            <section
              role="region"
              aria-label="Voice assistant answer"
              className="glass-neo-card mb-3.5 rounded-card p-4 print:hidden"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-extrabold uppercase tracking-wider text-cobalt">
                    Voice Q&amp;A •{" "}
                    {voiceAnswer.kind === "party_balance"
                      ? "Khata Balance"
                      : voiceAnswer.kind === "stock_level"
                        ? "Stock Check"
                        : "Daily Hisaab"}
                  </p>
                  <p className="mt-1 text-xs font-medium text-inkSoft">&ldquo;{voiceAnswer.question}&rdquo;</p>
                  <p className="mt-1 text-base font-extrabold text-ink">{voiceAnswer.answer}</p>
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
                      className="min-h-11 rounded-xl border-[1.5px] border-ink bg-saffron px-3.5 py-2 text-sm font-bold text-white shadow-neo-sm hover:bg-saffronDeep"
                    >
                      + Add &ldquo;{voiceAnswer.missingSku}&rdquo; SKU
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => speakHinglishSummary(voiceAnswer.answer)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border-[1.5px] border-ink bg-white px-4 py-2 text-sm font-bold text-ink hover:bg-surface"
                  >
                    <VolumeIcon size={15} />
                    <span>Speak</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss voice answer"
                    onClick={() => {
                      setVoiceAnswer(null);
                      setPendingMissingSku(null);
                      setAwaitingStockSkuQuery(null);
                    }}
                    className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border-[1.5px] border-ink bg-white px-3 py-2 text-base font-bold text-inkSoft hover:text-ink"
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
              className="glass-neo-card mb-3.5 rounded-card border-emeraldPop bg-[#ECFDF5] p-4 print:hidden"
            >
              <p className="text-xs font-extrabold uppercase tracking-wider text-emeraldPop">
                WhatsApp Bill Confirmation
              </p>
              <p className="mt-1 text-base font-extrabold text-ink">
                {pendingWhatsAppConfirm.party}
                {pendingWhatsAppConfirm.amount ? ` · ₹${pendingWhatsAppConfirm.amount}` : ""}
              </p>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <div className="min-w-[180px] flex-1">
                  <label htmlFor="wa-contact-phone" className="block text-xs font-bold text-inkSoft">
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
                    className="mt-1 min-h-11 w-full rounded-xl border-[1.5px] border-ink bg-white px-3 py-2 text-sm text-ink"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => openConfirmedWhatsApp(pendingWhatsAppConfirm)}
                  className="min-h-11 rounded-xl border-[1.5px] border-ink bg-emeraldPop px-4 py-2 text-sm font-extrabold text-white shadow-neo-sm hover:opacity-95"
                >
                  Confirm &amp; Open WhatsApp ↗
                </button>
                <button
                  type="button"
                  onClick={() => setPendingWhatsAppConfirm(null)}
                  className="min-h-11 rounded-xl border-[1.5px] border-ink bg-white px-3.5 py-2 text-sm font-bold text-ink hover:bg-surface"
                >
                  Cancel
                </button>
              </div>
            </section>
          )}

          {blockedWhatsAppUrl && (
            <div
              role="status"
              className="mb-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border-[1.5px] border-ink bg-[#DCFCE7] px-4 py-2.5 text-sm font-semibold text-[#047857] print:hidden"
            >
              <span>Popup block hua — WhatsApp yahan se kholein:</span>
              <div className="flex items-center gap-2">
                <a
                  href={blockedWhatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setBlockedWhatsAppUrl("")}
                  className="inline-flex min-h-11 items-center rounded-xl border-[1.5px] border-ink bg-emeraldPop px-4 py-2 text-sm font-bold text-white"
                >
                  Open WhatsApp ↗
                </a>
                <button
                  type="button"
                  aria-label="Close WhatsApp link"
                  onClick={() => setBlockedWhatsAppUrl("")}
                  className="min-h-11 min-w-11 rounded-xl border border-ink/30 bg-white px-2 text-sm font-bold text-ink"
                >
                  ×
                </button>
              </div>
            </div>
          )}

          {stockHydrated && lowStockItems.length > 0 && filter !== "stock" && filter !== "setup" && (
            <div
              aria-label="Low stock alert"
              className="glass-neo-soft mb-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-card bg-[#FFF7ED] px-4 py-3 text-sm print:hidden"
            >
              <div className="flex flex-wrap items-center gap-2 font-bold text-saffronDeep">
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
                  className="inline-flex min-h-11 items-center rounded-xl border-[1.5px] border-ink bg-[#DCFCE7] px-3.5 py-2 text-sm font-bold text-[#047857] hover:opacity-95"
                >
                  Reorder on WhatsApp
                </a>
                <button
                  type="button"
                  onClick={() => navigateTab("stock")}
                  className="min-h-11 rounded-xl border-[1.5px] border-ink bg-white px-3.5 py-2 text-sm font-bold text-saffronDeep hover:bg-surface"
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
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
                  <h2 className="sr-only">Entries</h2>
                  <div className="flex flex-wrap items-center gap-2">
                    {(["all", "order", "ledger"] as const).map((sf) => (
                      <button
                        key={sf}
                        type="button"
                        onClick={() => setSubFilter(sf)}
                        className={[
                          "min-h-11 rounded-full border-[1.5px] border-ink px-4 py-2 text-sm font-bold transition-colors",
                          subFilter === sf
                            ? "bg-ink text-white shadow-neo-sm"
                            : "bg-white/85 text-inkSoft hover:text-ink",
                        ].join(" ")}
                      >
                        {sf === "all" ? "Sab" : sf === "order" ? "Orders" : "Udhaar / Wasooli"}
                      </button>
                    ))}
                  </div>
                  {selectedPartyKey && (
                    <span className="inline-flex items-center gap-1 rounded-full border-[1.5px] border-ink bg-[#FFF7ED] py-0.5 pl-3.5 pr-1 text-sm font-bold text-saffronDeep">
                      <span>
                        Party: {partyBalances.find((p) => p.partyKey === selectedPartyKey)?.party ?? selectedPartyKey}
                      </span>
                      <button
                        type="button"
                        aria-label="Clear party filter"
                        onClick={() => setSelectedPartyKey(null)}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-base font-bold hover:opacity-75"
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
                  className="glass-neo-card mb-4 animate-pulse space-y-2 rounded-card p-4"
                >
                  <div className="flex items-center justify-between">
                    <div className="h-4 w-28 rounded bg-lineSoft" />
                    <span className="text-xs font-medium text-inkSoft">Aapki baat samajh raha hoon…</span>
                  </div>
                  <div className="h-5 w-3/4 rounded bg-lineSoft/70" />
                  <div className="h-4 w-1/2 rounded bg-lineSoft/50" />
                </div>
              )}

              {!hydrated ? null : filter === "setup" ? (
                <section aria-label="Setup" className="space-y-4">
                  <div className="glass-neo-card rounded-card p-4 sm:p-5">
                    <h2 className="text-base font-extrabold text-ink">Business Profile &amp; Custom Logo</h2>
                    <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                      <div className="flex-1">
                        <label htmlFor="setup-business-name" className="block text-sm font-bold text-inkSoft">
                          Business name
                        </label>
                        <input
                          id="setup-business-name"
                          type="text"
                          aria-label="Business name"
                          value={shopName}
                          onChange={(e) => setShopName(e.target.value)}
                          maxLength={60}
                          className="mt-1 min-h-11 w-full rounded-xl border-[1.5px] border-ink bg-white px-3.5 py-2 text-base font-bold text-ink"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <label
                          htmlFor="shop-logo-upload"
                          className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border-[1.5px] border-ink bg-surface px-4 py-2 text-sm font-bold text-ink shadow-neo-sm hover:bg-white"
                        >
                          <UploadIcon size={16} />
                          <span>{shopLogo ? "Change Logo" : "Upload Logo"}</span>
                        </label>
                        <input
                          id="shop-logo-upload"
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0] ?? null;
                            void handleLogoUpload(file);
                            e.target.value = "";
                          }}
                        />
                        {shopLogo && (
                          <button
                            type="button"
                            onClick={() => setShopLogo("")}
                            className="min-h-11 rounded-xl border-[1.5px] border-ink bg-white px-3.5 py-2 text-sm font-bold text-[#991B1B]"
                          >
                            Remove logo
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="glass-neo-card rounded-card p-4 sm:p-5">
                    <h2 className="text-base font-extrabold text-ink">Counter Voice Language</h2>
                    <p className="mt-1 text-sm text-inkSoft">
                      Select primary language for voice recognition &amp; spoken confirmations:
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {SUPPORTED_LANGUAGES.map((lang) => {
                        const active = lang.id === selectedLangId;
                        return (
                          <button
                            key={lang.id}
                            type="button"
                            onClick={() => {
                              setSelectedLangId(lang.id);
                              setLangMicHint("");
                              setErrorMsg("");
                            }}
                            className={[
                              "min-h-11 rounded-xl border-[1.5px] border-ink px-3.5 py-2 text-sm font-bold transition-colors",
                              active
                                ? "bg-saffron text-white shadow-neo-sm"
                                : "bg-white text-ink hover:bg-surface",
                            ].join(" ")}
                          >
                            {lang.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="glass-neo-card rounded-card p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-extrabold text-ink">Voice &amp; Oral Readback</h2>
                        <p className="mt-0.5 text-sm text-inkSoft">
                          Confirmations, Q&amp;A answers, and clarifications speak aloud automatically.
                        </p>
                      </div>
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
                        className="inline-flex min-h-12 items-center gap-2 rounded-xl border-[1.5px] border-ink bg-white px-4 py-2.5 text-sm font-bold text-ink shadow-neo-sm hover:bg-surface"
                      >
                        <VolumeIcon size={16} />
                        <span>{muted ? "Read answers aloud: Off" : "Read answers aloud: On"}</span>
                      </button>
                    </div>

                    <details className="mt-3 rounded-xl border-[1.5px] border-ink bg-surface">
                      <summary className="min-h-12 cursor-pointer px-4 py-3 text-sm font-bold text-ink">
                        Voice &amp; counter diagnostics
                      </summary>
                      <div className="space-y-3 border-t border-ink/20 p-4">
                        <div className="flex flex-wrap items-center gap-3 text-sm text-inkSoft">
                          <span>
                            Counter parser:{" "}
                            {cloudAiEnabled && !lastDegraded ? "Cloud + offline backup" : "Offline fallback"}
                          </span>
                          {lastParseMs !== null && (
                            <span aria-label={`Last parse latency ${lastParseMs}ms`} className="font-medium">
                              Last response: {lastParseMs} ms{lastDegraded ? " · fallback used" : ""}
                            </span>
                          )}
                          {hydrated && (
                            <span aria-label="No-edit accuracy" className="font-medium">
                              No-edit accuracy:{" "}
                              {noEditMetrics.pct !== null
                                ? `${noEditMetrics.pct}% (${noEditMetrics.unedited}/${noEditMetrics.total})`
                                : "—"}
                            </span>
                          )}
                        </div>

                        <div className="grid gap-2.5 sm:grid-cols-2">
                          <div className="rounded-xl border-[1.5px] border-ink/25 bg-white p-3 text-sm">
                            <p className="font-bold text-ink">Whisper fallback status</p>
                            <p className="mt-0.5 text-inkSoft">
                              {!mounted
                                ? "Voice fallback check ho raha hai…"
                                : cloudAiEnabled
                                  ? usingWhisper
                                    ? "Active — browser voice blocked hone par audio upload chal raha hai."
                                    : "Ready — browser voice na chale toh audio backup apne aap chalega."
                                  : "Offline — microphone unavailable; type an entry or use device dictation."}
                            </p>
                          </div>
                          <div className="rounded-xl border-[1.5px] border-ink/25 bg-white p-3 text-sm">
                            <p className="font-bold text-ink">Offline fallback status</p>
                            <p className="mt-0.5 text-inkSoft">
                              {lastDegraded
                                ? "Active — network slow hone par turant local parser chala."
                                : cloudAiEnabled
                                  ? "Ready — slow network par instant offline parser sambhal lega."
                                  : "Active — bina internet ke bhi local offline parser chal raha hai."}
                            </p>
                          </div>
                        </div>
                      </div>
                    </details>
                  </div>

                  <div className="glass-neo-card flex flex-wrap items-center justify-between gap-3 rounded-card p-4 sm:p-5">
                    <div className="flex items-center gap-3">
                      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border-[1.5px] border-ink bg-[#DCFCE7] text-emeraldPop">
                        <ShieldIcon size={18} />
                      </div>
                      <div>
                        <h2 className="text-base font-extrabold text-ink">Cloud Sync &amp; Subscription</h2>
                        <p className="text-sm text-inkSoft">
                          Backend: <strong>{storeBackend}</strong> · {syncDetail || "Saved locally on this device"}
                        </p>
                      </div>
                    </div>
                    <span className="rounded-full border-[1.5px] border-ink bg-[#EFF6FF] px-3 py-1 text-xs font-extrabold text-cobalt">
                      VyaparVani Pro
                    </span>
                  </div>
                </section>
              ) : filter === "stock" ? (
                <div className="space-y-5">
                  {stockHydrated && (
                    <section
                      aria-label="Stock pulse"
                      className="glass-neo-card rounded-card p-4 sm:p-5 print:hidden"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-base font-extrabold text-ink">Stock &amp; Rate Card</h2>
                          <span className="rounded-full border border-ink/25 bg-surface px-2.5 py-0.5 text-xs font-bold text-inkSoft">
                            {stock.length} SKUs tracked
                          </span>
                          {lowStockItems.map((item) => (
                            <span
                              key={item.sku}
                              className="rounded-full border border-ink bg-[#FFF7ED] px-2.5 py-0.5 text-xs font-bold text-saffronDeep"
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
                              className="inline-flex min-h-11 items-center rounded-xl border-[1.5px] border-ink bg-[#DCFCE7] px-3.5 py-2 text-sm font-bold text-[#047857] hover:opacity-95"
                            >
                              Reorder on WhatsApp
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setNewSkuName("");
                              setNewSkuQty("");
                              setNewSkuPrice("");
                              setNewSkuUnit("kg");
                              setNewSkuError("");
                              setShowAddSku((v) => !v);
                            }}
                            className="min-h-11 rounded-xl border-[1.5px] border-ink bg-saffron px-3.5 py-2 text-sm font-bold text-white shadow-neo-sm hover:bg-saffronDeep"
                          >
                            {showAddSku ? "Close Add SKU" : "+ Add SKU"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setStock(DEFAULT_STOCK.map((s) => ({ ...s })));
                              setToast("Default kirana stock & rates reset ho gaye.");
                            }}
                            className="min-h-11 rounded-xl border-[1.5px] border-ink bg-white px-3.5 py-2 text-sm font-bold text-ink hover:bg-surface"
                          >
                            Reset stock
                          </button>
                        </div>
                      </div>

                      <p className="mt-2 text-sm text-inkSoft">
                        Order confirm karne par stock automatically kam hota hai; rates edit karein ya
                        boliye: “10 kg chawal stock mein add karo” ya “chawal ka stock 200 kg kar do”.
                      </p>

                      {showAddSku && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const trimmedName = newSkuName.trim();
                            const parsedQty = Number(newSkuQty);
                            const parsedPrice = Number(newSkuPrice);
                            if (
                              !trimmedName ||
                              newSkuQty.trim() === "" ||
                              !Number.isFinite(parsedQty) ||
                              parsedQty < 0 ||
                              newSkuPrice.trim() === "" ||
                              !Number.isFinite(parsedPrice) ||
                              parsedPrice < 0
                            ) {
                              setNewSkuError("Item name, Qty aur Rate teeno bhariye.");
                              return;
                            }
                            setStock((prev) =>
                              addCustomSku(prev, {
                                label: trimmedName,
                                quantity: parsedQty,
                                unit: newSkuUnit,
                                unitPrice: parsedPrice,
                              }),
                            );
                            setToast(`${trimmedName} SKU rate card mein add ho gaya.`);
                            setNewSkuName("");
                            setNewSkuQty("");
                            setNewSkuPrice("");
                            setNewSkuUnit("kg");
                            setNewSkuError("");
                            setShowAddSku(false);
                          }}
                          className="mt-3 grid grid-cols-1 gap-3 rounded-xl border-[1.5px] border-ink bg-surface p-3.5 text-sm sm:grid-cols-5"
                        >
                          <div className="sm:col-span-2">
                            <label htmlFor="new-sku-name" className="block text-sm font-bold text-inkSoft">
                              Item name
                            </label>
                            <input
                              id="new-sku-name"
                              type="text"
                              aria-label="New SKU name"
                              value={newSkuName}
                              onChange={(e) => {
                                setNewSkuName(e.target.value);
                                setNewSkuError("");
                              }}
                              className="mt-1 min-h-11 w-full rounded-xl border-[1.5px] border-ink bg-white px-3 py-2 text-base text-ink"
                            />
                          </div>
                          <div>
                            <label htmlFor="new-sku-qty" className="block text-sm font-bold text-inkSoft">
                              Qty
                            </label>
                            <input
                              id="new-sku-qty"
                              type="number"
                              min="0"
                              step="0.5"
                              aria-label="New SKU quantity"
                              value={newSkuQty}
                              onChange={(e) => {
                                setNewSkuQty(e.target.value);
                                setNewSkuError("");
                              }}
                              className="mt-1 min-h-11 w-full rounded-xl border-[1.5px] border-ink bg-white px-3 py-2 text-base text-ink"
                            />
                          </div>
                          <div>
                            <label htmlFor="new-sku-rate" className="block text-sm font-bold text-inkSoft">
                              Rate (₹)
                            </label>
                            <input
                              id="new-sku-rate"
                              type="number"
                              min="0"
                              aria-label="New SKU rate"
                              value={newSkuPrice}
                              onChange={(e) => {
                                setNewSkuPrice(e.target.value);
                                setNewSkuError("");
                              }}
                              className="mt-1 min-h-11 w-full rounded-xl border-[1.5px] border-ink bg-white px-3 py-2 text-base text-ink"
                            />
                          </div>
                          <div className="flex items-end gap-2">
                            <div className="w-20">
                              <label htmlFor="new-sku-unit" className="block text-sm font-bold text-inkSoft">
                                Unit
                              </label>
                              <input
                                id="new-sku-unit"
                                type="text"
                                aria-label="New SKU unit"
                                value={newSkuUnit}
                                onChange={(e) => setNewSkuUnit(e.target.value)}
                                className="mt-1 min-h-11 w-full rounded-xl border-[1.5px] border-ink bg-white px-3 py-2 text-base text-ink"
                              />
                            </div>
                            <button
                              type="submit"
                              className="min-h-11 flex-1 rounded-xl border-[1.5px] border-ink bg-ink px-3 py-2 text-sm font-extrabold text-white shadow-neo-sm"
                            >
                              Save
                            </button>
                          </div>
                          {newSkuError && (
                            <p role="alert" className="text-sm font-semibold text-[#991B1B] sm:col-span-5">
                              {newSkuError}
                            </p>
                          )}
                        </form>
                      )}

                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4">
                        {stock.map((item) => {
                          const isLow = item.quantity <= item.lowThreshold;
                          return (
                            <div
                              key={item.sku}
                              className={[
                                "rounded-card border-[1.5px] p-3.5 text-sm shadow-neo-sm",
                                isLow
                                  ? "border-saffron bg-[#FFF7ED]"
                                  : "border-ink bg-surface",
                              ].join(" ")}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-extrabold text-ink">{item.sku}</span>
                                {isLow && (
                                  <span className="rounded border border-ink bg-saffron px-2 py-0.5 text-xs font-bold text-white">
                                    Low
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-base font-extrabold text-ink">
                                {item.quantity} {item.unit}
                              </p>
                              <label className="mt-2 flex items-center gap-1.5 text-sm text-inkSoft">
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
                                  className="min-h-11 w-20 rounded-xl border-[1.5px] border-ink bg-white px-2.5 py-2 font-mono text-base text-ink"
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
                                className="mt-2.5 min-h-11 w-full rounded-xl border-[1.5px] border-ink bg-white px-3 py-2 text-sm font-bold text-ink hover:bg-surface"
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
                  <div className="glass-neo-card space-y-4 rounded-card p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/20 pb-3">
                      <div>
                        <h2 className="text-base font-extrabold uppercase tracking-wider text-ink">
                          Aaj ka Galla Close ({dailySummary.todayIso})
                        </h2>
                        <p className="mt-1 text-sm text-inkSoft">
                          {dailySummary.confirmedCount} confirmed entries ({dailySummary.ordersCount} orders) •{" "}
                          Low stock alerts: {dailySummary.lowStockCount}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2 print:hidden">
                        <button
                          type="button"
                          onClick={downloadDayCloseCsv}
                          className="min-h-11 rounded-xl border-[1.5px] border-ink bg-ink px-4 py-2.5 text-sm font-bold text-white shadow-neo-sm hover:opacity-90"
                        >
                          Download Day Close CSV
                        </button>
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="min-h-11 rounded-xl border-[1.5px] border-ink bg-white px-4 py-2.5 text-sm font-bold text-ink hover:bg-surface"
                        >
                          Print Day Register
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4">
                      <div className="rounded-xl border-[1.5px] border-ink/25 bg-surface p-3.5">
                        <p className="text-sm text-inkSoft">Total Sales Billed</p>
                        <p className="mt-1 font-mono text-xl font-extrabold text-ink">
                          ₹{dailySummary.salesBilledToday}
                        </p>
                      </div>
                      <div className="rounded-xl border-[1.5px] border-ink/25 bg-surface p-3.5">
                        <p className="text-sm text-inkSoft">Total Udhaar Given</p>
                        <p className="mt-1 font-mono text-xl font-extrabold text-saffronDeep">
                          ₹{dailySummary.creditToday}
                        </p>
                      </div>
                      <div className="rounded-xl border-[1.5px] border-ink/25 bg-surface p-3.5">
                        <p className="text-sm text-inkSoft">Total Wasooli</p>
                        <p className="mt-1 font-mono text-xl font-extrabold text-emeraldPop">
                          ₹{dailySummary.wasooliToday}
                        </p>
                      </div>
                      <div className="rounded-xl border-[1.5px] border-ink/25 bg-surface p-3.5">
                        <p className="text-sm text-inkSoft">Net Udhaar Pending</p>
                        <p className="mt-1 font-mono text-xl font-extrabold text-ink">
                          ₹{dailySummary.totalOutstanding}
                        </p>
                      </div>
                    </div>

                    {confirmedOrderItemsCount > 0 && (
                      <div className="flex flex-wrap items-center gap-2 border-t border-ink/20 pt-3 print:hidden">
                        <button
                          type="button"
                          onClick={downloadDistributorCsv}
                          className="min-h-11 rounded-xl border-[1.5px] border-ink bg-surface px-4 py-2.5 text-sm font-bold text-ink hover:bg-white"
                        >
                          Distributor Order Sheet (CSV)
                        </button>
                        <button
                          type="button"
                          onClick={copyDistributorCsv}
                          className="min-h-11 rounded-xl border-[1.5px] border-ink bg-white px-4 py-2.5 text-sm font-bold text-inkSoft hover:bg-surface"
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
                        <ul className="divide-y divide-ink/15 rounded-xl border-[1.5px] border-ink/25 bg-surface text-xs">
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
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-lg font-extrabold text-ink">Khata (Parties) &amp; MTD</h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex rounded-xl border-[1.5px] border-ink bg-white p-1">
                        <button
                          type="button"
                          onClick={() => setKhataFilter("all")}
                          className={[
                            "min-h-11 rounded-lg px-3 py-1.5 text-sm font-bold transition-colors",
                            khataFilter === "all" ? "bg-ink text-white" : "text-inkSoft hover:text-ink",
                          ].join(" ")}
                        >
                          All Parties
                        </button>
                        <button
                          type="button"
                          onClick={() => setKhataFilter("pending")}
                          className={[
                            "min-h-11 rounded-lg px-3 py-1.5 text-sm font-bold transition-colors",
                            khataFilter === "pending"
                              ? "bg-saffron text-white"
                              : "text-inkSoft hover:text-ink",
                          ].join(" ")}
                        >
                          Pending Only
                        </button>
                      </div>
                      <label className="inline-flex items-center gap-1.5">
                        <span className="sr-only">Sort Khata customers</span>
                        <SortIcon size={15} className="text-inkSoft" />
                        <select
                          aria-label="Sort Khata customers"
                          value={khataSortBy}
                          onChange={(e) =>
                            setKhataSortBy(e.target.value as "baki" | "billing" | "name")
                          }
                          className="min-h-11 rounded-xl border-[1.5px] border-ink bg-white px-3 py-2 text-sm font-bold text-ink"
                        >
                          <option value="baki">Sort: Highest Baki</option>
                          <option value="billing">Sort: MTD Billing</option>
                          <option value="name">Sort: Name A–Z</option>
                        </select>
                      </label>
                    </div>
                  </div>

                  {/* MTD Summary inside Khaata */}
                  <section
                    aria-label="MTD Summary"
                    className="grid grid-cols-3 gap-2 sm:gap-3"
                  >
                    <div className="glass-neo-card min-w-0 rounded-card p-3 sm:p-3.5">
                      <p className="text-xs font-bold text-inkSoft">
                        Billing ({mtdSummary.monthLabel})
                      </p>
                      <p className="mt-1 font-mono text-lg font-extrabold tabular-nums text-cobalt sm:text-xl">
                        ₹{mtdSummary.billingMtd}
                      </p>
                    </div>
                    <div className="glass-neo-card min-w-0 rounded-card p-3 sm:p-3.5">
                      <p className="text-xs font-bold text-inkSoft">
                        Udhaar ({mtdSummary.monthLabel})
                      </p>
                      <p className="mt-1 font-mono text-lg font-extrabold tabular-nums text-amberPop sm:text-xl">
                        ₹{mtdSummary.udhaarMtd}
                      </p>
                    </div>
                    <div className="glass-neo-card min-w-0 rounded-card p-3 sm:p-3.5">
                      <p className="text-xs font-bold text-inkSoft">
                        Wasooli ({mtdSummary.monthLabel})
                      </p>
                      <p className="mt-1 font-mono text-lg font-extrabold tabular-nums text-emeraldPop sm:text-xl">
                        ₹{mtdSummary.wasooliMtd}
                      </p>
                    </div>
                  </section>

                  {/* Customer-Sorted MTD Ledger Table */}
                  {displayedMtdCustomers.length > 0 && (
                    <section
                      aria-label="MTD Customer Ledger"
                      className="glass-neo-card rounded-card p-3.5 sm:p-4"
                    >
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-ink/15 pb-2">
                        <span className="text-xs font-extrabold uppercase tracking-wider text-inkSoft">
                          MTD Customer-Sorted Breakdown ({mtdSummary.monthLabel})
                        </span>
                        <span className="text-xs font-bold text-ink">
                          {displayedMtdCustomers.length} customers
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left text-xs sm:text-sm">
                          <thead>
                            <tr className="border-b border-ink/15 text-[11px] font-extrabold uppercase tracking-wide text-inkSoft">
                              <th className="py-2 pr-2">Customer</th>
                              <th className="py-2 px-1 text-right">Billing</th>
                              <th className="py-2 px-1 text-right">Udhaar</th>
                              <th className="py-2 pl-1 text-right">Wasooli</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-ink/10">
                            {displayedMtdCustomers.map((row: CustomerMtdRow, idx) => (
                              <tr key={row.partyKey}>
                                <td className="py-2.5 pr-2">
                                  <div className="font-bold text-ink">
                                    {idx + 1}. {row.party}
                                  </div>
                                  <div className="text-[11px] font-semibold text-amberPop">
                                    {row.netBaki > 0
                                      ? `Net Baki ₹${row.netBaki}`
                                      : row.netBaki === 0
                                        ? "Settled"
                                        : `Advance ₹${Math.abs(row.netBaki)}`}
                                  </div>
                                </td>
                                <td className="whitespace-nowrap px-1 py-2.5 text-right font-mono font-bold tabular-nums text-ink">
                                  ₹{row.billingMtd}
                                </td>
                                <td className="whitespace-nowrap px-1 py-2.5 text-right font-mono font-bold tabular-nums text-amberPop">
                                  ₹{row.udhaarMtd}
                                </td>
                                <td className="whitespace-nowrap py-2.5 pl-1 text-right font-mono font-bold tabular-nums text-emeraldPop">
                                  ₹{row.wasooliMtd}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  )}

                  {displayedPartyBalances.length === 0 ? (
                    <div className="glass-neo-card rounded-card p-8 text-center">
                      <p className="text-base font-bold text-ink">
                        Abhi kisi party ka confirmed khata nahi hai.
                      </p>
                      <p className="mt-1 text-sm text-inkSoft">
                        Udhaar ya wasooli entry confirm karne par party-wise net balance aur MTD breakdown yahan dikhega.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {displayedPartyBalances.map((summary) => (
                        <article
                          key={summary.partyKey}
                          aria-label={`Khata summary for ${summary.party}`}
                          className="glass-neo-card rounded-card p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h3 className="text-base font-extrabold text-ink">{summary.party}</h3>
                              <p className="mt-0.5 text-sm text-inkSoft">
                                Udhaar diya: ₹{summary.creditTotal} • Wasooli: ₹{summary.paidTotal} •{" "}
                                {summary.entryCount} confirmed
                              </p>
                            </div>
                            <span
                              className={[
                                "rounded-full border border-ink px-3 py-1 text-sm font-bold",
                                summary.netBalance > 0
                                  ? "bg-[#FFF7ED] text-saffronDeep"
                                  : summary.netBalance === 0
                                    ? "bg-[#DCFCE7] text-[#047857]"
                                    : "bg-[#EFF6FF] text-cobalt",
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
                                navigateTab("all");
                              }}
                              className="min-h-11 rounded-xl border-[1.5px] border-ink bg-surface px-4 py-2 text-sm font-bold text-ink hover:bg-white"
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
                                className="min-h-11 rounded-xl border-[1.5px] border-ink bg-ink px-4 py-2 text-sm font-bold text-white shadow-neo-sm hover:opacity-90"
                              >
                                Wasooli record karo
                              </button>
                            )}
                            <a
                              href={buildKhataWhatsAppUrl(summary)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-11 items-center rounded-xl border-[1.5px] border-ink bg-[#DCFCE7] px-4 py-2 text-sm font-bold text-[#047857] hover:opacity-95"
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
                <div className="flex flex-col items-center justify-center py-10 text-center">
                  <div className="glass-neo-soft grid h-12 w-12 place-items-center rounded-xl text-cobalt">
                    <WaveIcon size={22} />
                  </div>
                  <p className="mt-3 text-base font-extrabold text-ink">Counter Ready</p>
                  <p className="mt-1 max-w-xs text-sm text-inkSoft">
                    Box Mic dabake boliye — ya Ask AI se bill, khaata aur stock action chuniye.
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  {todayEntries.length > 0 && (
                    <section aria-label="Aaj ki entries" className="space-y-3">
                      <div className="flex items-center justify-between border-b border-ink/20 pb-1.5">
                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-inkSoft">Aaj</h3>
                        <span className="text-xs font-bold text-inkSoft">{todayEntries.length}</span>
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
                      <div className="flex items-center justify-between border-b border-ink/20 pb-1.5">
                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-inkSoft">
                          Pichhle din
                        </h3>
                        <span className="text-xs font-bold text-inkSoft">{earlierEntries.length}</span>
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
            </div>
          </section>
        </div>

        {/* 5. Floating Ask AI Actions & Suggestions */}
        <AskAiSheet
          open={askAiOpen}
          onToggle={setAskAiOpen}
          disabled={!mounted}
          listening={listening}
          parsing={status === "parsing"}
          latestDraft={latestDraft}
          latestConfirmed={latestConfirmed}
          topPartyName={displayedMtdCustomers[0]?.party ?? ""}
          mtdBilling={mtdSummary.billingMtd}
          mtdPartyCount={displayedMtdCustomers.length}
          voiceAnswer={voiceAnswer}
          onRunCommand={(cmd) => void parseAndAdd(cmd)}
          onStartVoice={() => setAutoStartMicKey((k) => k + 1)}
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
        />

        {/* 6. Bottom Fixed 4-Tab Bar with Gliding Coral Neo-Pop Indicator */}
        <nav
          role="tablist"
          aria-label="Filter entries"
          className="fixed bottom-0 inset-x-0 z-30 border-t-[1.5px] border-ink bg-white/95 backdrop-blur-md print:hidden"
        >
          <div className="mx-auto max-w-4xl px-2 py-1.5">
            <div className="relative grid grid-cols-4 gap-1">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-1/4 px-0.5 transition-transform duration-200 ease-out"
                style={{
                  transform: `translateX(${Math.max(0, COUNTER_TABS.indexOf(filter)) * 100}%)`,
                }}
              >
                <div className="h-full w-full rounded-xl border-[1.5px] border-ink bg-saffron shadow-neo-sm" />
              </div>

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
                      "relative z-10 flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-base font-bold transition-colors",
                      active ? "text-white" : "text-inkSoft hover:text-ink",
                    ].join(" ")}
                  >
                    <Icon size={18} />
                    <span className="text-[12px] font-bold leading-none sm:text-[13px]">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>

        {toast && (
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="fixed bottom-[82px] left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-2 rounded-card border-[1.5px] border-ink bg-ink px-4 py-3 text-sm font-semibold text-white shadow-neo print:hidden"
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
                  className="min-h-11 shrink-0 rounded-xl border border-white/30 bg-saffron px-3 py-1.5 text-sm font-bold text-white hover:bg-saffronDeep"
                >
                  Undo
                </button>
              )}
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => {
                setStockUndo(null);
                setToast("");
              }}
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl px-2.5 py-1.5 text-base font-bold text-white/80 hover:bg-white/10 hover:text-white"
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
          onClose={() => setBillEntryId(null)}
        />
      )}
    </main>
  );
}
