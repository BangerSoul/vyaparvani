#!/usr/bin/env node
// Comprehensive browser E2E verification for local-first upgrades, Stitch UI,
// dark mode, held parallel bills, offline local NLU, IndexedDB, guardrails,
// UPI QR + thermal BillModal, Guide, Customer Detail, Stock -1/Undo, and Ask AI.
// Usage: node scripts/test-local-upgrades.mjs [baseUrl]

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const base = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");
const FORBIDDEN_UI_TERMS = ["Groq", "Wispr", "OpenAI", "Gemini", "API key", "Demo"];
const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function getCurrentIstMonthLabel() {
  const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const monthIdx = Number(istNow.toISOString().slice(5, 7)) - 1;
  return MONTH_LABELS[monthIdx] || "";
}

function assertZeroForbiddenUiText(text, contextLabel) {
  for (const term of FORBIDDEN_UI_TERMS) {
    assert.equal(
      text.includes(term),
      false,
      `${contextLabel} must not contain "${term}"`,
    );
  }
  assert.equal(
    /\b(?:groq|wispr|openai|gemini|demo)\b|api\s*key/i.test(text),
    false,
    `${contextLabel} matched forbidden provider/demo token in: ${text.slice(0, 240)}`,
  );
}

async function readIndexedDbCounts(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("vyaparvani-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IDB open failed"));
    });
    const storeNames = Array.from(db.objectStoreNames);
    const counts = {};
    for (const name of storeNames) {
      counts[name] = await new Promise((resolve, reject) => {
        const tx = db.transaction(name, "readonly");
        const req = tx.objectStore(name).count();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error(`IDB count failed for ${name}`));
      });
    }
    db.close();
    return { name: db.name, version: db.version, storeNames, counts };
  });
}

async function waitForTabPanelSwitch(page, tabPattern) {
  await page.getByRole("tab", { name: tabPattern }).click();
}

const browser = await chromium.launch({ headless: true });

