import { useMemo, useState } from "react";
import BillModal from "@/components/BillModal";
import MicControl from "@/components/MicControl";
import { SUPPORTED_LANGUAGES, type LanguageId } from "@/lib/languages";
import { computeOrderBill, snapshotOrderItems } from "@/lib/inventory";
import { computeMtdAndTillDate } from "@/lib/mtd";
import { computePartyBalances, findCanonicalPartyName, toDraft, type Entry } from "@/lib/store";
import {
  confirmAndSyncEntryRpc,
  openExternalOrJiraUrl,
  parseUtteranceRpc,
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
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [selectedParty, setSelectedParty] = useState(initialPartyHint);
  const [pendingEntry, setPendingEntry] = useState<Entry | null>(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [billEntry, setBillEntry] = useState<Entry | null>(null);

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

  async function handleParse(rawText: string) {
    const clean = rawText.trim();
    if (!clean) return;
    setBusy(true);
    setStatusMsg("");
    try {
      const res = await parseUtteranceRpc({ utterance: clean, language: langId });
      const existingParties = state.entries.map((e) => e.party).filter(Boolean);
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

  return (
    <div className="min-h-screen bg-surface p-3.5 text-ink">
      <div className="mx-auto max-w-2xl space-y-3">
        <div className="neo-card rounded-2xl p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-inkSoft">
                {state.shopName} · Jira Issue Context ({storageBackend})
              </p>
              <h1 className="text-base font-extrabold text-ink">
                {issueKey ? `${issueKey} — ${activeParty || "Select or speak party"}` : "VyaparVani Issue Context"}
              </h1>
              {issueContext?.summary && (
                <p className="mt-0.5 text-xs text-inkSoft">{issueContext.summary}</p>
              )}
            </div>
            {exceedsThreshold ? (
              <span className="rounded-full border border-ink bg-amberTint px-2.5 py-1 text-xs font-bold text-amberPop">
                Credit Alert (&gt;= ₹{state.creditAlertThreshold.toLocaleString("en-IN")})
              </span>
            ) : (
              <span className="rounded-full border border-ink bg-emeraldTint px-2.5 py-1 text-xs font-bold text-emeraldPop">
                Context Ready
              </span>
            )}
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-lineSoft bg-surface px-2.5 py-2">
              <div className="text-[11px] font-semibold text-inkSoft">Pending Khata</div>
              <div className="mt-0.5 text-base font-extrabold tabular-nums text-amberPop">
                ₹{(activeKhata?.netBalance ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="rounded-xl border border-lineSoft bg-surface px-2.5 py-2">
              <div className="text-[11px] font-semibold text-inkSoft">{mtd.monthLabel} Billing</div>
              <div className="mt-0.5 text-base font-extrabold tabular-nums text-ink">
                ₹{(activeMtdRow?.billingMtd ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="rounded-xl border border-lineSoft bg-surface px-2.5 py-2">
              <div className="text-[11px] font-semibold text-inkSoft">Wasooli Received</div>
              <div className="mt-0.5 text-base font-extrabold tabular-nums text-emeraldPop">
                ₹{(activeKhata?.paidTotal ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
          </div>
        </div>

        <div className="neo-card rounded-2xl p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink">Speak or type order / Wasooli for this ticket</span>
            <select
              aria-label="Issue panel language"
              value={langId}
              onChange={(e) => setLangId(e.target.value as LanguageId)}
              className="min-h-9 rounded-lg border border-lineSoft bg-white px-2 text-xs font-semibold text-ink"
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
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-lineSoft bg-white px-3 text-sm font-medium text-ink focus:border-cobalt focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !transcript.trim()}
                className="min-h-11 min-w-11 rounded-xl border-[1.5px] border-ink bg-saffron px-3.5 text-sm font-extrabold text-white shadow-neo-sm disabled:opacity-45"
              >
                OK
              </button>
            </form>
          </div>

          {pendingEntry && (
            <div className="mt-3 rounded-xl border-[1.5px] border-ink bg-surface p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-sm font-extrabold text-ink">
                    {pendingEntry.party || "Counter"} · {pendingEntry.type.toUpperCase()}
                  </span>
                  <p className="text-xs text-inkSoft">
                    {pendingEntry.items.length > 0
                      ? pendingEntry.items.map((it) => `${it.quantity} ${it.unit} ${it.product}`).join(", ")
                      : pendingEntry.ledgerAction === "payment_received"
                        ? "Wasooli payment"
                        : "Udhaar / Khata"}
                    {pendingEntry.amount ? ` · ₹${pendingEntry.amount}` : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleConfirmIntoTicket()}
                    className="min-h-10 rounded-xl border-[1.5px] border-ink bg-emeraldPop px-3 text-xs font-extrabold text-white shadow-neo-sm"
                  >
                    Confirm & Comment on {issueKey || "Jira"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingEntry(null)}
                    className="min-h-10 rounded-xl border border-lineSoft bg-white px-3 text-xs font-semibold text-inkSoft"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}

          {statusMsg && (
            <p role="status" className="mt-2 rounded-lg border border-lineSoft bg-surface px-2.5 py-1.5 text-xs font-medium text-ink">
              {statusMsg}
            </p>
          )}
        </div>

        <div className="neo-card rounded-2xl p-3.5">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-inkSoft">
            Customer Bills & Linked Jira History ({issueEntries.length})
          </h2>
          {issueEntries.length === 0 ? (
            <p className="mt-2 text-xs text-inkSoft">
              No VyaparVani entries matched this party yet. Speak or type an order/Wasooli above to sync cleanly onto {issueKey || "this issue"}.
            </p>
          ) : (
            <div className="mt-2 space-y-2">
              {issueEntries.slice(0, 6).map((e) => (
                <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-lineSoft bg-surface px-3 py-2">
                  <div>
                    <div className="text-sm font-bold text-ink">
                      {e.party || "Cash"} · ₹{e.amount ?? 0}
                    </div>
                    <div className="text-xs text-inkSoft">{e.source}</div>
                  </div>
                  {e.type === "order" && (
                    <button
                      type="button"
                      onClick={() => setBillEntry(e)}
                      className="min-h-9 rounded-lg border-[1.5px] border-ink bg-white px-2.5 text-xs font-bold text-ink shadow-neo-sm"
                    >
                      Bill / Print
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {partyIssues.length > 0 && (
            <div className="mt-3 border-t border-lineSoft pt-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-inkSoft">
                Related Jira Issues
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {partyIssues.map((iss) => (
                  <button
                    key={iss.key}
                    type="button"
                    onClick={() => openExternalOrJiraUrl(`/browse/${iss.key}`)}
                    className="rounded-lg border border-lineSoft bg-white px-2 py-1 text-xs font-bold text-cobalt hover:border-cobalt"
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
          onClose={() => setBillEntry(null)}
        />
      )}
    </div>
  );
}
