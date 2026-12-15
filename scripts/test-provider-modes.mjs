#!/usr/bin/env node
// Deterministic browser harness for server-managed Groq parsing, fallback, recovery, and zero-BYOK UI.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");
const browser = await chromium.launch({ headless: true });
const mockEntry = (party) => ({
  intent: "entry",
  queryKind: null,
  language: "hinglish",
  billToKhata: false,
  type: "order",
  ledgerAction: null,
  items: [{ product: "chawal", quantity: 1, unit: "kg" }],
  party,
  dueDate: "",
  amount: null,
  confidence: 0.99,
  missing: [],
  clarification: "",
});

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  let attempts = 0;

  await page.route("**/api/parse", async (route) => {
    const req = route.request();
    if (req.method() === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ cloudAiEnabled: true, whisperFallbackEnabled: true }),
      });
    }

    const headers = req.headers();
    assert.equal(headers["x-api-key"], undefined, "browser must never send x-api-key");
    assert.equal(headers["x-openai-key"], undefined, "browser must never send x-openai-key");

    attempts += 1;
    if (attempts === 1) {
      return route.fulfill({
        status: 504,
        contentType: "application/json",
        body: JSON.stringify({ error: "Mock server timeout" }),
      });
    }
    if (attempts === 2) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          entries: [mockEntry("Mock Degraded Store")],
          mode: "local",
          provider: "local-nlu",
          degraded: true,
          degradedFrom: "groq",
          durationMs: 12,
        }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        entries: [mockEntry("Mock Cloud Store")],
        mode: "model",
        provider: "groq",
        durationMs: 12,
      }),
    });
  });

  await page.goto(base, { waitUntil: "networkidle" });

  // Confirm no BYOK controls or provider branding are visible in Setup or voice options.
  await page.getByRole("tab", { name: /^Setup$/i }).click();
  await page.getByText("Voice & counter diagnostics").click();
  assert.equal(await page.locator("#api-key").count(), 0, "BYOK #api-key input must be removed");
  await page.getByText("Whisper fallback status").waitFor({ timeout: 5000 });
  await page.getByText("Offline fallback status").waitFor({ timeout: 5000 });
  await page.getByRole("tab", { name: /^Hisaab$/i }).click();
  await page.getByRole("button", { name: "More voice options" }).click();
  await page.getByRole("button", { name: "Whisper fallback" }).waitFor({ timeout: 5000 });

  const bodyText = await page.locator("body").innerText();
  for (const forbidden of ["Groq", "Wispr", "OpenAI", "Gemini", "API key", "Demo", "gsk_", "AIza", "sk-"]) {
    assert.equal(
      bodyText.includes(forbidden),
      false,
      `Public local UI must not show provider or key string "${forbidden}"`,
    );
  }
  assert.equal(
    await page.evaluate(() => sessionStorage.getItem("vyaparvani.key")),
    null,
    "No API key may exist in sessionStorage",
  );

  // Attempt 1: timeout alerts cleanly without crashing
  await page.locator("#typed").fill("1 kg chawal Mock Store ko bhej do");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await page.getByRole("alert").getByText("Mock server timeout").waitFor({ timeout: 5000 });

  // Attempt 2: degraded fallback updates diagnostics cleanly
  await page.locator("#typed").fill("1 kg chawal Mock Store ko bhej do");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await page.locator("article", { hasText: "Mock Degraded Store" }).first().waitFor({ timeout: 8000 });
  await page.getByRole("tab", { name: /^Setup$/i }).click();
  await page.getByText("Voice & counter diagnostics").click();
  const latency = page.locator('[aria-label^="Last parse latency"]');
  await latency.waitFor({ timeout: 5000 });
  await page.waitForFunction(() =>
    document.querySelector('[aria-label^="Last parse latency"]')?.textContent?.includes("fallback"),
  );

  // Attempt 3: server cloud parse recovers cleanly and clears degraded flag
  await page.getByRole("tab", { name: /^Hisaab$/i }).click();
  await page.locator("#typed").fill("1 kg chawal Mock Store ko bhej do");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await page.locator("article", { hasText: "Mock Cloud Store" }).first().waitFor({ timeout: 8000 });
  await page.getByRole("tab", { name: /^Setup$/i }).click();
  await page.getByText("Voice & counter diagnostics").click();
  await page.waitForFunction(
    () => !document.querySelector('[aria-label^="Last parse latency"]')?.textContent?.includes("fallback"),
  );

  assert.equal(attempts, 3);
  console.log("PASS server-side cloud parsing, zero-BYOK UI, degraded fallback, and recovery");
  await context.close();
} finally {
  await browser.close();
}
