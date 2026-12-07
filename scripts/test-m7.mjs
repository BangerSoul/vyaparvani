#!/usr/bin/env node
// M7 verification: SKU Rate Card, Auto-Billing, Bill-to-Khata, Kaccha Bill, Aaj ka Hisaab & Day Close.
// Usage: node scripts/test-m7.mjs [baseUrl]

import { createRequire } from "node:module";
import fs from "node:fs";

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

async function run() {
  const browser = await launchBrowser();
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    await page.goto(base, { waitUntil: "networkidle" });

    const input = page.locator("#typed");
    const submitBtn = page.getByRole("button", { name: "Bhejiye" });

    // 1. Order with auto-computed bill (5 * ₹58 = ₹290) + 1-tap Add ₹290 to Khata
    await input.fill("5 kg chawal Gupta store ko bhej do");
    await submitBtn.click();

    const guptaCard = page.locator("article", { hasText: "Gupta Store" }).first();
    await guptaCard.waitFor({ state: "visible" });
    await guptaCard.getByText("5 kg chawal (rice)", { exact: true }).waitFor({ state: "visible" });
    await guptaCard.getByText("Bill: ₹290", { exact: true }).waitFor({ state: "visible" });

    await guptaCard.getByRole("button", { name: "Add ₹290 to Khata" }).click();
    await guptaCard.getByText("Raqam / Udhaar: ₹290", { exact: true }).waitFor({ state: "visible" });
    await guptaCard.getByRole("button", { name: "Confirm & save" }).click();
    await guptaCard.getByText("Confirmed", { exact: true }).waitFor({ state: "visible" });
    console.log("PASS  Order bill estimate ₹290 + Add to Khata");

    // 2. Auto-credit via voice ("udhaar pe" -> 2 * ₹140 = ₹280)
    await input.fill("2 kg dal Sharma kirana ko udhaar pe bhej do");
    await submitBtn.click();

    const sharmaCard = page.locator("article", { hasText: "Sharma Kirana" }).first();
    await sharmaCard.waitFor({ state: "visible" });
    await sharmaCard.getByText("Raqam / Udhaar: ₹280", { exact: true }).waitFor({ state: "visible" });
    await sharmaCard.getByRole("button", { name: "Confirm & save" }).click();
    await sharmaCard.getByText("Confirmed", { exact: true }).waitFor({ state: "visible" });
    console.log("PASS  Auto-credit billToKhata ₹280 on Sharma Kirana");

    // 3. Open Kaccha Bill modal from Sharma card
    await sharmaCard.getByRole("button", { name: "Kaccha Bill" }).click();
    const modal = page.getByRole("dialog", { name: "Kaccha Bill" });
    await modal.waitFor({ state: "visible" });
    const modalText = await modal.innerText();
    assert(modalText.includes("Sharma Kirana"), "Modal should show party Sharma Kirana");
    assert(modalText.includes("₹280"), "Modal should show ₹280 bill total");
    const waHref = await modal.getByRole("link", { name: "WhatsApp Bill Bhejein" }).getAttribute("href");
    assert(waHref && waHref.startsWith("https://wa.me/?text="), "Modal WhatsApp link invalid");
    await modal.getByRole("button", { name: "Close Kaccha Bill" }).click();
    assert((await modal.count()) === 0, "Modal should close cleanly");
    console.log("PASS  Kaccha Bill modal & WhatsApp itemized bill link");

    // 4. Edit chawal rate (58 -> 70) + Add custom SKU ("poha")
    await page.getByRole("button", { name: "Manage stock" }).click();
    const chawalRate = page.getByLabel("Rate chawal");
    await chawalRate.fill("70");
    // Gupta card should dynamically recalculate 5 * 70 = ₹350
    await guptaCard.getByText("Bill: ₹350", { exact: true }).waitFor({ state: "visible" });

    await page.getByRole("button", { name: "+ Add SKU" }).click();
    await page.getByPlaceholder("Item (jaise: poha)").fill("poha");
    await page.getByLabel("New SKU quantity").fill("15");
    await page.getByLabel("New SKU rate").fill("42");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("9 SKUs tracked").waitFor({ state: "visible" });
    console.log("PASS  Editable SKU rate card (₹350 live update) + Custom SKU add");

    // 5. Aaj ka Hisaab summary strip & Day Close Register tab
    const hisaab = page.getByLabel("Aaj ka Hisaab");
    await hisaab.waitFor({ state: "visible" });
    const hisaabText = await hisaab.innerText();
    assert(hisaabText.includes("₹630"), `Expected Aaj Sales ₹630 (350+280), got: ${hisaabText}`);
    assert(hisaabText.includes("₹570"), `Expected Kul Party Baki ₹570 (290+280), got: ${hisaabText}`);

    await page.getByRole("tab", { name: "Day Close" }).click();
    await page.getByText("Aaj ka Galla Close", { exact: false }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Download Day Close CSV" }).waitFor({ state: "visible" });
    console.log("PASS  Aaj ka Hisaab strip + Day Close register tab");

    // 6. Verify Khata balances match
    await page.getByRole("tab", { name: "Khata (Parties)" }).click();
    await page.locator("article", { hasText: "Gupta Store" }).getByText("₹290 baki").waitFor({ state: "visible" });
    await page.locator("article", { hasText: "Sharma Kirana" }).getByText("₹280 baki").waitFor({ state: "visible" });
    console.log("PASS  Khata reflects billed & auto-credit entries");

    console.log("\nAll M7 SKU Rate Card, Auto-Billing & Kaccha Bill checks passed!");
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error("FAIL:", err.message || err);
  process.exit(1);
});
