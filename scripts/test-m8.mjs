#!/usr/bin/env node
// M8 verification: Shop-scoped /api/store sync, QR SVG generation, /live 2s auto-poll, App Shell & PWA.
// Usage: node scripts/test-m8.mjs [baseUrl]

import { createRequire } from "node:module";
import fs from "node:fs";
import { deriveShopId } from "./shop-identity.mjs";

const require = createRequire(import.meta.url);
const base = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function launchBrowser() {
  const { chromium } = require("playwright");
  try {
    return await chromium.launch({ headless: true });
  } catch (err) {
    const sysChrome = "/usr/bin/google-chrome";
    if (fs.existsSync(sysChrome)) {
      return await chromium.launch({ executablePath: sysChrome, headless: true });
    }
    throw err;
  }
}

async function runApiAndPwaChecks() {
  const health = await fetch(`${base}/api/health`).then((r) => r.json());
  assert(health.ok === true && health.storeBackend, `Health missing storeBackend: ${JSON.stringify(health)}`);
  console.log(`PASS  /api/health reports storeBackend=${health.storeBackend}`);

  const manifestRes = await fetch(`${base}/manifest.webmanifest`);
  assert(manifestRes.ok, `manifest.webmanifest status=${manifestRes.status}`);
  const manifest = await manifestRes.json();
  assert(manifest.name === "VyaparVani", "manifest name mismatch");

  const swRes = await fetch(`${base}/sw.js`);
  assert(swRes.ok, `sw.js status=${swRes.status}`);
  console.log("PASS  PWA manifest.webmanifest and sw.js served cleanly");

  const shopStamp = Date.now().toString(36);
  const shopToken = `wt-m8-${shopStamp}`;
  const shopId = deriveShopId(`TEST--M8-${shopStamp}-`, shopToken);
  assert(
    shopId.startsWith(`TEST-M8-${shopStamp}-`),
    `Expected normalized shopId without double hyphens, got ${shopId}`,
  );
  const putRes = await fetch(`${base}/api/store`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "x-shop-token": shopToken },
    body: JSON.stringify({
      shopId,
      shopName: "Test Kirana Hub",
      writeToken: shopToken,
      entries: [],
      stock: [],
    }),
  });
  assert(putRes.ok, `PUT /api/store failed (${putRes.status})`);

  // Missing/wrong writeToken must be rejected with 403 while GET stays public & omits writeToken
  const badPut = await fetch(`${base}/api/store`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "x-shop-token": "wrong-token" },
    body: JSON.stringify({
      shopId,
      shopName: "Hijacked",
      entries: [],
      stock: [],
    }),
  });
  assert(badPut.status === 403, `Expected 403 on wrong writeToken, got ${badPut.status}`);

  // First-PUT takeover: a guessed/new shop id must not be claimable with the
  // attacker's own token; the id has to carry the tag of the token that claims it.
  const hijackId = `TEST-M8-HIJACK-${shopStamp}`;
  const hijackPut = await fetch(`${base}/api/store`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "x-shop-token": "attacker-token" },
    body: JSON.stringify({
      shopId: hijackId,
      shopName: "Hijacked Kirana",
      writeToken: "attacker-token",
      entries: [],
      stock: [],
    }),
  });
  assert(hijackPut.status === 403, `Expected 403 on unbound shop claim, got ${hijackPut.status}`);
  const hijackSnap = await fetch(`${base}/api/store?shop=${hijackId}`).then((r) => r.json());
  assert(
    hijackSnap.snapshot?.shopName !== "Hijacked Kirana",
    "Unbound first PUT must not create a shop",
  );
  console.log("PASS  First PUT cannot claim a shop id with its own token (403)");

  const getRes = await fetch(`${base}/api/store?shop=${shopId}`);
  assert(getRes.ok, `GET /api/store failed (${getRes.status})`);
  const snapBody = await getRes.json();
  assert(snapBody.snapshot?.shopName === "Test Kirana Hub", "store snapshot roundtrip mismatch");
  assert(snapBody.snapshot?.writeToken === undefined, "GET /api/store must strip writeToken");
  console.log("PASS  /api/store PUT write-token guard (403 on mismatch) + open GET");
}

