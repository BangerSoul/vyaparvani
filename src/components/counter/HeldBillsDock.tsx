"use client";

import HeldBillsBar, { type HeldBillsBarProps } from "@/components/HeldBillsBar";
import { MAX_HELD_BILLS } from "@/lib/held-bills";

export type HeldBillsDockProps = HeldBillsBarProps;

export default function HeldBillsDock(props: HeldBillsDockProps) {
  const { bills, canHoldCurrent = false, maxHeldBills = MAX_HELD_BILLS } = props;
  const hasVisibleContent =
    bills.length > 0 || Boolean(props.onHoldCurrent && canHoldCurrent && bills.length < maxHeldBills);

  if (!hasVisibleContent) {
    return null;
  }

  return (
    <div className="mt-2.5 border-t border-light-outline-variant/80 dark:border-dark-outline-variant pt-2.5 print:hidden">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Held Parallel Bills ({bills.length}/{maxHeldBills})
        </span>
      </div>
      <HeldBillsBar {...props} />
    </div>
  );
}
