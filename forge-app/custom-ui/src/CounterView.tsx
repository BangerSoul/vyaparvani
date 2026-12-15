import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AskAiSheet, { type CounterScreen } from "@/components/AskAiSheet";
import BillModal from "@/components/BillModal";
import EntryCard from "@/components/EntryCard";
import HeldBillsBar from "@/components/HeldBillsBar";
import {
  ArrowLeftIcon,
  BookIcon,
  ChevronDownIcon,
  CloseIcon,
  GlobeIcon,
  HelpCircleIcon,
  MoonIcon,
  PackageIcon,
  ReceiptIcon,
  SearchIcon,
  SlidersIcon,
  SortIcon,
  SunIcon,
  UploadIcon,
  VolumeIcon,
} from "@/components/Icons";
import MicControl from "@/components/MicControl";
import TranscriptDisplay, { type TranscriptDisplayHandle } from "@/components/TranscriptDisplay";
import VoiceCheatSheetModal from "@/components/VoiceCheatSheetModal";
import {
  createHeldBillSession,
  holdBillSession,
  removeHeldBill,
  resumeHeldBill,
  saveHeldBills,
  type HeldBillSession,
} from "@/lib/held-bills";
import {
  addCustomSku,
  adjustSkuQuantity,
  applyRestock,
  buildReorderWhatsAppUrl,
  computeOrderBill,
  decrementSkuQuantity,
  findCatalogStockItem,
  getLowStockItems,
  isDefaultStockSku,
  normalizeSkuKey,
  parseStockOperation,
  removeCustomSku,
  removeSkuItem,
  snapshotOrderItems,
  updateSkuLowThreshold,
  updateSkuPrice,
  type StockItem,
} from "@/lib/inventory";
import { LANG_STORAGE_KEY, SUPPORTED_LANGUAGES, type LanguageId } from "@/lib/languages";
import type { AskAiAction, AskAiContext } from "@/lib/local-ask-ai";
import {
  createEmptyLearningMemory,
  getLearningSummaryStats,
  learnAskAiResolution,
  learnFromConfirmedEntry,
  learnFromCustomSku,
  learnFromEntryCorrection,
  selectPromptLearningHints,
} from "@/lib/learning-memory";
import { computeConfirmedOrderValue, computeMtdAndTillDate } from "@/lib/mtd";
import { formatIstDateLabel, formatIstTimeLabel, getIstDate, type ParsedEntry } from "@/lib/schema";
import {
  buildDayCloseCsv,
  buildDistributorCsv,
  buildKhataWhatsAppUrl,
} from "@/lib/share";
import {
  buildWasooliEntry,
  computePartyBalances,
  findCanonicalPartyName,
  toDraft,
  type Entry,
} from "@/lib/store";
import { normalizeWhatsAppDigits, parseVoiceCommand } from "@/lib/voice-commands";
import {
  askAiRpc,
  confirmAndSyncEntryRpc,
  createLowStockTaskRpc,
  deleteEntryRpc,
  openExternalOrJiraUrl,
  parseUtteranceRpc,
  revertEntryToDraftRpc,
  saveWorkspaceStateRpc,
  searchPartyJiraIssuesRpc,
  seedSampleWorkspaceRpc,
  type BootstrapData,
  type JiraIssueSummary,
  type ShopWorkspaceState,
} from "./bridge";

type MtdSortBy = "balance" | "billing" | "name";
type LedgerFilter = "all" | "orders" | "khata";
type StockFilter = "all" | "low";

const TAB_ITEMS: Array<{ id: CounterScreen; label: string }> = [
  { id: "all", label: "Hisaab" },
  { id: "khata", label: "Khaata" },
  { id: "stock", label: "Stock" },
  { id: "setup", label: "Setup" },
];

