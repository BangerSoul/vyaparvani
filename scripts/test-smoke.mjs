#!/usr/bin/env node
// Disposable local-shop smoke across counter, Khata, stock, and mobile.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const pageErrors = [];
const consoleErrors = [];
const badResponses = [];
page.on("pageerror", (error) => pageErrors.push(error.message));
page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
page.on("response", (response) => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`); });

try {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Business name").fill("Disposable Smoke Shop");
  await page.getByRole("button", { name: "Settings" }).click();

  await page.locator("#typed").fill("2 kg dal Gupta store ko udhaar pe bhej do");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  const card = page.locator("article", { hasText: "Gupta Store" }).first();
  await card.getByRole("button", { name: "Confirm & save" }).click();
  const whatsApp = await card.getByRole("link", { name: "WhatsApp pe bhejein" }).getAttribute("href");
  assert(whatsApp?.startsWith("https://wa.me/?text="), "quick WhatsApp link should be generated");
  await page.getByRole("tab", { name: /Customers \(Khata\)/i }).click();
  await page.getByRole("heading", { name: "Gupta Store" }).waitFor();
  await page.getByRole("tab", { name: /Stock & Galla/i }).click();
  await page.getByLabel("Rate chawal").waitFor();
  await page.getByRole("tab", { name: /Aaj ka Hisaab/i }).click();
  await page.getByRole("status", { name: "Store synchronization status" }).getByText(/Saved on this device/).waitFor();

  assert.equal(await page.getByRole("button", { name: /Share Live View/i }).count(), 0, "public sharing controls must be absent");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: "networkidle" });
  const mobile = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
  assert(mobile.scrollWidth <= mobile.width, `mobile layout overflows horizontally: ${JSON.stringify(mobile)}`);
  const smallTargets = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll("button, a, input:not([type='checkbox']), select, summary, [role='tab']")) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.height < 44 || parseFloat(style.fontSize) < 14) {
        out.push({
          text: (el.getAttribute("aria-label") || el.textContent || el.id || el.tagName).trim().slice(0, 40),
          h: Math.round(rect.height),
          fs: Math.round(parseFloat(style.fontSize)),
        });
      }
    }
    return out;
  });
  assert.deepEqual(smallTargets, [], `mobile touch/text targets below 44px/14px: ${JSON.stringify(smallTargets)}`);
  await page.getByRole("tab", { name: /Stock & Galla/i }).focus();
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-counter-tab")), "khata");

  assert.deepEqual(pageErrors, [], `uncaught browser exceptions: ${pageErrors.join("; ")}`);
  assert.deepEqual(consoleErrors, [], `browser console errors: ${consoleErrors.join("; ")}`);
  assert.deepEqual(badResponses, [], `HTTP 4xx/5xx responses: ${badResponses.join("; ")}`);
  console.log("PASS disposable-shop smoke: counter, Khata, stock, local sync status, WhatsApp, disabled sharing, mobile, keyboard, console, HTTP");
} finally {
  await browser.close();
}
