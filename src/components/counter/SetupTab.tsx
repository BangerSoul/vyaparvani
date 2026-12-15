"use client";

import { useEffect, useRef, useState } from "react";
import { MoonIcon, ShieldIcon, SunIcon, UploadIcon, VolumeIcon } from "@/components/Icons";
import { SUPPORTED_LANGUAGES, type LanguageId } from "@/lib/languages";
import { getLocalDbDiagnostics, type IdbStoreName } from "@/lib/local-db";
import {
  getLearningSummaryStats,
  type LearningMemorySnapshot,
} from "@/lib/learning-memory";
import { sanitizeShopCode } from "@/lib/shop-identity";

export type SetupTabProps = {
  shopName: string;
  onChangeShopName: (val: string) => void;
  shopLogo: string;
  onUploadLogo: (file: File | null) => void;
  onRemoveLogo: () => void;
  shopPhone: string;
  onChangeShopPhone: (val: string) => void;
  shopAddress: string;
  onChangeShopAddress: (val: string) => void;
  upiId: string;
  onChangeUpiId: (val: string) => void;
  shopCode: string;
  onChangeShopCode: (val: string) => void;
  shopId: string;
  writeToken: string;
  selectedLangId: LanguageId;
  onSelectLanguage: (id: LanguageId) => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  muted: boolean;
  onToggleMuted: () => void;
  handsFree: boolean;
  onToggleHandsFree: (next: boolean) => void;
  mounted: boolean;
  cloudAiEnabled: boolean;
  usingWhisper: boolean;
  lastParseMs: number | null;
  lastDegraded: boolean;
  hydrated: boolean;
  noEditMetrics: { total: number; unedited: number; pct: number | null };
  storeBackend: string;
  syncDetail: string;
  queuedVoiceCount: number;
  learningMemory?: LearningMemorySnapshot;
  onResetLearningMemory?: () => void;
  onRetryQueuedVoice: () => void;
  onSaveProfileToast: () => void;
  onCopySyncPin: () => void;
};

