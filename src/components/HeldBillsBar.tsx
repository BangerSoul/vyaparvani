"use client";

import {
  formatHeldBillPillLabel,
  MAX_HELD_BILLS,
  type HeldBillSession,
} from "@/lib/held-bills";
import { CloseIcon, PauseCircleIcon } from "@/components/Icons";

export type HeldBillsBarProps = {
  bills: HeldBillSession[];
  activeBillId?: string | null;
  canHoldCurrent?: boolean;
  maxHeldBills?: number;
  onSelectBill: (id: string) => void;
  onRemoveBill: (id: string) => void;
  onHoldCurrent?: () => void;
};

export default function HeldBillsBar({
  bills,
  activeBillId = null,
  canHoldCurrent = false,
  maxHeldBills = MAX_HELD_BILLS,
  onSelectBill,
  onRemoveBill,
  onHoldCurrent,
}: HeldBillsBarProps) {
  const showHoldBtn = Boolean(onHoldCurrent && canHoldCurrent && bills.length < maxHeldBills);
  if (bills.length === 0 && !showHoldBtn) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label="Held bills"
      className="flex w-full max-w-full items-center gap-2 overflow-x-auto pb-1 print:hidden"
    >
      {bills.slice(0, maxHeldBills).map((bill) => {
        const isActive = Boolean(activeBillId && bill.id === activeBillId);
        const label = formatHeldBillPillLabel(bill);
        return (
          <div
            key={bill.id}
            className={[
              "inline-flex shrink-0 items-center rounded-full border transition-colors",
              isActive
                ? "border-light-primary border-ink dark:border-dark-primary bg-emeraldPop bg-light-primary dark:bg-dark-primary text-white text-light-on-primary dark:text-dark-on-primary shadow-sm"
                : "border-lineSoft border-light-outline-variant dark:border-dark-outline-variant bg-white/90 bg-light-surface-container dark:bg-dark-surface-container-high text-ink text-light-on-surface dark:text-dark-on-surface",
            ].join(" ")}
          >
            <button
              type="button"
              aria-pressed={isActive}
              onClick={() => onSelectBill(bill.id)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-l-full pl-3.5 pr-2 text-sm font-semibold whitespace-nowrap"
            >
              <PauseCircleIcon size={15} />
              <span className="font-mono tabular-nums">{label}</span>
            </button>
            <button
              type="button"
              aria-label={`Close held bill ${bill.party || bill.label}`}
              onClick={() => onRemoveBill(bill.id)}
              className={[
                "inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-r-full text-sm font-bold transition-colors",
                isActive
                  ? "hover:bg-black/15"
                  : "text-inkSoft text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-ink dark:hover:text-dark-on-surface",
              ].join(" ")}
            >
              <CloseIcon size={14} />
            </button>
          </div>
        );
      })}

      {showHoldBtn && onHoldCurrent && (
        <button
          type="button"
          onClick={onHoldCurrent}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-dashed border-light-secondary border-saffron dark:border-dark-secondary bg-[#FFFBEB] bg-light-secondary-container dark:bg-dark-secondary-container px-4 py-2 text-sm font-bold text-saffronDeep text-light-on-secondary-container dark:text-dark-on-secondary-container whitespace-nowrap hover:opacity-90"
        >
          <PauseCircleIcon size={15} />
          <span>+ Hold</span>
        </button>
      )}
    </div>
  );
}
