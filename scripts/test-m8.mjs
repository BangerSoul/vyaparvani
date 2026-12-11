#!/usr/bin/env node
// M8 verification: authenticated shop writes, disabled public views, and PWA shell.
// Usage: node scripts/test-m8.mjs [baseUrl]

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { deriveShopId } from "../src/lib/shop-identity.ts";

const require = createRequire(import.meta.url);
const base = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");

function assertNoStore(res, context) {
  assert.equal(res.headers.get("cache-control")?.includes("no-store"), true, `${context} must not be cached`);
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
  const putRes = await fetch(`${base}/api/store`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "x-shop-token": shopToken },
    body: JSON.stringify({
      shopId,
      shopName: "Disposable Test Shop",
      writeToken: shopToken,
      entries: [],
      stock: [],
    }),
  });
  assert(putRes.ok, `authenticated PUT /api/store failed (${putRes.status})`);
  const putBody = await putRes.json();
  assert(putBody.ok === true && putBody.snapshot?.shopName === "Disposable Test Shop", "owner write response mismatch");
  assert(putBody.snapshot?.writeToken === undefined, "owner write response must omit writeToken");
  assert(putBody.durableSync === false && putBody.localBackup?.stored === true, "local-json PUT metadata must not claim cloud durability");

  const badPut = await fetch(`${base}/api/store`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "x-shop-token": "wrong-token" },
    body: JSON.stringify({ shopId, shopName: "Hijacked", entries: [], stock: [] }),
  });
  assert.equal(badPut.status, 403, `wrong write token should be rejected, got ${badPut.status}`);

  for (const query of [
    `shop=${encodeURIComponent(shopId)}`,
    `shop=${encodeURIComponent(shopId)}&view=previously-signed-token`,
  ]) {
    const read = await fetch(`${base}/api/store?${query}`);
    assert.equal(read.status, 410, `public API read should be disabled (${query})`);
    assertNoStore(read, "public API denial");
    const body = await read.json();
    assert.equal(body.snapshot, undefined, "public API denial must not expose a snapshot");
  }

  const share = await fetch(`${base}/api/store/share`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-shop-token": shopToken },
    body: JSON.stringify({ shopId }),
  });
  assert.equal(share.status, 410, "new share creation must be disabled");
  assertNoStore(share, "share denial");

  for (const query of [
    `shop=${encodeURIComponent(shopId)}`,
    `shop=${encodeURIComponent(shopId)}&view=previously-signed-token`,
  ]) {
    const live = await fetch(`${base}/live?${query}`);
    assert.equal(live.status, 200, `/live should render an unavailable page (${query})`);
    assertNoStore(live, "Live View page");
    const html = await live.text();
    assert(html.includes("Live View unavailable"), "Live View denial message missing");
    assert(!html.includes("Disposable Test Shop"), "Live View must not include shop snapshot data");
  }
  console.log("PASS  Authenticated owner writes work; legacy/signed reads and share creation return no-store denial");
}

async function runBusinessNameUiCheck() {
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.goto(base, { waitUntil: "networkidle" });
    assert.equal(await page.getByRole("button", { name: /Share Live View/i }).count(), 0, "QR sharing control must be absent");

    await page.getByRole("button", { name: "Settings" }).click();
    const businessName = page.getByRole("textbox", { name: "Business name" });
    await businessName.fill("Demo Kirana");
    await page.waitForFunction(() => localStorage.getItem("vyaparvani.shopName.v1") === "Demo Kirana");
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Settings" }).click();
    assert.equal(await page.getByRole("textbox", { name: "Business name" }).inputValue(), "Demo Kirana");
    console.log("PASS  Business Name persists on reload and public sharing controls are absent on mobile");
  } finally {
    await browser.close();
  }
}

await runApiAndPwaChecks();
await runBusinessNameUiCheck();
console.log("\nAll M8 store privacy, owner sync, Business Name & PWA checks passed!");
