"use client";

import { useEffect, useMemo, useState } from "react";
import { generateQrSvgPath } from "@/lib/qr";
import { normalizeShopCodeInput } from "@/lib/shop-identity";

type Props = {
  shopCode: string;
  shopName: string;
  liveUrl: string;
  backendLabel: string;
  onChangeShopCode: (nextShopCode: string) => void;
  onClose: () => void;
};

export default function QrSyncModal({
  shopCode,
  shopName,
  liveUrl,
  backendLabel,
  onChangeShopCode,
  onClose,
}: Props) {
  const [draftCode, setDraftCode] = useState(shopCode);
  const [codeError, setCodeError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setDraftCode(shopCode);
  }, [shopCode]);

  const qr = useMemo(() => generateQrSvgPath(liveUrl), [liveUrl]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Live Judge QR Sync"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-md rounded-card border border-line bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between border-b border-line pb-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-saffronDeep">
              Live Judge Counter View
            </p>
            <h3 className="mt-0.5 text-lg font-extrabold text-ink">{shopName}</h3>
            <p className="text-xs text-inkSoft">
              Phone camera se scan karke live orders &amp; Khata dekhein ({backendLabel})
            </p>
          </div>
          <button
            type="button"
            aria-label="Close Live QR"
            onClick={onClose}
            className="rounded border border-line px-2 py-1 text-xs font-semibold text-inkSoft hover:text-ink"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 flex flex-col items-center rounded-card border border-line bg-[#FAF6EE] p-4">
          <div className="rounded-lg border border-line bg-white p-3 shadow-sm">
            <svg
              role="img"
              aria-label={`QR code for ${liveUrl}`}
              viewBox={`0 0 ${qr.size} ${qr.size}`}
              className="h-44 w-44"
              shapeRendering="crispEdges"
            >
              <rect width={qr.size} height={qr.size} fill="#FFFFFF" />
              <path d={qr.path} fill="#1F1A14" />
            </svg>
          </div>
          <p className="mt-2 max-w-full truncate font-mono text-[11px] text-inkSoft">{liveUrl}</p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const rawCleaned = normalizeShopCodeInput(draftCode);
            if (rawCleaned.length < 2) {
              setCodeError("Kam se kam 2 letters ya numbers daaliye (jaise: PATEL).");
              return;
            }
            setCodeError("");
            setDraftCode(rawCleaned);
            onChangeShopCode(draftCode);
          }}
          className="mt-4"
        >
          <div className="flex items-center gap-2">
            <label htmlFor="shop-code-input" className="text-xs font-semibold text-inkSoft">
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
              className="flex-1 rounded border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink"
            />
            <button
              type="submit"
              className="rounded border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-[#F3EDE0]"
            >
              Update
            </button>
          </div>
          {codeError && (
            <p role="alert" className="mt-1.5 text-xs font-semibold text-[#A03325]">
              {codeError}
            </p>
          )}
        </form>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(liveUrl);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            className="flex-1 rounded-card border border-line bg-surface px-3 py-2 text-xs font-bold text-ink hover:bg-[#F3EDE0]"
          >
            {copied ? "Link Copied!" : "Copy Live Link"}
          </button>
          <a
            href={liveUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 rounded-card bg-ink px-3 py-2 text-center text-xs font-bold text-white hover:opacity-90"
          >
            Open Live View
          </a>
        </div>
      </div>
    </div>
  );
}
