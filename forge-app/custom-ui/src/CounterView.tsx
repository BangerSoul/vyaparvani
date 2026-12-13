import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AskAiSheet, { type CounterScreen } from "@/components/AskAiSheet";
import BillModal from "@/components/BillModal";
import EntryCard from "@/components/EntryCard";
import {
  BookIcon,
  ChevronDownIcon,
  CloseIcon,
  GlobeIcon,
  PackageIcon,
  ReceiptIcon,
  SlidersIcon,
  SortIcon,
  StoreIcon,
  UploadIcon,
  VolumeIcon,
  WaveIcon,
} from "@/components/Icons";
import MicControl from "@/components/MicControl";
import TranscriptDisplay, { type TranscriptDisplayHandle } from "@/components/TranscriptDisplay";
import {
  addCustomSku,
  applyRestock,
  computeOrderBill,
  getLowStockItems,
  parseStockOperation,
  removeSkuItem,
  snapshotOrderItems,
  updateSkuPrice,
  type StockItem,
} from "@/lib/inventory";
import { LANG_STORAGE_KEY, SUPPORTED_LANGUAGES, type LanguageId } from "@/lib/languages";
import { computeMtdAndTillDate } from "@/lib/mtd";
import { getIstDate, type ParsedEntry } from "@/lib/schema";
import { computePartyBalances, findCanonicalPartyName, toDraft, type Entry } from "@/lib/store";
import { normalizeWhatsAppDigits, parseVoiceCommand } from "@/lib/voice-commands";
import {
  confirmAndSyncEntryRpc,
  createLowStockTaskRpc,
  deleteEntryRpc,
  openExternalOrJiraUrl,
  parseUtteranceRpc,
  revertEntryToDraftRpc,
  saveWorkspaceStateRpc,
  searchPartyJiraIssuesRpc,
  seedDemoWorkspaceRpc,
  type BootstrapData,
  type JiraIssueSummary,
  type ShopWorkspaceState,
} from "./bridge";

type MtdSortBy = "balance" | "billing" | "name";
type LedgerFilter = "all" | "orders" | "khata";

const TAB_ITEMS: Array<{ id: CounterScreen; label: string }> = [
  { id: "all", label: "Hisaab" },
  { id: "khata", label: "Khaata" },
  { id: "stock", label: "Stock" },
  { id: "setup", label: "Setup" },
];

