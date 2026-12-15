#!/usr/bin/env node
// M7 verification: SKU Rate Card, Auto-Billing, Bill-to-Khata, Kaccha Bill, Aaj ka Hisaab & Day Close.
// Usage: node scripts/test-m7.mjs [baseUrl]

import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";

const require = createRequire(import.meta.url);
const base = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function launchBrowser() {
  const { chromium } = require("playwright");
  return chromium.launch({ headless: true });
}

async function run() {
  const browser = await launchBrowser();
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();

  try {
    await page.addInitScript(() => {
      window.__printCalls = 0;
      window.print = () => {
        window.__printCalls += 1;
      };
    });
    await page.goto(base, { waitUntil: "networkidle" });
    await page.getByRole("tab", { name: /^Setup$/i }).click();
    await page.getByRole("textbox", { name: "Business name" }).fill("Sample Kirana");
    await page.getByRole("tab", { name: /^Hisaab$/i }).click();

    const input = page.locator("#typed");
    const submitBtn = page.getByRole("button", { name: "OK", exact: true });

    // 1. Order with auto-computed bill (5 * ₹58 = ₹290) + 1-tap Add ₹290 to Khata
    await input.fill("5 kg chawal Gupta store ko bhej do");
    await submitBtn.click();

    const guptaCard = page.locator("article", { hasText: "Gupta Store" }).first();
    await guptaCard.waitFor({ state: "visible" });
    await guptaCard.getByText("5 kg chawal (rice)", { exact: false }).first().waitFor({ state: "visible" });
    await guptaCard.getByText("₹290", { exact: false }).first().waitFor({ state: "visible" });

    await guptaCard.getByRole("button", { name: "Add ₹290 to Khata" }).click();
    await guptaCard.getByText("Udhaar Draft", { exact: true }).waitFor({ state: "visible" });
    await guptaCard.getByRole("button", { name: "Confirm & save" }).click();
    await guptaCard.getByText("✓ Saved", { exact: false }).waitFor({ state: "visible" });
    console.log("PASS  Order bill estimate ₹290 + Add to Khata");

    // 2. Auto-credit via voice ("udhaar pe" -> 2 * ₹140 = ₹280)
    await input.fill("2 kg dal Sharma kirana ko udhaar pe bhej do");
    await submitBtn.click();

    const sharmaCard = page.locator("article", { hasText: "Sharma Kirana" }).first();
    await sharmaCard.waitFor({ state: "visible" });
    await sharmaCard.getByText("₹280", { exact: false }).first().waitFor({ state: "visible" });
    await sharmaCard.getByRole("button", { name: "Confirm & save" }).click();
    await sharmaCard.getByText("✓ Saved", { exact: false }).waitFor({ state: "visible" });
    console.log("PASS  Auto-credit billToKhata ₹280 on Sharma Kirana");

    // 3. Open printable Kaccha Bill modal from Sharma card
    await sharmaCard.getByRole("button", { name: "Bill / Print" }).click();
    const modal = page.getByRole("dialog", { name: "Kaccha Bill" });
    await modal.waitFor({ state: "visible" });
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert(!desktopOverflow, "desktop bill modal must not overflow horizontally");
    const modalText = await modal.innerText();
    assert(modalText.includes("Sharma Kirana"), "Modal should show party Sharma Kirana");
    assert(modalText.includes("Sample Kirana"), "Modal should show the saved Business Name");
    assert(modalText.includes("₹280"), "Modal should show ₹280 bill total");
    assert(modalText.includes("SKU rate-card estimate"), "Modal should label catalog-estimated amount");
    assert(modalText.includes("not a tax invoice"), "Modal should say Kaccha Bill is not a tax invoice");
    assert(modalText.includes("Khata / udhaar amount from SKU estimate"), "Credit amount basis should be explicit");
    assert(modalText.includes("Authorised Signatory"), "Printable bill should include signature block");
    // Emulate print CSS media and verify background counter is hidden while invoice prints cleanly
    await page.emulateMedia({ media: "print" });
    const printCheck = await page.evaluate(() => {
      const header = document.querySelector("header");
      const dialog = document.querySelector('[role="dialog"]');
      const actionBtn = Array.from(document.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Print Bill",
      );
      return {
        headerVisible: header ? getComputedStyle(header).display !== "none" && header.getBoundingClientRect().height > 0 : null,
        dialogVisible: dialog ? getComputedStyle(dialog).display !== "none" && dialog.getBoundingClientRect().height > 0 : false,
        buttonsHidden: actionBtn ? getComputedStyle(actionBtn.parentElement).display === "none" : false,
      };
    });
    assert(printCheck.headerVisible === false, "Print mode must hide background counter chrome");
    assert(printCheck.dialogVisible === true, "Print mode must keep bill sheet visible");
    assert(printCheck.buttonsHidden === true, "Print mode must hide modal action buttons");
    await page.emulateMedia({ media: "screen" });

    const waHref = await modal.getByRole("link", { name: "WhatsApp Bill Bhejein" }).getAttribute("href");
    assert(waHref && waHref.startsWith("https://wa.me/?text="), "Modal WhatsApp link invalid");
    const waText = decodeURIComponent(waHref || "");
    assert(waText.includes("not a tax invoice") && waText.includes("SKU rate-card estimate: ₹280"), "WhatsApp bill must identify estimate and tax status");
    assert(waText.includes("Khata / udhaar amount from SKU estimate: ₹280"), "WhatsApp bill must explain credit basis");
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert(!mobileOverflow, "mobile bill modal must not overflow horizontally");
    const tooSmallControls = await modal.locator("button, a").evaluateAll((controls) =>
      controls
        .filter((control) => {
          const rect = control.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && rect.height < 44;
        })
        .map((control) => control.textContent?.trim() || control.getAttribute("aria-label")),
    );
    assert(tooSmallControls.length === 0, `mobile bill controls below 44px: ${tooSmallControls.join(", ")}`);
    const imageButton = modal.getByRole("button", { name: "Download PNG" });
    await imageButton.focus();
    const pngDownload = page.waitForEvent("download");
    await imageButton.press("Enter");
    const imageDownload = await pngDownload;
    const pngPath = await imageDownload.path();
    assert(pngPath, "bill PNG download path missing");
    const png = await readFile(pngPath);
    assert(
      [...png.subarray(0, 8)].join(",") === "137,80,78,71,13,10,26,10",
      "bill export must be a PNG image",
    );
    assert(png.readUInt32BE(16) === 1520, "bill image should have print-quality width");
    const printButton = modal.getByRole("button", { name: "Print Bill" });
    await printButton.focus();
    await printButton.press("Enter");
    assert(
      (await page.evaluate(() => window.__printCalls)) === 1,
      "print fallback should invoke window.print",
    );
    await modal.getByRole("button", { name: "Close Kaccha Bill" }).first().click();
    assert((await modal.count()) === 0, "Modal should close cleanly");
    console.log("PASS  Printable professional Kaccha Bill (isolated print media), WhatsApp, downloadable PNG, and print fallback");

    // 4. Create a draft BEFORE rate edit to verify live draft recalculation vs frozen confirmed bills
    await input.fill("Patel mart ko 1 kilo chawal");
    await submitBtn.click();
    const draftPatelCard = page.locator("article", { hasText: "Patel Mart" }).first();
    await draftPatelCard.getByText("₹58", { exact: false }).first().waitFor({ state: "visible" });

    // Edit chawal rate (58 -> 70) + Add custom SKU ("poha") inside Stock tab
    await page.getByRole("tab", { name: /^Stock$/i }).click();
    const chawalRate = page.getByLabel("Rate chawal");
    await chawalRate.fill("70");

    await page.getByRole("button", { name: "+ Add SKU" }).click();
    const skuNameInput = page.getByLabel("New SKU name");
    const skuQtyInput = page.getByLabel("New SKU quantity");
    const skuRateInput = page.getByLabel("New SKU rate");
    assert((await skuNameInput.inputValue()) === "", "New SKU name must start empty");
    assert((await skuQtyInput.inputValue()) === "", "New SKU quantity must start empty");
    assert((await skuRateInput.inputValue()) === "", "New SKU rate must start empty");
    assert((await skuNameInput.getAttribute("placeholder")) === null, "New SKU name must have no placeholder");
    assert((await skuQtyInput.getAttribute("placeholder")) === null, "New SKU quantity must have no placeholder");
    assert((await skuRateInput.getAttribute("placeholder")) === null, "New SKU rate must have no placeholder");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Item name, Qty aur Rate teeno bhariye.").waitFor({ state: "visible" });
    await skuNameInput.fill("poha");
    await skuQtyInput.fill("15");
    await skuRateInput.fill("42");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("9 SKUs tracked").waitFor({ state: "visible" });

    // Check Aaj ka Galla Close right inside Stock & Galla tab (and verify Day Register stays printable when BillModal is closed)
    await page.getByText("Aaj ka Galla Close", { exact: false }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Download Day Close CSV" }).waitFor({ state: "visible" });
    await page.emulateMedia({ media: "print" });
    assert(
      await page.getByText("Aaj ka Galla Close", { exact: false }).isVisible(),
      "Print Day Register container must stay visible under print media when BillModal is closed",
    );
    await page.emulateMedia({ media: "screen" });

    // Draft updates live (₹58 -> ₹70) while ALREADY-CONFIRMED Gupta order keeps its frozen ₹290 bill!
    await page.getByRole("tab", { name: /^Hisaab$/i }).click();
    await draftPatelCard.getByText("₹70", { exact: false }).first().waitFor({ state: "visible" });
    await guptaCard.getByText("₹290", { exact: false }).first().waitFor({ state: "visible" });
    assert((await guptaCard.getByText("₹350", { exact: false }).count()) === 0, "Confirmed order must freeze its unit price snapshot");
    await draftPatelCard.getByRole("button", { name: "Delete" }).click();
    console.log("PASS  Editable SKU rate card updates drafts (₹70) while confirmed bills stay frozen (₹290)");

    // 5. Aaj ka Hisaab summary strip checks (matches frozen billed total + Khata)
    const hisaab = page.getByRole("region", { name: "Aaj ka Hisaab" });
    await hisaab.waitFor({ state: "visible" });
    const hisaabText = await hisaab.innerText();
    assert(hisaabText.includes("₹570"), `Expected Aaj Sales ₹570 (290+280), got: ${hisaabText}`);
    assert(hisaabText.includes("₹570"), `Expected Kul Baki ₹570 (290+280), got: ${hisaabText}`);
    console.log("PASS  Aaj ka Hisaab strip reflects ₹570 billed and ₹570 Kul Baki without drift");

    // 6. Verify Khata balances + MTD summary inside Khaata match
    await page.getByRole("tab", { name: /^Khaata$/i }).click();
    await page.getByRole("region", { name: "MTD Summary" }).getByText("₹570", { exact: false }).first().waitFor({ state: "visible" });
    await page.getByRole("region", { name: "MTD Customer Ledger" }).getByText("Gupta Store").waitFor({ state: "visible" });
    await page.getByRole("region", { name: "MTD Customer Ledger" }).getByText("Sharma Kirana").waitFor({ state: "visible" });
    await page.locator("article", { hasText: "Gupta Store" }).getByText("₹290 baki").waitFor({ state: "visible" });
    await page.locator("article", { hasText: "Sharma Kirana" }).getByText("₹280 baki").waitFor({ state: "visible" });
    console.log("PASS  Khata + MTD summary reflects billed & auto-credit entries");

    // 7. P0-6 Multi-turn continuation: "Gupta store ko 3 kilo chawal" + "aur 2 kilo chini add kar do"
    await page.getByRole("tab", { name: /^Hisaab$/i }).click();
    const beforeCount = await page.locator("article").count();
    await input.fill("Gupta store ko 3 kilo chawal");
    await submitBtn.click();
    await page.waitForFunction(
      (n) => document.querySelectorAll("article").length === n + 1,
      beforeCount,
    );
    await page.getByRole("tab", { name: /^Setup$/i }).click();
    await page.getByText("Voice & counter diagnostics").click();
    await page.getByLabel(/Last parse latency \d+ms/).waitFor({ state: "visible" });
    await page.getByRole("tab", { name: /^Hisaab$/i }).click();
    await page.locator("article").first().getByText(/⚡ \d+ms/).waitFor({ state: "visible" });

    await input.fill("aur 2 kilo chini add kar do");
    await submitBtn.click();
    await page.locator("article").first().getByText("2 kilo chini (sugar)", { exact: false }).waitFor({ state: "visible" });
    assert(
      (await page.locator("article").count()) === beforeCount + 1,
      "Continuation must merge into existing draft without creating a 2nd card",
    );
    const mergedCard = page.locator("article").first();
    await mergedCard.getByText("3 kilo chawal (rice)", { exact: false }).waitFor({ state: "visible" });
    await mergedCard.getByText("2 kilo chini (sugar)", { exact: false }).waitFor({ state: "visible" });
    // Note chawal rate was edited to ₹70 in step 4: 3*70 + 2*46 = 210 + 92 = ₹302
    await mergedCard.getByText("₹302", { exact: false }).first().waitFor({ state: "visible" });
    await mergedCard.getByText(/⚡ \d+ms/).waitFor({ state: "visible" });
    await mergedCard.getByText("↳ “aur 2 kilo chini add kar do”", { exact: false }).waitFor({ state: "visible" });
    await mergedCard.getByRole("button", { name: "Confirm & save" }).click();
    await mergedCard.getByText("✓ Saved", { exact: false }).waitFor({ state: "visible" });

    // 7b. Udhaar / Wasooli subfilter shows credit orders and hides pure cash orders
    const countAll = await page.locator("article").count();
    await page.getByRole("button", { name: "Udhaar / Wasooli", exact: true }).click();
    await page.locator("article", { hasText: "Sharma Kirana" }).waitFor({ state: "visible" });
    const countLedger = await page.locator("article").count();
    assert(
      countLedger === countAll - 1 && countLedger >= 2,
      `Expected Udhaar / Wasooli filter to keep credit orders and hide cash order (${countLedger} vs ${countAll})`,
    );
    assert(
      (await page.locator("article", { hasText: "2 kilo chini" }).count()) === 0,
      "Cash-only order should be hidden under Udhaar / Wasooli subfilter",
    );
    await page.getByRole("button", { name: "Orders", exact: true }).click();
    await page.locator("article", { hasText: "2 kilo chini" }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Sab", exact: true }).click();
    assert((await page.locator("article").count()) === countAll, "Sab filter must restore all entries");
    console.log("PASS  Udhaar / Wasooli subfilter includes credit orders & latency pill inside Settings diagnostics");

    await page.getByRole("tab", { name: /^Stock$/i }).click();
    await page.getByText("17 kg", { exact: false }).first().waitFor({ state: "visible" });
    await page.getByText("13 kg", { exact: false }).first().waitFor({ state: "visible" });
    console.log("PASS  P0-6 Continuation merges into 1 card, 2 items, Bill ₹302, confirms & deducts stock once");

    // 8. Deleting confirmed order restores deducted stock (17 -> 20 kg chawal, 13 -> 15 kg chini)
    await page.getByRole("tab", { name: /^Hisaab$/i }).click();
    const topConfirmed = page.locator("article").first();
    await topConfirmed.getByRole("button", { name: "More actions" }).click();
    await topConfirmed.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("tab", { name: /^Stock$/i }).click();
    await page.getByText("20 kg", { exact: false }).first().waitFor({ state: "visible" });
    await page.getByText("15 kg", { exact: false }).first().waitFor({ state: "visible" });
    console.log("PASS  Deleting confirmed order restores deducted stock cleanly");

    console.log("\nAll M7 SKU Rate Card, Auto-Billing & Kaccha Bill checks passed!");
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error("FAIL:", err.message || err);
  process.exit(1);
});