function downloadCsvFile(filename: string, content: string): void {
  if (typeof window === "undefined") return;
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function CounterView({ bootstrap }: { bootstrap: BootstrapData }) {
  const [state, setState] = useState<ShopWorkspaceState>(bootstrap.state);
  const [screen, setScreen] = useState<CounterScreen>("all");
  const [langId, setLangId] = useState<LanguageId>("hinglish");
  const [langOpen, setLangOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    if (bootstrap.state.theme === "dark") return "dark";
    try {
      if (typeof window !== "undefined" && window.localStorage.getItem("vv.theme") === "dark") {
        return "dark";
      }
    } catch {
      // ignore storage failure
    }
    return "light";
  });
  const [listening, setListening] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [typed, setTyped] = useState("");
  const [hint, setHint] = useState("");
  const [banner, setBanner] = useState("");
  const [clarifyingEntry, setClarifyingEntry] = useState<Entry | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [billEntry, setBillEntry] = useState<Entry | null>(null);
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>("all");
  const [hisaabSearch, setHisaabSearch] = useState("");
  const [askAiOpen, setAskAiOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [activeHeldBillId, setActiveHeldBillId] = useState<string | null>(null);
  const [voiceAnswer, setVoiceAnswer] = useState<{
    question: string;
    answer: string;
    kind: NonNullable<ParsedEntry["queryKind"]> | "action";
    missingSku?: string;
    needsClarification?: boolean;
    needsSkuPrompt?: boolean;
    learnedMatch?: boolean;
  } | null>(null);
  const askVoicePendingRef = useRef(false);
  const unclearAskRef = useRef<string | null>(null);

  // Khaata MTD filters + Customer Detail drilldown
  const [pendingOnly, setPendingOnly] = useState(false);
  const [mtdSort, setMtdSort] = useState<MtdSortBy>("balance");
  const [khataSearch, setKhataSearch] = useState("");
  const [partyJiraMap, setPartyJiraMap] = useState<Record<string, JiraIssueSummary[]>>({});
  const [expandedParty, setExpandedParty] = useState<string | null>(null);
  const [detailParty, setDetailParty] = useState<string | null>(null);
  const [customWasooliInput, setCustomWasooliInput] = useState("");
  const [lastWasooliUndo, setLastWasooliUndo] = useState<{ entryId: string; label: string } | null>(null);

  // Stock search, filter, Add SKU form (explicitly starts empty, zero placeholders)
  const [stockSearch, setStockSearch] = useState("");
  const [stockFilter, setStockFilter] = useState<StockFilter>("all");
  const [showAddSku, setShowAddSku] = useState(false);
  const [newSkuName, setNewSkuName] = useState("");
  const [newSkuQty, setNewSkuQty] = useState("");
  const [newSkuUnit, setNewSkuUnit] = useState("kg");
  const [newSkuPrice, setNewSkuPrice] = useState("");
  const [skuFormErr, setSkuFormErr] = useState("");
  const [prevStockForUndo, setPrevStockForUndo] = useState<StockItem[] | null>(null);
  const [lastActionUndo, setLastActionUndo] = useState<{ prevState: ShopWorkspaceState; label: string } | null>(null);

  // WhatsApp contact confirm bar
  const [whatsAppConfirm, setWhatsAppConfirm] = useState<{
    party: string;
    phone: string;
    message: string;
  } | null>(null);

  const [jiraSyncBusy, setJiraSyncBusy] = useState(false);
  const [autoStartKey, setAutoStartKey] = useState(0);
  const [logoSrc, setLogoSrc] = useState(
    bootstrap.state.businessLogoDataUrl?.trim() || "/vyaparvani-logo.png",
  );

  const transcriptRef = useRef<TranscriptDisplayHandle>(null);
  const langMenuRef = useRef<HTMLDivElement>(null);
  const mobileTabRefs = useRef<Record<CounterScreen, HTMLButtonElement | null>>({
    all: null,
    khata: null,
    stock: null,
    setup: null,
  });
  const desktopTabRefs = useRef<Record<CounterScreen, HTMLButtonElement | null>>({
    all: null,
    khata: null,
    stock: null,
    setup: null,
  });

  const activeLang = SUPPORTED_LANGUAGES.find((l) => l.id === langId) ?? SUPPORTED_LANGUAGES[0];
  const heldBills: HeldBillSession[] = state.heldBills ?? [];

  useEffect(() => {
    setLogoSrc(state.businessLogoDataUrl?.trim() || "/vyaparvani-logo.png");
  }, [state.businessLogoDataUrl]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", theme === "dark");
    }
    try {
      window.localStorage.setItem("vv.theme", theme);
    } catch {
      // ignore storage failure
    }
  }, [theme]);

  useEffect(() => {
    try {
      const savedLang = window.localStorage.getItem(LANG_STORAGE_KEY) as LanguageId | null;
      if (savedLang && SUPPORTED_LANGUAGES.some((l) => l.id === savedLang)) {
        setLangId(savedLang);
      }
      if (window.localStorage.getItem("vv.muted") === "1") {
        setMuted(true);
      }
    } catch {
      // ignore storage failure in restricted frames
    }
  }, []);

  useEffect(() => {
    if (!langOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [langOpen]);

  const speak = useCallback(
    (text: string) => {
      if (muted || !text.trim() || typeof window === "undefined" || !("speechSynthesis" in window)) return;
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = activeLang.speechLang;
        const voices = window.speechSynthesis.getVoices();
        const code = activeLang.speechLang.split("-")[0].toLowerCase();
        const match =
          voices.find((v) => v.lang.toLowerCase().startsWith(code)) ||
          voices.find((v) => v.lang.toLowerCase().startsWith("hi"));
        if (match) utter.voice = match;
        window.speechSynthesis.speak(utter);
      } catch {
        // ignore speech synthesis blockers
      }
    },
    [muted, activeLang.speechLang],
  );

  const partyBalances = useMemo(() => computePartyBalances(state.entries), [state.entries]);
  const mtd = useMemo(
    () => computeMtdAndTillDate(state.entries, state.stock, partyBalances),
    [state.entries, state.stock, partyBalances],
  );
  const lowStockItems = useMemo(() => getLowStockItems(state.stock), [state.stock]);
  const todayIst = getIstDate(0);

  const aajTotals = useMemo(() => {
    let billed = 0;
    let count = 0;
    let wasooli = 0;
    for (const e of state.entries) {
      if (e.status !== "confirmed") continue;
      const dt = new Date(e.createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      if (dt !== todayIst) continue;
      count += 1;
      if (e.type === "order") {
        billed += computeConfirmedOrderValue(e, state.stock);
      }
      if (e.ledgerAction === "payment_received" && e.amount && e.amount > 0) {
        wasooli += e.amount;
      }
    }
    return { billed, count, wasooli };
  }, [state.entries, state.stock, todayIst]);

  const sortedMtdCustomers = useMemo(() => {
    const q = khataSearch.trim().toLowerCase();
    const filtered = mtd.customers.filter((c) => {
      if (pendingOnly && c.netBaki <= 0) return false;
      if (q && !c.party.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (mtdSort === "name") return a.party.localeCompare(b.party);
      if (mtdSort === "billing") return b.billingMtd - a.billingMtd;
      return b.netBaki - a.netBaki || b.billingMtd - a.billingMtd;
    });
  }, [mtd.customers, pendingOnly, khataSearch, mtdSort]);

  const visibleEntries = useMemo(() => {
    const q = hisaabSearch.trim().toLowerCase();
    return state.entries.filter((e) => {
      if (ledgerFilter === "orders" && e.type !== "order") return false;
      if (
        ledgerFilter === "khata" &&
        e.type !== "ledger" &&
        e.ledgerAction === null &&
        !e.billToKhata
      ) {
        return false;
      }
      if (q) {
        const hay = `${e.party} ${e.source} ${e.items.map((it) => it.product).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [state.entries, ledgerFilter, hisaabSearch]);

  const visibleStock = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return state.stock.filter((item) => {
      if (stockFilter === "low" && item.quantity > item.lowThreshold) return false;
      if (q && !item.sku.toLowerCase().includes(q) && !item.label.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [state.stock, stockSearch, stockFilter]);

  const askAiContext = useMemo<AskAiContext>(
    () => ({
      entries: state.entries,
      stock: state.stock,
      partyBalances,
      mtdSummary: mtd,
      heldBills,
      languageHint: langId,
      todayIst,
      ...(state.learningMemory
        ? { learned: selectPromptLearningHints(state.learningMemory, "") }
        : {}),
    }),
    [state.entries, state.stock, state.learningMemory, partyBalances, mtd, heldBills, langId, todayIst],
  );

  function getPartyPhone(party: string): string {
    const clean = party.trim();
    if (!clean || !state.partyPhones) return "";
    return state.partyPhones[clean.toLowerCase()] || state.partyPhones[clean] || "";
  }

  async function persistState(nextState: ShopWorkspaceState) {
    setState(nextState);
    try {
      const saved = await saveWorkspaceStateRpc(bootstrap.projectKey || nextState.defaultProjectKey, nextState);
      setState(saved);
    } catch (e) {
      setBanner(e instanceof Error ? e.message : "State sync issue — saved locally.");
    }
  }

  async function toggleTheme(forced?: "light" | "dark") {
    const nextTheme: "light" | "dark" = forced ?? (theme === "dark" ? "light" : "dark");
    setTheme(nextTheme);
    await persistState({ ...state, theme: nextTheme });
  }

  async function confirmEntryById(entryId: string, overrideEntry?: Entry) {
    const target = overrideEntry ?? state.entries.find((e) => e.id === entryId);
    if (!target) return;
    if (!target.party.trim() || target.confidence < 0.6 || target.missing.length > 0) {
      const promptMsg =
        target.clarification ||
        (!target.party.trim()
          ? "Party ya dukaan ka naam bataiye pehle."
          : "Ye entry adhuri hai — kripya poori jaankari bataiye.");
      setBanner(promptMsg);
      speak(promptMsg);
      setClarifyingEntry(target);
      return;
    }
    setJiraSyncBusy(true);
    try {
      const res = await confirmAndSyncEntryRpc({
        projectKey: state.defaultProjectKey || bootstrap.projectKey,
        entry: target,
        createJiraIssue: state.autoSyncJira && Boolean(state.defaultProjectKey || bootstrap.projectKey),
      });
      const learnedNext = learnFromConfirmedEntry(
        res.state.learningMemory ?? state.learningMemory ?? createEmptyLearningMemory(),
        {
          source: target.source,
          type: target.type,
          ledgerAction: target.ledgerAction,
          billToKhata: target.billToKhata,
          party: target.party,
          items: target.items,
          amount: target.amount,
          edited: target.edited,
        },
      );
      await persistState({ ...res.state, learningMemory: learnedNext });
      const saved = res.state.entries.find((e) => e.id === target.id) || target;
      const amt = saved.amount ?? 0;
      const msg = `${saved.party || "Counter"} saved${amt > 0 ? ` · ₹${amt}` : ""}${
        res.syncedIssueKey ? ` · Jira ${res.syncedIssueKey}` : ""
      }`;
      setBanner(msg);
      speak(msg);
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : "Confirm / Jira sync failed";
      setBanner(errMsg);
      speak("Save karne mein dikkat hui — dobara try kijiye.");
    } finally {
      setJiraSyncBusy(false);
    }
  }

  async function handleHoldDraft(entryToHold?: Entry | null) {
    const target = entryToHold ?? state.entries.find((e) => e.status === "draft") ?? null;
    if (!target && !typed.trim()) {
      setBanner("Hold karne ke liye koi draft ya typed order nahi hai.");
      return;
    }

    const session = target
      ? createHeldBillSession(
          {
            label: target.party || target.items[0]?.product || "Held Bill",
            party: target.party,
            items: target.items,
            draftText: target.source,
            entryId: target.id,
            amount: target.amount,
            billToKhata: target.billToKhata,
          },
          state.stock,
        )
      : createHeldBillSession(
          {
            label: typed.trim().slice(0, 24),
            draftText: typed.trim(),
          },
          state.stock,
        );

    const heldRes = holdBillSession(heldBills, session, { replaceOldest: true });
    saveHeldBills(heldRes.bills);
    setActiveHeldBillId(heldRes.held.id);

    const nextEntries = target ? state.entries.filter((e) => e.id !== target.id) : state.entries;
    if (!target) {
      setTyped("");
      transcriptRef.current?.clear();
    }
    setLastActionUndo({ prevState: state, label: `Held ${heldRes.held.label}` });
    await persistState({
      ...state,
      entries: nextEntries,
      heldBills: heldRes.bills,
    });
    setBanner(`Bill parked: ${heldRes.held.label}`);
  }

  async function handleSelectHeldBill(id: string) {
    const { resumed, remaining } = resumeHeldBill(heldBills, id);
    if (!resumed) return;
    saveHeldBills(remaining);
    setActiveHeldBillId(null);

    if (resumed.items.length > 0 || resumed.party || resumed.amount !== null) {
      const resumedDraft = toDraft(
        {
          intent: "entry",
          queryKind: null,
          language: langId,
          billToKhata: Boolean(resumed.billToKhata),
          type: "order",
          ledgerAction: resumed.billToKhata ? "credit_given" : null,
          items: resumed.items,
          party: resumed.party,
          dueDate: "",
          amount: resumed.amount,
          confidence: 0.92,
          missing: [],
          clarification: "",
        },
        resumed.draftText || resumed.label,
        "local",
      );
      const nextEntries = [resumedDraft, ...state.entries.filter((e) => e.id !== resumed.entryId)];
      setHighlightedId(resumedDraft.id);
      setScreen("all");
      await persistState({
        ...state,
        entries: nextEntries,
        heldBills: remaining,
      });
      setBanner(`Resumed held bill: ${resumed.party || resumed.label}`);
      return;
    }

    setTyped(resumed.draftText);
    transcriptRef.current?.set(resumed.draftText);
    setScreen("all");
    await persistState({
      ...state,
      heldBills: remaining,
    });
    setBanner(`Resumed note: ${resumed.label}`);
  }

  async function handleRemoveHeldBill(id: string) {
    const nextBills = removeHeldBill(heldBills, id);
    saveHeldBills(nextBills);
    if (activeHeldBillId === id) setActiveHeldBillId(null);
    await persistState({ ...state, heldBills: nextBills });
  }

  async function handleSetEntryItemRate(entry: Entry, idx: number, unitPrice: number) {
    const item = entry.items[idx];
    if (!item || !Number.isFinite(unitPrice) || unitPrice <= 0) return;

    const existing = findCatalogStockItem(item.product, state.stock);
    const nextStock = existing
      ? updateSkuPrice(state.stock, existing.sku, unitPrice)
      : addCustomSku(state.stock, {
          label: item.product,
          quantity: Math.max(10, item.quantity || 10),
          unit: item.unit || "kg",
          unitPrice,
        });

    const nextItems = entry.items.map((row, rIdx) =>
      rIdx === idx ? { ...row, unitPrice } : row,
    );
    const bill = computeOrderBill(nextItems, nextStock);
    const shouldRefreshAmount =
      entry.amountOrigin === "catalog" ||
      entry.billToKhata ||
      (entry.type === "order" && entry.amount === null && bill.total > 0);

    const nextEntries = state.entries.map((e) =>
      e.id === entry.id
        ? {
            ...e,
            items: nextItems,
            ...(shouldRefreshAmount
              ? { amount: bill.total, amountOrigin: "catalog" as const }
              : {}),
            edited: true,
          }
        : e,
    );

    setPrevStockForUndo(state.stock);
    await persistState({
      ...state,
      stock: nextStock,
      entries: nextEntries,
    });
    setBanner(`Updated rate for ${item.product}: ₹${unitPrice}/${item.unit || "unit"}`);
  }

  async function handleToggleBillToKhata(entry: Entry) {
    const isCredit = entry.billToKhata === true || entry.ledgerAction === "credit_given";
    const patch: Partial<Entry> = isCredit
      ? {
          ledgerAction: null,
          billToKhata: false,
          amount: entry.amountOrigin === "catalog" ? null : entry.amount,
          amountOrigin: entry.amountOrigin === "catalog" ? undefined : entry.amountOrigin,
        }
      : {
          ledgerAction: "credit_given",
          billToKhata: true,
        };

    const nextEntries = state.entries.map((e) => (e.id === entry.id ? { ...e, ...patch, edited: true } : e));
    await persistState({ ...state, entries: nextEntries });
    setBanner(isCredit ? "Switched draft to Cash / Paid order" : "Switched draft to Udhaar / Khata");
  }

  async function handleQuickWasooli(partyName: string, amount: number) {
    if (!partyName.trim() || !Number.isFinite(amount) || amount <= 0) return;
    const entry = buildWasooliEntry(partyName.trim(), Math.round(amount));
    setJiraSyncBusy(true);
    try {
      const res = await confirmAndSyncEntryRpc({
        projectKey: state.defaultProjectKey || bootstrap.projectKey,
        entry,
        createJiraIssue: state.autoSyncJira && Boolean(state.defaultProjectKey || bootstrap.projectKey),
      });
      setState(res.state);
      setLastWasooliUndo({ entryId: entry.id, label: `₹${Math.round(amount)} from ${partyName}` });
      setCustomWasooliInput("");
      const msg = `Wasooli ₹${Math.round(amount)} from ${partyName} recorded!`;
      setBanner(msg);
      speak(msg);
    } catch (e) {
      setBanner(e instanceof Error ? e.message : "Could not record Wasooli.");
    } finally {
      setJiraSyncBusy(false);
    }
  }

  async function handleAskAiAction(action: AskAiAction) {
    switch (action.type) {
      case "undo_last": {
        if (lastWasooliUndo) {
          const next = await deleteEntryRpc(
            state.defaultProjectKey || bootstrap.projectKey,
            lastWasooliUndo.entryId,
          );
          setState(next);
          setBanner(`Undid ${lastWasooliUndo.label}`);
          setLastWasooliUndo(null);
        } else if (lastActionUndo) {
          await persistState(lastActionUndo.prevState);
          setBanner(`Undid ${lastActionUndo.label}`);
          setLastActionUndo(null);
        } else if (prevStockForUndo) {
          await persistState({ ...state, stock: prevStockForUndo });
          setPrevStockForUndo(null);
          setBanner("Stock change undone.");
        } else {
          setBanner("Abhi undo karne ke liye koi recent change nahi hai.");
        }
        return;
      }
      case "confirm_draft": {
        const target =
          (action.entryId ? state.entries.find((e) => e.id === action.entryId) : null) ??
          state.entries.find((e) => e.status === "draft");
        if (target) {
          await confirmEntryById(target.id);
        } else {
          setBanner("Koi pending draft nahi hai confirm karne ke liye.");
        }
        return;
      }
      case "switch_tab": {
        setScreen(action.tab);
        return;
      }
      case "toggle_theme": {
        await toggleTheme(action.theme);
        return;
      }
      case "hold_bill": {
        await handleHoldDraft();
        return;
      }
      case "open_bill": {
        const match = state.entries.find(
          (e) =>
            (action.entryId && e.id === action.entryId) ||
            (e.type === "order" &&
              e.items.length > 0 &&
              (!action.party || e.party.toLowerCase() === action.party.toLowerCase())),
        );
        if (match) {
          setBillEntry(match);
        } else {
          setBanner("Kaccha Bill kholne ke liye koi order nahi mila.");
        }
        return;
      }
      case "open_stock_add": {
        setScreen("stock");
        setShowAddSku(true);
        setNewSkuName(action.skuName || "");
        setNewSkuQty("");
        setNewSkuPrice("");
        setSkuFormErr("");
        return;
      }
      case "search_party": {
        setScreen("khata");
        setKhataSearch(action.party);
        setDetailParty(action.party);
        return;
      }
    }
  }

  async function handleUtterance(rawInput: string, fromVoice = false) {
    const clean = rawInput.trim();
    if (!clean) return;
    const isAskVoice = fromVoice && askVoicePendingRef.current;
    askVoicePendingRef.current = false;
    setParsing(true);
    setBanner("");

    try {
      if (isAskVoice) {
        const askRes = await askAiRpc({
          projectKey: state.defaultProjectKey || bootstrap.projectKey,
          question: clean,
          context: askAiContext,
        });
        if (askRes.needsClarification) {
          unclearAskRef.current = clean;
        } else if (unclearAskRef.current) {
          const prevUnclear = unclearAskRef.current;
          unclearAskRef.current = null;
          const resL = learnAskAiResolution(
            state.learningMemory ?? createEmptyLearningMemory(),
            {
              unclearQuestion: prevUnclear,
              resolvedQuestion: clean,
              kind: askRes.kind,
              targetParty: askRes.referencedParties?.[0],
              targetSku: askRes.referencedSkus?.[0],
            },
          );
          await persistState({ ...state, learningMemory: resL.nextMemory });
        }
        if (askRes.action) {
          await handleAskAiAction(askRes.action);
        }
        setVoiceAnswer({
          question: clean,
          answer: askRes.answer,
          kind: askRes.kind,
          missingSku: askRes.missingSku,
          needsClarification: askRes.needsClarification,
          needsSkuPrompt: askRes.needsSkuPrompt,
          learnedMatch: askRes.learnedMatch,
        });
        speak(askRes.answer);
        setTyped("");
        transcriptRef.current?.clear();
        return;
      }
      // 1. Check voice action commands first
      const cmd = parseVoiceCommand(clean, { knownSkus: state.stock.map((s) => s.sku) });
      if (cmd?.kind === "undo_last") {
        await handleAskAiAction({ type: "undo_last" });
        setTyped("");
        transcriptRef.current?.clear();
        return;
      }
      if (cmd?.kind === "cancel_draft") {
        const latestDraft = state.entries.find((e) => e.status === "draft");
        if (latestDraft) {
          const next = await deleteEntryRpc(
            state.defaultProjectKey || bootstrap.projectKey,
            latestDraft.id,
          );
          setState(next);
          setBanner("Latest draft cancelled.");
        } else {
          setBanner("Koi draft nahi hai cancel karne ke liye.");
        }
        setTyped("");
        transcriptRef.current?.clear();
        return;
      }
      if (cmd?.kind === "navigate_tab") {
        setScreen(cmd.tab);
        setTyped("");
        transcriptRef.current?.clear();
        return;
      }
      if (cmd?.kind === "hold_bill") {
        await handleHoldDraft();
        setTyped("");
        transcriptRef.current?.clear();
        return;
      }
      if (cmd?.kind === "set_theme") {
        await toggleTheme(cmd.theme);
        setBanner(`${cmd.theme === "dark" ? "Dark" : "Light"} mode active`);
        setTyped("");
        transcriptRef.current?.clear();
        return;
      }
      if (cmd?.kind === "confirm_latest") {
        const latestDraft = state.entries.find((e) => e.status === "draft");
        if (latestDraft) {
          await confirmEntryById(latestDraft.id);
        } else {
          setBanner("Koi pending draft nahi hai confirm karne ke liye.");
          speak("Koi pending draft nahi hai.");
        }
        return;
      }

      if (cmd?.kind === "update_price") {
        const nextStock = updateSkuPrice(state.stock, cmd.product, cmd.price);
        setPrevStockForUndo(state.stock);
        await persistState({ ...state, stock: nextStock });
        const msg = `${cmd.product} rate updated to ₹${cmd.price}`;
        setBanner(msg);
        speak(msg);
        return;
      }

      if (cmd?.kind === "delete_sku") {
        const res = removeSkuItem(state.stock, cmd.product);
        if (res.removed) {
          setPrevStockForUndo(state.stock);
          await persistState({ ...state, stock: res.nextStock });
          const msg = `${res.removed.label} stock se delete kiya.`;
          setBanner(msg);
          speak(msg);
        } else {
          setBanner(`'${cmd.product}' catalog mein nahi mila.`);
        }
        return;
      }

      if (cmd?.kind === "add_sku") {
        setShowAddSku(true);
        setNewSkuName(cmd.name);
        setNewSkuQty(cmd.quantity !== null ? String(cmd.quantity) : "");
        setNewSkuUnit(cmd.unit || "kg");
        setNewSkuPrice(cmd.price !== null ? String(cmd.price) : "");
        setScreen("stock");
        setBanner(`Review & save '${cmd.name}' in Stock tab.`);
        return;
      }

      if (cmd?.kind === "whatsapp_bill") {
        const latest =
          state.entries.find(
            (e) =>
              !cmd.party ||
              e.party.toLowerCase().includes(cmd.party.toLowerCase()),
          ) || state.entries[0];
        const party = cmd.party || latest?.party || "Customer";
        const amt = latest?.amount ?? 0;
        const storedPhone = getPartyPhone(party);
        const message = `Namaste ${party}, ${state.shopName} bill/ledger summary: ₹${amt} (Kaccha estimate, not a tax invoice).`;
        setWhatsAppConfirm({
          party,
          phone: normalizeWhatsAppDigits(cmd.phone || storedPhone),
          message,
        });
        speak(`${party} ka WhatsApp contact number confirm kijiye.`);
        return;
      }

      // 2. Check stock add/set operations ("chawal ka stock 200 kg kar do")
      const stockOp = parseStockOperation(clean);
      if (stockOp) {
        const opParsed = await parseUtteranceRpc({
          utterance: stockOp.cleanUtterance,
          language: langId,
          projectKey: state.defaultProjectKey || bootstrap.projectKey,
        });
        if (opParsed.parsed.items.length > 0) {
          const restock = applyRestock(state.stock, opParsed.parsed.items, stockOp.mode);
          if (restock.updated.length > 0) {
            setPrevStockForUndo(state.stock);
            await persistState({ ...state, stock: restock.nextStock });
            const msg = restock.updated
              .map((u) => `${u.label}: ${u.quantity} ${u.unit}`)
              .join(", ");
            setBanner(`Stock updated — ${msg}`);
            speak(`Stock update ho gaya: ${msg}`);
            setTyped("");
            transcriptRef.current?.clear();
            return;
          }
        }
      }

      // 3. Parse normal order, Khata, continuation, clarification, or Voice Q&A query
      const isContinuation =
        !clarifyingEntry &&
        state.entries[0]?.status === "draft" &&
        /^(?:aur|usme|usmein|isko|isme|plus|bhi|also)\b/i.test(clean);
      const mergeTarget = clarifyingEntry || (isContinuation ? state.entries[0] : null);
      const existingParties = Array.from(new Set(state.entries.map((e) => e.party.trim()).filter(Boolean)));
      const knownSkus = state.stock.map((s) => s.sku);
      const learnedHints = state.learningMemory
        ? selectPromptLearningHints(state.learningMemory, clean)
        : undefined;

      const res = await parseUtteranceRpc({
        utterance: clean,
        language: langId,
        projectKey: state.defaultProjectKey || bootstrap.projectKey,
        nluContext: {
          knownParties: existingParties,
          knownSkus,
          languageHint: langId,
          ...(learnedHints ? { learned: learnedHints } : {}),
        },
        existingEntry: mergeTarget
          ? {
              type: mergeTarget.type,
              ledgerAction: mergeTarget.ledgerAction,
              items: mergeTarget.items,
              party: mergeTarget.party,
              dueDate: mergeTarget.dueDate,
              amount: mergeTarget.amount,
            }
          : undefined,
      });

      if (res.parsed.intent === "query") {
        const askRes = await askAiRpc({
          projectKey: state.defaultProjectKey || bootstrap.projectKey,
          question: clean,
          context: askAiContext,
        });

        if (askRes.action) {
          await handleAskAiAction(askRes.action);
        }

        setVoiceAnswer({
          question: clean,
          answer: askRes.answer,
          kind: askRes.kind,
          missingSku: askRes.missingSku,
          needsClarification: askRes.needsClarification,
          needsSkuPrompt: askRes.needsSkuPrompt,
          learnedMatch: askRes.learnedMatch,
        });
        if (!askRes.action) {
          setAskAiOpen(true);
        }
        speak(askRes.answer);
        setTyped("");
        transcriptRef.current?.clear();
        return;
      }

      const draft = toDraft(res.parsed, clean, res.mode);
      draft.party = draft.party ? findCanonicalPartyName(draft.party, existingParties) : "";
      if (draft.type === "order") {
        draft.items = snapshotOrderItems(draft.items, state.stock);
        const bill = computeOrderBill(draft.items, state.stock);
        if (draft.amount === null && bill.total > 0) {
          draft.amount = bill.total;
          draft.amountOrigin = "catalog";
        }
      }
      draft.parseMs = res.parseMs;

      if (mergeTarget) {
        const updated: Entry = {
          ...draft,
          id: mergeTarget.id,
          createdAt: mergeTarget.createdAt,
          source: isContinuation ? `${mergeTarget.source} + ${clean}` : clean,
        };
        const nextEntries = state.entries.map((e) => (e.id === mergeTarget.id ? updated : e));
        let nextLearning = state.learningMemory ?? createEmptyLearningMemory();
        if (updated.confidence >= 0.6 && updated.missing.length === 0) {
          nextLearning = learnFromEntryCorrection(nextLearning, {
            sourceUtterance: mergeTarget.source,
            originalParty: mergeTarget.party,
            originalItems: mergeTarget.items,
            correctedType: updated.type,
            correctedLedgerAction: updated.ledgerAction,
            correctedBillToKhata: updated.billToKhata,
            correctedParty: updated.party,
            correctedItems: updated.items,
            correctedAmount: updated.amount,
            scenario: "clarify_merge",
          }).nextMemory;
        }
        await persistState({ ...state, entries: nextEntries, learningMemory: nextLearning });
        setClarifyingEntry(null);
        setHighlightedId(updated.id);
        if (updated.clarification) {
          speak(updated.clarification);
        } else if (fromVoice) {
          speak(`${updated.party || "Entry"} update ho gaya.`);
        }
      } else {
        await persistState({ ...state, entries: [draft, ...state.entries] });
        setHighlightedId(draft.id);
        if (draft.clarification) {
          speak(draft.clarification);
        } else if (fromVoice) {
          speak(`${draft.party || "Draft"} ready — confirm karein?`);
        }
      }

      setTyped("");
      transcriptRef.current?.clear();
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : "Could not process utterance.";
      setBanner(errMsg);
      speak("Maaf kijiye, main samajh nahi paaya — phir se boliye.");
    } finally {
      setParsing(false);
    }
  }

  async function handleAddSkuSubmit(e: React.FormEvent) {
    e.preventDefault();
    const qty = Number(newSkuQty);
    const price = Number(newSkuPrice);
    if (!newSkuName.trim()) {
      setSkuFormErr("Item name required");
      return;
    }
    if (!Number.isFinite(qty) || qty < 0 || !newSkuQty.trim()) {
      setSkuFormErr("Valid quantity required");
      return;
    }
    if (!Number.isFinite(price) || price < 0 || !newSkuPrice.trim()) {
      setSkuFormErr("Valid unit rate required");
      return;
    }
    const nextStock = addCustomSku(state.stock, {
      label: newSkuName.trim(),
      quantity: qty,
      unit: newSkuUnit.trim() || "kg",
      unitPrice: price,
    });
    const learnedStockMem = learnFromCustomSku(
      state.learningMemory ?? createEmptyLearningMemory(),
      newSkuName.trim(),
    );
    setPrevStockForUndo(state.stock);
    await persistState({ ...state, stock: nextStock, learningMemory: learnedStockMem });
    setShowAddSku(false);
    setNewSkuName("");
    setNewSkuQty("");
    setNewSkuPrice("");
    setSkuFormErr("");
    setBanner(`Added SKU: ${newSkuName.trim()}`);
  }

  async function handleExpandPartyJira(partyName: string) {
    if (expandedParty === partyName) {
      setExpandedParty(null);
      return;
    }
    setExpandedParty(partyName);
    if (!partyJiraMap[partyName]) {
      const issues = await searchPartyJiraIssuesRpc(partyName, state.defaultProjectKey || bootstrap.projectKey);
      setPartyJiraMap((prev) => ({ ...prev, [partyName]: issues }));
    }
  }

  function handleTabKeyDown(e: React.KeyboardEvent, idx: number, isDesktop: boolean) {
    let nextIdx = idx;
    if (e.key === "ArrowRight" || (isDesktop && e.key === "ArrowDown")) nextIdx = (idx + 1) % TAB_ITEMS.length;
    else if (e.key === "ArrowLeft" || (isDesktop && e.key === "ArrowUp")) nextIdx = (idx - 1 + TAB_ITEMS.length) % TAB_ITEMS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = TAB_ITEMS.length - 1;
    else return;
    e.preventDefault();
    const nextTab = TAB_ITEMS[nextIdx].id;
    setScreen(nextTab);
    const refMap = isDesktop ? desktopTabRefs.current : mobileTabRefs.current;
    refMap[nextTab]?.focus();
  }

  const latestDraft = state.entries.find((e) => e.status === "draft") || null;
  const latestConfirmed = state.entries.find((e) => e.status === "confirmed") || null;

  const detailKhata = detailParty
    ? partyBalances.find((p) => p.party.toLowerCase() === detailParty.trim().toLowerCase()) || null
    : null;
  const detailEntries = detailParty
    ? state.entries.filter((e) => e.party.trim().toLowerCase() === detailParty.trim().toLowerCase())
    : [];
  const detailPhone = detailParty ? getPartyPhone(detailParty) : "";

  const billPreviousBalance = useMemo(() => {
    if (!billEntry?.party) return null;
    const khata = partyBalances.find(
      (p) => p.party.toLowerCase() === billEntry.party.trim().toLowerCase(),
    );
    if (!khata) return null;
    if (billEntry.status === "confirmed" && (billEntry.ledgerAction === "credit_given" || billEntry.billToKhata)) {
      return Math.max(0, khata.netBalance - (billEntry.amount ?? 0));
    }
    return khata.netBalance;
  }, [billEntry, partyBalances]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-light-surface via-light-surface-variant/35 to-light-surface-container-low text-light-on-surface dark:from-dark-surface dark:via-dark-surface-container dark:to-dark-surface-container-low dark:text-dark-on-surface">
      <div className={billEntry ? "print:hidden" : ""}>
        <div className="mx-auto flex min-h-screen max-w-6xl">
          {/* Persistent Desktop Sidebar (>= lg) */}
          <aside className="hidden w-72 shrink-0 flex-col justify-between gap-6 border-r border-light-outline-variant bg-light-surface-container-lowest/85 p-6 backdrop-blur-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low/85 lg:flex">
            <div className="flex flex-col gap-6">
              <div className="flex items-center gap-3">
                <img
                  src={logoSrc}
                  alt={`${state.shopName} logo`}
                  onError={() => {
                    if (logoSrc !== "/vyaparvani-logo.png") setLogoSrc("/vyaparvani-logo.png");
                  }}
                  className="h-12 w-12 shrink-0 rounded-full border-2 border-light-primary bg-white object-cover dark:border-dark-primary"
                />
                <div className="min-w-0">
                  <h2 className="truncate font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                    {state.shopName}
                  </h2>
                  <p className="truncate font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {bootstrap.projectKey ? `Jira ${bootstrap.projectKey}` : "VyaparVani"} · {bootstrap.storageBackend}
                  </p>
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Counter sections"
                aria-orientation="vertical"
                className="flex flex-col gap-2"
              >
                {TAB_ITEMS.map((tab, idx) => {
                  const active = screen === tab.id;
                  return (
                    <button
                      key={tab.id}
                      id={`desktop-tab-${tab.id}`}
                      ref={(el) => {
                        desktopTabRefs.current[tab.id] = el;
                      }}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-controls={`panel-${tab.id}`}
                      tabIndex={active ? 0 : -1}
                      onKeyDown={(e) => handleTabKeyDown(e, idx, true)}
                      onClick={() => setScreen(tab.id)}
                      className={`flex min-h-[52px] items-center gap-3 rounded-xl border px-4 font-label text-label-lg transition-colors ${
                        active
                          ? "border-light-primary bg-light-surface-variant text-light-primary dark:border-dark-primary dark:bg-dark-primary-container dark:text-dark-on-primary-container"
                          : "border-transparent text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
                      }`}
                    >
                      {tab.id === "all" && <ReceiptIcon size={18} />}
                      {tab.id === "khata" && <BookIcon size={18} />}
                      {tab.id === "stock" && <PackageIcon size={18} />}
                      {tab.id === "setup" && <SlidersIcon size={18} />}
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setAutoStartKey((k) => k + 1)}
              className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-full bg-light-primary px-4 font-label text-label-lg text-light-on-primary shadow-sm transition-transform hover:opacity-95 active:scale-95 dark:bg-dark-primary dark:text-dark-on-primary"
            >
              <span>Bolke Likho</span>
            </button>
          </aside>

          {/* Main Column */}
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="sticky top-0 z-20 border-b-2 border-light-outline-variant bg-light-surface-container-lowest/85 backdrop-blur-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low/85">
              <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <img
                    src={logoSrc}
                    alt={`${state.shopName} logo`}
                    onError={() => {
                      if (logoSrc !== "/vyaparvani-logo.png") setLogoSrc("/vyaparvani-logo.png");
                    }}
                    className="h-11 w-11 shrink-0 rounded-full border-2 border-light-primary bg-white object-cover dark:border-dark-primary lg:hidden"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h1 className="truncate font-headline text-title-lg font-extrabold text-light-on-surface dark:text-dark-on-surface">
                        {state.shopName}
                      </h1>
                      <span className="hidden rounded-full border border-light-outline-variant bg-light-surface-container px-2 py-0.5 text-[11px] font-bold text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant sm:inline-block">
                        {bootstrap.storageBackend}
                      </span>
                    </div>
                    <p className="truncate text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {bootstrap.projectKey ? `Jira ${bootstrap.projectKey}` : "VyaparVani Desk"} ·{" "}
                      {bootstrap.cloudAiEnabled ? "Cloud + Local Engine" : "Local Offline Engine"}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div ref={langMenuRef} className="relative">
                    <button
                      type="button"
                      aria-expanded={langOpen}
                      onClick={() => setLangOpen((o) => !o)}
                      className="flex min-h-[44px] items-center gap-1.5 rounded-full border border-light-outline-variant bg-light-surface-container px-3 text-sm font-bold text-light-on-surface hover:opacity-90 dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                    >
                      <GlobeIcon size={15} />
                      <span>{activeLang.label.split("·")[0].trim()}</span>
                      <ChevronDownIcon size={14} />
                    </button>
                    {langOpen && (
                      <div className="neo-card absolute right-0 z-40 mt-1.5 w-52 rounded-xl p-1.5">
                        {SUPPORTED_LANGUAGES.map((l) => (
                          <button
                            key={l.id}
                            type="button"
                            onClick={() => {
                              setLangId(l.id);
                              setLangOpen(false);
                              try {
                                window.localStorage.setItem(LANG_STORAGE_KEY, l.id);
                              } catch {
                                // ignore
                              }
                            }}
                            className={`flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 text-left text-sm font-bold ${
                              l.id === langId
                                ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                                : "text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
                            }`}
                          >
                            <span>{l.label}</span>
                            <span>{l.id === langId ? "Active" : ""}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    aria-label={muted ? "Unmute voice readback" : "Mute voice readback"}
                    aria-pressed={!muted}
                    onClick={() => {
                      const next = !muted;
                      setMuted(next);
                      try {
                        window.localStorage.setItem("vv.muted", next ? "1" : "0");
                      } catch {
                        // ignore
                      }
                    }}
                    className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border px-2.5 text-sm font-bold ${
                      muted
                        ? "border-light-outline-variant bg-light-surface-container text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant"
                        : "border-light-primary/40 bg-light-surface-variant text-light-primary dark:border-dark-secondary/40 dark:bg-dark-secondary-container dark:text-dark-on-secondary-container"
                    }`}
                  >
                    <VolumeIcon size={16} />
                  </button>

                  <button
                    type="button"
                    aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                    aria-pressed={theme === "dark"}
                    onClick={() => void toggleTheme()}
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-light-outline-variant bg-light-surface-container text-light-on-surface hover:opacity-90 dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                  >
                    {theme === "dark" ? <SunIcon size={17} /> : <MoonIcon size={17} />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setGuideOpen(true)}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-light-outline-variant bg-light-surface-container px-3 text-sm font-bold text-light-on-surface hover:opacity-90 dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                  >
                    <HelpCircleIcon size={16} />
                    <span>Guide</span>
                  </button>
                </div>
              </div>
            </header>

            <main className="mx-auto w-full max-w-4xl flex-1 space-y-4 px-4 pt-4 pb-32 lg:pb-24">
              {/* Aaj + Till Date Summary above Voice Box */}
              <section aria-label="Aaj aur Till Date Summary" className="grid grid-cols-3 gap-2.5">
                <div className="neo-soft rounded-xl px-3 py-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span className="h-2 w-2 rounded-full bg-light-primary dark:bg-dark-primary" />
                    <span className="truncate">Aaj Billing ({aajTotals.count})</span>
                  </div>
                  <div className="mt-1 font-mono text-lg font-extrabold tabular-nums text-light-primary dark:text-dark-primary">
                    ₹{aajTotals.billed.toLocaleString("en-IN")}
                  </div>
                  <div className="truncate text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Till date: ₹{mtd.salesBilledTillDate.toLocaleString("en-IN")}
                  </div>
                </div>

                <div className="neo-soft rounded-xl px-3 py-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span className="h-2 w-2 rounded-full bg-light-secondary dark:bg-dark-tertiary" />
                    <span className="truncate">Kul Udhaar Baki</span>
                  </div>
                  <div className="mt-1 font-mono text-lg font-extrabold tabular-nums text-light-secondary dark:text-dark-tertiary">
                    ₹{Math.max(0, mtd.creditTillDate - mtd.wasooliTillDate).toLocaleString("en-IN")}
                  </div>
                  <div className="truncate text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {mtd.monthLabel} MTD: ₹{mtd.udhaarMtd.toLocaleString("en-IN")}
                  </div>
                </div>

                <div className="neo-soft rounded-xl px-3 py-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span className="h-2 w-2 rounded-full bg-emeraldPop dark:bg-dark-secondary" />
                    <span className="truncate">Wasooli Jama</span>
                  </div>
                  <div className="mt-1 font-mono text-lg font-extrabold tabular-nums text-emeraldPop dark:text-dark-secondary">
                    ₹{mtd.wasooliTillDate.toLocaleString("en-IN")}
                  </div>
                  <div className="truncate text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {mtd.monthLabel} MTD: ₹{mtd.wasooliMtd.toLocaleString("en-IN")}
                  </div>
                </div>
              </section>

              {/* Voice Entry Card + HeldBillsBar */}
              <section aria-label="Voice entry" className="neo-card space-y-2.5 rounded-xl p-4">
                <div className="flex items-center gap-3">
                  <MicControl
                    listening={listening}
                    speechLang={activeLang.speechLang}
                    autoStartKey={autoStartKey}
                    muted={muted}
                    onStart={() => {
                      setListening(true);
                      setHint("Sun raha hoon… bolna band kijiye, apne aap ruk jayega.");
                    }}
                    onStop={() => setListening(false)}
                    onResult={(fin, interim) => {
                      const live = [fin, interim].filter(Boolean).join(" ").trim();
                      setTyped(live);
                      transcriptRef.current?.set(live);
                    }}
                    onSessionEnd={(fin) => {
                      setListening(false);
                      if (fin.trim()) {
                        void handleUtterance(fin.trim(), true);
                      } else {
                        askVoicePendingRef.current = false;
                      }
                    }}
                    onError={(err) => {
                      askVoicePendingRef.current = false;
                      setHint(err);
                      if (err === "no-speech") {
                        speak("Aawaz saaf sunai nahi di — kripya phir se boliye.");
                      } else {
                        speak("Mic uplabdh nahi hai — neeche type karke ok dabayein.");
                      }
                    }}
                  />

                  <form
                    className="flex min-w-0 flex-1 items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleUtterance(typed);
                    }}
                  >
                    <input
                      id="typed"
                      type="text"
                      value={typed}
                      onChange={(e) => setTyped(e.target.value)}
                      placeholder={activeLang.sample}
                      aria-label="Boliye ya type kijiye"
                      className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest px-3.5 text-sm font-semibold text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary"
                    />
                    <button
                      type="submit"
                      disabled={parsing || !typed.trim()}
                      className="min-h-[48px] min-w-[48px] rounded-full bg-light-primary px-4 text-sm font-extrabold text-light-on-primary shadow-sm hover:opacity-95 disabled:opacity-45 dark:bg-dark-primary dark:text-dark-on-primary"
                    >
                      OK
                    </button>
                  </form>
                </div>

                <TranscriptDisplay
                  ref={transcriptRef}
                  listening={listening}
                  parsing={parsing}
                  disabled={parsing}
                  hint={hint}
                  onSubmit={(txt) => void handleUtterance(txt)}
                />

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <span>Tap mic &amp; speak in {activeLang.label.split("·")[0]} — auto-syncs with Jira</span>
                  <button
                    type="button"
                    onClick={() => void handleUtterance(activeLang.sample)}
                    className="min-h-[44px] rounded-full border border-light-outline-variant bg-light-surface-container px-3.5 text-xs font-bold text-light-on-surface hover:border-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                  >
                    Try Sample
                  </button>
                </div>

                <HeldBillsBar
                  bills={heldBills}
                  activeBillId={activeHeldBillId}
                  canHoldCurrent={Boolean(latestDraft || typed.trim())}
                  onSelectBill={(id) => void handleSelectHeldBill(id)}
                  onRemoveBill={(id) => void handleRemoveHeldBill(id)}
                  onHoldCurrent={() => void handleHoldDraft()}
                />
              </section>

              {banner && (
                <div
                  role="status"
                  className="neo-soft flex flex-wrap items-center justify-between gap-2 rounded-xl bg-light-surface-variant/75 px-3.5 py-2.5 text-sm font-bold text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                >
                  <span>{banner}</span>
                  <div className="flex items-center gap-2">
                    {lastWasooliUndo && (
                      <button
                        type="button"
                        onClick={() => void handleAskAiAction({ type: "undo_last" })}
                        className="min-h-[44px] rounded-full border border-light-primary bg-white px-3 text-xs font-extrabold text-light-primary dark:border-dark-primary dark:bg-dark-surface-container dark:text-dark-primary"
                      >
                        Undo
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Dismiss notification"
                      onClick={() => setBanner("")}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-light-outline-variant bg-white dark:border-dark-outline-variant dark:bg-dark-surface-container"
                    >
                      <CloseIcon size={14} />
                    </button>
                  </div>
                </div>
              )}

              {whatsAppConfirm && (
                <div className="neo-card flex flex-wrap items-center justify-between gap-2 rounded-xl bg-light-surface-variant/80 p-3 dark:bg-dark-secondary-container/40">
                  <div className="text-sm font-bold text-light-on-surface dark:text-dark-on-surface">
                    WhatsApp {whatsAppConfirm.party} ({whatsAppConfirm.phone || "No number"})
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const target = `https://wa.me/${whatsAppConfirm.phone}?text=${encodeURIComponent(whatsAppConfirm.message)}`;
                        openExternalOrJiraUrl(target);
                        setWhatsAppConfirm(null);
                      }}
                      className="min-h-[44px] rounded-full bg-light-primary px-4 text-sm font-extrabold text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                    >
                      Open WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => setWhatsAppConfirm(null)}
                      className="min-h-[44px] rounded-full border border-light-outline-variant bg-white px-4 text-sm font-semibold text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Tab Panel 1: Hisaab */}
              {screen === "all" && (
                <section id="panel-all" role="tabpanel" aria-labelledby="tab-all" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: "all", label: "Sab" },
                          { id: "orders", label: "Orders" },
                          { id: "khata", label: "Udhaar / Wasooli" },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setLedgerFilter(f.id)}
                          className={`min-h-[44px] rounded-full border px-3.5 text-sm font-bold transition-colors ${
                            ledgerFilter === f.id
                              ? "border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary"
                              : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant"
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      {jiraSyncBusy && (
                        <span className="text-xs font-bold text-light-primary dark:text-dark-primary">
                          Syncing Jira…
                        </span>
                      )}
                      {state.entries.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            downloadCsvFile(
                              `day-close-${todayIst}.csv`,
                              buildDayCloseCsv(state.entries, state.shopName, todayIst),
                            )
                          }
                          className="min-h-[44px] rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-3.5 text-xs font-bold text-light-on-surface hover:border-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                        >
                          Day CSV
                        </button>
                      )}
                    </div>
                  </div>

                  {state.entries.length > 0 && (
                    <label className="relative flex items-center">
                      <span className="sr-only">Search ledger entries</span>
                      <SearchIcon
                        size={16}
                        className="pointer-events-none absolute left-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      />
                      <input
                        type="search"
                        aria-label="Search ledger entries"
                        value={hisaabSearch}
                        onChange={(e) => setHisaabSearch(e.target.value)}
                        placeholder="Entry, party ya item khojein..."
                        className="min-h-[44px] w-full rounded-full border border-light-outline-variant bg-light-surface-container-lowest pl-10 pr-4 text-sm text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                      />
                    </label>
                  )}

                  {visibleEntries.length === 0 ? (
                    <div className="neo-card rounded-xl p-6 text-center">
                      <p className="text-base font-bold text-light-on-surface dark:text-dark-on-surface">
                        Aaj abhi koi entry nahi hai
                      </p>
                      <p className="mt-1 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Mic dabayein ya type karein: “5 kg chawal Gupta Store ko udhaar pe bhej do”
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {visibleEntries.map((entry) => {
                        const issueKey = state.jiraLinks[entry.id];
                        return (
                          <div key={entry.id} className="space-y-1.5">
                            <EntryCard
                              entry={entry}
                              stock={state.stock}
                              isClarifying={clarifyingEntry?.id === entry.id}
                              isHighlighted={highlightedId === entry.id}
                              partyPhone={getPartyPhone(entry.party)}
                              upiId={state.upiId}
                              onUpdate={async (id, patch) => {
                                const target = state.entries.find((e) => e.id === id);
                                if (!target) return;
                                const editedTarget: Entry = { ...target, ...patch, edited: true };
                                const learnedRes = learnFromEntryCorrection(
                                  state.learningMemory ?? createEmptyLearningMemory(),
                                  {
                                    sourceUtterance: target.source,
                                    originalParty: target.party,
                                    originalItems: target.items,
                                    correctedType: editedTarget.type,
                                    correctedLedgerAction: editedTarget.ledgerAction,
                                    correctedBillToKhata: editedTarget.billToKhata,
                                    correctedParty: editedTarget.party,
                                    correctedItems: editedTarget.items,
                                    correctedAmount: editedTarget.amount,
                                    scenario: "manual_edit",
                                  },
                                );
                                if (target.status === "confirmed") {
                                  const rev = await revertEntryToDraftRpc(
                                    state.defaultProjectKey || bootstrap.projectKey,
                                    id,
                                  );
                                  const nextEntries = rev.entries.map((e) =>
                                    e.id === id ? { ...e, ...patch, edited: true } : e,
                                  );
                                  await persistState({
                                    ...rev,
                                    entries: nextEntries,
                                    learningMemory: learnedRes.nextMemory,
                                  });
                                } else {
                                  const nextEntries = state.entries.map((e) =>
                                    e.id === id ? editedTarget : e,
                                  );
                                  await persistState({
                                    ...state,
                                    entries: nextEntries,
                                    learningMemory: learnedRes.nextMemory,
                                  });
                                }
                                if (learnedRes.learnedSummary) {
                                  setBanner(learnedRes.learnedSummary);
                                }
                              }}
                              onDelete={async (id) => {
                                setLastActionUndo({ prevState: state, label: "Delete entry" });
                                const next = await deleteEntryRpc(
                                  state.defaultProjectKey || bootstrap.projectKey,
                                  id,
                                );
                                setState(next);
                              }}
                              onConfirm={(id) => void confirmEntryById(id)}
                              onClarify={(ent) => {
                                setClarifyingEntry(ent);
                                speak(ent.clarification || "Bataiye — kya aur kitna?");
                              }}
                              onQuickClarify={(ent, reply) => {
                                setClarifyingEntry(ent);
                                void handleUtterance(reply);
                              }}
                              onOpenBill={(ent) => setBillEntry(ent)}
                              onAddBillToKhata={async (id, total) => {
                                const target = state.entries.find((e) => e.id === id);
                                if (!target) return;
                                await confirmEntryById(id, {
                                  ...target,
                                  ledgerAction: "credit_given",
                                  billToKhata: true,
                                  amount: total,
                                  amountOrigin: "catalog",
                                });
                              }}
                              onToggleBillToKhata={(ent) => void handleToggleBillToKhata(ent)}
                              onSetItemRate={(idx, price) => void handleSetEntryItemRate(entry, idx, price)}
                              onHoldDraft={(ent) => void handleHoldDraft(ent)}
                              onSpeak={(ent) =>
                                speak(`${ent.party || "Customer"} ${ent.amount ? `${ent.amount} rupaye` : ""}`)
                              }
                            />
                            {issueKey && (
                              <div className="flex justify-end px-1">
                                <button
                                  type="button"
                                  onClick={() => openExternalOrJiraUrl(`/browse/${issueKey}`)}
                                  className="min-h-[44px] rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-3 text-xs font-bold text-light-primary hover:border-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-primary"
                                >
                                  Synced to Jira: {issueKey} ↗
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* Tab Panel 2: Khaata & Customer-Sorted MTD Ledger */}
              {screen === "khata" && (
                <section id="panel-khata" role="tabpanel" aria-labelledby="tab-khata" className="space-y-3">
                  {/* Customer Detail Drilldown (Stitch customer_udhaar_detail_warm_kirana) */}
                  {detailParty && (
                    <div className="neo-card space-y-3 rounded-xl border-2 border-light-primary p-4 dark:border-dark-primary">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-light-outline-variant pb-3 dark:border-dark-outline-variant">
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setDetailParty(null)}
                            aria-label="Back to Khaata list"
                            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-light-outline-variant bg-light-surface-container text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                          >
                            <ArrowLeftIcon size={16} />
                          </button>
                          <div>
                            <h3 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                              {detailKhata?.party || detailParty}
                            </h3>
                            <p className="text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              Kul Baki: ₹{(detailKhata?.netBalance ?? 0).toLocaleString("en-IN")} · {detailEntries.length} entries
                            </p>
                          </div>
                        </div>
                        {detailKhata && (
                          <a
                            href={buildKhataWhatsAppUrl(detailKhata, detailPhone, state.upiId)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-light-surface-variant px-4 text-sm font-bold text-light-primary hover:opacity-90 dark:bg-dark-secondary-container dark:text-dark-on-secondary-container"
                          >
                            WhatsApp Reminder ↗
                          </a>
                        )}
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Customer Phone (WhatsApp)
                          </label>
                          <input
                            type="tel"
                            aria-label={`Phone for ${detailParty}`}
                            value={detailPhone}
                            onChange={(e) => {
                              const nextPhones = {
                                ...(state.partyPhones || {}),
                                [detailParty.trim().toLowerCase()]: e.target.value,
                              };
                              void persistState({ ...state, partyPhones: nextPhones });
                            }}
                            placeholder="10-digit mobile"
                            className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant bg-light-surface-container-lowest px-3 font-mono text-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                          />
                        </div>

                        <div>
                          <span className="block text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Quick Partial Wasooli (Jama Karein)
                          </span>
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {[200, 500].map((amt) => (
                              <button
                                key={amt}
                                type="button"
                                onClick={() => void handleQuickWasooli(detailKhata?.party || detailParty, amt)}
                                className="min-h-[44px] rounded-full border border-light-outline-variant bg-light-surface-container px-3.5 text-sm font-bold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                              >
                                ₹{amt} Jama
                              </button>
                            ))}
                            {(detailKhata?.netBalance ?? 0) > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleQuickWasooli(
                                    detailKhata?.party || detailParty,
                                    detailKhata?.netBalance ?? 0,
                                  )
                                }
                                className="min-h-[44px] rounded-full bg-light-primary px-3.5 text-sm font-bold text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                              >
                                Full Clear
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      <form
                        className="flex items-center gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const amt = Number(customWasooliInput);
                          if (!Number.isFinite(amt) || amt <= 0) return;
                          void handleQuickWasooli(detailKhata?.party || detailParty, amt);
                        }}
                      >
                        <input
                          type="number"
                          min="1"
                          aria-label="Custom Wasooli amount"
                          value={customWasooliInput}
                          onChange={(e) => setCustomWasooliInput(e.target.value)}
                          placeholder="Custom ₹ Jama..."
                          className="min-h-[44px] flex-1 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest px-3 font-mono text-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                        />
                        <button
                          type="submit"
                          disabled={!customWasooliInput.trim()}
                          className="min-h-[44px] rounded-full bg-light-secondary px-4 text-sm font-bold text-light-on-secondary disabled:opacity-45 dark:bg-dark-secondary dark:text-dark-on-secondary"
                        >
                          Record Wasooli
                        </button>
                      </form>

                      {detailEntries.length > 0 && (
                        <div className="space-y-2 pt-1">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Hisaab Kitab ({detailEntries.length})
                          </h4>
                          {detailEntries.slice(0, 6).map((ent) => (
                            <div
                              key={ent.id}
                              className="flex items-center justify-between gap-2 rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3 py-2 text-sm dark:border-dark-outline-variant dark:bg-dark-surface-container"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-light-on-surface dark:text-dark-on-surface">
                                  {ent.items.length > 0
                                    ? ent.items.map((it) => `${it.quantity} ${it.unit} ${it.product}`).join(", ")
                                    : ent.ledgerAction === "payment_received"
                                      ? "Wasooli (Jama)"
                                      : "Udhaar Entry"}
                                </p>
                                <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  {formatIstDateLabel(ent.createdAt)} · {formatIstTimeLabel(ent.createdAt)}
                                </p>
                              </div>
                              <span
                                className={`shrink-0 font-mono font-bold tabular-nums ${
                                  ent.ledgerAction === "payment_received"
                                    ? "text-light-primary dark:text-dark-secondary"
                                    : "text-light-secondary dark:text-dark-tertiary"
                                }`}
                              >
                                {ent.ledgerAction === "payment_received" ? "-" : "+"}₹
                                {(ent.amount ?? 0).toLocaleString("en-IN")}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="neo-card rounded-xl p-4" role="region" aria-label="MTD Customer Ledger">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                          {mtd.monthLabel} MTD Khata &amp; Customer Summary
                        </h2>
                        <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          Tap any customer to inspect linked Jira tickets or record Wasooli
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPendingOnly((p) => !p)}
                          className={`min-h-[44px] rounded-full border px-3.5 text-sm font-bold ${
                            pendingOnly
                              ? "border-light-secondary bg-light-secondary text-light-on-secondary dark:border-dark-tertiary dark:bg-dark-tertiary dark:text-dark-on-tertiary"
                              : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                          }`}
                        >
                          {pendingOnly ? "Pending Only" : "All Parties"}
                        </button>
                        <label className="flex min-h-[44px] items-center gap-1.5 rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-3 text-sm font-bold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
                          <SortIcon size={14} />
                          <select
                            aria-label="Sort Khata customers"
                            value={mtdSort}
                            onChange={(e) => setMtdSort(e.target.value as MtdSortBy)}
                            className="bg-transparent font-bold text-light-on-surface focus:outline-none dark:text-dark-on-surface"
                          >
                            <option value="balance">Highest Baki</option>
                            <option value="billing">MTD Billing</option>
                            <option value="name">Customer A-Z</option>
                          </select>
                        </label>
                      </div>
                    </div>

                    <label className="relative mt-3 flex items-center">
                      <span className="sr-only">Search customer</span>
                      <SearchIcon
                        size={16}
                        className="pointer-events-none absolute left-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      />
                      <input
                        type="search"
                        aria-label="Search Khata customer"
                        value={khataSearch}
                        onChange={(e) => setKhataSearch(e.target.value)}
                        placeholder="Customer khojein..."
                        className="min-h-[44px] w-full rounded-full border border-light-outline-variant bg-light-surface-container-lowest pl-10 pr-4 text-sm text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                      />
                    </label>

                    {sortedMtdCustomers.length === 0 ? (
                      <p className="mt-4 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Abhi koi customer Khata data nahi hai.
                      </p>
                    ) : (
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead>
                            <tr className="border-b border-light-outline-variant text-xs text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                              <th className="py-2 pr-2">Customer</th>
                              <th className="py-2 pr-2 text-right">MTD Bill</th>
                              <th className="py-2 pr-2 text-right">Udhaar</th>
                              <th className="py-2 pr-2 text-right">Wasooli</th>
                              <th className="py-2 text-right">Net Baki</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sortedMtdCustomers.map((row) => {
                              const issues = partyJiraMap[row.party];
                              const isOpen = expandedParty === row.party;
                              return (
                                <tr
                                  key={row.partyKey}
                                  onClick={() => void handleExpandPartyJira(row.party)}
                                  className="cursor-pointer border-b border-light-outline-variant/60 hover:bg-light-surface-container/50 dark:border-dark-outline-variant/60 dark:hover:bg-dark-surface-container-high/50"
                                >
                                  <td className="py-2.5 pr-2 font-bold text-light-on-surface dark:text-dark-on-surface">
                                    <button
                                      type="button"
                                      aria-expanded={isOpen}
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        void handleExpandPartyJira(row.party);
                                      }}
                                      className="min-h-[44px] text-left font-bold text-light-on-surface hover:text-light-primary dark:text-dark-on-surface dark:hover:text-dark-primary"
                                    >
                                      {row.party}
                                    </button>
                                    {isOpen && (
                                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                        {issues?.length ? (
                                          issues.map((iss) => (
                                            <button
                                              key={iss.key}
                                              type="button"
                                              onClick={(ev) => {
                                                ev.stopPropagation();
                                                openExternalOrJiraUrl(`/browse/${iss.key}`);
                                              }}
                                              className="min-h-[44px] rounded-full border border-light-primary bg-light-surface-variant px-3 text-xs font-bold text-light-primary dark:border-dark-primary dark:bg-dark-primary-container dark:text-dark-on-primary-container"
                                            >
                                              {iss.key} · {iss.status}
                                            </button>
                                          ))
                                        ) : (
                                          <span className="text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                            No Jira issues found for {row.party}
                                          </span>
                                        )}
                                        <button
                                          type="button"
                                          onClick={(ev) => {
                                            ev.stopPropagation();
                                            setDetailParty(row.party);
                                          }}
                                          className="min-h-[44px] rounded-full bg-light-secondary px-3 text-xs font-bold text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary"
                                        >
                                          Details &amp; Wasooli
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2.5 pr-2 text-right font-mono tabular-nums">
                                    ₹{row.billingMtd.toLocaleString("en-IN")}
                                  </td>
                                  <td className="py-2.5 pr-2 text-right font-mono tabular-nums">
                                    ₹{row.udhaarMtd.toLocaleString("en-IN")}
                                  </td>
                                  <td className="py-2.5 pr-2 text-right font-mono tabular-nums text-emeraldPop dark:text-dark-secondary">
                                    ₹{row.wasooliMtd.toLocaleString("en-IN")}
                                  </td>
                                  <td className="py-2.5 text-right font-mono font-extrabold tabular-nums text-light-secondary dark:text-dark-tertiary">
                                    ₹{row.netBaki.toLocaleString("en-IN")}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Tab Panel 3: Stock & Galla */}
              {screen === "stock" && (
                <section id="panel-stock" role="tabpanel" aria-labelledby="tab-stock" className="space-y-3">
                  <div className="neo-card space-y-3 rounded-xl p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                          Dukaan Ka Stock ({state.stock.length} SKUs)
                        </h2>
                        <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {lowStockItems.length > 0
                            ? `Low stock alert: ${lowStockItems.map((s) => s.sku).join(", ")}`
                            : "Sabhi items stock mein healthy hain."}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {lowStockItems.length > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await createLowStockTaskRpc(
                                  state.defaultProjectKey || bootstrap.projectKey,
                                );
                                setBanner(
                                  res.created
                                    ? `Created Low-Stock Reorder Jira Task: ${res.issueKey}`
                                    : res.reason || "No low stock tasks needed.",
                                );
                              }}
                              className="min-h-[44px] rounded-full bg-cobalt px-3.5 text-xs font-extrabold text-white shadow-sm"
                            >
                              Create Reorder Jira Task
                            </button>
                            <a
                              href={buildReorderWhatsAppUrl(lowStockItems)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[44px] items-center rounded-full border border-light-outline-variant bg-light-surface-variant px-3.5 text-xs font-bold text-light-primary dark:border-dark-outline-variant dark:bg-dark-secondary-container dark:text-dark-on-secondary-container"
                            >
                              Reorder WhatsApp ↗
                            </a>
                          </>
                        )}
                        {state.entries.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              downloadCsvFile(
                                `distributor-orders-${todayIst}.csv`,
                                buildDistributorCsv(state.entries),
                              )
                            }
                            className="min-h-[44px] rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-3.5 text-xs font-bold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                          >
                            Export CSV
                          </button>
                        )}
                        {prevStockForUndo && (
                          <button
                            type="button"
                            onClick={async () => {
                              await persistState({ ...state, stock: prevStockForUndo });
                              setPrevStockForUndo(null);
                              setBanner("Stock change undone.");
                            }}
                            className="min-h-[44px] rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-3.5 text-xs font-bold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                          >
                            Undo Stock
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddSku((s) => !s);
                            setNewSkuName("");
                            setNewSkuQty("");
                            setNewSkuPrice("");
                            setSkuFormErr("");
                          }}
                          className="min-h-[44px] rounded-full bg-light-primary px-4 text-sm font-extrabold text-light-on-primary shadow-sm dark:bg-dark-primary dark:text-dark-on-primary"
                        >
                          + Add SKU
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <label className="relative flex min-w-0 flex-1 items-center">
                        <span className="sr-only">Search stock item</span>
                        <SearchIcon
                          size={16}
                          className="pointer-events-none absolute left-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        />
                        <input
                          type="search"
                          aria-label="Search stock item"
                          value={stockSearch}
                          onChange={(e) => setStockSearch(e.target.value)}
                          placeholder="Item khojein..."
                          className="min-h-[44px] w-full rounded-full border border-light-outline-variant bg-light-surface-container-lowest pl-10 pr-4 text-sm text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                        />
                      </label>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setStockFilter("all")}
                          className={`min-h-[44px] rounded-full border px-3.5 text-xs font-bold ${
                            stockFilter === "all"
                              ? "border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary"
                              : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                          }`}
                        >
                          All ({state.stock.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setStockFilter("low")}
                          className={`min-h-[44px] rounded-full border px-3.5 text-xs font-bold ${
                            stockFilter === "low"
                              ? "border-light-secondary bg-light-secondary text-light-on-secondary dark:border-dark-tertiary dark:bg-dark-tertiary dark:text-dark-on-tertiary"
                              : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                          }`}
                        >
                          Kam Stock ({lowStockItems.length})
                        </button>
                      </div>
                    </div>

                    {showAddSku && (
                      <form
                        onSubmit={(e) => void handleAddSkuSubmit(e)}
                        className="rounded-xl border-2 border-light-primary bg-light-surface-container-low p-3.5 dark:border-dark-primary dark:bg-dark-surface-container"
                      >
                        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                          <div>
                            <label htmlFor="sku-name" className="block text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              Item name
                            </label>
                            <input
                              id="sku-name"
                              aria-label="New SKU name"
                              value={newSkuName}
                              onChange={(e) => setNewSkuName(e.target.value)}
                              className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant bg-white px-2.5 text-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                            />
                          </div>
                          <div>
                            <label htmlFor="sku-qty" className="block text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              Qty
                            </label>
                            <input
                              id="sku-qty"
                              aria-label="New SKU quantity"
                              type="number"
                              step="0.1"
                              value={newSkuQty}
                              onChange={(e) => setNewSkuQty(e.target.value)}
                              className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant bg-white px-2.5 text-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                            />
                          </div>
                          <div>
                            <label htmlFor="sku-unit" className="block text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              Unit
                            </label>
                            <select
                              id="sku-unit"
                              aria-label="New SKU unit"
                              value={newSkuUnit}
                              onChange={(e) => setNewSkuUnit(e.target.value)}
                              className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant bg-white px-2 text-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                            >
                              <option value="kg">kg</option>
                              <option value="litre">litre</option>
                              <option value="packet">packet</option>
                              <option value="piece">piece</option>
                            </select>
                          </div>
                          <div>
                            <label htmlFor="sku-rate" className="block text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              Rate (₹)
                            </label>
                            <input
                              id="sku-rate"
                              aria-label="New SKU rate"
                              type="number"
                              value={newSkuPrice}
                              onChange={(e) => setNewSkuPrice(e.target.value)}
                              className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant bg-white px-2.5 text-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                            />
                          </div>
                        </div>
                        {skuFormErr && (
                          <p className="mt-2 text-xs font-bold text-light-error dark:text-dark-error">
                            {skuFormErr}
                          </p>
                        )}
                        <div className="mt-3 flex justify-end gap-2">
                          <button
                            type="submit"
                            className="min-h-[44px] rounded-full bg-light-primary px-5 text-sm font-extrabold text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                          >
                            Save SKU
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {visibleStock.map((item) => {
                        const isLow = item.quantity <= item.lowThreshold;
                        const isCustom = !isDefaultStockSku(item.sku);
                        return (
                          <div
                            key={item.sku}
                            className={`rounded-xl border-2 p-3.5 ${
                              isLow
                                ? "border-light-secondary bg-light-secondary-container/45 dark:border-dark-tertiary dark:bg-dark-surface-container-high"
                                : "border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-base font-extrabold text-light-on-surface dark:text-dark-on-surface">
                                {item.label}
                              </span>
                              <div className="flex items-center gap-1.5">
                                {isLow && (
                                  <span className="rounded-full bg-light-secondary px-2.5 py-0.5 text-xs font-extrabold text-light-on-secondary dark:bg-dark-tertiary dark:text-dark-on-tertiary">
                                    Low
                                  </span>
                                )}
                                {isCustom && (
                                  <button
                                    type="button"
                                    aria-label={`Remove ${item.sku}`}
                                    onClick={async () => {
                                      setPrevStockForUndo(state.stock);
                                      const res = removeCustomSku(state.stock, item.sku);
                                      if (res.removed) {
                                        await persistState({ ...state, stock: res.nextStock });
                                      }
                                    }}
                                    className="min-h-[44px] rounded-full border border-light-error/40 bg-light-error-container px-2.5 text-xs font-bold text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container"
                                  >
                                    Remove
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                              <span className="font-mono font-bold tabular-nums text-light-on-surface dark:text-dark-on-surface">
                                {item.quantity} {item.unit}
                              </span>
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="flex items-center gap-1 text-xs font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  <span>₹</span>
                                  <input
                                    type="number"
                                    aria-label={`${item.sku} rate`}
                                    value={item.unitPrice}
                                    onChange={(e) => {
                                      const nextRate = Math.max(0, Number(e.target.value) || 0);
                                      const nextStock = updateSkuPrice(state.stock, item.sku, nextRate);
                                      void persistState({ ...state, stock: nextStock });
                                    }}
                                    className="min-h-[44px] w-20 rounded-xl border border-light-outline-variant bg-white px-2 text-right font-mono font-bold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                                  />
                                  <span>/{item.unit}</span>
                                </label>
                                <label className="flex items-center gap-1 text-xs font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  <span>Alert≤</span>
                                  <input
                                    type="number"
                                    aria-label={`${item.sku} alert threshold`}
                                    value={item.lowThreshold}
                                    onChange={(e) => {
                                      const nextThresh = Math.max(0, Number(e.target.value) || 0);
                                      const nextStock = updateSkuLowThreshold(state.stock, item.sku, nextThresh);
                                      void persistState({ ...state, stock: nextStock });
                                    }}
                                    className="min-h-[44px] w-14 rounded-xl border border-light-outline-variant bg-white px-1.5 text-right font-mono font-bold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                                  />
                                </label>
                              </div>
                            </div>

                            <div className="mt-2.5 flex gap-2">
                              <button
                                type="button"
                                aria-label={`Decrease ${item.sku} stock`}
                                onClick={async () => {
                                  setPrevStockForUndo(state.stock);
                                  const nextStock = decrementSkuQuantity(state.stock, item.sku, 1);
                                  await persistState({ ...state, stock: nextStock });
                                }}
                                className="min-h-[44px] min-w-[44px] rounded-full border border-light-outline-variant bg-light-surface-container px-3 text-sm font-bold text-light-on-surface hover:border-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                              >
                                -1
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  setPrevStockForUndo(state.stock);
                                  const nextStock = adjustSkuQuantity(state.stock, item.sku, 5);
                                  await persistState({ ...state, stock: nextStock });
                                }}
                                className="min-h-[44px] flex-1 rounded-full border border-light-outline-variant bg-light-surface-container text-sm font-bold text-light-on-surface hover:border-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                              >
                                +5 {item.unit}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>
              )}

              {/* Tab Panel 4: Setup */}
              {screen === "setup" && (
                <section id="panel-setup" role="tabpanel" aria-labelledby="tab-setup" className="space-y-3">
                  <div className="neo-card space-y-4 rounded-xl p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                        Dukaan Setup &amp; Jira Integration
                      </h2>
                      <button
                        type="button"
                        onClick={() => void toggleTheme()}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-light-outline-variant bg-light-surface-container px-3.5 text-sm font-bold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                      >
                        {theme === "dark" ? <SunIcon size={16} /> : <MoonIcon size={16} />}
                        <span>{theme === "dark" ? "Light Mode" : "Dark Mode"}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="shop-name" className="block text-xs font-bold text-light-on-surface dark:text-dark-on-surface">
                          Business name
                        </label>
                        <input
                          id="shop-name"
                          type="text"
                          value={state.shopName}
                          onChange={(e) => void persistState({ ...state, shopName: e.target.value })}
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant bg-white px-3 text-sm font-semibold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                        />
                      </div>

                      <div>
                        <label htmlFor="shop-upi" className="block text-xs font-bold text-light-on-surface dark:text-dark-on-surface">
                          Shop UPI ID (for Bill QR)
                        </label>
                        <input
                          id="shop-upi"
                          type="text"
                          value={state.upiId || ""}
                          onChange={(e) => void persistState({ ...state, upiId: e.target.value })}
                          placeholder="shopname@upi"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant bg-white px-3 font-mono text-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                        />
                      </div>

                      <div>
                        <label htmlFor="shop-phone" className="block text-xs font-bold text-light-on-surface dark:text-dark-on-surface">
                          Shop Phone
                        </label>
                        <input
                          id="shop-phone"
                          type="tel"
                          value={state.shopPhone || ""}
                          onChange={(e) => void persistState({ ...state, shopPhone: e.target.value })}
                          placeholder="9820144120"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant bg-white px-3 font-mono text-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                        />
                      </div>

                      <div>
                        <label htmlFor="shop-address" className="block text-xs font-bold text-light-on-surface dark:text-dark-on-surface">
                          Shop Address
                        </label>
                        <input
                          id="shop-address"
                          type="text"
                          value={state.shopAddress || ""}
                          onChange={(e) => void persistState({ ...state, shopAddress: e.target.value })}
                          placeholder="Main Bazaar Road"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant bg-white px-3 text-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <img
                        src={logoSrc}
                        alt="Shop logo preview"
                        onError={() => {
                          if (logoSrc !== "/vyaparvani-logo.png") setLogoSrc("/vyaparvani-logo.png");
                        }}
                        className="h-12 w-12 rounded-full border-2 border-light-primary bg-white object-cover dark:border-dark-primary"
                      />
                      <label
                        htmlFor="shop-logo-upload"
                        className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full border border-light-outline-variant bg-light-surface-container px-4 text-sm font-bold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                      >
                        <UploadIcon size={15} />
                        <span>Upload Shop Logo</span>
                      </label>
                      <input
                        id="shop-logo-upload"
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = () => {
                            const dataUrl = typeof reader.result === "string" ? reader.result : "";
                            void persistState({ ...state, businessLogoDataUrl: dataUrl });
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                      {state.businessLogoDataUrl && (
                        <button
                          type="button"
                          onClick={() => void persistState({ ...state, businessLogoDataUrl: "" })}
                          className="min-h-[44px] rounded-full border border-light-outline-variant bg-white px-3.5 text-sm font-semibold text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant"
                        >
                          Remove logo
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="jira-project-key" className="block text-xs font-bold text-light-on-surface dark:text-dark-on-surface">
                          Jira Project Key (for Order Sync)
                        </label>
                        <input
                          id="jira-project-key"
                          type="text"
                          value={state.defaultProjectKey || bootstrap.projectKey}
                          onChange={(e) =>
                            void persistState({
                              ...state,
                              defaultProjectKey: e.target.value.toUpperCase(),
                            })
                          }
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant bg-white px-3 text-sm font-bold uppercase text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                        />
                      </div>

                      <div>
                        <label htmlFor="credit-threshold" className="block text-xs font-bold text-light-on-surface dark:text-dark-on-surface">
                          Credit Review Alert Threshold (₹)
                        </label>
                        <input
                          id="credit-threshold"
                          type="number"
                          value={state.creditAlertThreshold}
                          onChange={(e) =>
                            void persistState({
                              ...state,
                              creditAlertThreshold: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant bg-white px-3 font-mono text-sm font-bold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                        />
                      </div>
                    </div>

                    <label className="flex min-h-[44px] items-center gap-2.5 text-sm font-bold text-light-on-surface dark:text-dark-on-surface">
                      <input
                        type="checkbox"
                        checked={state.autoSyncJira}
                        onChange={(e) => void persistState({ ...state, autoSyncJira: e.target.checked })}
                        className="h-5 w-5 rounded border-light-outline dark:border-dark-outline"
                      />
                      <span>Auto-create Jira issue when confirming counter orders</span>
                    </label>

                    <div className="rounded-xl border border-light-outline-variant bg-light-surface-container-low p-3 text-xs dark:border-dark-outline-variant dark:bg-dark-surface-container">
                      {(() => {
                        const mem = state.learningMemory ?? createEmptyLearningMemory();
                        const st = getLearningSummaryStats(mem);
                        return (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="font-bold text-light-on-surface dark:text-dark-on-surface">
                                Self-Learning Model Memory ({st.totalPatterns} learned)
                              </p>
                              <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {st.skuAliasCount} SKU aliases · {st.partyAliasCount} customer nicknames · {st.scenarioCount} scenarios
                              </p>
                            </div>
                            {st.totalPatterns > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  void persistState({
                                    ...state,
                                    learningMemory: createEmptyLearningMemory(),
                                  })
                                }
                                className="min-h-[44px] rounded-full border border-light-outline-variant bg-white px-3.5 text-xs font-bold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                              >
                                Reset Learned
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-light-outline-variant pt-3 dark:border-dark-outline-variant">
                      <div className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Mode: <strong>{bootstrap.storageBackend}</strong> ·{" "}
                        {bootstrap.cloudAiEnabled
                          ? "Cloud + Local 7-language engine active"
                          : "Local 7-language engine active"}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            downloadCsvFile(
                              `day-close-${todayIst}.csv`,
                              buildDayCloseCsv(state.entries, state.shopName, todayIst),
                            )
                          }
                          className="min-h-[44px] rounded-full border border-light-outline-variant bg-light-surface-container px-4 text-sm font-bold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                        >
                          Download Day CSV
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const next = await seedSampleWorkspaceRpc(
                              state.defaultProjectKey || bootstrap.projectKey,
                            );
                            setState(next);
                            setBanner("Sample store records loaded.");
                          }}
                          className="min-h-[44px] rounded-full border border-light-outline-variant bg-light-surface-container px-4 text-sm font-bold text-light-on-surface hover:border-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                        >
                          Load Sample Store Data
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              )}
            </main>
          </div>
        </div>

        {/* Mobile Bottom 4-Tab Bar (< lg) */}
        <nav
          role="tablist"
          aria-label="Counter sections"
          className="fixed bottom-0 left-0 right-0 z-30 border-t-2 border-light-outline-variant bg-light-surface-container-lowest/90 backdrop-blur-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low/90 lg:hidden"
        >
          <div className="mx-auto grid max-w-3xl grid-cols-4 gap-1.5 px-3 py-2">
            {TAB_ITEMS.map((tab, idx) => {
              const active = screen === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`tab-${tab.id}`}
                  ref={(el) => {
                    mobileTabRefs.current[tab.id] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`panel-${tab.id}`}
                  tabIndex={active ? 0 : -1}
                  onKeyDown={(e) => handleTabKeyDown(e, idx, false)}
                  onClick={() => setScreen(tab.id)}
                  className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl border text-xs font-extrabold transition ${
                    active
                      ? "border-light-primary bg-light-surface-variant text-light-primary dark:border-dark-primary dark:bg-dark-primary-container dark:text-dark-on-primary-container"
                      : "border-transparent bg-transparent text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
                  }`}
                >
                  {tab.id === "all" && <ReceiptIcon size={17} />}
                  {tab.id === "khata" && <BookIcon size={17} />}
                  {tab.id === "stock" && <PackageIcon size={17} />}
                  {tab.id === "setup" && <SlidersIcon size={17} />}
                  <span className="mt-0.5">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <AskAiSheet
          open={askAiOpen}
          onToggle={setAskAiOpen}
          disabled={parsing}
          listening={listening}
          parsing={parsing}
          latestDraft={latestDraft}
          latestConfirmed={latestConfirmed}
          topPartyName={sortedMtdCustomers[0]?.party || ""}
          mtdBilling={mtd.billingMtd}
          mtdPartyCount={mtd.customers.length}
          monthLabel={mtd.monthLabel}
          voiceAnswer={voiceAnswer}
          askAiContext={askAiContext}
          onRunCommand={(u) => void handleUtterance(u)}
          onAskAiAction={(action) => void handleAskAiAction(action)}
          onStartVoice={() => {
            askVoicePendingRef.current = true;
            setAutoStartKey((k) => k + 1);
          }}
          onNavigateTab={(t) => {
            setScreen(t);
            setAskAiOpen(false);
          }}
          onOpenAddSku={(prefill) => {
            setScreen("stock");
            setShowAddSku(true);
            if (prefill) setNewSkuName(prefill);
            setAskAiOpen(false);
          }}
          onSpeakAnswer={speak}
          onLearnAskAiFollowUp={async ({ unclearQuestion, resolvedQuestion, result }) => {
            const resL = learnAskAiResolution(
              state.learningMemory ?? createEmptyLearningMemory(),
              {
                unclearQuestion,
                resolvedQuestion,
                kind: result.kind,
                targetParty: result.referencedParties?.[0],
                targetSku: result.referencedSkus?.[0],
              },
            );
            await persistState({ ...state, learningMemory: resL.nextMemory });
          }}
        />

        <VoiceCheatSheetModal
          open={guideOpen}
          onClose={() => setGuideOpen(false)}
          onSpeakSample={speak}
          onTrySample={(txt) => void handleUtterance(txt)}
          onStartVoice={() => setAutoStartKey((k) => k + 1)}
        />
      </div>

      {billEntry && (
        <BillModal
          entry={billEntry}
          bill={computeOrderBill(billEntry.items, state.stock)}
          shopName={state.shopName}
          shopLogo={state.businessLogoDataUrl}
          shopPhone={state.shopPhone}
          shopAddress={state.shopAddress}
          upiId={state.upiId}
          partyPhone={getPartyPhone(billEntry.party)}
          previousBalance={billPreviousBalance}
          onClose={() => setBillEntry(null)}
        />
      )}
    </div>
  );
}
