"use client";

import { useMemo, useState } from "react";
import { CloseIcon, PrinterIcon, SearchIcon } from "@/components/Icons";
import {
  isDefaultStockSku,
  type StockItem,
} from "@/lib/inventory";
import { buildReorderWhatsAppUrl } from "@/lib/inventory";
import { computeConfirmedOrderValue } from "@/lib/mtd";
import type { Entry } from "@/lib/store";

export type DailySummaryView = {
  todayIso: string;
  confirmedCount: number;
  ordersCount: number;
  salesBilledToday: number;
  billTotalsById: Record<string, number>;
  creditToday: number;
  wasooliToday: number;
  totalOutstanding: number;
  lowStockCount: number;
  todayConfirmed: Entry[];
};

export type StockTabProps = {
  stock: StockItem[];
  stockHydrated: boolean;
  lowStockItems: StockItem[];
  dailySummary: DailySummaryView;
  confirmedOrderItemsCount: number;
  showAddSku: boolean;
  setShowAddSku: (next: boolean | ((prev: boolean) => boolean)) => void;
  newSkuName: string;
  setNewSkuName: (val: string) => void;
  newSkuQty: string;
  setNewSkuQty: (val: string) => void;
  newSkuUnit: string;
  setNewSkuUnit: (val: string) => void;
  newSkuPrice: string;
  setNewSkuPrice: (val: string) => void;
  newSkuError: string;
  setNewSkuError: (val: string) => void;
  onAddSkuSubmit: (input: { label: string; quantity: number; unit: string; unitPrice: number }) => void;
  onUpdatePrice: (sku: string, price: number) => void;
  onUpdateLowThreshold: (sku: string, threshold: number) => void;
  onAdjustQty: (sku: string, delta: number) => void;
  onDeleteCustomSku: (sku: string) => void;
  onResetStock: () => void;
  onDownloadDayCloseCsv: () => void;
  onDownloadDistributorCsv: () => void;
  onCopyDistributorCsv: () => void;
};

