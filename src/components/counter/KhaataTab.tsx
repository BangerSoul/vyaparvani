"use client";

import { useMemo, useState } from "react";
import {
  ArrowLeftIcon,
  MicIcon,
  SearchIcon,
  SortIcon,
} from "@/components/Icons";
import { computeConfirmedOrderValue, type CustomerMtdRow, type MtdAndTillDateSummary } from "@/lib/mtd";
import type { StockItem } from "@/lib/inventory";
import { formatIstDateLabel, formatIstTimeLabel } from "@/lib/schema";
import { buildKhataWhatsAppUrl, normalizeWhatsAppPhone } from "@/lib/share";
import type { Entry, PartyKhataSummary } from "@/lib/store";

export type KhaataTabProps = {
  partyBalances: PartyKhataSummary[];
  mtdSummary: MtdAndTillDateSummary;
  entries: Entry[];
  stock: StockItem[];
  partyPhones: Record<string, string>;
  upiId?: string;
  totalOutstanding: number;
  wasooliToday: number;
  onRecordWasooli: (party: string, partyKey: string, amount: number) => void;
  onSavePartyPhone: (party: string, phone: string) => void;
  onViewPartyEntries: (partyKey: string) => void;
  onOpenBill?: (entry: Entry) => void;
  onStartVoice?: () => void;
};