export default function CounterView({ bootstrap }: { bootstrap: BootstrapData }) {
  const [state, setState] = useState<ShopWorkspaceState>(bootstrap.state);
  const [screen, setScreen] = useState<CounterScreen>("all");
  const [langId, setLangId] = useState<LanguageId>("hinglish");
  const [langOpen, setLangOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [listening, setListening] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [typed, setTyped] = useState("");
  const [hint, setHint] = useState("");
  const [banner, setBanner] = useState("");
  const [clarifyingEntry, setClarifyingEntry] = useState<Entry | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [billEntry, setBillEntry] = useState<Entry | null>(null);
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>("all");
  const [askAiOpen, setAskAiOpen] = useState(false);
  const [voiceAnswer, setVoiceAnswer] = useState<{
    question: string;
    answer: string;
    kind: NonNullable<ParsedEntry["queryKind"]>;
    missingSku?: string;
  } | null>(null);

  // Khaata MTD filters
  const [pendingOnly, setPendingOnly] = useState(false);
  const [mtdSort, setMtdSort] = useState<MtdSortBy>("balance");
  const [partyJiraMap, setPartyJiraMap] = useState<Record<string, JiraIssueSummary[]>>({});
  const [expandedParty, setExpandedParty] = useState<string | null>(null);

  // Add SKU form (explicitly starts empty, zero placeholders)
  const [showAddSku, setShowAddSku] = useState(false);
  const [newSkuName, setNewSkuName] = useState("");
  const [newSkuQty, setNewSkuQty] = useState("");
  const [newSkuUnit, setNewSkuUnit] = useState("kg");
  const [newSkuPrice, setNewSkuPrice] = useState("");
  const [skuFormErr, setSkuFormErr] = useState("");
  const [prevStockForUndo, setPrevStockForUndo] = useState<StockItem[] | null>(null);

  // WhatsApp contact confirm bar
  const [whatsAppConfirm, setWhatsAppConfirm] = useState<{
    party: string;
    phone: string;
    message: string;
  } | null>(null);

  const [jiraSyncBusy, setJiraSyncBusy] = useState(false);
  const [autoStartKey, setAutoStartKey] = useState(0);

  const transcriptRef = useRef<TranscriptDisplayHandle>(null);
  const langMenuRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<CounterScreen, HTMLButtonElement | null>>({
    all: null,
    khata: null,
    stock: null,
    setup: null,
  });

  const activeLang = SUPPORTED_LANGUAGES.find((l) => l.id === langId) ?? SUPPORTED_LANGUAGES[0];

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
    for (const e of state.entries) {
      if (e.status !== "confirmed") continue;
      const dt = new Date(e.createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      if (dt !== todayIst) continue;
      count += 1;
      if (e.type === "order") {
        const b = computeOrderBill(e.items, state.stock);
        billed += e.amount ?? b.total;
      }
    }
    return { billed, count };
  }, [state.entries, state.stock, todayIst]);

  const sortedMtdCustomers = useMemo(() => {
    const filtered = pendingOnly ? mtd.customers.filter((c) => c.netBaki > 0) : mtd.customers;
    return [...filtered].sort((a, b) => {
      if (mtdSort === "name") return a.party.localeCompare(b.party);
      if (mtdSort === "billing") return b.billingMtd - a.billingMtd;
      return b.netBaki - a.netBaki || b.billingMtd - a.billingMtd;
    });
  }, [mtd.customers, pendingOnly, mtdSort]);

  const visibleEntries = useMemo(() => {
    if (ledgerFilter === "orders") return state.entries.filter((e) => e.type === "order");
    if (ledgerFilter === "khata") {
      return state.entries.filter((e) => e.type === "ledger" || e.ledgerAction !== null || e.billToKhata);
    }
    return state.entries;
  }, [state.entries, ledgerFilter]);

  async function persistState(nextState: ShopWorkspaceState) {
    setState(nextState);
    try {
      const saved = await saveWorkspaceStateRpc(bootstrap.projectKey || nextState.defaultProjectKey, nextState);
      setState(saved);
    } catch (e) {
      setBanner(e instanceof Error ? e.message : "State sync issue — saved locally.");
    }
  }

  async function confirmEntryById(entryId: string, overrideEntry?: Entry) {
    const target = overrideEntry ?? state.entries.find((e) => e.id === entryId);
    if (!target) return;
    setJiraSyncBusy(true);
    try {
      const res = await confirmAndSyncEntryRpc({
        projectKey: state.defaultProjectKey || bootstrap.projectKey,
        entry: target,
        createJiraIssue: state.autoSyncJira && Boolean(state.defaultProjectKey || bootstrap.projectKey),
      });
      setState(res.state);
      const saved = res.state.entries.find((e) => e.id === target.id) || target;
      const amt = saved.amount ?? 0;
      const msg = `${saved.party || "Counter"} saved${amt > 0 ? ` · ₹${amt}` : ""}${
        res.syncedIssueKey ? ` · Jira ${res.syncedIssueKey}` : ""
      }`;
      setBanner(msg);
      speak(msg);
    } catch (e) {
      setBanner(e instanceof Error ? e.message : "Confirm / Jira sync failed");
    } finally {
      setJiraSyncBusy(false);
    }
  }

  async function handleUtterance(rawInput: string) {
    const clean = rawInput.trim();
    if (!clean) return;
    setParsing(true);
    setBanner("");

    try {
      // 1. Check voice action commands first
      const cmd = parseVoiceCommand(clean, { knownSkus: state.stock.map((s) => s.sku) });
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
        const message = `Namaste ${party}, ${state.shopName} bill/ledger summary: ₹${amt} (Kaccha estimate, not a tax invoice).`;
        setWhatsAppConfirm({
          party,
          phone: normalizeWhatsAppDigits(cmd.phone),
          message,
        });
        speak(`${party} ka WhatsApp contact number confirm kijiye.`);
        return;
      }

      // 2. Check stock add/set operations ("chawal ka stock 200 kg kar do")
      const stockOp = parseStockOperation(clean);
      if (stockOp) {
        const opParsed = await parseUtteranceRpc({ utterance: stockOp.cleanUtterance, language: langId });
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

      const res = await parseUtteranceRpc({
        utterance: clean,
        language: langId,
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
        const existingNames = state.entries.map((e) => e.party).filter(Boolean);
        const queryParty = res.parsed.party
          ? findCanonicalPartyName(res.parsed.party, existingNames) || res.parsed.party
          : "";
        let answer = "";
        let missingSku: string | undefined;

        if (res.parsed.queryKind === "stock_level") {
          const itemQuery = res.parsed.items[0]?.product?.trim() || "";
          if (!itemQuery) {
            const summary = state.stock
              .slice(0, 4)
              .map((s) => `${s.sku}: ${s.quantity} ${s.unit}`)
              .join(", ");
            answer = `Kaunsa product ya SKU check karna hai? Current top stock: ${summary}.`;
          } else {
            const found = state.stock.find(
              (s) =>
                s.sku.toLowerCase() === itemQuery.toLowerCase() ||
                s.label.toLowerCase().includes(itemQuery.toLowerCase()),
            );
            if (found) {
              answer = `${found.label} stock mein ${found.quantity} ${found.unit} bacha hai (rate ₹${found.unitPrice}/${found.unit}).`;
            } else {
              missingSku = itemQuery;
              answer = `'${itemQuery}' catalog mein nahi hai. Kya ise naya SKU add karna hai?`;
            }
          }
        } else if (res.parsed.queryKind === "party_balance") {
          if (!queryParty) {
            answer = `Kul pending Udhaar ₹${mtd.creditTillDate.toLocaleString("en-IN")} across ${partyBalances.length} customers.`;
          } else {
            const pBal = partyBalances.find(
              (b) => b.party.toLowerCase() === queryParty.toLowerCase(),
            );
            answer = pBal
              ? `${pBal.party} ka net baki ₹${pBal.netBalance.toLocaleString("en-IN")} hai (Udhaar ₹${pBal.creditTotal}, Wasooli ₹${pBal.paidTotal}).`
              : `${queryParty} ke naam par abhi koi Khata entry nahi hai.`;
          }
        } else {
          answer = `Aaj ${aajTotals.count} entries · ₹${aajTotals.billed.toLocaleString("en-IN")} billed. ${mtd.monthLabel} MTD billing ₹${mtd.billingMtd.toLocaleString("en-IN")}.`;
        }

        setVoiceAnswer({
          question: clean,
          answer,
          kind: res.parsed.queryKind || "general",
          missingSku,
        });
        setAskAiOpen(true);
        speak(answer);
        setTyped("");
        transcriptRef.current?.clear();
        return;
      }

      const existingParties = state.entries.map((e) => e.party).filter(Boolean);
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
        await persistState({ ...state, entries: nextEntries });
        setClarifyingEntry(null);
        setHighlightedId(updated.id);
      } else {
        await persistState({ ...state, entries: [draft, ...state.entries] });
        setHighlightedId(draft.id);
      }

      if (draft.clarification) {
        speak(draft.clarification);
      }
      setTyped("");
      transcriptRef.current?.clear();
    } catch (e) {
      setBanner(e instanceof Error ? e.message : "Could not process utterance.");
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
    setPrevStockForUndo(state.stock);
    await persistState({ ...state, stock: nextStock });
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

  function handleTabKeyDown(e: React.KeyboardEvent, idx: number) {
    let nextIdx = idx;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % TAB_ITEMS.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + TAB_ITEMS.length) % TAB_ITEMS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = TAB_ITEMS.length - 1;
    else return;
    e.preventDefault();
    const nextTab = TAB_ITEMS[nextIdx].id;
    setScreen(nextTab);
    tabRefs.current[nextTab]?.focus();
  }

  const latestDraft = state.entries.find((e) => e.status === "draft") || null;
  const latestConfirmed = state.entries.find((e) => e.status === "confirmed") || null;

  return (
    <div className="min-h-screen bg-surface pb-28 text-ink">
      <header className="border-b border-lineSoft bg-white">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5">
            {state.businessLogoDataUrl ? (
              <img
                src={state.businessLogoDataUrl}
                alt={`${state.shopName} logo`}
                className="h-10 w-10 rounded-xl border-[1.5px] border-ink object-cover shadow-neo-sm"
              />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border-[1.5px] border-ink bg-saffron text-white shadow-neo-sm">
                <StoreIcon size={20} />
              </div>
            )}
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-base font-extrabold text-ink">{state.shopName}</span>
                <span className="rounded-full border border-lineSoft bg-surface px-2 py-0.5 text-[10px] font-bold text-inkSoft">
                  {bootstrap.storageBackend}
                </span>
              </div>
              <p className="text-[11px] font-medium text-inkSoft">
                {bootstrap.projectKey ? `Jira ${bootstrap.projectKey}` : "VyaparVani Desk"} ·{" "}
                {bootstrap.cloudAiEnabled ? "Groq + Offline Fallback" : "Zero-Key Offline Engine"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div ref={langMenuRef} className="relative">
              <button
                type="button"
                aria-expanded={langOpen}
                onClick={() => setLangOpen((o) => !o)}
                className="flex min-h-11 items-center gap-1.5 rounded-xl border-[1.5px] border-ink bg-white px-3 text-xs font-bold text-ink shadow-neo-sm"
              >
                <GlobeIcon size={15} />
                <span>{activeLang.label.split("·")[0].trim()}</span>
                <ChevronDownIcon size={14} />
              </button>
              {langOpen && (
                <div className="neo-card absolute right-0 z-40 mt-1.5 w-52 rounded-2xl p-1.5">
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
                      className={`flex min-h-10 w-full items-center justify-between rounded-xl px-3 text-left text-xs font-bold ${
                        l.id === langId ? "bg-saffron text-white" : "text-ink hover:bg-surface"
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
              className={`flex min-h-11 min-w-11 items-center justify-center rounded-xl border-[1.5px] border-ink px-2.5 text-xs font-bold shadow-neo-sm ${
                muted ? "bg-surface text-inkSoft" : "bg-emeraldTint text-emeraldPop"
              }`}
            >
              <VolumeIcon size={16} />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-4 px-4 pt-4">
        {/* Aaj + Till Date Summary above Voice Box */}
        <section aria-label="Aaj aur Till Date Summary" className="grid grid-cols-3 gap-2.5">
          <div className="neo-soft rounded-2xl px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-inkSoft">
              <span className="h-2 w-2 rounded-full bg-cobalt" />
              Aaj Billing ({aajTotals.count})
            </div>
            <div className="mt-1 text-lg font-extrabold tabular-nums text-ink">
              ₹{aajTotals.billed.toLocaleString("en-IN")}
            </div>
            <div className="text-[11px] font-medium text-inkSoft">
              Till date: ₹{mtd.salesBilledTillDate.toLocaleString("en-IN")}
            </div>
          </div>

          <div className="neo-soft rounded-2xl px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-inkSoft">
              <span className="h-2 w-2 rounded-full bg-amberPop" />
              Kul Udhaar Baki
            </div>
            <div className="mt-1 text-lg font-extrabold tabular-nums text-amberPop">
              ₹{Math.max(0, mtd.creditTillDate - mtd.wasooliTillDate).toLocaleString("en-IN")}
            </div>
            <div className="text-[11px] font-medium text-inkSoft">
              {mtd.monthLabel} MTD: ₹{mtd.udhaarMtd.toLocaleString("en-IN")}
            </div>
          </div>

          <div className="neo-soft rounded-2xl px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-inkSoft">
              <span className="h-2 w-2 rounded-full bg-emeraldPop" />
              Wasooli Jama
            </div>
            <div className="mt-1 text-lg font-extrabold tabular-nums text-emeraldPop">
              ₹{mtd.wasooliTillDate.toLocaleString("en-IN")}
            </div>
            <div className="text-[11px] font-medium text-inkSoft">
              {mtd.monthLabel} MTD: ₹{mtd.wasooliMtd.toLocaleString("en-IN")}
            </div>
          </div>
        </section>

        {/* Full-Width Box Mic Card */}
        <section className="neo-card rounded-2xl p-4">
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
                  void handleUtterance(fin.trim());
                }
              }}
              onError={(err) => setHint(err)}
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
                className="min-h-12 min-w-0 flex-1 rounded-xl border-[1.5px] border-ink bg-white px-3.5 text-sm font-semibold text-ink focus:border-cobalt focus:outline-none"
              />
              <button
                type="submit"
                disabled={parsing || !typed.trim()}
                className="min-h-12 min-w-12 rounded-xl border-[1.5px] border-ink bg-saffron px-3.5 text-sm font-extrabold text-white shadow-neo-sm disabled:opacity-45"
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

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-inkSoft">
            <span>Tap mic & speak in {activeLang.label.split("·")[0]} — auto-syncs with Jira</span>
            <button
              type="button"
              onClick={() => void handleUtterance(activeLang.sample)}
              className="rounded-lg border border-lineSoft bg-surface px-2.5 py-1 text-xs font-bold text-ink hover:border-ink"
            >
              Try Sample
            </button>
          </div>
        </section>

        {banner && (
          <div
            role="status"
            className="neo-soft flex items-center justify-between gap-2 rounded-2xl bg-cobaltTint px-3.5 py-2.5 text-xs font-bold text-ink"
          >
            <span>{banner}</span>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => setBanner("")}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-lineSoft bg-white"
            >
              <CloseIcon size={14} />
            </button>
          </div>
        )}

        {whatsAppConfirm && (
          <div className="neo-card flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-emeraldTint p-3">
            <div className="text-xs font-bold text-ink">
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
                className="min-h-10 rounded-xl border-[1.5px] border-ink bg-emeraldPop px-3 text-xs font-extrabold text-white"
              >
                Open WhatsApp
              </button>
              <button
                type="button"
                onClick={() => setWhatsAppConfirm(null)}
                className="min-h-10 rounded-xl border border-lineSoft bg-white px-3 text-xs font-semibold text-inkSoft"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Tab Panel 1: Hisaab */}
        {screen === "all" && (
          <section id="panel-all" role="tabpanel" aria-labelledby="tab-all" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex gap-1.5">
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
                    className={`min-h-10 rounded-xl border px-3 text-xs font-bold ${
                      ledgerFilter === f.id
                        ? "border-ink bg-ink text-white"
                        : "border-lineSoft bg-white text-inkSoft"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              {jiraSyncBusy && <span className="text-xs font-bold text-cobalt">Syncing Jira…</span>}
            </div>

            {visibleEntries.length === 0 ? (
              <div className="neo-card rounded-2xl p-6 text-center">
                <p className="text-sm font-bold text-ink">Aaj abhi koi entry nahi hai</p>
                <p className="mt-1 text-xs text-inkSoft">
                  Mic dabayein ya type karein: “5 kg chawal Gupta Store ko udhaar pe bhej do”
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {visibleEntries.map((entry) => {
                  const issueKey = state.jiraLinks[entry.id];
                  return (
                    <div key={entry.id} className="space-y-1">
                      <EntryCard
                        entry={entry}
                        stock={state.stock}
                        isClarifying={clarifyingEntry?.id === entry.id}
                        isHighlighted={highlightedId === entry.id}
                        onUpdate={async (id, patch) => {
                          const target = state.entries.find((e) => e.id === id);
                          if (!target) return;
                          if (target.status === "confirmed") {
                            const rev = await revertEntryToDraftRpc(
                              state.defaultProjectKey || bootstrap.projectKey,
                              id,
                            );
                            const nextEntries = rev.entries.map((e) =>
                              e.id === id ? { ...e, ...patch, edited: true } : e,
                            );
                            await persistState({ ...rev, entries: nextEntries });
                          } else {
                            const nextEntries = state.entries.map((e) =>
                              e.id === id ? { ...e, ...patch, edited: true } : e,
                            );
                            await persistState({ ...state, entries: nextEntries });
                          }
                        }}
                        onDelete={async (id) => {
                          const next = await deleteEntryRpc(
                            state.defaultProjectKey || bootstrap.projectKey,
                            id,
                          );
                          setState(next);
                        }}
                        onConfirm={(id) => void confirmEntryById(id)}
                        onClarify={(ent) => setClarifyingEntry(ent)}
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
                        onSpeak={(ent) =>
                          speak(`${ent.party || "Customer"} ${ent.amount ? `${ent.amount} rupaye` : ""}`)
                        }
                      />
                      {issueKey && (
                        <div className="flex justify-end px-1">
                          <button
                            type="button"
                            onClick={() => openExternalOrJiraUrl(`/browse/${issueKey}`)}
                            className="rounded-lg border border-lineSoft bg-white px-2.5 py-1 text-[11px] font-bold text-cobalt hover:border-cobalt"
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
            <div className="neo-card rounded-2xl p-4" role="region" aria-label="MTD Customer Ledger">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-extrabold text-ink">{mtd.monthLabel} MTD Khata & Customer Summary</h2>
                  <p className="text-xs text-inkSoft">
                    Tap any customer to inspect linked Jira tickets
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingOnly((p) => !p)}
                    className={`min-h-10 rounded-xl border-[1.5px] border-ink px-3 text-xs font-bold shadow-neo-sm ${
                      pendingOnly ? "bg-amberPop text-white" : "bg-white text-ink"
                    }`}
                  >
                    {pendingOnly ? "Pending Only" : "All Parties"}
                  </button>
                  <label className="flex items-center gap-1.5 rounded-xl border border-lineSoft bg-white px-2.5 py-1.5 text-xs font-bold text-ink">
                    <SortIcon size={14} />
                    <select
                      aria-label="Sort Khata customers"
                      value={mtdSort}
                      onChange={(e) => setMtdSort(e.target.value as MtdSortBy)}
                      className="bg-transparent font-bold text-ink focus:outline-none"
                    >
                      <option value="balance">Highest Baki</option>
                      <option value="billing">MTD Billing</option>
                      <option value="name">Customer A-Z</option>
                    </select>
                  </label>
                </div>
              </div>

              {sortedMtdCustomers.length === 0 ? (
                <p className="mt-4 text-xs text-inkSoft">Abhi koi customer Khata data nahi hai.</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-lineSoft text-inkSoft">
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
                            className="cursor-pointer border-b border-lineSoft/70 hover:bg-surface"
                          >
                            <td className="py-2.5 pr-2 font-bold text-ink">
                              <button
                                type="button"
                                aria-expanded={isOpen}
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  void handleExpandPartyJira(row.party);
                                }}
                                className="min-h-8 text-left font-bold text-ink hover:text-cobalt"
                              >
                                {row.party}
                              </button>
                              {isOpen && (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {issues?.length ? (
                                    issues.map((iss) => (
                                      <button
                                        key={iss.key}
                                        type="button"
                                        onClick={(ev) => {
                                          ev.stopPropagation();
                                          openExternalOrJiraUrl(`/browse/${iss.key}`);
                                        }}
                                        className="rounded border border-cobalt bg-cobaltTint px-1.5 py-0.5 text-[10px] font-bold text-cobalt"
                                      >
                                        {iss.key} · {iss.status}
                                      </button>
                                    ))
                                  ) : (
                                    <span className="text-[10px] font-medium text-inkSoft">
                                      No Jira issues found for {row.party}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 pr-2 text-right tabular-nums">₹{row.billingMtd.toLocaleString("en-IN")}</td>
                            <td className="py-2.5 pr-2 text-right tabular-nums">₹{row.udhaarMtd.toLocaleString("en-IN")}</td>
                            <td className="py-2.5 pr-2 text-right tabular-nums text-emeraldPop">₹{row.wasooliMtd.toLocaleString("en-IN")}</td>
                            <td className="py-2.5 text-right font-extrabold tabular-nums text-amberPop">₹{row.netBaki.toLocaleString("en-IN")}</td>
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
            <div className="neo-card rounded-2xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-extrabold text-ink">Stock & Rate Card ({state.stock.length} SKUs)</h2>
                  <p className="text-xs text-inkSoft">
                    {lowStockItems.length > 0
                      ? `Low stock alert: ${lowStockItems.map((s) => s.sku).join(", ")}`
                      : "Sabhi items stock mein healthy hain."}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {lowStockItems.length > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await createLowStockTaskRpc(state.defaultProjectKey || bootstrap.projectKey);
                        setBanner(
                          res.created
                            ? `Created Low-Stock Reorder Jira Task: ${res.issueKey}`
                            : res.reason || "No low stock tasks needed.",
                        );
                      }}
                      className="min-h-11 rounded-xl border-[1.5px] border-ink bg-cobalt px-3 text-xs font-extrabold text-white shadow-neo-sm"
                    >
                      Create Reorder Jira Task
                    </button>
                  )}
                  {prevStockForUndo && (
                    <button
                      type="button"
                      onClick={async () => {
                        await persistState({ ...state, stock: prevStockForUndo });
                        setPrevStockForUndo(null);
                      }}
                      className="min-h-11 rounded-xl border-[1.5px] border-ink bg-white px-3 text-xs font-bold text-ink shadow-neo-sm"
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
                    className="min-h-11 rounded-xl border-[1.5px] border-ink bg-saffron px-3.5 text-xs font-extrabold text-white shadow-neo-sm"
                  >
                    + Add SKU
                  </button>
                </div>
              </div>

              {showAddSku && (
                <form onSubmit={(e) => void handleAddSkuSubmit(e)} className="mt-3 rounded-xl border-[1.5px] border-ink bg-surface p-3">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div>
                      <label htmlFor="sku-name" className="block text-[11px] font-bold text-inkSoft">
                        Item name
                      </label>
                      <input
                        id="sku-name"
                        aria-label="New SKU name"
                        value={newSkuName}
                        onChange={(e) => setNewSkuName(e.target.value)}
                        className="mt-1 min-h-11 w-full rounded-xl border border-lineSoft bg-white px-2.5 text-sm text-ink"
                      />
                    </div>
                    <div>
                      <label htmlFor="sku-qty" className="block text-[11px] font-bold text-inkSoft">
                        Qty
                      </label>
                      <input
                        id="sku-qty"
                        aria-label="New SKU quantity"
                        type="number"
                        step="0.1"
                        value={newSkuQty}
                        onChange={(e) => setNewSkuQty(e.target.value)}
                        className="mt-1 min-h-11 w-full rounded-xl border border-lineSoft bg-white px-2.5 text-sm text-ink"
                      />
                    </div>
                    <div>
                      <label htmlFor="sku-unit" className="block text-[11px] font-bold text-inkSoft">
                        Unit
                      </label>
                      <select
                        id="sku-unit"
                        aria-label="New SKU unit"
                        value={newSkuUnit}
                        onChange={(e) => setNewSkuUnit(e.target.value)}
                        className="mt-1 min-h-11 w-full rounded-xl border border-lineSoft bg-white px-2 text-sm text-ink"
                      >
                        <option value="kg">kg</option>
                        <option value="litre">litre</option>
                        <option value="packet">packet</option>
                        <option value="piece">piece</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="sku-rate" className="block text-[11px] font-bold text-inkSoft">
                        Rate (₹)
                      </label>
                      <input
                        id="sku-rate"
                        aria-label="New SKU rate"
                        type="number"
                        value={newSkuPrice}
                        onChange={(e) => setNewSkuPrice(e.target.value)}
                        className="mt-1 min-h-11 w-full rounded-xl border border-lineSoft bg-white px-2.5 text-sm text-ink"
                      />
                    </div>
                  </div>
                  {skuFormErr && <p className="mt-2 text-xs font-bold text-amberPop">{skuFormErr}</p>}
                  <div className="mt-2.5 flex justify-end gap-2">
                    <button
                      type="submit"
                      className="min-h-11 rounded-xl border-[1.5px] border-ink bg-ink px-4 text-xs font-extrabold text-white"
                    >
                      Save SKU
                    </button>
                  </div>
                </form>
              )}

              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {state.stock.map((item) => {
                  const isLow = item.quantity <= item.lowThreshold;
                  return (
                    <div
                      key={item.sku}
                      className={`rounded-xl border-[1.5px] p-3 ${
                        isLow ? "border-amberPop bg-amberTint/40" : "border-lineSoft bg-white"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-extrabold text-ink">{item.label}</span>
                        {isLow && (
                          <span className="rounded-full bg-amberPop px-2 py-0.5 text-[10px] font-extrabold text-white">
                            Low
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold tabular-nums text-ink">
                          {item.quantity} {item.unit}
                        </span>
                        <label className="flex items-center gap-1 font-semibold text-inkSoft">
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
                            className="min-h-9 w-20 rounded-lg border border-lineSoft bg-white px-2 text-right font-bold text-ink"
                          />
                          <span>/{item.unit}</span>
                        </label>
                      </div>
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            setPrevStockForUndo(state.stock);
                            const nextStock = state.stock.map((s) =>
                              s.sku === item.sku ? { ...s, quantity: s.quantity + 5 } : s,
                            );
                            await persistState({ ...state, stock: nextStock });
                          }}
                          className="min-h-10 flex-1 rounded-xl border border-lineSoft bg-surface text-xs font-bold text-ink hover:border-ink"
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
            <div className="neo-card space-y-4 rounded-2xl p-4">
              <h2 className="text-base font-extrabold text-ink">Shop Profile & Jira Integration Setup</h2>

              <div>
                <label htmlFor="shop-name" className="block text-xs font-bold text-ink">
                  Business name
                </label>
                <input
                  id="shop-name"
                  type="text"
                  value={state.shopName}
                  onChange={(e) => void persistState({ ...state, shopName: e.target.value })}
                  className="mt-1 min-h-11 w-full rounded-xl border border-lineSoft bg-white px-3 text-sm font-semibold text-ink"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label
                  htmlFor="shop-logo-upload"
                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border-[1.5px] border-ink bg-white px-3.5 text-xs font-bold text-ink shadow-neo-sm"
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
                    className="min-h-11 rounded-xl border border-lineSoft bg-white px-3 text-xs font-semibold text-inkSoft"
                  >
                    Remove logo
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="jira-project-key" className="block text-xs font-bold text-ink">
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
                    className="mt-1 min-h-11 w-full rounded-xl border border-lineSoft bg-white px-3 text-sm font-bold uppercase text-ink"
                  />
                </div>

                <div>
                  <label htmlFor="credit-threshold" className="block text-xs font-bold text-ink">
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
                    className="mt-1 min-h-11 w-full rounded-xl border border-lineSoft bg-white px-3 text-sm font-bold text-ink"
                  />
                </div>
              </div>

              <label className="flex min-h-11 items-center gap-2.5 text-sm font-bold text-ink">
                <input
                  type="checkbox"
                  checked={state.autoSyncJira}
                  onChange={(e) => void persistState({ ...state, autoSyncJira: e.target.checked })}
                  className="h-5 w-5 rounded border-ink"
                />
                <span>Auto-create Jira issue when confirming counter orders</span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-lineSoft pt-3">
                <div className="text-xs text-inkSoft">
                  Mode: <strong>{bootstrap.storageBackend}</strong> ·{" "}
                  {bootstrap.cloudAiEnabled ? "Server Groq AI active" : "Offline 7-language engine active"}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const next = await seedDemoWorkspaceRpc(state.defaultProjectKey || bootstrap.projectKey);
                    setState(next);
                    setBanner("Sample kirana/distributor demo records loaded.");
                  }}
                  className="min-h-11 rounded-xl border-[1.5px] border-ink bg-surface px-3.5 text-xs font-bold text-ink shadow-neo-sm"
                >
                  Load Demo Store Data
                </button>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Bottom 4-Tab Bar */}
      <nav
        role="tablist"
        aria-label="Counter sections"
        className="fixed bottom-0 left-0 right-0 z-30 border-t-[1.5px] border-ink bg-white"
      >
        <div className="mx-auto grid max-w-3xl grid-cols-4 gap-1.5 px-3 py-2">
          {TAB_ITEMS.map((tab, idx) => {
            const active = screen === tab.id;
            return (
              <button
                key={tab.id}
                id={`tab-${tab.id}`}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                onClick={() => setScreen(tab.id)}
                className={`flex min-h-12 flex-col items-center justify-center rounded-xl border-[1.5px] text-xs font-extrabold transition ${
                  active
                    ? "border-ink bg-saffron text-white shadow-neo-sm"
                    : "border-transparent bg-transparent text-inkSoft hover:bg-surface"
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
        voiceAnswer={voiceAnswer}
        onRunCommand={(u) => void handleUtterance(u)}
        onStartVoice={() => setAutoStartKey((k) => k + 1)}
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
      />

      {billEntry && (
        <BillModal
          entry={billEntry}
          bill={computeOrderBill(billEntry.items, state.stock)}
          shopName={state.shopName}
          onClose={() => setBillEntry(null)}
        />
      )}
    </div>
  );
}