export default function StockTab({
  stock,
  stockHydrated,
  lowStockItems,
  dailySummary,
  confirmedOrderItemsCount,
  showAddSku,
  setShowAddSku,
  newSkuName,
  setNewSkuName,
  newSkuQty,
  setNewSkuQty,
  newSkuUnit,
  setNewSkuUnit,
  newSkuPrice,
  setNewSkuPrice,
  newSkuError,
  setNewSkuError,
  onAddSkuSubmit,
  onUpdatePrice,
  onUpdateLowThreshold,
  onAdjustQty,
  onDeleteCustomSku,
  onResetStock,
  onDownloadDayCloseCsv,
  onDownloadDistributorCsv,
  onCopyDistributorCsv,
}: StockTabProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [stockFilter, setStockFilter] = useState<"all" | "low">("all");

  const displayedStock = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return stock.filter((item) => {
      if (stockFilter === "low" && item.quantity > item.lowThreshold) return false;
      if (q && !item.sku.toLowerCase().includes(q) && !item.label.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [stock, stockFilter, searchQuery]);

  return (
    <div className="space-y-5">
      {stockHydrated && (
        <section
          aria-label="Stock pulse"
          className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low/90 p-4 shadow-sm backdrop-blur-md sm:p-5 print:hidden"
        >
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  Dukaan Ka Stock
                </h2>
                <span className="rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-2.5 py-0.5 text-xs font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {stock.length} SKUs tracked
                </span>
                {lowStockItems.map((item) => (
                  <span
                    key={item.sku}
                    className="rounded-full border border-light-secondary/40 dark:border-dark-tertiary/40 bg-light-secondary-container dark:bg-dark-tertiary-container px-2.5 py-0.5 text-xs font-bold text-light-on-secondary-container dark:text-dark-on-tertiary-container"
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
                    className="inline-flex min-h-[44px] items-center rounded-full border border-light-primary/30 dark:border-dark-secondary/40 bg-light-surface-variant dark:bg-dark-secondary-container px-3.5 py-2 text-sm font-bold text-light-primary dark:text-dark-on-secondary-container hover:opacity-95"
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
                  className="min-h-[44px] rounded-full bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-bold text-light-on-primary dark:text-dark-on-primary shadow-sm hover:opacity-90"
                >
                  {showAddSku ? "Close Add SKU" : "+ Add SKU"}
                </button>
                <button
                  type="button"
                  onClick={onResetStock}
                  className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
                >
                  Reset stock
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <label className="relative flex flex-1 items-center">
                <span className="sr-only">Search stock item</span>
                <SearchIcon
                  size={18}
                  className="pointer-events-none absolute left-4 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                />
                <input
                  type="search"
                  aria-label="Search stock item"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Item khojein..."
                  className="min-h-[44px] w-full rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container pl-11 pr-4 py-2 text-base text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant"
                />
              </label>

              <div className="inline-flex shrink-0 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container/80 dark:bg-dark-surface-container p-1">
                <button
                  type="button"
                  aria-pressed={stockFilter === "all"}
                  onClick={() => setStockFilter("all")}
                  className={[
                    "min-h-[44px] rounded-full px-4 py-1.5 text-sm font-bold transition-colors",
                    stockFilter === "all"
                      ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant",
                  ].join(" ")}
                >
                  All ({stock.length})
                </button>
                <button
                  type="button"
                  aria-pressed={stockFilter === "low"}
                  onClick={() => setStockFilter("low")}
                  className={[
                    "min-h-[44px] rounded-full px-4 py-1.5 text-sm font-bold transition-colors",
                    stockFilter === "low"
                      ? "bg-light-secondary text-light-on-secondary dark:bg-dark-tertiary dark:text-dark-on-tertiary"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant",
                  ].join(" ")}
                >
                  Kam Stock ({lowStockItems.length})
                </button>
              </div>
            </div>

            <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Order confirm karne par stock automatically kam hota hai; rates edit karein ya
              boliye: “10 kg chawal stock mein add karo” ya “chawal ka stock 200 kg kar do”.
            </p>
          </div>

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
                onAddSkuSubmit({
                  label: trimmedName,
                  quantity: parsedQty,
                  unit: newSkuUnit,
                  unitPrice: parsedPrice,
                });
                setNewSkuName("");
                setNewSkuQty("");
                setNewSkuPrice("");
                setNewSkuUnit("kg");
                setNewSkuError("");
                setShowAddSku(false);
              }}
              className="mt-3 grid grid-cols-1 gap-3 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container p-3.5 text-sm sm:grid-cols-5"
            >
              <div className="sm:col-span-2">
                <label
                  htmlFor="new-sku-name"
                  className="block text-sm font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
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
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3 py-2 text-base text-light-on-surface dark:text-dark-on-surface"
                />
              </div>
              <div>
                <label
                  htmlFor="new-sku-qty"
                  className="block text-sm font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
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
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3 py-2 text-base text-light-on-surface dark:text-dark-on-surface"
                />
              </div>
              <div>
                <label
                  htmlFor="new-sku-rate"
                  className="block text-sm font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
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
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3 py-2 text-base text-light-on-surface dark:text-dark-on-surface"
                />
              </div>
              <div className="flex items-end gap-2">
                <div className="w-20">
                  <label
                    htmlFor="new-sku-unit"
                    className="block text-sm font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  >
                    Unit
                  </label>
                  <input
                    id="new-sku-unit"
                    type="text"
                    aria-label="New SKU unit"
                    value={newSkuUnit}
                    onChange={(e) => setNewSkuUnit(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3 py-2 text-base text-light-on-surface dark:text-dark-on-surface"
                  />
                </div>
                <button
                  type="submit"
                  className="min-h-[44px] flex-1 rounded-full bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-extrabold text-light-on-primary dark:text-dark-on-primary shadow-sm"
                >
                  Save
                </button>
              </div>
              {newSkuError && (
                <p
                  role="alert"
                  className="text-sm font-semibold text-light-error dark:text-dark-error sm:col-span-5"
                >
                  {newSkuError}
                </p>
              )}
            </form>
          )}

          {displayedStock.length === 0 ? (
            <div className="mt-3 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container p-6 text-center text-sm font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Koi matching stock item nahi mila.
            </div>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {displayedStock.map((item) => {
                const isLow = item.quantity <= item.lowThreshold;
                const isOut = item.quantity === 0;
                const isCustom = !isDefaultStockSku(item.sku);
                return (
                  <div
                    key={item.sku}
                    className={[
                      "rounded-card border p-3.5 text-sm transition-colors",
                      isOut
                        ? "border-2 border-light-error dark:border-dark-error bg-light-error-container/40 dark:bg-dark-error-container/30"
                        : isLow
                          ? "border-2 border-light-secondary dark:border-dark-tertiary bg-light-secondary-container/45 dark:bg-dark-surface-container-high"
                          : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container",
                    ].join(" ")}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate font-extrabold text-light-on-surface dark:text-dark-on-surface">
                        {item.sku}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {isLow && (
                          <span className="rounded-full bg-light-secondary dark:bg-dark-tertiary px-2 py-0.5 text-xs font-bold text-light-on-secondary dark:text-dark-on-tertiary">
                            Low
                          </span>
                        )}
                        {isOut && (
                          <span className="rounded-full bg-light-error dark:bg-dark-error px-2 py-0.5 text-xs font-bold text-light-on-error dark:text-dark-on-error">
                            Khatam
                          </span>
                        )}
                        {isCustom && (
                          <button
                            type="button"
                            aria-label={`Delete ${item.sku}`}
                            onClick={() => onDeleteCustomSku(item.sku)}
                            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high text-sm text-light-error dark:text-dark-error hover:opacity-90"
                          >
                            <CloseIcon size={14} />
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="mt-1 font-headline text-title-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                      {item.quantity} {item.unit}
                    </p>

                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <label className="flex items-center gap-1 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        <span>₹</span>
                        <input
                          type="number"
                          min="0"
                          aria-label={`Rate ${item.sku}`}
                          value={item.unitPrice}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            onUpdatePrice(item.sku, Number.isFinite(val) ? val : 0);
                          }}
                          className="min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-2.5 py-2 font-mono text-base tabular-nums text-light-on-surface dark:text-dark-on-surface"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        <span>Min</span>
                        <input
                          type="number"
                          min="0"
                          aria-label={`Low threshold ${item.sku}`}
                          value={item.lowThreshold}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            onUpdateLowThreshold(item.sku, Number.isFinite(val) ? val : 0);
                          }}
                          className="min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-2.5 py-2 font-mono text-base tabular-nums text-light-on-surface dark:text-dark-on-surface"
                        />
                      </label>
                    </div>

                    <div className="mt-2.5 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        aria-label={`Decrease ${item.sku} by 1`}
                        onClick={() => onAdjustQty(item.sku, -1)}
                        className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface active:scale-95"
                      >
                        -1 {item.unit}
                      </button>
                      <button
                        type="button"
                        onClick={() => onAdjustQty(item.sku, 5)}
                        className="min-h-[44px] rounded-full border border-light-primary/40 dark:border-dark-primary/50 bg-light-surface-variant dark:bg-dark-secondary-container px-3 py-2 text-sm font-bold text-light-primary dark:text-dark-on-secondary-container active:scale-95"
                      >
                        +5 {item.unit}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Day Close & Distributor Exports (stays visible in print media when BillModal is closed) */}
      <div className="space-y-4 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low/90 p-5 shadow-sm print:border-[#CFC5B4] print:bg-white print:text-[#111827] print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline-variant dark:border-dark-outline-variant pb-3 print:border-[#CFC5B4]">
          <div>
            <h2 className="text-base font-extrabold uppercase tracking-wider text-light-on-surface dark:text-dark-on-surface print:text-[#111827]">
              Aaj ka Galla Close ({dailySummary.todayIso})
            </h2>
            <p className="mt-1 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant print:text-[#44403C]">
              {dailySummary.confirmedCount} confirmed entries ({dailySummary.ordersCount} orders) •{" "}
              Low stock alerts: {dailySummary.lowStockCount}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 print:hidden">
            <button
              type="button"
              onClick={onDownloadDayCloseCsv}
              className="min-h-[44px] rounded-full bg-light-primary dark:bg-dark-primary px-4 py-2 text-sm font-bold text-light-on-primary dark:text-dark-on-primary shadow-sm hover:opacity-90"
            >
              Download Day Close CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
            >
              <PrinterIcon size={15} />
              <span>Print Day Register</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4">
          <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container p-3.5 print:border-[#D6CFC2] print:bg-[#FBF6EA]">
            <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant print:text-[#44403C]">
              Total Sales Billed
            </p>
            <p className="mt-1 font-mono text-xl font-extrabold tabular-nums text-light-on-surface dark:text-dark-on-surface print:text-[#111827]">
              ₹{dailySummary.salesBilledToday}
            </p>
          </div>
          <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container p-3.5 print:border-[#D6CFC2] print:bg-[#FBF6EA]">
            <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant print:text-[#44403C]">
              Total Udhaar Given
            </p>
            <p className="mt-1 font-mono text-xl font-extrabold tabular-nums text-light-secondary dark:text-dark-tertiary print:text-[#9A3412]">
              ₹{dailySummary.creditToday}
            </p>
          </div>
          <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container p-3.5 print:border-[#D6CFC2] print:bg-[#FBF6EA]">
            <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant print:text-[#44403C]">
              Total Wasooli
            </p>
            <p className="mt-1 font-mono text-xl font-extrabold tabular-nums text-light-primary dark:text-dark-secondary print:text-[#14532D]">
              ₹{dailySummary.wasooliToday}
            </p>
          </div>
          <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container p-3.5 print:border-[#D6CFC2] print:bg-[#FBF6EA]">
            <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant print:text-[#44403C]">
              Net Udhaar Pending
            </p>
            <p className="mt-1 font-mono text-xl font-extrabold tabular-nums text-light-on-surface dark:text-dark-on-surface print:text-[#111827]">
              ₹{dailySummary.totalOutstanding}
            </p>
          </div>
        </div>

        {confirmedOrderItemsCount > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-light-outline-variant dark:border-dark-outline-variant pt-3 print:hidden">
            <button
              type="button"
              onClick={onDownloadDistributorCsv}
              className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
            >
              Distributor Order Sheet (CSV)
            </button>
            <button
              type="button"
              onClick={onCopyDistributorCsv}
              className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-4 py-2 text-sm font-bold text-light-on-surface-variant dark:text-dark-on-surface-variant hover:opacity-90"
            >
              Copy CSV
            </button>
          </div>
        )}

        {dailySummary.todayConfirmed.length > 0 ? (
          <div className="space-y-2 pt-1">
            <h3 className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant print:text-[#44403C]">
              Confirmed Entries Today
            </h3>
            <ul className="divide-y divide-light-outline-variant/60 dark:divide-dark-outline-variant rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-xs print:divide-[#E5DDD0] print:border-[#CFC5B4] print:bg-white">
              {dailySummary.todayConfirmed.map((e) => {
                const billTotal =
                  e.type === "order"
                    ? (dailySummary.billTotalsById[e.id] ?? computeConfirmedOrderValue(e, stock))
                    : 0;
                return (
                  <li
                    key={e.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  >
                    <span className="font-semibold text-light-on-surface dark:text-dark-on-surface print:text-[#111827]">
                      {e.party || "Cash Customer"}
                    </span>
                    <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant print:text-[#44403C]">
                      {e.items.length > 0
                        ? e.items.map((it) => `${it.quantity} ${it.unit} ${it.product}`).join(", ")
                        : e.ledgerAction === "payment_received"
                          ? "Wasooli"
                          : "Udhaar"}
                    </span>
                    <span className="font-mono font-bold tabular-nums text-light-on-surface dark:text-dark-on-surface print:text-[#111827]">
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
          <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant print:text-[#44403C]">
            Aaj abhi koi confirmed entry record nahi hui hai.
          </p>
        )}
      </div>
    </div>
  );
}
