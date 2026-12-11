#!/usr/bin/env node
// Deterministic browser harness for provider selection, mocked responses, and recovery.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";

const base = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");
const browser = await chromium.launch({ headless: true });
const mockEntry = (party) => ({
  intent: "entry", queryKind: null, language: "hinglish", billToKhata: false,
  type: "order", ledgerAction: null,
  items: [{ product: "chawal", quantity: 1, unit: "kg" }],
  party, dueDate: "", amount: null, confidence: 0.99, missing: [], clarification: "",
});

try {
  for (const provider of ["groq", "gemini", "openai"]) {
    const prefix = provider === "groq" ? "gsk_" : provider === "gemini" ? "AIza" : "sk-";
    const fakeSessionKey = `${prefix}${randomBytes(20).toString("hex")}`;
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await context.addInitScript((key) => sessionStorage.setItem("vyaparvani.key", key), fakeSessionKey);
    const page = await context.newPage();
    let attempts = 0;
    await page.route("**/api/parse", async (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ hasServerKey: false, serverProvider: null }) });
      }
      attempts += 1;
      assert(route.request().headers()["x-api-key"] === fakeSessionKey, `${provider} session key should be sent only to the app API`);
      if (provider === "openai" && attempts === 1) {
        return route.fulfill({ status: 504, contentType: "application/json", body: JSON.stringify({ error: "Mock provider timeout" }) });
      }
      if (provider === "openai" && attempts === 2) {
        return route.fulfill({
          status: 200, contentType: "application/json",
          body: JSON.stringify({ entries: [mockEntry("Mock openai")], mode: "demo", provider: "demo", degraded: true, degradedFrom: "openai", durationMs: 12 }),
        });
      }
      return route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ entries: [mockEntry(`Mock ${provider}`)], mode: "model", provider, durationMs: 12 }),
      });
    });

    await page.goto(base, { waitUntil: "networkidle" });
    await page.locator("#typed").fill("1 kg chawal Mock Store ko bhej do");
    await page.getByRole("button", { name: "Bhejiye" }).click();
    if (provider === "openai") {
      await page.getByRole("alert").getByText("Mock provider timeout").waitFor({ timeout: 5000 });
      await page.locator("#typed").fill("1 kg chawal Mock Store ko bhej do");
      await page.getByRole("button", { name: "Bhejiye" }).click();
      await page.getByRole("button", { name: "Settings" }).click();
      await page.getByText("Advanced AI setup and diagnostics").click();
      const latency = page.locator('[aria-label^="Last parse latency"]');
      await latency.waitFor({ timeout: 5000 });
      await page.waitForFunction(() => document.querySelector('[aria-label^="Last parse latency"]')?.textContent?.includes("fallback"));
      await page.locator("#typed").fill("1 kg chawal Mock Store ko bhej do");
      await page.getByRole("button", { name: "Bhejiye" }).click();
      await page.waitForFunction(() => !document.querySelector('[aria-label^="Last parse latency"]')?.textContent?.includes("fallback"));
    }
    await page.locator("article", { hasText: `Mock ${provider}` }).first().waitFor({ timeout: 8000 });
    assert.equal(attempts, provider === "openai" ? 3 : 1);
    console.log(`PASS mocked ${provider} UI response${provider === "openai" ? " timeout, degraded fallback, and recovery" : ""}`);
    await context.close();
  }
} finally {
  await browser.close();
}