export default function KhaataTab({
  partyBalances,
  mtdSummary,
  entries,
  stock,
  partyPhones,
  upiId,
  totalOutstanding,
  wasooliToday,
  onRecordWasooli,
  onSavePartyPhone,
  onViewPartyEntries,
  onOpenBill,
  onStartVoice,
}: KhaataTabProps) {
  const [khataFilter, setKhataFilter] = useState<"sab" | "udhaar" | "wasooli">("sab");
  const [khataSortBy, setKhataSortBy] = useState<"baki" | "billing" | "name">("baki");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedPartyKey, setSelectedPartyKey] = useState<string | null>(null);
  const [customJamaInput, setCustomJamaInput] = useState("");
  const [phoneInput, setPhoneInput] = useState("");
  const [editingPhone, setEditingPhone] = useState(false);

  const normalizedSearch = searchQuery.trim().toLowerCase();

  const displayedMtdCustomers = useMemo(() => {
    const baseList =
      khataFilter === "udhaar"
        ? mtdSummary.customers.filter((c) => c.netBaki > 0)
        : mtdSummary.customers;
    const searched = normalizedSearch
      ? baseList.filter((c) => c.party.toLowerCase().includes(normalizedSearch))
      : baseList;
    return [...searched].sort((a, b) => {
      if (khataSortBy === "billing") {
        if (b.billingMtd !== a.billingMtd) return b.billingMtd - a.billingMtd;
        return b.netBaki - a.netBaki;
      }
      if (khataSortBy === "name") return a.party.localeCompare(b.party);
      if (b.netBaki !== a.netBaki) return b.netBaki - a.netBaki;
      return b.billingMtd - a.billingMtd;
    });
  }, [mtdSummary.customers, khataFilter, khataSortBy, normalizedSearch]);

  const displayedPartyBalances = useMemo(() => {
    const baseList =
      khataFilter === "udhaar" ? partyBalances.filter((p) => p.netBalance > 0) : partyBalances;
    const searched = normalizedSearch
      ? baseList.filter((p) => p.party.toLowerCase().includes(normalizedSearch))
      : baseList;
    const billingMap = new Map(mtdSummary.customers.map((c) => [c.partyKey, c.billingMtd]));
    return [...searched].sort((a, b) => {
      if (khataSortBy === "billing") {
        const diff = (billingMap.get(b.partyKey) ?? 0) - (billingMap.get(a.partyKey) ?? 0);
        if (diff !== 0) return diff;
      }
      if (khataSortBy === "name") return a.party.localeCompare(b.party);
      if (b.netBalance !== a.netBalance) return b.netBalance - a.netBalance;
      return b.lastUpdated.localeCompare(a.lastUpdated);
    });
  }, [partyBalances, mtdSummary.customers, khataFilter, khataSortBy, normalizedSearch]);

  const wasooliLogEntries = useMemo(() => {
    return entries
      .filter((e) => {
        if (e.status !== "confirmed" || e.ledgerAction !== "payment_received") return false;
        if (normalizedSearch && !e.party.toLowerCase().includes(normalizedSearch)) return false;
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [entries, normalizedSearch]);

  const selectedSummary = useMemo(() => {
    if (!selectedPartyKey) return null;
    const found = partyBalances.find((p) => p.partyKey === selectedPartyKey);
    if (found) return found;
    const mtdRow = mtdSummary.customers.find((c) => c.partyKey === selectedPartyKey);
    if (!mtdRow) return null;
    return {
      partyKey: mtdRow.partyKey,
      party: mtdRow.party,
      creditTotal: 0,
      paidTotal: 0,
      netBalance: mtdRow.netBaki,
      entryCount: mtdRow.mtdEntries,
      lastUpdated: "",
    } satisfies PartyKhataSummary;
  }, [selectedPartyKey, partyBalances, mtdSummary.customers]);

  const selectedPartyEntries = useMemo(() => {
    if (!selectedPartyKey) return [];
    return entries
      .filter(
        (e) =>
          e.status === "confirmed" &&
          (e.party || "").trim().toLowerCase() === selectedPartyKey,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [entries, selectedPartyKey]);

  function openCustomerDetail(partyKey: string) {
    setSelectedPartyKey(partyKey);
    setPhoneInput(partyPhones[partyKey] ?? "");
    setEditingPhone(false);
    setCustomJamaInput("");
  }

  if (selectedSummary) {
    const savedPhone = partyPhones[selectedSummary.partyKey] ?? "";
    const lastPaidEntry = selectedPartyEntries.find((e) => e.ledgerAction === "payment_received");

    return (
      <div className="space-y-4 print:hidden">
        {/* Contextual Detail Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low/90 p-4 shadow-sm backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="Back to Udhaar list"
              onClick={() => setSelectedPartyKey(null)}
              className="inline-flex h-11 min-h-[44px] w-11 min-w-[44px] shrink-0 items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
            >
              <ArrowLeftIcon size={18} />
            </button>
            <div className="min-w-0">
              <h2 className="truncate font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                {selectedSummary.party}
              </h2>
              <p className="truncate font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {savedPhone ? `+91 ${savedPhone.replace(/^91/, "")} • ` : ""}
                {selectedSummary.entryCount} confirmed entries
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setPhoneInput(savedPhone.replace(/^91/, ""));
                setEditingPhone((v) => !v);
              }}
              className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2 text-sm font-semibold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
            >
              {savedPhone ? "Edit Phone" : "+ Add Phone"}
            </button>
            <button
              type="button"
              onClick={() => onViewPartyEntries(selectedSummary.partyKey)}
              className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-variant dark:bg-dark-secondary-container px-4 py-2 text-sm font-bold text-light-primary dark:text-dark-on-secondary-container hover:opacity-90"
            >
              Entries dekhein
            </button>
          </div>
        </div>

        {editingPhone && (
          <form
            className="flex flex-wrap items-end gap-2 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low p-4 shadow-sm"
            onSubmit={(e) => {
              e.preventDefault();
              const clean = normalizeWhatsAppPhone(phoneInput);
              if (!clean) return;
              onSavePartyPhone(selectedSummary.party, clean);
              setEditingPhone(false);
            }}
          >
            <div className="min-w-[200px] flex-1">
              <label
                htmlFor="customer-detail-phone"
                className="block font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                WhatsApp Mobile (10-digit)
              </label>
              <input
                id="customer-detail-phone"
                type="tel"
                inputMode="numeric"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="98XXXXXXXX"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-2 font-mono text-base text-light-on-surface dark:text-dark-on-surface"
              />
            </div>
            <button
              type="submit"
              className="min-h-[44px] rounded-full bg-light-primary dark:bg-dark-primary px-5 py-2 text-sm font-bold text-light-on-primary dark:text-dark-on-primary"
            >
              Save Phone
            </button>
            <button
              type="button"
              onClick={() => setEditingPhone(false)}
              className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2 text-sm font-semibold text-light-on-surface dark:text-dark-on-surface"
            >
              Cancel
            </button>
          </form>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
          {/* Left Column: Total Baki & Quick Partial Wasooli */}
          <div className="space-y-4 lg:col-span-5">
            <article className="flex flex-col gap-4 rounded-xl border-2 border-light-primary dark:border-dark-primary bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low/90 p-5 shadow-sm backdrop-blur-md">
              <header className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Kul Baki (Total Due)
                  </span>
                  <p className="font-headline text-display-lg-mobile tabular-nums text-light-secondary dark:text-dark-tertiary">
                    {selectedSummary.netBalance > 0
                      ? `₹${selectedSummary.netBalance.toLocaleString("en-IN")}`
                      : selectedSummary.netBalance === 0
                        ? "₹0"
                        : `Advance ₹${Math.abs(selectedSummary.netBalance).toLocaleString("en-IN")}`}
                  </p>
                  <p className="mt-0.5 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Udhaar ₹{selectedSummary.creditTotal.toLocaleString("en-IN")} • Paid ₹
                    {selectedSummary.paidTotal.toLocaleString("en-IN")}
                    {lastPaidEntry?.amount ? ` • Last paid ₹${lastPaidEntry.amount}` : ""}
                  </p>
                </div>
                <span
                  className={[
                    "inline-flex items-center rounded-full px-3 py-1 text-xs font-bold",
                    selectedSummary.netBalance > 0
                      ? "bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-tertiary-container dark:text-dark-on-tertiary-container"
                      : "bg-light-surface-variant text-light-primary dark:bg-dark-secondary-container dark:text-dark-on-secondary-container",
                  ].join(" ")}
                >
                  {selectedSummary.netBalance > 0 ? "Due" : "Settled"}
                </span>
              </header>

              {/* Quick Partial Wasooli Chips */}
              <div className="space-y-2">
                <span className="block font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Quick Partial Wasooli (Jama Karein)
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onRecordWasooli(selectedSummary.party, selectedSummary.partyKey, 200)
                    }
                    className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-2 py-2 text-sm font-semibold text-light-on-surface dark:text-dark-on-surface active:scale-95"
                  >
                    ₹200 Jama
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onRecordWasooli(selectedSummary.party, selectedSummary.partyKey, 500)
                    }
                    className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-2 py-2 text-sm font-semibold text-light-on-surface dark:text-dark-on-surface active:scale-95"
                  >
                    ₹500 Jama
                  </button>
                  <button
                    type="button"
                    disabled={selectedSummary.netBalance <= 0}
                    onClick={() =>
                      onRecordWasooli(
                        selectedSummary.party,
                        selectedSummary.partyKey,
                        selectedSummary.netBalance,
                      )
                    }
                    className="min-h-[44px] rounded-full bg-light-primary dark:bg-dark-primary px-2 py-2 text-sm font-bold text-light-on-primary dark:text-dark-on-primary active:scale-95 disabled:opacity-40"
                  >
                    Full Clear
                  </button>
                </div>
              </div>

              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const amt = Math.round(Number(customJamaInput));
                  if (!Number.isFinite(amt) || amt <= 0) return;
                  onRecordWasooli(selectedSummary.party, selectedSummary.partyKey, amt);
                  setCustomJamaInput("");
                }}
              >
                <input
                  type="number"
                  min="1"
                  aria-label="Custom Jama amount"
                  value={customJamaInput}
                  onChange={(e) => setCustomJamaInput(e.target.value)}
                  placeholder="Other ₹ amount"
                  className="min-h-[44px] flex-1 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-4 py-2 font-mono text-sm text-light-on-surface dark:text-dark-on-surface"
                />
                <button
                  type="submit"
                  className="min-h-[44px] shrink-0 rounded-full bg-light-secondary dark:bg-dark-secondary px-4 py-2 text-sm font-bold text-light-on-secondary dark:text-dark-on-secondary"
                >
                  Record Jama
                </button>
              </form>

              <a
                href={buildKhataWhatsAppUrl(selectedSummary, savedPhone, upiId)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[48px] w-full items-center justify-center rounded-full bg-light-surface-variant dark:bg-dark-secondary-container px-4 py-2 text-sm font-bold text-light-primary dark:text-dark-on-secondary-container hover:opacity-90"
              >
                Send WhatsApp Reminder
              </a>

              {onStartVoice && (
                <button
                  type="button"
                  onClick={onStartVoice}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full border border-light-primary dark:border-dark-primary bg-light-surface-container-lowest dark:bg-dark-surface-container px-4 py-2 text-sm font-bold text-light-primary dark:text-dark-primary"
                >
                  <MicIcon size={18} />
                  <span>Bolke Wasooli Likho</span>
                </button>
              )}
            </article>
          </div>

          {/* Right Column: Item-by-Item Credit & Wasooli History */}
          <section className="space-y-3 lg:col-span-7">
            <h3 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Hisaab Kitab (History)
            </h3>
            {selectedPartyEntries.length === 0 ? (
              <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/80 dark:bg-dark-surface-container-low p-6 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Abhi is party ki koi confirmed entry nahi hai.
              </div>
            ) : (
              selectedPartyEntries.map((entry) => {
                const isWasooli = entry.ledgerAction === "payment_received";
                const orderVal =
                  entry.type === "order" ? computeConfirmedOrderValue(entry, stock) : 0;
                const displayAmt =
                  entry.amount !== null && entry.amount > 0 ? entry.amount : orderVal;
                const desc =
                  entry.items.length > 0
                    ? entry.items
                        .map((it) => [it.quantity, it.unit, it.product].filter(Boolean).join(" "))
                        .join(", ")
                    : isWasooli
                      ? "Wasooli (Jama Kiya)"
                      : "Udhaar Entry";
                return (
                  <article
                    key={entry.id}
                    className={[
                      "flex items-start justify-between gap-3 rounded-xl border-2 p-4 backdrop-blur-md",
                      isWasooli
                        ? "border-light-primary dark:border-dark-secondary bg-light-surface-variant/75 dark:bg-dark-secondary-container/40"
                        : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low",
                    ].join(" ")}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                        {desc}
                      </p>
                      <p className="mt-0.5 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {formatIstDateLabel(entry.createdAt)} • {formatIstTimeLabel(entry.createdAt)}{" "}
                        •{" "}
                        {isWasooli
                          ? "Wasooli"
                          : entry.ledgerAction === "credit_given" || entry.type === "ledger"
                            ? "Udhaar"
                            : "Cash Order"}
                      </p>
                      {entry.type === "order" && entry.items.length > 0 && onOpenBill && (
                        <button
                          type="button"
                          onClick={() => onOpenBill(entry)}
                          className="mt-2 min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-3.5 py-1.5 text-sm font-bold text-light-on-surface dark:text-dark-on-surface"
                        >
                          Bill / Print
                        </button>
                      )}
                    </div>
                    <span
                      className={[
                        "shrink-0 font-mono text-mono-md tabular-nums",
                        isWasooli
                          ? "text-light-primary dark:text-dark-secondary"
                          : "text-light-secondary dark:text-dark-tertiary",
                      ].join(" ")}
                    >
                      {displayAmt > 0
                        ? `${isWasooli ? "-" : "+"}₹${displayAmt.toLocaleString("en-IN")}`
                        : "—"}
                    </span>
                  </article>
                );
              })
            )}
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 print:hidden">
      {/* Stitch Credit & Collections KPI Strip */}
      <section
        aria-label="Credit and collections summary"
        className="flex items-center justify-between gap-4 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low/90 px-4 py-3 shadow-sm backdrop-blur-md"
      >
        <div>
          <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Kul Baki
          </span>
          <p className="font-headline text-display-lg-mobile tabular-nums text-light-primary dark:text-dark-primary">
            ₹{totalOutstanding.toLocaleString("en-IN")}
          </p>
        </div>
        <div className="text-right">
          <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Aaj Wasooli
          </span>
          <p className="font-headline text-headline-md tabular-nums text-light-secondary dark:text-dark-secondary">
            ₹{wasooliToday.toLocaleString("en-IN")}
          </p>
        </div>
      </section>

      {/* Heading + Search + Filter + Sort */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
            Khata (Parties) &amp; MTD
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container/80 dark:bg-dark-surface-container p-1">
              {(
                [
                  { id: "udhaar", label: "Udhaar" },
                  { id: "wasooli", label: "Wasooli" },
                  { id: "sab", label: "Sab" },
                ] as const
              ).map((tab) => {
                const active = khataFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setKhataFilter(tab.id)}
                    className={[
                      "min-h-[44px] rounded-full px-3.5 py-1.5 text-sm font-bold transition-colors",
                      active
                        ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                        : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface",
                    ].join(" ")}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <label className="inline-flex items-center gap-1.5">
              <span className="sr-only">Sort Khata customers</span>
              <SortIcon size={15} className="text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <select
                aria-label="Sort Khata customers"
                value={khataSortBy}
                onChange={(e) => setKhataSortBy(e.target.value as "baki" | "billing" | "name")}
                className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3.5 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface"
              >
                <option value="baki">Sort: Highest Baki</option>
                <option value="billing">Sort: MTD Billing</option>
                <option value="name">Sort: Name A–Z</option>
              </select>
            </label>
          </div>
        </div>

        <label className="relative flex w-full items-center">
          <span className="sr-only">Search customer</span>
          <SearchIcon
            size={18}
            className="pointer-events-none absolute left-4 text-light-on-surface-variant dark:text-dark-on-surface-variant"
          />
          <input
            type="search"
            aria-label="Search customer"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Customer khojein..."
            className="min-h-[44px] w-full rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/90 dark:bg-dark-surface-container pl-11 pr-4 py-2 text-base text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant"
          />
        </label>
      </div>

      {/* MTD Summary inside Khaata */}
      <section aria-label="MTD Summary" className="grid grid-cols-3 gap-2 sm:gap-3">
        <div className="min-w-0 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low p-3 shadow-sm sm:p-4">
          <p className="text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Billing ({mtdSummary.monthLabel})
          </p>
          <p className="mt-1 font-mono text-lg font-extrabold tabular-nums text-light-primary dark:text-dark-primary sm:text-xl">
            ₹{mtdSummary.billingMtd}
          </p>
        </div>
        <div className="min-w-0 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low p-3 shadow-sm sm:p-4">
          <p className="text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Udhaar ({mtdSummary.monthLabel})
          </p>
          <p className="mt-1 font-mono text-lg font-extrabold tabular-nums text-light-secondary dark:text-dark-tertiary sm:text-xl">
            ₹{mtdSummary.udhaarMtd}
          </p>
        </div>
        <div className="min-w-0 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low p-3 shadow-sm sm:p-4">
          <p className="text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Wasooli ({mtdSummary.monthLabel})
          </p>
          <p className="mt-1 font-mono text-lg font-extrabold tabular-nums text-emeraldPop dark:text-dark-secondary sm:text-xl">
            ₹{mtdSummary.wasooliMtd}
          </p>
        </div>
      </section>

      {khataFilter === "wasooli" ? (
        <section aria-label="Wasooli log" className="space-y-3">
          {wasooliLogEntries.length === 0 ? (
            <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low p-8 text-center">
              <p className="text-base font-bold text-light-on-surface dark:text-dark-on-surface">
                Abhi koi Wasooli entry record nahi hui hai.
              </p>
            </div>
          ) : (
            wasooliLogEntries.map((e) => (
              <article
                key={e.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low p-4 shadow-sm"
              >
                <button
                  type="button"
                  onClick={() => {
                    const key = (e.party || "").trim().toLowerCase();
                    if (key) openCustomerDetail(key);
                  }}
                  className="min-h-[44px] min-w-0 flex-1 text-left"
                >
                  <h3 className="truncate font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">
                    {e.party || "Customer"}
                  </h3>
                  <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Wasooli • {formatIstDateLabel(e.createdAt)} • {formatIstTimeLabel(e.createdAt)}
                  </p>
                </button>
                <span className="shrink-0 font-mono text-headline-md tabular-nums text-light-primary dark:text-dark-secondary">
                  +₹{e.amount ?? 0}
                </span>
              </article>
            ))
          )}
        </section>
      ) : (
        <>
          {/* Clickable Customer-Sorted MTD Ledger Table */}
          {displayedMtdCustomers.length > 0 && (
            <section
              aria-label="MTD Customer Ledger"
              className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low p-4 shadow-sm"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-light-outline-variant dark:border-dark-outline-variant pb-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  MTD Customer-Sorted Breakdown ({mtdSummary.monthLabel})
                </span>
                <span className="text-xs font-bold text-light-on-surface dark:text-dark-on-surface">
                  {displayedMtdCustomers.length} customers
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-light-outline-variant dark:border-dark-outline-variant text-[11px] font-extrabold uppercase tracking-wide text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <th className="py-2 pr-2">Customer</th>
                      <th className="px-1 py-2 text-right">Billing</th>
                      <th className="px-1 py-2 text-right">Udhaar</th>
                      <th className="py-2 pl-1 text-right">Wasooli</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant/60 dark:divide-dark-outline-variant">
                    {displayedMtdCustomers.map((row: CustomerMtdRow, idx) => (
                      <tr
                        key={row.partyKey}
                        className="transition-colors hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-high"
                      >
                        <td className="py-2 pr-2">
                          <button
                            type="button"
                            onClick={() => openCustomerDetail(row.partyKey)}
                            className="min-h-[44px] w-full text-left text-sm"
                          >
                            <div className="font-bold text-light-on-surface dark:text-dark-on-surface hover:underline">
                              {idx + 1}. {row.party}
                            </div>
                            <div className="text-[11px] font-semibold text-light-secondary dark:text-dark-tertiary">
                              {row.netBaki > 0
                                ? `Net Baki ₹${row.netBaki}`
                                : row.netBaki === 0
                                  ? "Settled"
                                  : `Advance ₹${Math.abs(row.netBaki)}`}
                            </div>
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-1 py-2.5 text-right font-mono font-bold tabular-nums text-light-on-surface dark:text-dark-on-surface">
                          ₹{row.billingMtd}
                        </td>
                        <td className="whitespace-nowrap px-1 py-2.5 text-right font-mono font-bold tabular-nums text-light-secondary dark:text-dark-tertiary">
                          ₹{row.udhaarMtd}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pl-1 text-right font-mono font-bold tabular-nums text-light-primary dark:text-dark-secondary">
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
            <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/85 dark:bg-dark-surface-container-low p-8 text-center">
              <p className="text-base font-bold text-light-on-surface dark:text-dark-on-surface">
                Abhi kisi party ka confirmed khata nahi hai.
              </p>
              <p className="mt-1 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Udhaar ya wasooli entry confirm karne par party-wise net balance aur MTD breakdown yahan dikhega.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {displayedPartyBalances.map((summary) => {
                const phone = partyPhones[summary.partyKey] ?? "";
                return (
                  <article
                    key={summary.partyKey}
                    aria-label={`Khata summary for ${summary.party}`}
                    className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low/90 p-4 shadow-sm backdrop-blur-md"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openCustomerDetail(summary.partyKey)}
                        className="min-h-[44px] min-w-0 flex-1 text-left"
                      >
                        <h3 className="truncate text-base font-extrabold text-light-on-surface dark:text-dark-on-surface hover:underline">
                          {summary.party}
                        </h3>
                        <p className="mt-0.5 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          Udhaar diya: ₹{summary.creditTotal} • Wasooli: ₹{summary.paidTotal} •{" "}
                          {summary.entryCount} confirmed
                        </p>
                      </button>
                      <span
                        className={[
                          "shrink-0 rounded-full border px-3 py-1 text-sm font-bold",
                          summary.netBalance > 0
                            ? "border-light-secondary/40 bg-light-secondary-container text-light-on-secondary-container dark:border-dark-tertiary/40 dark:bg-dark-tertiary-container dark:text-dark-on-tertiary-container"
                            : summary.netBalance === 0
                              ? "border-light-primary/40 bg-light-surface-variant text-light-primary dark:border-dark-secondary/40 dark:bg-dark-secondary-container dark:text-dark-on-secondary-container"
                              : "border-light-primary/30 bg-light-surface-container text-light-primary dark:bg-dark-surface-container-high dark:text-dark-primary",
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
                        onClick={() => onViewPartyEntries(summary.partyKey)}
                        className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
                      >
                        Entries dekhein
                      </button>
                      {summary.netBalance > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            onRecordWasooli(summary.party, summary.partyKey, summary.netBalance)
                          }
                          className="min-h-[44px] rounded-full bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-bold text-light-on-primary dark:text-dark-on-primary shadow-sm hover:opacity-90"
                        >
                          Wasooli record karo
                        </button>
                      )}
                      <a
                        href={buildKhataWhatsAppUrl(summary, phone, upiId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] items-center rounded-full border border-light-primary/30 dark:border-dark-secondary/40 bg-light-surface-variant dark:bg-dark-secondary-container px-4 py-2 text-sm font-bold text-light-primary dark:text-dark-on-secondary-container hover:opacity-95"
                      >
                        WhatsApp pe bhejein
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
