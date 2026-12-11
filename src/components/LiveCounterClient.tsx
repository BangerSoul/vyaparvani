"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { computePartyBalances } from "@/lib/store";
import { computeOrderBill, getLowStockItems } from "@/lib/inventory";
import { getIstDate } from "@/lib/schema";
import { getLanguageSpec } from "@/lib/languages";
import type { ShopSnapshot } from "@/lib/server-store";

type Props = {
  initialShopId: string;
  initialSnapshot: Omit<ShopSnapshot, "writeToken">;
  initialBackend: string;
  initialSource: string;
  initialCloudReadFailed: boolean;
  viewToken: string;
  viewExpiresAt: string;
};

function snapshotContentKey(s: Omit<ShopSnapshot, "writeToken">): string {
  return JSON.stringify([s.shopId, s.shopName, s.language ?? "hinglish", s.entries, s.stock]);
}

function formatSyncTime(): string {
  return new Date().toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function LiveCounterClient({
  initialShopId,
  initialSnapshot,
  initialBackend,
  initialSource,
  initialCloudReadFailed,
  viewToken,
  viewExpiresAt,
}: Props) {
  const [shopId, setShopId] = useState(initialShopId);
  const [snapshot, setSnapshot] = useState<Omit<ShopSnapshot, "writeToken">>(initialSnapshot);
  const [backend, setBackend] = useState<string>(initialBackend);
  const [source, setSource] = useState<string>(initialSource);
  const [cloudReadFailed, setCloudReadFailed] = useState(initialCloudReadFailed);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(true);
  const [error, setError] = useState("");
  const [lastSyncAt, setLastSyncAt] = useState<string>("");
  const [quietMode, setQuietMode] = useState(false);

  const activeControllerRef = useRef<AbortController | null>(null);
  const hasSyncedOnceRef = useRef(false);
  const backendRef = useRef(initialBackend);
  const errorRef = useRef("");
  const accessExpiredRef = useRef(false);
  const etagRef = useRef("");
  const unchangedPollsRef = useRef(0);
  const errorPollsRef = useRef(0);
  const snapshotMetaRef = useRef({
    updatedAt: initialSnapshot.updatedAt,
    shopId: initialSnapshot.shopId,
    contentKey: snapshotContentKey(initialSnapshot),
  });

  useEffect(() => {
    if (typeof document === "undefined") return;
    const syncVisibility = () => setVisible(!document.hidden);
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => document.removeEventListener("visibilitychange", syncVisibility);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const raw = new URLSearchParams(window.location.search).get("shop");
    if (raw && raw.trim()) {
      setShopId(raw.trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || initialShopId);
    }
  }, [initialShopId]);

  useEffect(() => {
    return () => {
      activeControllerRef.current?.abort();
    };
  }, []);

  const fetchSnapshot = useCallback(
    async (targetShop: string, opts?: { forceTimestamp?: boolean }): Promise<number> => {
      if (accessExpiredRef.current) return 30000;
      activeControllerRef.current?.abort();
      const ctrl = new AbortController();
      activeControllerRef.current = ctrl;
      try {
        const params = new URLSearchParams({ shop: targetShop });
        if (viewToken) params.set("view", viewToken);
        if (opts?.forceTimestamp) params.set("fresh", "1");
        const headers: Record<string, string> = {};
        if (!opts?.forceTimestamp && etagRef.current) {
          headers["If-None-Match"] = etagRef.current;
        }
        const res = await fetch(`/api/store?${params.toString()}`, {
          cache: opts?.forceTimestamp ? "no-store" : "no-cache",
          headers,
          signal: ctrl.signal,
        });
        if (res.status === 410 || res.status === 401) {
          accessExpiredRef.current = true;
          etagRef.current = "";
          setSnapshot((current) => ({ ...current, entries: [], stock: [] }));
          setError(res.status === 410 ? "This read-only link has expired." : "This read-only link is invalid.");
          return 60000;
        }
        if (res.status === 304) {
          if (ctrl.signal.aborted) return 2500;
          unchangedPollsRef.current += 1;
          errorPollsRef.current = 0;
          if (!hasSyncedOnceRef.current) {
            hasSyncedOnceRef.current = true;
            setLastSyncAt(formatSyncTime());
          }
          if (errorRef.current) {
            errorRef.current = "";
            setError("");
          }
          const isIdle = unchangedPollsRef.current >= 6;
          setQuietMode(isIdle);
          const base =
            unchangedPollsRef.current >= 14 ? 10000 : unchangedPollsRef.current >= 6 ? 5000 : 2500;
          return base + Math.floor(Math.random() * 500);
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const resEtag = res.headers.get("etag") || "";
        const data = (await res.json()) as {
          snapshot: Omit<ShopSnapshot, "writeToken">;
          backend?: string;
          source?: string;
          cloudReadFailed?: boolean;
        };
        if (ctrl.signal.aborted) return 2500;
        if (resEtag) etagRef.current = resEtag;

        const incoming = data.snapshot;
        const meta = snapshotMetaRef.current;
        let changed = false;

        if (incoming.updatedAt !== meta.updatedAt || incoming.shopId !== meta.shopId) {
          const nextKey = snapshotContentKey(incoming);
          if (nextKey !== meta.contentKey) {
            snapshotMetaRef.current = {
              updatedAt: incoming.updatedAt,
              shopId: incoming.shopId,
              contentKey: nextKey,
            };
            setSnapshot(incoming);
            changed = true;
          } else {
            meta.updatedAt = incoming.updatedAt;
          }
        }

        if (data.backend && data.backend !== backendRef.current) {
          backendRef.current = data.backend;
          setBackend(data.backend);
        }
        if (data.source) setSource(data.source);
        setCloudReadFailed(Boolean(data.cloudReadFailed));
        errorPollsRef.current = 0;
        if (changed || opts?.forceTimestamp) {
          unchangedPollsRef.current = 0;
          setQuietMode(false);
          hasSyncedOnceRef.current = true;
          setLastSyncAt(formatSyncTime());
        } else {
          unchangedPollsRef.current += 1;
          if (!hasSyncedOnceRef.current) {
            hasSyncedOnceRef.current = true;
            setLastSyncAt(formatSyncTime());
          }
        }
        if (errorRef.current) {
          errorRef.current = "";
          setError("");
        }
        const isIdle = unchangedPollsRef.current >= 6;
        setQuietMode(isIdle);
        const base =
          unchangedPollsRef.current >= 14 ? 10000 : unchangedPollsRef.current >= 6 ? 5000 : 2500;
        return base + Math.floor(Math.random() * 500);
      } catch (err) {
        if (ctrl.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
          return 2500;
        }
        const msg = err instanceof Error ? err.message : "Sync error";
        if (errorRef.current !== msg) {
          errorRef.current = msg;
          setError(msg);
        }
        errorPollsRef.current += 1;
        return Math.min(30000, 5000 * 2 ** Math.min(3, errorPollsRef.current - 1)) + Math.floor(Math.random() * 800);
      } finally {
        if (activeControllerRef.current === ctrl) {
          activeControllerRef.current = null;
        }
      }
    },
    [viewToken],
  );

  useEffect(() => {
    if (!visible || paused) {
      activeControllerRef.current?.abort();
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    unchangedPollsRef.current = 0;
    setQuietMode(false);

    const scheduleNext = async (forceFirst = false) => {
      const nextDelay = await fetchSnapshot(shopId, forceFirst ? { forceTimestamp: false } : undefined);
      if (cancelled || accessExpiredRef.current) return;
      timer = setTimeout(() => {
        void scheduleNext(false);
      }, nextDelay);
    };

    void scheduleNext(true);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      activeControllerRef.current?.abort();
    };
  }, [shopId, paused, visible, fetchSnapshot]);

  const metrics = useMemo(() => {
    const todayIso = getIstDate(0);
    const confirmedToday = snapshot.entries.filter(
      (e) =>
        e.status === "confirmed" &&
        getIstDate(0, new Date(e.createdAt)) === todayIso,
    );
    const salesBilled = confirmedToday
      .filter((e) => e.type === "order")
      .reduce((sum, e) => sum + computeOrderBill(e.items, snapshot.stock).total, 0);
    const creditToday = confirmedToday
      .filter((e) => e.ledgerAction === "credit_given" && e.amount)
      .reduce((sum, e) => sum + (e.amount ?? 0), 0);
    const wasooliToday = confirmedToday
      .filter((e) => e.ledgerAction === "payment_received" && e.amount)
      .reduce((sum, e) => sum + (e.amount ?? 0), 0);
    const parties = computePartyBalances(snapshot.entries);
    const outstanding = parties
      .filter((p) => p.netBalance > 0)
      .reduce((sum, p) => sum + p.netBalance, 0);
    const lowStock = getLowStockItems(snapshot.stock);
    return { salesBilled, creditToday, wasooliToday, outstanding, parties, lowStock };
  }, [snapshot]);

  return (
    <main className="mx-auto max-w-4xl px-4 pb-16 pt-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-card p-4 shadow-sm">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-[0.18em] text-saffronDeep">
              VyaparVani Live View
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E5F0E4] px-3 py-1 text-sm font-semibold text-[#2E6B2E]">
              <span className="h-2 w-2 rounded-full bg-[#2E6B2E]" />
              {paused ? "Paused" : error ? "Retrying…" : quietMode ? "Live · quiet mode" : "Live sync"}
            </span>
            <span className="rounded-full bg-surface px-3 py-1 font-mono text-sm text-inkSoft">
              Shop: {shopId} ({source === "local-fallback" ? "local fallback" : backend})
            </span>
            <span className="rounded-full bg-[#FBF1E3] px-3 py-1 text-sm font-semibold text-saffronDeep">
              {viewToken
                ? `Read-only · expires ${viewExpiresAt ? new Date(viewExpiresAt).toLocaleDateString("en-IN") : "soon"}`
                : "Legacy public link · no expiry"}
            </span>
            <span className="rounded-full bg-[#FBF1E3] px-3 py-1 text-sm font-semibold text-saffronDeep">
              {getLanguageSpec(snapshot?.language).label}
            </span>
          </div>
          <h1 className="mt-1.5 text-2xl font-bold text-ink">
            {snapshot?.shopName || "Apni Dukaan"}
          </h1>
          {lastSyncAt && <p className="text-sm text-inkSoft">Last synced at {lastSyncAt}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPaused((v) => !v)}
            className="min-h-11 rounded-card border border-line bg-surface px-4 py-2 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
          >
            {paused ? "Resume Live" : "Pause"}
          </button>
          <button
            type="button"
            onClick={() => {
              etagRef.current = "";
              unchangedPollsRef.current = 0;
              setQuietMode(false);
              void fetchSnapshot(shopId, { forceTimestamp: true });
            }}
            className="min-h-11 rounded-card border border-line bg-surface px-4 py-2 text-sm font-bold text-ink hover:bg-[#F3EDE0]"
          >
            Refresh
          </button>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-card bg-ink px-4 py-2 text-sm font-bold text-white hover:opacity-90"
          >
            ← Back to Counter
          </Link>
        </div>
      </header>

      {error && (
        <p role="alert" className="mt-3 rounded-card border border-[#D8A49A] bg-[#F8E9E5] p-3 text-xs text-[#A03325]">
          Sync warning: {error}
        </p>
      )}

      {(cloudReadFailed || source === "local-fallback") && (
        <p role="status" className="mt-3 rounded-card border border-saffron bg-[#FBF1E3] p-3 text-xs text-saffronDeep">
          Cloud read is unavailable. This view is showing this server&apos;s local backup and may be stale.
        </p>
      )}

      <section aria-label="Live daily summary" className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-card border border-line bg-card p-3 shadow-sm">
          <p className="text-xs text-inkSoft">Aaj Sales (Est.)</p>
          <p className="mt-1 font-mono text-lg font-bold text-ink">₹{metrics.salesBilled}</p>
        </div>
        <div className="rounded-card border border-line bg-card p-3 shadow-sm">
          <p className="text-xs text-inkSoft">Aaj Udhaar</p>
          <p className="mt-1 font-mono text-lg font-bold text-saffronDeep">₹{metrics.creditToday}</p>
        </div>
        <div className="rounded-card border border-line bg-card p-3 shadow-sm">
          <p className="text-xs text-inkSoft">Aaj Wasooli</p>
          <p className="mt-1 font-mono text-lg font-bold text-[#2E6B2E]">₹{metrics.wasooliToday}</p>
        </div>
        <div className="rounded-card border border-line bg-card p-3 shadow-sm">
          <p className="text-xs text-inkSoft">Kul Party Baki</p>
          <p className="mt-1 font-mono text-lg font-bold text-ink">₹{metrics.outstanding}</p>
        </div>
      </section>

      {metrics.lowStock.length > 0 && (
        <section aria-label="Live low stock" className="mt-4 rounded-card border border-saffron bg-[#FBF1E3] p-3">
          <p className="text-xs font-bold text-saffronDeep">
            Low Stock Alerts:{" "}
            {metrics.lowStock.map((i) => `${i.sku} (${i.quantity} ${i.unit})`).join(", ")}
          </p>
        </section>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section aria-label="Live entries feed" className="space-y-3 lg:col-span-2">
          <h2 className="text-base font-bold text-ink">
            Live Counter Feed ({snapshot.entries.length})
          </h2>
          {snapshot.entries.length === 0 ? (
            <div className="rounded-card border border-dashed border-line bg-card p-6 text-center text-sm text-inkSoft">
              Abhi is shop ({shopId}) mein koi entry sync nahi hui hai. Main counter par voice entry
              bolein aur yahan 2 second mein dekhein!
            </div>
          ) : (
            <div className="space-y-3">
              {snapshot.entries.map((e) => {
                const bill = e.type === "order" ? computeOrderBill(e.items, snapshot.stock) : null;
                return (
                  <article
                    key={e.id}
                    className="rounded-card border border-line bg-card p-4 shadow-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={[
                            "rounded-full px-2 py-0.5 text-[11px] font-bold uppercase",
                            e.status === "confirmed"
                              ? "bg-[#E5F0E4] text-[#2E6B2E]"
                              : "bg-[#FBF1E3] text-saffronDeep",
                          ].join(" ")}
                        >
                          {e.status === "confirmed" ? "Confirmed" : "Draft"}
                        </span>
                        <span className="font-bold text-ink">{e.party || "—"}</span>
                      </div>
                      <span className="text-xs text-inkSoft">
                        {new Date(e.createdAt).toLocaleTimeString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    {e.items.length > 0 && (
                      <p className="mt-2 text-sm text-ink">
                        {e.items.map((it) => `${it.quantity} ${it.unit} ${it.product}`).join(", ")}
                        {bill && bill.total > 0 ? ` — Bill ₹${bill.total}` : ""}
                      </p>
                    )}
                    {e.amount !== null && e.amount > 0 && (
                      <p className="mt-1 text-xs font-semibold text-saffronDeep">
                        {e.ledgerAction === "payment_received" ? "Wasooli" : "Udhaar"}: ₹{e.amount}
                      </p>
                    )}
                    <p className="mt-1 text-xs italic text-inkSoft">“{e.source}”</p>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section aria-label="Live party khata" className="space-y-3">
          <h2 className="text-base font-bold text-ink">Khata ({metrics.parties.length})</h2>
          {metrics.parties.length === 0 ? (
            <div className="rounded-card border border-dashed border-line bg-card p-4 text-xs text-inkSoft">
              Abhi koi confirmed party khata nahi hai.
            </div>
          ) : (
            <div className="space-y-2.5">
              {metrics.parties.map((p) => (
                <div
                  key={p.partyKey}
                  className="rounded-card border border-line bg-card p-3 shadow-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-ink">{p.party}</span>
                    <span className="font-mono text-xs font-bold text-saffronDeep">
                      {p.netBalance > 0
                        ? `₹${p.netBalance} baki`
                        : p.netBalance === 0
                          ? "Settled"
                          : `₹${Math.abs(p.netBalance)} adv`}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-inkSoft">
                    Udhaar ₹{p.creditTotal} • Wasooli ₹{p.paidTotal}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
