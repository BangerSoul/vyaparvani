import { useEffect, useMemo, useState } from "react";
import BillModal from "@/components/BillModal";
import { MoonIcon, SunIcon } from "@/components/Icons";
import MicControl from "@/components/MicControl";
import { SUPPORTED_LANGUAGES, type LanguageId } from "@/lib/languages";
import { computeOrderBill, snapshotOrderItems } from "@/lib/inventory";
import { computeMtdAndTillDate } from "@/lib/mtd";
import { computePartyBalances, findCanonicalPartyName, toDraft, type Entry } from "@/lib/store";
import {
  confirmAndSyncEntryRpc,
  openExternalOrJiraUrl,
  parseUtteranceRpc,
  saveWorkspaceStateRpc,
  type JiraIssueSummary,
  type ShopWorkspaceState,
} from "./bridge";

type Props = {
  projectKey: string;
  issueKey: string;
  issueContext: JiraIssueSummary | null;
  initialPartyHint: string;
  partyIssues: JiraIssueSummary[];
  initialState: ShopWorkspaceState;
  storageBackend: string;
};

export default function IssuePanelView({
  projectKey,
  issueKey,
  issueContext,
  initialPartyHint,
  partyIssues,
  initialState,
  storageBackend,
}: Props) {
  const [state, setState] = useState<ShopWorkspaceState>(initialState);
  const [langId, setLangId] = useState<LanguageId>("hinglish");
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    if (initialState.theme === "dark") return "dark";
    try {
      if (typeof window !== "undefined" && window.localStorage.getItem("vv.theme") === "dark") {
        return "dark";
      }
    } catch {
      // ignore storage access errors
    }
    return "light";
  });
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [selectedParty, setSelectedParty] = useState(initialPartyHint);
  const [pendingEntry, setPendingEntry] = useState<Entry | null>(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [billEntry, setBillEntry] = useState<Entry | null>(null);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", theme === "dark");
    }
    try {
      window.localStorage.setItem("vv.theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const selectedLang = SUPPORTED_LANGUAGES.find((l) => l.id === langId) ?? SUPPORTED_LANGUAGES[0];

  const partyBalances = useMemo(() => computePartyBalances(state.entries), [state.entries]);
  const mtd = useMemo(
    () => computeMtdAndTillDate(state.entries, state.stock, partyBalances),
    [state.entries, state.stock, partyBalances],
  );

  const activeParty = useMemo(() => {
    if (selectedParty.trim()) return selectedParty.trim();
    return partyBalances[0]?.party || "";
  }, [selectedParty, partyBalances]);

  const activeKhata = useMemo(
    () => partyBalances.find((p) => p.party.toLowerCase() === activeParty.toLowerCase()) || null,
    [partyBalances, activeParty],
  );

  const activeMtdRow = useMemo(
    () => mtd.customers.find((c) => c.party.toLowerCase() === activeParty.toLowerCase()) || null,
    [mtd.customers, activeParty],
  );

  const issueEntries = useMemo(
    () =>
      state.entries.filter(
        (e) =>
          (issueKey && state.jiraLinks[e.id] === issueKey) ||
          (activeParty && e.party.toLowerCase() === activeParty.toLowerCase()),
      ),
    [state.entries, state.jiraLinks, issueKey, activeParty],
  );

  function getPartyPhone(party: string): string {
    const clean = party.trim();
    if (!clean || !state.partyPhones) return "";
    return state.partyPhones[clean.toLowerCase()] || state.partyPhones[clean] || "";
  }

  async function toggleTheme() {
    const next: "light" | "dark" = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      const saved = await saveWorkspaceStateRpc(projectKey || state.defaultProjectKey, {
        ...state,
        theme: next,
      });
      setState(saved);
    } catch {
      // keep local toggle if offline
    }
  }

  async function handleParse(rawText: string) {
    const clean = rawText.trim();
    if (!clean) return;
    setBusy(true);
    setStatusMsg("");
    try {
      const existingParties = Array.from(new Set(state.entries.map((e) => e.party.trim()).filter(Boolean)));
      const res = await parseUtteranceRpc({
        utterance: clean,
        language: langId,
        projectKey: projectKey || state.defaultProjectKey,
        nluContext: {
          knownParties: existingParties,
          knownSkus: state.stock.map((s) => s.sku),
          languageHint: langId,
        },
      });
      const rawDraft = toDraft(res.parsed, clean, res.mode);
      const resolvedParty = rawDraft.party
        ? findCanonicalPartyName(rawDraft.party, existingParties) || rawDraft.party
        : activeParty;
      const items = rawDraft.type === "order" ? snapshotOrderItems(rawDraft.items, state.stock) : rawDraft.items;
      const bill = computeOrderBill(items, state.stock);
      const amount =
        rawDraft.type === "order" && rawDraft.amount === null && bill.total > 0
          ? bill.total
          : rawDraft.amount;
      setPendingEntry({
        ...rawDraft,
        party: resolvedParty,
        items,
        amount,
        amountOrigin:
          rawDraft.type === "order" && rawDraft.amount === null && bill.total > 0
            ? "catalog"
            : rawDraft.amountOrigin,
        parseMs: res.parseMs,
      });
      if (resolvedParty) setSelectedParty(resolvedParty);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Parse failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmIntoTicket() {
    if (!pendingEntry) return;
    setBusy(true);
    setStatusMsg("");
    try {
      const res = await confirmAndSyncEntryRpc({
        projectKey,
        issueKey,
        entry: pendingEntry,
        createJiraIssue: false,
      });
      setState(res.state);
      setStatusMsg(`Saved & synced comment onto ${res.syncedIssueKey || issueKey}!`);
      setPendingEntry(null);
      setTranscript("");
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Jira sync failed");
    } finally {
      setBusy(false);
    }
  }

  const exceedsThreshold = (activeKhata?.netBalance ?? 0) >= state.creditAlertThreshold;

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
    <div className="min-h-screen bg-gradient-to-br from-light-surface via-light-surface-variant/30 to-light-surface-container-low p-3.5 text-light-on-surface dark:from-dark-surface dark:via-dark-surface-container dark:to-dark-surface-container-low dark:text-dark-on-surface">
      <div className={billEntry ? "mx-auto max-w-2xl space-y-3 print:hidden" : "mx-auto max-w-2xl space-y-3"}>
        <div className="neo-card rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {state.shopName} · Jira Issue Context ({storageBackend})
              </p>
              <h1 className="font-headline text-title-lg font-extrabold text-light-on-surface dark:text-dark-on-surface">
                {issueKey ? `${issueKey} — ${activeParty || "Select or speak party"}` : "VyaparVani Issue Context"}
              </h1>
              {issueContext?.summary && (
                <p className="mt-0.5 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {issueContext.summary}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                aria-pressed={theme === "dark"}
                onClick={() => void toggleTheme()}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-light-outline-variant bg-light-surface-container text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
              >
                {theme === "dark" ? <SunIcon size={16} /> : <MoonIcon size={16} />}
              </button>
              {exceedsThreshold ? (
                <span className="rounded-full border border-light-secondary/50 bg-light-secondary-container px-3 py-1 text-xs font-bold text-light-on-secondary-container dark:border-dark-tertiary/50 dark:bg-dark-surface-container-high dark:text-dark-tertiary">
                  Credit Alert (&gt;= ₹{state.creditAlertThreshold.toLocaleString("en-IN")})
                </span>
              ) : (
                <span className="rounded-full border border-light-primary/40 bg-light-surface-variant px-3 py-1 text-xs font-bold text-light-primary dark:border-dark-secondary/40 dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
                  Context Ready
                </span>
              )}
            </div>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3 py-2 dark:border-dark-outline-variant dark:bg-dark-surface-container">
              <div className="text-xs font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Pending Khata
              </div>
              <div className="mt-0.5 font-mono text-base font-extrabold tabular-nums text-light-secondary dark:text-dark-tertiary">
                ₹{(activeKhata?.netBalance ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3 py-2 dark:border-dark-outline-variant dark:bg-dark-surface-container">
              <div className="text-xs font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {mtd.monthLabel} Billing
              </div>
              <div className="mt-0.5 font-mono text-base font-extrabold tabular-nums text-light-on-surface dark:text-dark-on-surface">
                ₹{(activeMtdRow?.billingMtd ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3 py-2 dark:border-dark-outline-variant dark:bg-dark-surface-container">
              <div className="text-xs font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Wasooli Received
              </div>
              <div className="mt-0.5 font-mono text-base font-extrabold tabular-nums text-emeraldPop dark:text-dark-secondary">
                ₹{(activeKhata?.paidTotal ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
          </div>
        </div>

        <div className="neo-card rounded-xl p-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-light-on-surface dark:text-dark-on-surface">
              Speak or type order / Wasooli for this ticket
            </span>
            <select
              aria-label="Issue panel language"
              value={langId}
              onChange={(e) => setLangId(e.target.value as LanguageId)}
              className="min-h-[44px] rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-3 text-xs font-semibold text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2.5">
            <MicControl
              listening={listening}
              speechLang={selectedLang.speechLang}
              onStart={() => setListening(true)}
              onStop={() => setListening(false)}
              onResult={(fin, int) => setTranscript([fin, int].filter(Boolean).join(" ").trim())}
              onSessionEnd={(fin) => {
                setListening(false);
                if (fin.trim()) {
                  setTranscript(fin.trim());
                  void handleParse(fin.trim());
                }
              }}
              onError={(m) => setStatusMsg(m)}
            />
            <form
              className="flex min-w-0 flex-1 items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void handleParse(transcript);
              }}
            >
              <input
                type="text"
                aria-label="Issue utterance"
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                placeholder={selectedLang.sample}
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest px-3 text-sm font-medium text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
              />
              <button
                type="submit"
                disabled={busy || !transcript.trim()}
                className="min-h-[44px] min-w-[44px] rounded-full bg-light-primary px-4 text-sm font-extrabold text-light-on-primary shadow-sm disabled:opacity-45 dark:bg-dark-primary dark:text-dark-on-primary"
              >
                OK
              </button>
            </form>
          </div>

          {pendingEntry && (
            <div className="mt-3 rounded-xl border-2 border-light-primary bg-light-surface-container-low p-3 dark:border-dark-primary dark:bg-dark-surface-container">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-sm font-extrabold text-light-on-surface dark:text-dark-on-surface">
                    {pendingEntry.party || "Counter"} · {pendingEntry.type.toUpperCase()}
                  </span>
                  <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {pendingEntry.items.length > 0
                      ? pendingEntry.items.map((it) => `${it.quantity} ${it.unit} ${it.product}`).join(", ")
                      : pendingEntry.ledgerAction === "payment_received"
                        ? "Wasooli payment"
                        : "Udhaar / Khata"}
                    {pendingEntry.amount ? ` · ₹${pendingEntry.amount}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleConfirmIntoTicket()}
                    className="min-h-[44px] rounded-full bg-light-primary px-4 text-xs font-extrabold text-light-on-primary shadow-sm dark:bg-dark-primary dark:text-dark-on-primary"
                  >
                    Confirm &amp; Comment on {issueKey || "Jira"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingEntry(null)}
                    className="min-h-[44px] rounded-full border border-light-outline-variant bg-white px-3.5 text-xs font-semibold text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}

          {statusMsg && (
            <p
              role="status"
              className="mt-2 rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3 py-2 text-xs font-medium text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
            >
              {statusMsg}
            </p>
          )}
        </div>

        <div className="neo-card rounded-xl p-4">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Customer Bills &amp; Linked Jira History ({issueEntries.length})
          </h2>
          {issueEntries.length === 0 ? (
            <p className="mt-2 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              No VyaparVani entries matched this party yet. Speak or type an order/Wasooli above to sync cleanly onto {issueKey || "this issue"}.
            </p>
          ) : (
            <div className="mt-2.5 space-y-2">
              {issueEntries.slice(0, 6).map((e) => (
                <div
                  key={e.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-light-outline-variant bg-light-surface-container-low px-3 py-2.5 dark:border-dark-outline-variant dark:bg-dark-surface-container"
                >
                  <div>
                    <div className="text-sm font-bold text-light-on-surface dark:text-dark-on-surface">
                      {e.party || "Cash"} · <span className="font-mono tabular-nums">₹{e.amount ?? 0}</span>
                    </div>
                    <div className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {e.source}
                    </div>
                  </div>
                  {e.type === "order" && (
                    <button
                      type="button"
                      onClick={() => setBillEntry(e)}
                      className="min-h-[44px] rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-3.5 text-xs font-bold text-light-on-surface hover:border-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface"
                    >
                      Bill / Print
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {partyIssues.length > 0 && (
            <div className="mt-3 border-t border-light-outline-variant pt-3 dark:border-dark-outline-variant">
              <div className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Related Jira Issues
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {partyIssues.map((iss) => (
                  <button
                    key={iss.key}
                    type="button"
                    onClick={() => openExternalOrJiraUrl(`/browse/${iss.key}`)}
                    className="min-h-[44px] rounded-full border border-light-primary/40 bg-light-surface-variant px-3.5 text-xs font-bold text-light-primary hover:opacity-90 dark:border-dark-primary/40 dark:bg-dark-primary-container dark:text-dark-on-primary-container"
                  >
                    {iss.key} · {iss.status}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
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