export default function SetupTab({
  shopName,
  onChangeShopName,
  shopLogo,
  onUploadLogo,
  onRemoveLogo,
  shopPhone,
  onChangeShopPhone,
  shopAddress,
  onChangeShopAddress,
  upiId,
  onChangeUpiId,
  shopCode,
  onChangeShopCode,
  shopId,
  writeToken,
  selectedLangId,
  onSelectLanguage,
  theme,
  onToggleTheme,
  muted,
  onToggleMuted,
  handsFree,
  onToggleHandsFree,
  mounted,
  cloudAiEnabled,
  usingWhisper,
  lastParseMs,
  lastDegraded,
  hydrated,
  noEditMetrics,
  storeBackend,
  syncDetail,
  queuedVoiceCount,
  learningMemory,
  onResetLearningMemory,
  onRetryQueuedVoice,
  onSaveProfileToast,
  onCopySyncPin,
}: SetupTabProps) {
  const [logoFallback, setLogoFallback] = useState(false);
  const [showSyncPin, setShowSyncPin] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [dbStats, setDbStats] = useState<{
    indexedDbSupported: boolean;
    dbName: string;
    stores: Record<IdbStoreName, number>;
  } | null>(null);

  useEffect(() => {
    setLogoFallback(false);
  }, [shopLogo]);

  useEffect(() => {
    if (!mounted) return;
    let active = true;
    void getLocalDbDiagnostics().then((diag) => {
      if (active) setDbStats(diag);
    });
    return () => {
      active = false;
    };
  }, [mounted, queuedVoiceCount, shopName, upiId]);

  const effectiveLogoSrc = !logoFallback && shopLogo ? shopLogo : "/vyaparvani-logo.png";

  return (
    <section aria-label="Setup" className="space-y-4 print:hidden">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
          Dukaan Setup
        </h2>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
        {/* Store Identity & Contact Card */}
        <article className="space-y-4 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low/90 p-4 shadow-sm backdrop-blur-md sm:p-5">
          <div className="flex flex-wrap items-center gap-4">
            <img
              src={effectiveLogoSrc}
              alt={`${shopName || "Apni Dukaan"} logo`}
              onError={() => setLogoFallback(true)}
              className="h-16 w-16 shrink-0 rounded-full border-2 border-light-primary dark:border-dark-primary bg-white object-cover"
            />
            <div className="min-w-0 flex-1 space-y-2">
              <h3 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">
                Logo &amp; Business Profile
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
                >
                  <UploadIcon size={16} />
                  <span>{shopLogo ? "Change Logo" : "Upload Logo"}</span>
                </button>
                <input
                  ref={logoInputRef}
                  id="shop-logo-upload"
                  type="file"
                  accept="image/*"
                  aria-label={shopLogo ? "Change Logo" : "Upload Logo"}
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    onUploadLogo(file);
                    e.target.value = "";
                  }}
                />
                {shopLogo && (
                  <button
                    type="button"
                    onClick={onRemoveLogo}
                    className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-error-container dark:bg-dark-error-container px-4 py-2 text-sm font-bold text-light-on-error-container dark:text-dark-on-error-container"
                  >
                    Remove logo
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="setup-business-name"
                className="block font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                Business name
              </label>
              <input
                id="setup-business-name"
                type="text"
                aria-label="Business name"
                value={shopName}
                onChange={(e) => onChangeShopName(e.target.value)}
                maxLength={60}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3.5 py-2 text-base font-bold text-light-on-surface dark:text-dark-on-surface"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="setup-shop-phone"
                  className="block font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Store Phone
                </label>
                <input
                  id="setup-shop-phone"
                  type="tel"
                  aria-label="Store phone"
                  value={shopPhone}
                  onChange={(e) => onChangeShopPhone(e.target.value)}
                  maxLength={20}
                  placeholder="+91 98100 22340"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3.5 py-2 font-mono text-base text-light-on-surface dark:text-dark-on-surface"
                />
              </div>

              <div>
                <label
                  htmlFor="setup-upi-id"
                  className="block font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  UPI ID (Bill QR)
                </label>
                <input
                  id="setup-upi-id"
                  type="text"
                  aria-label="UPI ID"
                  value={upiId}
                  onChange={(e) => onChangeUpiId(e.target.value)}
                  maxLength={64}
                  placeholder="dukaan@upi"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3.5 py-2 font-mono text-base text-light-on-surface dark:text-dark-on-surface"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="setup-shop-address"
                className="block font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                Store Address
              </label>
              <input
                id="setup-shop-address"
                type="text"
                aria-label="Store address"
                value={shopAddress}
                onChange={(e) => onChangeShopAddress(e.target.value)}
                maxLength={120}
                placeholder="Main Bazaar, Ward 4"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3.5 py-2 text-base text-light-on-surface dark:text-dark-on-surface"
              />
            </div>

            <button
              type="button"
              onClick={onSaveProfileToast}
              className="min-h-[48px] w-full rounded-full bg-light-primary dark:bg-dark-primary px-6 py-2.5 text-base font-bold text-light-on-primary dark:text-dark-on-primary shadow-sm hover:opacity-90"
            >
              Save Profile
            </button>
          </div>
        </article>

        {/* Right Column: Languages, Theme, Voice Readback, Shop Code & Diagnostics */}
        <div className="space-y-4">
          <article className="space-y-3 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low/90 p-4 shadow-sm backdrop-blur-md sm:p-5">
            <h3 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Counter Voice Language
            </h3>
            <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Select primary language for voice recognition &amp; spoken confirmations:
            </p>
            <div className="flex flex-wrap gap-2">
              {SUPPORTED_LANGUAGES.map((lang) => {
                const active = lang.id === selectedLangId;
                return (
                  <button
                    key={lang.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectLanguage(lang.id)}
                    className={[
                      "min-h-[44px] rounded-full border px-3.5 py-2 text-sm font-bold transition-colors",
                      active
                        ? "border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary"
                        : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface hover:opacity-90",
                    ].join(" ")}
                  >
                    {lang.label}
                  </button>
                );
              })}
            </div>
          </article>

          <article className="space-y-3 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low/90 p-4 shadow-sm backdrop-blur-md sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  Theme &amp; Voice Controls
                </h3>
                <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Dark mode, spoken confirmations, and continuous hands-free capture.
                </p>
              </div>
              <button
                type="button"
                aria-pressed={theme === "dark"}
                onClick={onToggleTheme}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
              >
                {theme === "dark" ? <SunIcon size={16} /> : <MoonIcon size={16} />}
                <span>{theme === "dark" ? "Light Mode" : "Dark Mode"}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-light-outline-variant dark:border-dark-outline-variant pt-3">
              <button
                type="button"
                aria-pressed={muted}
                aria-label={muted ? "Unmute sound" : "Mute sound"}
                onClick={onToggleMuted}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-4 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
              >
                <VolumeIcon size={16} />
                <span>{muted ? "Read answers aloud: Off" : "Read answers aloud: On"}</span>
              </button>

              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-4 py-2 text-sm font-semibold text-light-on-surface dark:text-dark-on-surface">
                <input
                  type="checkbox"
                  aria-label="Hands-free mode"
                  checked={handsFree}
                  onChange={(e) => onToggleHandsFree(e.target.checked)}
                  className="h-5 w-5 rounded border-light-outline accent-light-primary dark:accent-dark-primary"
                />
                <span>Hands-free mode</span>
              </label>
            </div>

            <details className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container">
              <summary className="min-h-[48px] cursor-pointer px-4 py-3 text-sm font-bold text-light-on-surface dark:text-dark-on-surface">
                Voice &amp; counter diagnostics
              </summary>
              <div className="space-y-3 border-t border-light-outline-variant dark:border-dark-outline-variant p-4">
                <div className="flex flex-wrap items-center gap-3 text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <span>
                    Counter parser:{" "}
                    {cloudAiEnabled && !lastDegraded ? "Cloud + offline backup" : "Offline fallback"}
                  </span>
                  {lastParseMs !== null && (
                    <span aria-label={`Last parse latency ${lastParseMs}ms`} className="font-medium">
                      Last response: {lastParseMs} ms{lastDegraded ? " · fallback used" : ""}
                    </span>
                  )}
                  {hydrated && (
                    <span aria-label="No-edit accuracy" className="font-medium">
                      No-edit accuracy:{" "}
                      {noEditMetrics.pct !== null
                        ? `${noEditMetrics.pct}% (${noEditMetrics.unedited}/${noEditMetrics.total})`
                        : "—"}
                    </span>
                  )}
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high p-3 text-sm">
                    <p className="font-bold text-light-on-surface dark:text-dark-on-surface">
                      Whisper fallback status
                    </p>
                    <p className="mt-0.5 text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {!mounted
                        ? "Voice fallback check ho raha hai…"
                        : cloudAiEnabled
                          ? usingWhisper
                            ? "Active — browser voice blocked hone par audio upload chal raha hai."
                            : "Ready — browser voice na chale toh audio backup apne aap chalega."
                          : "Offline — microphone unavailable; type an entry or use device dictation."}
                    </p>
                  </div>
                  <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high p-3 text-sm">
                    <p className="font-bold text-light-on-surface dark:text-dark-on-surface">
                      Offline fallback status
                    </p>
                    <p className="mt-0.5 text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {lastDegraded
                        ? "Active — network slow hone par turant local parser chala."
                        : cloudAiEnabled
                          ? "Ready — slow network par instant offline parser sambhal lega."
                          : "Active — bina internet ke bhi local offline parser chal raha hai."}
                    </p>
                  </div>
                </div>
              </div>
            </details>
          </article>

          {/* Shop Code, Sync PIN & Local DB Engine Status */}
          <article className="space-y-3 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low/90 p-4 shadow-sm backdrop-blur-md sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-light-primary/30 dark:border-dark-secondary/40 bg-light-surface-variant dark:bg-dark-secondary-container text-light-primary dark:text-dark-on-secondary-container">
                  <ShieldIcon size={18} />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-light-on-surface dark:text-dark-on-surface">
                    Local DB &amp; Sync Engine
                  </h3>
                  <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Backend: <strong>{storeBackend}</strong> · {syncDetail || "Saved locally on this device"}
                  </p>
                </div>
              </div>
              <span className="rounded-full border border-light-primary/30 dark:border-dark-primary/40 bg-light-surface-variant dark:bg-dark-surface-container-high px-3 py-1 text-xs font-extrabold text-light-primary dark:text-dark-primary">
                VyaparVani Pro
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 border-t border-light-outline-variant dark:border-dark-outline-variant pt-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="setup-shop-code"
                  className="block font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Shop Code
                </label>
                <input
                  id="setup-shop-code"
                  type="text"
                  aria-label="Shop code"
                  value={shopCode}
                  onChange={(e) => onChangeShopCode(sanitizeShopCode(e.target.value))}
                  maxLength={16}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-2 font-mono text-sm text-light-on-surface dark:text-dark-on-surface"
                />
                {shopId && (
                  <p className="mt-1 truncate font-mono text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    ID: {shopId}
                  </p>
                )}
              </div>

              <div className="flex flex-col justify-between gap-2">
                <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Device Sync PIN
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-h-[44px] flex-1 truncate rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container px-3 py-2.5 font-mono text-xs text-light-on-surface dark:text-dark-on-surface">
                    {writeToken
                      ? showSyncPin
                        ? writeToken
                        : `${writeToken.slice(0, 6)}••••••${writeToken.slice(-4)}`
                      : "Initializing…"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowSyncPin((v) => !v)}
                    className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-3 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface"
                  >
                    {showSyncPin ? "Hide" : "Show"}
                  </button>
                  <button
                    type="button"
                    onClick={onCopySyncPin}
                    className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container-high px-3 py-2 text-sm font-bold text-light-on-surface dark:text-dark-on-surface"
                  >
                    Copy
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container p-3 text-sm">
              <div className="space-y-0.5">
                <p className="font-bold text-light-on-surface dark:text-dark-on-surface">
                  IndexedDB ({dbStats?.dbName ?? "vyaparvani-db"}) • Local NLU + Local RAG Ready
                </p>
                <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {dbStats
                    ? `${dbStats.stores.entries} entries · ${dbStats.stores.inventory} SKUs · ${dbStats.stores.heldBills} held bills · ${queuedVoiceCount} queued voice notes`
                    : "Browser local mirror active"}
                </p>
              </div>
              {queuedVoiceCount > 0 && (
                <button
                  type="button"
                  onClick={onRetryQueuedVoice}
                  className="min-h-[44px] rounded-full bg-light-secondary dark:bg-dark-secondary px-4 py-2 text-sm font-bold text-light-on-secondary dark:text-dark-on-secondary"
                >
                  Retry Queued Audio ({queuedVoiceCount})
                </button>
              )}
            </div>

            {learningMemory && (() => {
              const learnStats = getLearningSummaryStats(learningMemory);
              const recentAliases = [
                ...Object.values(learningMemory.skuAliases),
                ...Object.values(learningMemory.partyAliases),
              ]
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                .slice(0, 4);
              return (
                <div className="space-y-2 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-light-on-surface dark:text-dark-on-surface">
                        Self-Learning Model Memory ({learnStats.totalPatterns} learned)
                      </p>
                      <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {learnStats.skuAliasCount} SKU aliases · {learnStats.partyAliasCount} customer nicknames ·{" "}
                        {learnStats.scenarioCount} scenarios · {learnStats.askAiCount} Ask AI shortcuts
                      </p>
                    </div>
                    {learnStats.totalPatterns > 0 && onResetLearningMemory && (
                      <button
                        type="button"
                        onClick={onResetLearningMemory}
                        className="min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-3.5 py-2 text-xs font-bold text-light-on-surface dark:text-dark-on-surface hover:opacity-90"
                      >
                        Reset Learned
                      </button>
                    )}
                  </div>
                  {recentAliases.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {recentAliases.map((a) => (
                        <span
                          key={`${a.spokenKey}-${a.target}`}
                          className="rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high px-2.5 py-1 text-xs font-semibold text-light-on-surface dark:text-dark-on-surface"
                        >
                          &ldquo;{a.spokenKey}&rdquo; → {a.target}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </article>
        </div>
      </div>
    </section>
  );
}
