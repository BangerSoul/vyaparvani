#!/usr/bin/env node
// M8 verification: Shop-scoped /api/store sync, QR SVG generation, /live 2s auto-poll, App Shell & PWA.
// Usage: node scripts/test-m8.mjs [baseUrl]

import { createRequire } from "node:module";
import { deriveShopId } from "../src/lib/shop-identity.ts";

const require = createRequire(import.meta.url);
const base = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function launchBrowser() {
  const { chromium } = require("playwright");
  return await chromium.launch({ headless: true });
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
  const putBody = await putRes.json();
  assert(putBody.durableSync === false && putBody.localBackup?.stored === true, "local-json PUT metadata must not claim durable cloud sync");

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
  assert(snapBody.backend === "local-json" && snapBody.source === "local-json" && snapBody.durableSync === false, "GET backend metadata should report local-only source");
  assert(snapBody.snapshot?.shopName === "Test Kirana Hub", "store snapshot roundtrip mismatch");
  assert(snapBody.snapshot?.writeToken === undefined, "GET /api/store must strip writeToken");

  const shareUrl = `${base}/api/store/share`;
  const unauthorizedShare = await fetch(shareUrl, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shopId }),
  });
  assert(unauthorizedShare.status === 401, `Expected share auth 401, got ${unauthorizedShare.status}`);
  const shareResponse = await fetch(shareUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-shop-token": shopToken },
    body: JSON.stringify({ shopId, expiresInSeconds: 1 }),
  });
  assert(shareResponse.ok, `Expected authorized share link, got ${shareResponse.status}`);
  const shareBody = await shareResponse.json();
  const share = new URL(shareBody.url);
  assert(share.pathname === "/live" && share.searchParams.get("shop") === shopId, "share URL should target the shop Live View");
  assert(Boolean(share.searchParams.get("view")), "share URL must contain a signed read capability");
  assert(!share.href.includes(shopToken), "share URL must not contain the write token");
  const validRead = await fetch(`${base}/api/store?shop=${encodeURIComponent(shopId)}&view=${encodeURIComponent(share.searchParams.get("view"))}`);
  assert(validRead.ok, `signed read should work (${validRead.status})`);
  assert(
    validRead.headers.get("cache-control")?.includes("no-cache"),
    "Short-TTL <=30s read must keep private, no-cache so immediate expiry checks never stall",
  );
  const longShareRes = await fetch(shareUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-shop-token": shopToken },
    body: JSON.stringify({ shopId }),
  });
  assert(longShareRes.ok, "7-day signed share should succeed");
  const longShareUrl = new URL((await longShareRes.json()).url);
  const longRead = await fetch(
    `${base}/api/store?shop=${encodeURIComponent(shopId)}&view=${encodeURIComponent(longShareUrl.searchParams.get("view"))}`,
  );
  assert(longRead.ok && longRead.headers.get("cache-control")?.includes("s-maxage=3"), "7-day audience reads must enable Edge CDN s-maxage=3 coalescing");
  const freshRead = await fetch(`${base}/api/store?shop=${encodeURIComponent(shopId)}&fresh=1`);
  assert(freshRead.ok && freshRead.headers.get("cache-control")?.includes("no-cache"), "?fresh=1 must bypass CDN cache");
  const validEtag = validRead.headers.get("etag");
  assert(Boolean(validEtag), "GET /api/store must return an ETag header");
  const notModified = await fetch(`${base}/api/store?shop=${encodeURIComponent(shopId)}&view=${encodeURIComponent(share.searchParams.get("view"))}`, {
    headers: { "If-None-Match": validEtag },
  });
  assert(notModified.status === 304, `Matching If-None-Match should return 304, got ${notModified.status}`);
  const readOnlyWrite = await fetch(`${base}/api/store`, {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ shopId, shopName: "Changed by viewer", entries: [], stock: [] }),
  });
  assert(readOnlyWrite.status === 403, `viewer write should be rejected (${readOnlyWrite.status})`);
  const invalidRead = await fetch(`${base}/api/store?shop=${encodeURIComponent(shopId)}&view=invalid`);
  assert(invalidRead.status === 401, `invalid capability should be rejected (${invalidRead.status})`);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const expiredRead = await fetch(`${base}/api/store?shop=${encodeURIComponent(shopId)}&view=${encodeURIComponent(share.searchParams.get("view"))}`, {
    headers: { "If-None-Match": validEtag },
  });
  assert(expiredRead.status === 410, `expired capability should return 410 even with ETag (${expiredRead.status})`);
  const legacyRead = await fetch(`${base}/api/store?shop=${encodeURIComponent(shopId)}`);
  assert(legacyRead.ok, "legacy public shop-only read remains compatible");
  console.log("PASS  Store auth, expiring read-only share, expiry, and legacy link compatibility");
}