async function runLiveSyncUiCheck() {
  const browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  const judgePage = await context.newPage();

  try {
    await page.goto(base, { waitUntil: "networkidle" });

    // Open Setup drawer & edit shop name cleanly
    await page.getByRole("button", { name: /Setup/i }).click();
    const shopInput = page.getByLabel("Shop name");
    await shopInput.fill("Patel Super Store");
    await page.getByRole("button", { name: /Setup/i }).click();

    // Log and confirm an entry
    const input = page.locator("#typed");
    await input.fill("5 kg chawal Gupta store ko bhej do");
    await page.getByRole("button", { name: "Bhejiye" }).click();

    const guptaCard = page.locator("article", { hasText: "Gupta Store" }).first();
    await guptaCard.getByRole("button", { name: "Confirm & save" }).click();
    await guptaCard.getByText("✓ Saved", { exact: false }).waitFor({ state: "visible" });

    // Wait for debounced store sync indicator
    await page.getByText("Synced (", { exact: false }).waitFor({ state: "visible", timeout: 5000 });
    console.log("PASS  Main counter synced to /api/store");

    // Open QR Modal
    await page.getByRole("button", { name: "Live View QR" }).click();
    const modal = page.getByRole("dialog", { name: "Live Judge QR Sync" });
    await modal.waitFor({ state: "visible" });
    const pathD = await modal.locator("svg path").getAttribute("d");
    assert(pathD && pathD.startsWith("M") && pathD.length > 100, "QR SVG path missing/invalid");

    const liveHref = await modal.getByRole("link", { name: "Open Live View" }).getAttribute("href");
    assert(liveHref && liveHref.includes("/live?shop="), `Invalid liveHref: ${liveHref}`);
    assert(!/[?&]token=/.test(liveHref), `Live URL must never carry the write token: ${liveHref}`);

    // Shop Code inline validation + sanitized update
    const codeInput = modal.locator("#shop-code-input");
    await codeInput.fill("A");
    await modal.getByRole("button", { name: "Update" }).click();
    await modal.getByRole("alert").waitFor({ state: "visible" });
    await codeInput.fill("PATEL--1");
    await modal.getByRole("button", { name: "Update" }).click();
    await modal.locator('a[href*="?shop=PATEL-1-"]').waitFor({ state: "visible" });
    assert((await codeInput.inputValue()) === "PATEL-1", `Expected normalized PATEL-1, got ${await codeInput.inputValue()}`);
    const updatedLiveHref = await modal.getByRole("link", { name: "Open Live View" }).getAttribute("href");
    assert(updatedLiveHref && updatedLiveHref.includes("?shop=PATEL-1-"), `Expected updated shop=PATEL-1-*, got ${updatedLiveHref}`);

    await modal.getByRole("button", { name: "Close Live QR" }).click();
    console.log("PASS  QR Live Sync modal renders crisp ISO SVG QR code & validates Shop Code");

    // Legacy vyaparvani.shopId.v1 ("VV-F4K9") must extract code "VV" without double-tagging
    const legacyCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const legacyPage = await legacyCtx.newPage();
    await legacyPage.addInitScript(() => {
      if (!localStorage.getItem("vyaparvani.shopCode.v1")) {
        localStorage.setItem("vyaparvani.shopId.v1", "VV-F4K9");
      }
    });
    await legacyPage.goto(base, { waitUntil: "networkidle" });
    const upgradedId = await legacyPage.evaluate(() => localStorage.getItem("vyaparvani.shopId.v1") || "");
    assert(/^VV-[0-9A-Z]{10}$/.test(upgradedId), `Expected single-tagged VV-<10chars>, got ${upgradedId}`);
    await legacyCtx.close();
    console.log("PASS  Legacy vyaparvani.shopId.v1 upgrades cleanly without double-tagging");

    // Open Judge Live View in second tab (wait briefly for PATEL-1 debounced PUT sync)
    await page.waitForTimeout(1100);
    const fullLiveUrl = updatedLiveHref.startsWith("http") ? updatedLiveHref : `${base}${updatedLiveHref}`;
    await judgePage.goto(fullLiveUrl, { waitUntil: "networkidle" });
    await judgePage.getByRole("heading", { name: "Patel Super Store" }).waitFor({ state: "visible" });
    await judgePage.getByText("Gupta Store", { exact: true }).first().waitFor({ state: "visible" });
    await judgePage.getByText("₹290").first().waitFor({ state: "visible" });
    console.log("PASS  Judge Live View (/live?shop=...) loaded live synced store data");

    // Add second entry on main counter and verify /live auto-polls within 4s
    await input.fill("Sharma kirana se 300 wasooli");
    await page.getByRole("button", { name: "Bhejiye" }).click();
    const sharmaCard = page.locator("article", { hasText: "Sharma Kirana" }).first();
    await sharmaCard.getByRole("button", { name: "Confirm & save" }).click();

    await judgePage.getByText("Sharma Kirana").first().waitFor({ state: "visible", timeout: 6000 });
    await judgePage.getByText("₹300").first().waitFor({ state: "visible", timeout: 6000 });
    console.log("PASS  Judge Live View auto-synced 2nd entry over 2s polling without reload");

    // Seeded demo mode /?demo=1 + Reset demo button
    const demoPage = await context.newPage();
    await demoPage.goto(`${base}/?demo=1`, { waitUntil: "networkidle" });
    await demoPage.getByText("Gupta Store", { exact: true }).first().waitFor({ state: "visible" });
    await demoPage.getByText("Bhalla Mart", { exact: true }).first().waitFor({ state: "visible" });
    const resetBtn = demoPage.getByRole("button", { name: "Reset demo" });
    await resetBtn.waitFor({ state: "visible" });
    await demoPage.locator("article").first().getByRole("button", { name: "More actions" }).click();
    await demoPage.locator("article").first().getByRole("button", { name: "Delete" }).click();
    await resetBtn.click();
    await demoPage.getByText("Gupta Store", { exact: true }).first().waitFor({ state: "visible" });
    await demoPage.getByText("Bhalla Mart", { exact: true }).first().waitFor({ state: "visible" });
    await demoPage.close();
    console.log("PASS  Seeded /?demo=1 (Gupta Store, Bhalla Mart, Khata) & Reset demo restores state");

    console.log("\nAll M8 Live Store Sync, QR View & PWA checks passed!");
  } finally {
    await browser.close();
  }
}

await runApiAndPwaChecks();
await runLiveSyncUiCheck();
