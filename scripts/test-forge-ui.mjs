import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.argv[2] || "http://127.0.0.1:4173";
const ART = process.env.FORGE_SHOT_DIR || "/tmp";

const browser = await chromium.launch({ headless: true });
try {
  // 1. Mobile Project Page verification (390x844)
  const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const mPage = await mobileCtx.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  mPage.on("pageerror", (e) => pageErrors.push(e.message));
  mPage.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  await mPage.goto(base, { waitUntil: "networkidle" });
  await mPage.locator("#typed").waitFor({ state: "visible" });

  // Zero horizontal overflow check on mobile
  const overflow = await mPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  assert.equal(overflow, false, "Mobile Forge Custom UI must have zero horizontal overflow");

  // Minimum 44px touch targets on primary interactive controls
  const okBox = await mPage.getByRole("button", { name: "OK", exact: true }).boundingBox();
  assert(okBox && okBox.height >= 44 && okBox.width >= 44, `Expected >=44px OK button, got ${JSON.stringify(okBox)}`);
  const tabBox = await mPage.getByRole("tab", { name: "Hisaab" }).boundingBox();
  assert(tabBox && tabBox.height >= 44, `Expected >=44px tab, got ${JSON.stringify(tabBox)}`);

  // Language switcher persistence (Kannada)
  await mPage.getByRole("button", { name: /Hinglish/i }).click();
  await mPage.getByRole("button", { name: /ಕನ್ನಡ/i }).click();
  await mPage.reload({ waitUntil: "networkidle" });
  await mPage.getByRole("button", { name: /ಕನ್ನಡ/i }).waitFor({ state: "visible" });

  // Submit Hinglish order, confirm, check Jira sync badge & bill modal print isolation
  await mPage.locator("#typed").fill("5 kg chawal Gupta Store ko udhaar pe bhej do");
  await mPage.getByRole("button", { name: "OK", exact: true }).click();
  await mPage.locator("article", { hasText: "Gupta Store" }).first().getByRole("button", { name: "Confirm & save" }).click();
  await mPage.getByRole("button", { name: /Synced to Jira: OPS-101/i }).waitFor({ state: "visible" });
  await mPage.screenshot({ path: `${ART}/forge-custom-ui-mobile-home.png` });

  // Verify Printable Kaccha Bill opens cleanly
  await mPage.getByRole("button", { name: "Bill / Print" }).click();
  await mPage.getByText(/Estimate \/ Kaccha Bill/i).waitFor({ state: "visible" });
  await mPage.getByRole("button", { name: "Close" }).click();

  // Check Ask AI drawer stock query
  await mPage.getByRole("button", { name: "Ask AI" }).click();
  const dialog = mPage.getByRole("dialog", { name: "Ask AI Actions and Suggestions" });
  await dialog.waitFor({ state: "visible" });
  await dialog.locator("input").fill("Chawal kitna baki hai?");
  await dialog.getByRole("button", { name: "Go", exact: true }).click();
  await mPage.getByText(/20 kg bacha hai/i).waitFor({ state: "visible" });
  await dialog.getByRole("button", { name: "Close Ask AI" }).click();

  // Verify Khaata MTD customer table + Jira linked issues expand
  await mPage.getByRole("tab", { name: "Khaata" }).click();
  const mtdRegion = mPage.getByRole("region", { name: "MTD Customer Ledger" });
  await mtdRegion.waitFor({ state: "visible" });
  await mtdRegion.getByRole("button", { name: "Gupta Store" }).click();
  await mtdRegion.getByRole("button", { name: /OPS-KHA/i }).waitFor({ state: "visible" });

  // Verify Stock + Add SKU empty fields & zero placeholders
  await mPage.getByRole("tab", { name: "Stock" }).click();
  await mPage.getByRole("button", { name: "+ Add SKU" }).click();
  const skuNameInput = mPage.getByLabel("New SKU name");
  const skuQtyInput = mPage.getByLabel("New SKU quantity");
  const skuRateInput = mPage.getByLabel("New SKU rate");
  assert.equal(await skuNameInput.inputValue(), "");
  assert.equal(await skuQtyInput.inputValue(), "");
  assert.equal(await skuRateInput.inputValue(), "");
  assert.equal(await skuNameInput.getAttribute("placeholder"), null);
  assert.equal(await skuQtyInput.getAttribute("placeholder"), null);
  assert.equal(await skuRateInput.getAttribute("placeholder"), null);
  await skuNameInput.fill("poha");
  await skuQtyInput.fill("12");
  await skuRateInput.fill("52");
  await mPage.getByRole("button", { name: "Save SKU" }).click();
  await mPage.getByText("poha", { exact: true }).waitFor({ state: "visible" });

  // Verify Setup has zero BYOK API-key fields
  await mPage.getByRole("tab", { name: "Setup" }).click();
  const hasApiInput = await mPage.evaluate(() => /api\s*key|gsk_|openai/i.test(document.body.innerText));
  assert.equal(hasApiInput, false, "Setup tab must never show BYOK API key fields");

  // 2. Test Jira Issue Panel mode (?view=issue&issueKey=OPS-101)
  await mPage.goto(`${base}/?view=issue&issueKey=OPS-101&projectKey=OPS`, { waitUntil: "networkidle" });
  await mPage.getByRole("heading", { name: /OPS-101 — Gupta Store/i }).waitFor({ state: "visible" });
  await mPage.getByLabel("Issue utterance").fill("Gupta Store se 100 wasooli");
  await mPage.getByRole("button", { name: "OK", exact: true }).click();
  await mPage.getByRole("button", { name: /Confirm & Comment on OPS-101/i }).click();
  await mPage.getByText(/₹190/).first().waitFor({ state: "visible" });
  await mPage.screenshot({ path: `${ART}/forge-custom-ui-issue-panel.png` });

  await mobileCtx.close();

  // 3. Desktop 1280x860 screenshot
  const dCtx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  const dPage = await dCtx.newPage();
  await dPage.goto(base, { waitUntil: "networkidle" });
  await dPage.locator("#typed").fill("2 kg chini Verma Store ko bhej do");
  await dPage.getByRole("button", { name: "OK", exact: true }).click();
  await dPage.locator("article", { hasText: "Verma Store" }).first().getByRole("button", { name: "Confirm & save" }).click();
  await dPage.screenshot({ path: `${ART}/forge-custom-ui-desktop-home.png` });
  await dCtx.close();

  assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
  assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);
  console.log("PASS  Forge Custom UI E2E (Project Page mobile+desktop, Issue Panel, Ask AI, Khaata, empty Add SKU, zero BYOK)");
} finally {
  await browser.close();
}