async function runLiveSyncUiCheck() {
  const browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  const judgePage = await context.newPage();

  try {
    // Verify Share Live View reflects /api/health storeBackend BEFORE any PUT /api/store runs
    const healthCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const healthPage = await healthCtx.newPage();
    await healthPage.route("**/api/health", async (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, status: "healthy", mode: "demo", provider: "demo", storeBackend: "upstash" }),
      }),
    );
    await healthPage.goto(base, { waitUntil: "networkidle" });
    await healthPage.getByRole("button", { name: "Share Live View" }).click();
    await healthPage
      .getByRole("dialog", { name: "Live Counter QR Sync" })
      .getByText("Read-only view (upstash).", { exact: false })
      .waitFor({ state: "visible", timeout: 5000 });
    await healthCtx.close();
    console.log("PASS  Share Live View initializes storeBackend from /api/health before first write");

    await page.goto(base, { waitUntil: "networkidle" });

    // Open Setup drawer & edit shop name cleanly
    await page.getByRole("button", { name: "Settings" }).click();
    const shopInput = page.getByLabel("Shop name");
    await shopInput.fill("Patel Super Store");
    await page.getByRole("button", { name: "Settings" }).click();

    // Log and confirm an entry
    const input = page.locator("#typed");
    await input.fill("5 kg chawal Gupta store ko bhej do");
    await page.getByRole("button", { name: "Bhejiye" }).click();

    const guptaCard = page.locator("article", { hasText: "Gupta Store" }).first();
    await guptaCard.getByRole("button", { name: "Confirm & save" }).click();
    await guptaCard.getByText("✓ Saved", { exact: false }).waitFor({ state: "visible" });

    // Wait for debounced store sync indicator
    await page.getByRole("status", { name: "Store synchronization status" }).getByText("Saved on this device; cloud sync not set up.").waitFor({ state: "visible", timeout: 5000 });
    console.log("PASS  Main counter reports local persistence without claiming cloud durability");

    // Open QR Modal
    await page.getByRole("button", { name: "Share Live View" }).click();
    const modal = page.getByRole("dialog", { name: "Live Counter QR Sync" });
    await modal.waitFor({ state: "visible" });
    await modal.getByText(/party names, entry status, original command text/).waitFor();
    await modal.getByRole("button", { name: /Generate 7-day read-only link and QR/ }).click();
    const pathD = await modal.locator("svg path").getAttribute("d");
    assert(pathD && pathD.startsWith("M") && pathD.length > 100, "QR SVG path missing/invalid");
    const liveLink = modal.getByRole("link", { name: "Open Shared View" });
    await liveLink.waitFor({ state: "visible" });
    const liveHref = await liveLink.getAttribute("href");
    assert(liveHref && liveHref.includes("/live?shop="), `Invalid liveHref: ${liveHref}`);
    assert(!/[?&]token=/.test(liveHref), `Live URL must never carry the write token: ${liveHref}`);

    // Shop Code inline validation + sanitized update
    const codeInput = modal.locator("#shop-code-input");
    await codeInput.fill("A");
    await modal.getByRole("button", { name: "Update" }).click();
    await modal.getByRole("alert").waitFor({ state: "visible" });
    await codeInput.fill("PATEL--1");
    await modal.getByRole("button", { name: "Update" }).click();
    assert((await codeInput.inputValue()) === "PATEL-1", `Expected normalized PATEL-1, got ${await codeInput.inputValue()}`);
    // Shop identity changes and is first persisted under its new id by the debounced store PUT.
    await page.waitForTimeout(800);
    await modal.getByRole("button", { name: /Generate 7-day read-only link and QR/ }).click();
    await modal.locator('a[href*="shop=PATEL-1-"]').waitFor({ state: "visible" });
    const updatedLiveHref = await modal.getByRole("link", { name: "Open Shared View" }).getAttribute("href");
    assert(updatedLiveHref && updatedLiveHref.includes("?shop=PATEL-1-"), `Expected updated shop=PATEL-1-*, got ${updatedLiveHref}`);

    await modal.getByRole("button", { name: "Close Live QR" }).click();
    console.log("PASS  QR Live Sync modal renders crisp ISO SVG QR code & validates Shop Code");

    // A legacy vyaparvani.shopId.v1 ("PATEL-1A2B") must keep its code part on upgrade.
    const legacyCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const legacyPage = await legacyCtx.newPage();
    await legacyPage.addInitScript(() => localStorage.setItem("vyaparvani.shopId.v1", "PATEL-1A2B"));
    await legacyPage.goto(base, { waitUntil: "networkidle" });
    const upgradedCode = await legacyPage.evaluate(() => localStorage.getItem("vyaparvani.shopCode.v1") || "");
    assert(upgradedCode === "PATEL", `Expected legacy code PATEL, got ${upgradedCode}`);
    await legacyCtx.close();
    console.log("PASS  Legacy vyaparvani.shopId.v1 keeps its shop code");

    // Open Live View in second tab (wait briefly for PATEL-1 debounced PUT sync)
    await page.waitForTimeout(1100);
    const fullLiveUrl = updatedLiveHref.startsWith("http") ? updatedLiveHref : `${base}${updatedLiveHref}`;
    await judgePage.goto(fullLiveUrl, { waitUntil: "networkidle" });
    await judgePage.getByRole("heading", { name: "Patel Super Store" }).waitFor({ state: "visible" });
    await judgePage.getByText("Gupta Store", { exact: true }).first().waitFor({ state: "visible" });
    await judgePage.getByText("₹290").first().waitFor({ state: "visible" });
    console.log("PASS  Live View (/live?shop=...) loaded live synced store data");

    // Add second entry on main counter and verify /live auto-polls within 4s
    await input.fill("Sharma kirana se 300 wasooli");
    await page.getByRole("button", { name: "Bhejiye" }).click();
    const sharmaCard = page.locator("article", { hasText: "Sharma Kirana" }).first();
    await sharmaCard.getByRole("button", { name: "Confirm & save" }).click();

    await judgePage.getByText("Sharma Kirana").first().waitFor({ state: "visible", timeout: 6000 });
    await judgePage.getByText("₹300").first().waitFor({ state: "visible", timeout: 6000 });
    console.log("PASS  Live View auto-synced 2nd entry over 2s polling without reload");

    console.log("\nAll M8 Live Store Sync, QR View & PWA checks passed!");
  } finally {
    await browser.close();
  }
}

await runApiAndPwaChecks();
await runLiveSyncUiCheck();
