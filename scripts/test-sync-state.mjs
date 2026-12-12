#!/usr/bin/env node
// Exercise truthful sync status, failed remote writes, and user retry in-browser.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const page = await context.newPage();
let putCount = 0;
try {
  await page.route("**/api/store", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    putCount += 1;
    if (putCount === 1) {
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ ok: false, backend: "upstash", durableSync: false, localBackup: { stored: true, mode: "file" } }),
      });
    }
    if (putCount === 3) {
      await new Promise((resolve) => setTimeout(resolve, 10_500));
      try {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, backend: "upstash", durableSync: true }) });
      } catch {
        // The app's timeout aborts this deliberately delayed request.
      }
      return;
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, backend: "upstash", durableSync: true, localBackup: { stored: true, mode: "file" } }),
    });
  });

  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Business name").fill("Sync Retry Test Shop");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.locator("#typed").fill("5 kg chawal Gupta store ko bhej do");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await page.getByRole("status", { name: "Store synchronization status" }).getByText("Saved on this device; cloud sync pending.").waitFor({ timeout: 8000 });
  assert.equal(putCount, 1, "first write should have failed and been backed up");
  await page.getByRole("button", { name: "Retry sync" }).click();
  await page.getByRole("status", { name: "Store synchronization status" }).getByText("Saved to cloud").waitFor({ timeout: 8000 });
  assert.equal(putCount, 2, "retry should submit the pending snapshot");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Business name").fill("Sync Timeout Test Shop");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("status", { name: "Store synchronization status" }).getByText("Cloud sync failed; saved on this device.").waitFor({ timeout: 12_000 });
  await page.getByRole("button", { name: "Retry sync" }).click();
  await page.getByRole("status", { name: "Store synchronization status" }).getByText("Saved to cloud").waitFor({ timeout: 8000 });
  assert.equal(putCount, 4, "retry should follow the timed-out request");
  console.log("PASS Upstash write failure/fallback/retry and timeout/retry remain explicit");
} finally {
  await browser.close();
}