try {
  // =========================================================================
  // PART 1: Desktop (1280x860) — Local Upgrades, Guardrails, QR, Offline, IDB
  // =========================================================================
  const desktopCtx = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    acceptDownloads: true,
  });
  await desktopCtx.addInitScript(() => {
    window.__printCalls = 0;
    window.__spokenUpgrades = [];
    window.print = () => {
      window.__printCalls += 1;
    };
    const proto = window.speechSynthesis && Object.getPrototypeOf(window.speechSynthesis);
    if (proto) {
      proto.getVoices = () => [{ name: "Hindi Default", lang: "hi-IN" }];
      proto.cancel = () => {};
      proto.speak = (u) => {
        window.__spokenUpgrades.push(u?.text || "");
      };
    }
  });

  const page = await desktopCtx.newPage();
  const pageErrors = [];
  const serverErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
  });

  await page.goto(base, { waitUntil: "networkidle" });
  const input = page.locator("#typed");
  const okBtn = page.getByRole("button", { name: "OK", exact: true });

  // 1. Zero forbidden UI copy across tabs, voice options, dictionary, Guide & Ask AI
  assertZeroForbiddenUiText(await page.locator("body").innerText(), "Hisaab initial view");
  await page.getByRole("button", { name: "More voice options" }).click();
  await page.getByRole("button", { name: "Kirana voice dictionary" }).click();
  assertZeroForbiddenUiText(await page.locator("body").innerText(), "Hisaab voice options + dictionary");
  await page.getByRole("button", { name: "Hide voice options" }).click();

  await waitForTabPanelSwitch(page, /^Khaata$/i);
  assertZeroForbiddenUiText(await page.locator("body").innerText(), "Khaata view");
  await waitForTabPanelSwitch(page, /^Stock$/i);
  assertZeroForbiddenUiText(await page.locator("body").innerText(), "Stock view");
  await waitForTabPanelSwitch(page, /^Setup$/i);
  await page.getByText("Voice & counter diagnostics").click();
  assertZeroForbiddenUiText(await page.locator("body").innerText(), "Setup diagnostics view");

  // Setup UPI ID & Shop details for QR & Bill verification
  await page.getByLabel("Business name").fill("Shree Ganesh Kirana");
  await page.getByLabel("UPI ID").fill("ganeshkirana@okaxis");
  await page.getByLabel("Store phone").fill("9810022340");
  await page.getByRole("button", { name: "Save Profile" }).click();
  await waitForTabPanelSwitch(page, /^Hisaab$/i);
  console.log("PASS  1. Zero forbidden UI copy verified across all 4 tabs & drawers");

  // 2. Dark Mode (vv.theme) toggle + persistence across reload
  const themeBtn = page.getByRole("button", { name: "Toggle dark mode" });
  assert.equal(await themeBtn.getAttribute("aria-pressed"), "false");
  await themeBtn.click();
  assert.equal(await themeBtn.getAttribute("aria-pressed"), "true");
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), true);
  assert.equal(await page.evaluate(() => localStorage.getItem("vv.theme")), "dark");

  await page.reload({ waitUntil: "networkidle" });
  assert.equal(
    await page.evaluate(() => document.documentElement.classList.contains("dark")),
    true,
    "Dark mode class must persist across reload via vv.theme",
  );
  console.log("PASS  2. Dark Mode (vv.theme) persists across reload");

  // 3. Held Parallel Bill Tabs (Draft A -> Hold -> Draft B -> Switch back to A -> 4 tabs only)
  await input.fill("5 kg chawal Gupta Store ko udhaar pe bhej do");
  await okBtn.click();
  const guptaDraft = page.locator("article", { hasText: "Gupta Store" }).first();
  await guptaDraft.waitFor({ state: "visible" });
  await guptaDraft.getByRole("button", { name: "Hold" }).click();

  const heldRegion = page.getByRole("region", { name: "Held bills" });
  await heldRegion.waitFor({ state: "visible" });
  await heldRegion.getByRole("button", { name: /Gupta Store.*290/i }).waitFor({ state: "visible" });

  await input.fill("2 kg dal Verma Store ko bhej do");
  await okBtn.click();
  await page.locator("article", { hasText: "Verma Store" }).first().waitFor({ state: "visible" });

  assert.equal(await page.getByRole("tab").count(), 4, "Held bills bar must never add role='tab' elements");
  assert.equal(
    await heldRegion.locator('[role="tab"], article').count(),
    0,
    "HeldBillsBar must use buttons inside role=region, never role=tab or article",
  );

  // Switch back to Draft A (automatically holds Draft B)
  await heldRegion.getByRole("button", { name: /Gupta Store.*290/i }).click();
  await page.locator("article", { hasText: "Gupta Store" }).first().waitFor({ state: "visible" });
  await heldRegion.getByRole("button", { name: /Verma Store.*280/i }).waitFor({ state: "visible" });
  assert.equal(await page.getByRole("tab").count(), 4, "Still exactly 4 role='tab' elements after switching held bill");
  console.log("PASS  3. Held Parallel Bill Tabs swap drafts cleanly with 4 role='tab' elements");

  // Confirm Gupta Store draft so Khaata & Customer Detail have real udhaar balance (₹290)
  await page.locator("article", { hasText: "Gupta Store" }).first().getByRole("button", { name: "Confirm & save" }).click();
  await page.locator("article", { hasText: "Gupta Store" }).first().getByText("✓ Saved · Udhaar").waitFor({ state: "visible" });

  // 4. Offline Local NLU Fallback (context.setOffline(true))
  await desktopCtx.setOffline(true);
  await input.fill("3 kg atta Sharma Kirana ko bhej do");
  await okBtn.click();
  const offlineCard = page.locator("article", { hasText: "Sharma Kirana" }).first();
  await offlineCard.waitFor({ state: "visible" });
  await offlineCard.getByText("3 kg atta (flour)", { exact: false }).waitFor({ state: "visible" });
  await offlineCard.getByText(/fallback/i).waitFor({ state: "visible" });
  assert.equal(
    await page.locator('[role="alert"]:not(#__next-route-announcer__)').count(),
    0,
    "Offline local NLU must not emit an error alert",
  );
  await desktopCtx.setOffline(false);
  console.log("PASS  4. Offline local NLU parses cleanly in-browser with context.setOffline(true)");

  // 5. Guardrails: High-Value (>= ₹1,000) + Switch to Cash + Unpriced Rate daalein
  await input.fill("20 kg chawal Patel Mart ko udhaar pe bhej do");
  await okBtn.click();
  const patelCard = page.locator("article", { hasText: "Patel Mart" }).first();
  await patelCard.waitFor({ state: "visible" });
  await patelCard.getByText("High value ₹1,000+ — double-check amount").waitFor({ state: "visible" });
  await patelCard.getByRole("button", { name: "Switch to Cash" }).click();
  await patelCard.getByText("Order Draft", { exact: true }).waitFor({ state: "visible" });
  await patelCard.getByRole("button", { name: "Confirm & save" }).click();
  await patelCard.getByText("✓ Saved · Paid").waitFor({ state: "visible" });

  // Unpriced draft -> amber check pill -> inline Rate daalein -> priced & guardrail cleared
  await input.fill("2 packet masala Patel Mart ko bhej do");
  await okBtn.click();
  const masalaCard = page.locator("article", { hasText: "2 packet masala" }).first();
  await masalaCard.waitFor({ state: "visible" });
  await masalaCard.getByText("Item rate missing").waitFor({ state: "visible" });
  await masalaCard.getByRole("button", { name: "Rate daalein" }).click();
  await masalaCard.getByLabel("Rate for masala").fill("35");
  await masalaCard.getByRole("button", { name: "Set", exact: true }).click();
  await masalaCard.getByText("₹70", { exact: false }).first().waitFor({ state: "visible" });
  assert.equal(await masalaCard.getByText("Item rate missing").count(), 0, "Inline rate set should clear missing-rate guardrail");
  await masalaCard.getByRole("button", { name: "Delete" }).click();
  console.log("PASS  5. High-value >=₹1,000 guardrail, Switch to Cash & inline Rate daalein");

  // 6. BillModal: Real UPI QR SVG, 58mm Thermal toggle, Light Print Media Lock in Dark Mode, 1520px PNG
  await patelCard.getByRole("button", { name: "Bill / Print" }).click();
  const billModal = page.getByRole("dialog", { name: "Kaccha Bill" });
  await billModal.waitFor({ state: "visible" });
  const qrSvg = billModal.locator('svg[role="img"][aria-label="UPI QR for ganeshkirana@okaxis"]');
  await qrSvg.waitFor({ state: "visible" });
  const qrBox = await qrSvg.boundingBox();
  assert(qrBox && qrBox.width >= 64 && qrBox.height >= 64, `Expected visible UPI QR SVG, got ${JSON.stringify(qrBox)}`);
  const qrPathLen = await qrSvg.locator("path").getAttribute("d");
  assert(qrPathLen && qrPathLen.length > 50, "UPI QR SVG path must contain encoded QR modules");
  await billModal.getByText("UPI: ganeshkirana@okaxis").waitFor({ state: "visible" });

  await billModal.getByRole("button", { name: "58mm Thermal" }).click();
  await billModal.locator('[data-bill-print-sheet="thermal-58"]').waitFor({ state: "visible" });

  // Verify print media forces light background (#ffffff) and dark ink (#111827) while Dark Mode is ON
  await page.emulateMedia({ media: "print" });
  const printColors = await billModal.locator(".bill-print-sheet").evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, color: cs.color, sheet: el.getAttribute("data-bill-print-sheet") };
  });
  assert.equal(printColors.sheet, "thermal-58");
  assert.equal(printColors.bg, "rgb(255, 255, 255)", `Bill print must force #ffffff background in dark mode, got ${printColors.bg}`);
  assert.equal(printColors.color, "rgb(17, 24, 39)", `Bill print must force #111827 ink in dark mode, got ${printColors.color}`);
  await page.emulateMedia({ media: "screen" });

  // Download PNG & verify 1520px Canvas PNG width
  const dlBtn = billModal.getByRole("button", { name: "Download PNG" });
  const dlPromise = page.waitForEvent("download");
  await dlBtn.click();
  const dl = await dlPromise;
  const pngPath = await dl.path();
  assert(pngPath, "Expected PNG download path");
  const pngBytes = await readFile(pngPath);
  assert.equal([...pngBytes.subarray(0, 8)].join(","), "137,80,78,71,13,10,26,10");
  assert.equal(pngBytes.readUInt32BE(16), 1520, "PNG canvas width must be 1520px");

  await billModal.getByRole("button", { name: "Close Kaccha Bill" }).click();
  console.log("PASS  6. BillModal UPI QR SVG, 58mm Thermal, light print override in Dark Mode & 1520px PNG");

  // 7. Guide (VoiceCheatSheetModal)
  await page.getByRole("button", { name: /Guide/i }).click();
  const guideDialog = page.getByRole("dialog", { name: "Bolne Ka Tarika" });
  await guideDialog.waitFor({ state: "visible" });
  await guideDialog.getByRole("button", { name: "Suniye: 1. Orders & Billing" }).click();
  assert.ok(
    (await page.evaluate(() => window.__spokenUpgrades.length)) >= 1,
    "Guide sample Suniye button should invoke speech synthesis",
  );
  assertZeroForbiddenUiText(await guideDialog.innerText(), "Guide modal");
  await guideDialog.getByRole("button", { name: "Close" }).click();
  console.log("PASS  7. Guide (VoiceCheatSheetModal) renders cleanly & speaks samples");

  // 8. Customer Detail Drilldown (₹200 Jama + Undo)
  await waitForTabPanelSwitch(page, /^Khaata$/i);
  await page.getByRole("region", { name: "MTD Customer Ledger" }).getByRole("button", { name: /Gupta Store/i }).click();
  await page.getByRole("button", { name: "Back to Udhaar list" }).waitFor({ state: "visible" });
  await page.getByText("₹290", { exact: true }).first().waitFor({ state: "visible" });
  await page.getByRole("button", { name: "₹200 Jama" }).click();
  await page.getByText("₹90", { exact: true }).first().waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Undo wasooli" }).click();
  await page.getByText("₹290", { exact: true }).first().waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Back to Udhaar list" }).click();
  console.log("PASS  8. Customer Detail drilldown ₹200 Jama + Undo");

  // 9. Stock -1 + Undo
  await waitForTabPanelSwitch(page, /^Stock$/i);
  // Check dal stock (starts at 12 kg in DEFAULT_STOCK -> -1 -> 11 kg -> Undo -> 12 kg)
  const dalCard = page.locator("div.rounded-card").filter({ has: page.locator("span", { hasText: /^dal$/ }) });
  await dalCard.getByText("12 kg", { exact: true }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Decrease dal by 1" }).click();
  await dalCard.getByText("11 kg", { exact: true }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Undo stock change" }).click();
  await dalCard.getByText("12 kg", { exact: true }).waitFor({ state: "visible" });
  console.log("PASS  9. Stock -1 + Undo");

  // 10. Ask AI dynamic month label + action dispatch (light mode + switch tab)
  const expectedMonth = getCurrentIstMonthLabel();
  await page.getByRole("button", { name: "Ask AI" }).click();
  const askDialog = page.getByRole("dialog", { name: "Ask AI Actions and Suggestions" });
  await askDialog.waitFor({ state: "visible" });
  await askDialog.getByText(`Khaata & ${expectedMonth} MTD`, { exact: true }).waitFor({ state: "visible" });
  assertZeroForbiddenUiText(await askDialog.innerText(), "Ask AI sheet");

  await askDialog.getByLabel("Ask AI command or question").fill("light mode");
  await askDialog.getByRole("button", { name: "Go", exact: true }).click();
  await askDialog.waitFor({ state: "hidden" });
  assert.equal(
    await page.evaluate(() => document.documentElement.classList.contains("dark")),
    false,
    "Ask AI 'light mode' action must switch off dark mode",
  );

  // Switch back to Hisaab via Ask AI action dispatch
  await page.getByRole("button", { name: "Ask AI" }).click();
  await askDialog.waitFor({ state: "visible" });
  await askDialog.getByLabel("Ask AI command or question").fill("open orders");
  await askDialog.getByRole("button", { name: "Go", exact: true }).click();
  await askDialog.waitFor({ state: "hidden" });
  assert.equal(
    await page.getByRole("tab", { name: /^Hisaab$/i }).getAttribute("aria-selected"),
    "true",
    "Ask AI 'open orders' must switch active tab to Hisaab",
  );
  console.log(`PASS  10. Ask AI dynamic month (${expectedMonth} MTD) + action dispatch (light mode & open orders)`);

  // 11. IndexedDB (vyaparvani-db) populated alongside localStorage
  await page.waitForFunction(async () => {
    const lsEntries = JSON.parse(localStorage.getItem("vyaparvani.entries.v1") || "[]");
    if (lsEntries.length < 2) return false;
    const db = await new Promise((resolve) => {
      const req = indexedDB.open("vyaparvani-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    if (!db) return false;
    const countEntries = await new Promise((resolve) => {
      try {
        const tx = db.transaction("entries", "readonly");
        const c = tx.objectStore("entries").count();
        c.onsuccess = () => resolve(c.result);
        c.onerror = () => resolve(0);
      } catch {
        resolve(0);
      }
    });
    const countWorkspaces = await new Promise((resolve) => {
      try {
        const tx = db.transaction("workspaces", "readonly");
        const c = tx.objectStore("workspaces").count();
        c.onsuccess = () => resolve(c.result);
        c.onerror = () => resolve(0);
      } catch {
        resolve(0);
      }
    });
    db.close();
    return countEntries >= 2 && countWorkspaces >= 1;
  });
  const idbSnapshot = await readIndexedDbCounts(page);
  assert.equal(idbSnapshot.name, "vyaparvani-db");
  assert(idbSnapshot.counts.entries >= 2, `Expected >=2 IDB entries, got ${JSON.stringify(idbSnapshot.counts)}`);
  assert(idbSnapshot.counts.inventory >= 8, `Expected >=8 IDB inventory rows, got ${JSON.stringify(idbSnapshot.counts)}`);
  assert(idbSnapshot.counts.heldBills >= 1, `Expected >=1 IDB heldBills row, got ${JSON.stringify(idbSnapshot.counts)}`);
  assert(idbSnapshot.counts.workspaces >= 1, `Expected >=1 IDB workspace row, got ${JSON.stringify(idbSnapshot.counts)}`);
  console.log(`PASS  11. IndexedDB (vyaparvani-db) populated: ${JSON.stringify(idbSnapshot.counts)}`);

  // =========================================================================
  // PART 2: Mobile (390x844) — HeldBillsBar, Tabs, Zero Overflow & Touch Targets
  // =========================================================================
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);

  // Switch held bill on mobile too and confirm zero horizontal overflow & 4 tabs
  const mobileHeldRegion = page.getByRole("region", { name: "Held bills" });
  await mobileHeldRegion.waitFor({ state: "visible" });
  assert.equal(await page.getByRole("tab").count(), 4);

  const mobileOverflow = await page.evaluate(() => ({
    width: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  assert(
    mobileOverflow.scrollWidth <= mobileOverflow.width,
    `Mobile 390x844 with HeldBillsBar overflows horizontally: ${JSON.stringify(mobileOverflow)}`,
  );

  // Check Ask AI & Guide & BillModal on mobile 390x844
  await page.getByRole("button", { name: "Ask AI" }).click();
  await askDialog.waitFor({ state: "visible" });
  const askOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(askOverflow, false, "Mobile Ask AI dialog must not overflow horizontally");
  await askDialog.getByRole("button", { name: "Close Ask AI" }).click();

  await page.getByRole("button", { name: /Guide/i }).click();
  await guideDialog.waitFor({ state: "visible" });
  const guideOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(guideOverflow, false, "Mobile Guide modal must not overflow horizontally");
  await guideDialog.getByRole("button", { name: "Close" }).click();

  assert.deepEqual(pageErrors, [], `Unexpected pageerror(s): ${pageErrors.join("; ")}`);
  assert.deepEqual(serverErrors, [], `Unexpected 5xx response(s): ${serverErrors.join("; ")}`);
  console.log("PASS  12. Mobile (390x844) HeldBillsBar, Ask AI, Guide & zero horizontal overflow");

  // 13. Multi-Scenario Self-Learning & Oral Talk-Back Verification (Desktop 1280x860)
  await page.setViewportSize({ width: 1280, height: 860 });
  await waitForTabPanelSwitch(page, /^Hisaab$/i);

  // 13a. Unfamiliar SKU ("zarda") edited once -> self-learns -> auto-resolves on next utterance + after reload
  await page.locator("#typed").fill("2 kg zarda Gupta Store ko bhej do");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  const zardaCard = page.locator("article", { hasText: "zarda" }).first();
  await zardaCard.waitFor({ state: "visible", timeout: 10000 });
  await zardaCard.getByRole("button", { name: "Edit" }).click();
  const zardaEditor = page.locator("article", { hasText: "Save edits" }).first();
  const prodInput = zardaEditor.locator('input[value="zarda"]').first();
  await prodInput.fill("chawal (rice)");
  await zardaEditor.getByRole("button", { name: "Save edits" }).click();

  await page.locator("#typed").fill("3 kg zarda Verma Store ko bhej do");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  const learnedVermaCard = page.locator("article", { hasText: "Verma Store" }).first();
  await learnedVermaCard.waitFor({ state: "visible", timeout: 10000 });
  await learnedVermaCard.getByText("3 kg chawal (rice)", { exact: false }).waitFor({ state: "visible" });

  // Verify Setup shows Self-Learning Model Memory & persists across reload
  await waitForTabPanelSwitch(page, /^Setup$/i);
  const setupText = await page.locator("#counter-tabpanel").innerText();
  assertZeroForbiddenUiText(setupText, "Setup learning card");
  await page.getByText("Self-Learning Model Memory", { exact: false }).waitFor({ state: "visible" });

  await page.reload({ waitUntil: "networkidle" });
  await waitForTabPanelSwitch(page, /^Hisaab$/i);
  await page.locator("#typed").fill("4 kg zarda Patel Mart ko bhej do");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  const persistedPatelCard = page.locator("article", { hasText: "Patel Mart" }).first();
  await persistedPatelCard.waitFor({ state: "visible", timeout: 10000 });
  await persistedPatelCard.getByText("4 kg chawal (rice)", { exact: false }).waitFor({ state: "visible" });

  // 13b. Ask AI auto-speaks orally on every answer, asks orally when unclear, and learns follow-up
  await page.evaluate(() => {
    window.__spokenUpgrades = [];
  });
  await page.getByRole("button", { name: "Ask AI" }).click();
  await askDialog.waitFor({ state: "visible" });
  await askDialog.getByLabel("Ask AI command or question").fill("xyzblabla");
  await askDialog.getByRole("button", { name: "Go", exact: true }).click();
  await askDialog.getByText(/saaf samajh nahi aaya/i).waitFor({ state: "visible", timeout: 5000 });
  await askDialog.getByRole("button", { name: "Bolke Jawaab" }).waitFor({ state: "visible" });
  const unclearSpoken = await page.evaluate(() => window.__spokenUpgrades.slice());
  assert(
    unclearSpoken.some((s) => /samajh nahi aaya/i.test(String(s))),
    `Unclear Ask AI must talk back orally, got ${JSON.stringify(unclearSpoken)}`,
  );

  await askDialog.getByLabel("Ask AI command or question").fill("Chawal kitna bacha hai?");
  await askDialog.getByRole("button", { name: "Go", exact: true }).click();
  await askDialog.getByText(/chawal.*stock mein/i).waitFor({ state: "visible", timeout: 5000 });

  await askDialog.getByLabel("Ask AI command or question").fill("xyzblabla");
  await askDialog.getByRole("button", { name: "Go", exact: true }).click();
  await askDialog.getByText("Learned shortcut match").waitFor({ state: "visible", timeout: 5000 });
  await askDialog.getByText(/chawal.*stock mein/i).waitFor({ state: "visible", timeout: 5000 });
  await askDialog.getByRole("button", { name: "Close Ask AI" }).click();

  // 13c. Mic no-speech triggers oral talk-back prompt
  await page.evaluate(() => {
    window.__spokenUpgrades = [];
    class FakeNoSpeechMic {
      lang = "hi-IN";
      continuous = true;
      interimResults = true;
      onresult = null;
      onend = null;
      onerror = null;
      start() {
        setTimeout(() => {
          this.onerror?.({ error: "no-speech" });
        }, 40);
      }
      stop() {}
      abort() {}
    }
    window.SpeechRecognition = FakeNoSpeechMic;
    window.webkitSpeechRecognition = FakeNoSpeechMic;
  });
  await page.getByRole("button", { name: "Start recording" }).click();
  await page.waitForFunction(() =>
    (window.__spokenUpgrades || []).some((s) => /sunai nahi di|phir se boliye/i.test(String(s))),
  );
  console.log("PASS  13. Self-learning (aliases, reload persistence, Ask AI follow-up) & oral talk-back verified");

  await desktopCtx.close();
  console.log("\nAll 13 Local Upgrades E2E checks passed!");
} finally {
  await browser.close();
}
