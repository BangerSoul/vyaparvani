"use client";

import { useEffect, useMemo, useState } from "react";
import { generateQrSvgPath } from "@/lib/qr";
import { formatIstDateLabel, formatIstTimeLabel } from "@/lib/schema";
import { sanitizeShopCode } from "@/lib/shop-identity";
import type { Entry } from "@/lib/store";

type Props = {
  shopCode: string;
  shopName: string;
  backendLabel: string;
  entries: Entry[];
  onGenerateShare: () => Promise<{ url: string; expiresAt: string }>;
  onChangeShopCode: (nextShopCode: string) => void;
  onClose: () => void;
};

export default function QrSyncModal({
  shopCode,
  shopName,
  backendLabel,
  entries,
  onGenerateShare,
  onChangeShopCode,
  onClose,
}: Props) {
  const [draftCode, setDraftCode] = useState(shopCode);
  const [codeError, setCodeError] = useState("");
  const [copied, setCopied] = useState(false);
  const [liveUrl, setLiveUrl] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [shareError, setShareError] = useState("");
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    setDraftCode(shopCode);
    setLiveUrl("");
    setExpiresAt("");
    setShareError("");
  }, [shopCode]);

  const qr = useMemo(() => liveUrl ? generateQrSvgPath(liveUrl) : null, [liveUrl]);

  async function generateShareLink() {
    setGenerating(true);
    setShareError("");
    try {
      const share = await onGenerateShare();
      setLiveUrl(share.url);
      setExpiresAt(share.expiresAt);
    } catch (error) {
      setShareError(error instanceof Error ? error.message : "Could not create the read-only link.");
    } finally {
      setGenerating(false);
    }
  }

  async function copyLiveLink() {
    if (!liveUrl) return;
    try {
      await navigator.clipboard?.writeText(liveUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setShareError("Clipboard access is unavailable. Select and copy the link text instead.");
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Live Counter QR Sync"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="max-h-[92vh] w-full max-w-md overflow-auto rounded-card border border-line bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between border-b border-line pb-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-saffronDeep">
              Live Counter View
            </p>
            <h3 className="mt-0.5 text-lg font-extrabold text-ink">{shopName}</h3>
            <p className="text-sm text-inkSoft">
              Read-only view ({backendLabel}). The link never contains the shop write token.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close Live QR"
            onClick={onClose}
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-line px-3 py-2 text-base font-semibold text-inkSoft hover:text-ink"
          >
            ✕
          </button>
        </div>

        <section aria-label="Live View privacy and preview" className="mt-4 rounded-card border border-saffron/50 bg-[#FBF1E3] p-3.5 text-sm text-saffronDeep">
          <p className="font-bold">Review before sharing</p>
          <p className="mt-1">
            Anyone with the new link can read party names, entry status, original command text,
            items, amounts, daily totals, Khata balances, and low-stock alerts. It is read-only
            and expires after 7 days.
          </p>
          <p className="mt-1 font-semibold">
            Existing shop-only links remain public and do not expire for compatibility. Share a newly generated link for expiry.
          </p>
          <details className="mt-2.5 rounded-lg border border-saffron/30 bg-white px-3 py-1 text-ink">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">
              Preview {entries.length} current entries
            </summary>
            <div className="mt-2 max-h-40 space-y-2 overflow-auto">
              {entries.length === 0 ? (
                <p>No entries yet. The live view will show new entries as they sync.</p>
              ) : entries.map((entry) => (
                <article key={entry.id} className="border-t border-line pt-2">
                  <p className="font-semibold">{entry.status === "confirmed" ? "Confirmed" : "Draft"} · {entry.party || "No party"}</p>
                  {entry.items.length > 0 && <p>{entry.items.map((item) => `${item.quantity} ${item.unit} ${item.product}`).join(", ")}</p>}
                  {entry.amount !== null && <p>Amount: ₹{entry.amount}</p>}
                  <p className="italic text-inkSoft">“{entry.source}”</p>
                </article>
              ))}
            </div>
          </details>
        </section>

        {shareError && <p role="alert" className="mt-2.5 text-sm font-semibold text-[#A03325]">{shareError}</p>}

        {!liveUrl ? (
          <button
            type="button"
            disabled={generating}
            onClick={() => void generateShareLink()}
            className="mt-3 min-h-12 w-full rounded-card bg-ink px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
          >
            {generating ? "Generating read-only link…" : "Generate 7-day read-only link and QR"}
          </button>
        ) : (
          <div className="mt-4 flex flex-col items-center rounded-card border border-line bg-[#FAF6EE] p-4">
            {qr && (
              <div className="rounded-lg border border-line bg-white p-3 shadow-sm">
                <svg
                  role="img"
                  aria-label="Expiring read-only Live View QR code"
                  viewBox={`0 0 ${qr.size} ${qr.size}`}
                  className="h-44 w-44"
                  shapeRendering="crispEdges"
                >
                  <rect width={qr.size} height={qr.size} fill="#FFFFFF" />
                  <path d={qr.path} fill="#1F1A14" />
                </svg>
              </div>
            )}
            <p className="mt-2 max-w-full break-all font-mono text-[11px] text-inkSoft">{liveUrl}</p>
            <p className="mt-1 text-xs text-inkSoft">
              Expires {formatIstDateLabel(expiresAt)} IST ({formatIstTimeLabel(expiresAt)})
            </p>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const cleaned = sanitizeShopCode(draftCode);
            if (cleaned.length < 2) {
              setCodeError("Kam se kam 2 letters ya numbers daaliye (jaise: PATEL).");
              return;
            }
            setCodeError("");
            setDraftCode(cleaned);
            onChangeShopCode(cleaned);
          }}
          className="mt-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="shop-code-input" className="text-sm font-semibold text-inkSoft">
              Shop Code:
            </label>
            <input
              id="shop-code-input"
              type="text"
              value={draftCode}
              aria-invalid={Boolean(codeError)}
              onChange={(e) => {
                setDraftCode(e.target.value);
                if (codeError) setCodeError("");
              }}
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-2 font-mono text-base text-ink"
            />
            <button
              type="submit"
              className="min-h-11 rounded-xl border border-line bg-surface px-4 py-2 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
            >
              Update
            </button>
          </div>
          {codeError && (
            <p role="alert" className="mt-1.5 text-sm font-semibold text-[#A03325]">
              {codeError}
            </p>
          )}
        </form>

        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <button
            type="button"
            disabled={!liveUrl}
            onClick={() => void copyLiveLink()}
            className="min-h-12 flex-1 rounded-card border border-line bg-surface px-4 py-3 text-sm font-bold text-ink hover:bg-[#F3EDE0] disabled:opacity-50"
          >
            {copied ? "Link Copied!" : "Copy Expiring Link"}
          </button>
          <a
            href={liveUrl || "#"}
            target="_blank"
            rel="noopener noreferrer"
            aria-disabled={!liveUrl}
            onClick={(event) => { if (!liveUrl) event.preventDefault(); }}
            className="inline-flex min-h-12 flex-1 items-center justify-center rounded-card bg-ink px-4 py-3 text-center text-sm font-bold text-white hover:opacity-90 aria-disabled:opacity-50"
          >
            Open Shared View
          </a>
        </div>
      </div>
    </div>
  );
}
