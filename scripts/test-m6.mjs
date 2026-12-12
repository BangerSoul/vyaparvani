#!/usr/bin/env node
// M6 verification: Pan-India regional languages + Voice Q&A answer card & TTS.
// Usage: node scripts/test-m6.mjs [baseUrl]

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const base = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function postParse(utterance) {
  const res = await fetch(`${base}/api/parse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ utterance }),
  });
  assert(res.ok, `/api/parse failed (${res.status}) for "${utterance}"`);
  return res.json();
}

async function runApiChecks() {
  const cases = [
    {
      utterance: "Gupta store ge 5 kg akki kalisi",
      lang: "kannada",
      party: "Gupta Store",
      productSub: "chawal",
      qty: 5,
    },
    {
      utterance: "சர்மா ஸ்டோர் 4 கிலோ பருப்பு அனுப்புங்க",
      lang: "tamil",
      party: "Sharma Store",
      productSub: "dal",
      qty: 4,
    },
    {
      utterance: "Reddy kirana ki 3 kg biyyam pampandi",
      lang: "telugu",
      party: "Reddy Kirana",
      productSub: "chawal",
      qty: 3,
    },
    {
      utterance: "ఖిజార్ అన్న ఖాతాలో 10000 ప్లస్ చేయి",
      lang: "telugu",
      party: "Khizar Anna",
      productSub: "",
      qty: 0,
    },
    {
      utterance: "शर्मा स्टोर ला 2 किलो साखर पाठवा",
      lang: "marathi",
      party: "Sharma Store",
      productSub: "chini",
      qty: 2,
    },
  ];

  for (const c of cases) {
    const data = await postParse(c.utterance);
    const entry = data.entries?.[0];
    assert(entry, `no entry for ${c.utterance}`);
    assert(
      entry.language === c.lang,
      `expected language=${c.lang}, got ${entry.language} for "${c.utterance}"`,
    );
    assert(
      entry.party === c.party,
      `expected party=${c.party}, got ${entry.party} for "${c.utterance}"`,
    );
    if (c.productSub) {
      assert(
        entry.items?.[0]?.product?.toLowerCase().includes(c.productSub),
        `expected product containing ${c.productSub}, got ${JSON.stringify(entry.items)}`,
      );
      assert(
        entry.items?.[0]?.quantity === c.qty,
        `expected qty=${c.qty}, got ${entry.items?.[0]?.quantity}`,
      );
    } else {
      assert(entry.type === "ledger" && entry.amount === 10000, `expected ledger 10000, got ${JSON.stringify(entry)}`);
    }
    console.log(`PASS  API regional [${c.lang}]: ${c.utterance}`);
  }
}

async function launchBrowser() {
  const { chromium } = require("playwright");
  return chromium.launch({ headless: true });
}

async function runUiChecks() {
  const browser = await launchBrowser();
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    await page.goto(base, { waitUntil: "networkidle" });

    // Seed mixed order + udhaar entry and confirm so Khata & Stock reflect it
    const input = page.locator("#typed");
    await input.fill("Gupta store ko 5 kg chawal bhej do aur unka 200 udhaar tha");
    await page.getByRole("button", { name: "OK", exact: true }).click();

    const firstCard = page.locator("article").first();
    await firstCard.getByRole("button", { name: "Confirm & save" }).waitFor({ state: "visible" });
    await firstCard.getByRole("button", { name: "Confirm & save" }).click();
    await firstCard.getByText("✓ Saved", { exact: false }).waitFor({ state: "visible" });

    // Ask party balance via Voice Q&A
    await input.fill("Gupta store ka kitna baki hai?");
    await page.getByRole("button", { name: "OK", exact: true }).click();

    const answerRegion = page.getByRole("region", { name: "Voice assistant answer" });
    await answerRegion.waitFor({ state: "visible" });
    const balanceText = await answerRegion.innerText();
    assert(
      balanceText.includes("Gupta Store") && balanceText.includes("₹200"),
      `Expected Gupta Store ₹200 answer, got: ${balanceText}`,
    );
    // Ensure no extra card was added by the query
    assert(
      (await page.locator("article").count()) === 1,
      "Voice Q&A query should not create an extra card",
    );
    console.log("PASS  UI Voice Q&A party_balance card");

    // Ask stock level after deduction (25kg - 5kg = 20kg)
    await input.fill("Chawal kitna bacha hai?");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.waitForFunction(() => {
      const el = document.querySelector('[aria-label="Voice assistant answer"]');
      return el && el.textContent && el.textContent.includes("20 kg");
    });
    console.log("PASS  UI Voice Q&A stock_level card (20 kg)");

    // Ask daily summary
    await input.fill("Aaj ki total sale aur hisaab batao");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.waitForFunction(() => {
      const el = document.querySelector('[aria-label="Voice assistant answer"]');
      return el && el.textContent && el.textContent.includes("confirmed entries");
    });
    console.log("PASS  UI Voice Q&A daily_summary card");

    // Dismiss answer card
    await page.getByRole("button", { name: "Dismiss voice answer" }).click();
    assert((await answerRegion.count()) === 0, "Answer region should dismiss cleanly");
    console.log("PASS  UI Voice Q&A dismiss");

    // P0-1: Language switcher dropdown + vv.lang persistence across reload + Kannada billing
    const langTrigger = page.getByRole("button", { name: "Select counter language" });
    await langTrigger.waitFor({ state: "visible" });
    await langTrigger.click();
    const langGroup = page.getByRole("radiogroup", { name: "Counter language" });
    await langGroup.waitFor({ state: "visible" });
    const kannadaRadio = langGroup.getByRole("radio", { name: /Kannada/ });
    await kannadaRadio.click();
    assert(
      (await langTrigger.innerText()).includes("Kannada"),
      "Language trigger should update to Kannada",
    );
    assert(
      (await page.evaluate(() => localStorage.getItem("vv.lang"))) === "kannada",
      "localStorage vv.lang should persist kannada",
    );

    await page.reload({ waitUntil: "networkidle" });
    const reloadedTrigger = page.getByRole("button", { name: "Select counter language" });
    assert(
      (await reloadedTrigger.innerText()).includes("Kannada"),
      "Kannada selection must survive reload",
    );
    await reloadedTrigger.click();
    const reloadedKannada = page.getByRole("radiogroup", { name: "Counter language" }).getByRole("radio", {
      name: /Kannada/,
    });
    assert(
      (await reloadedKannada.getAttribute("aria-checked")) === "true",
      "Kannada radio must remain checked after reload",
    );
    await reloadedKannada.click();

    await page.locator("#typed").fill("ಗುಪ್ತಾ ಸ್ಟೋರ್ ಗೆ 3 ಕಿಲೋ ಸಕ್ಕರೆ ಕೊಡಿ");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    const kanCard = page.locator("article", { hasText: "3 kg chini (sugar)" }).first();
    await kanCard.waitFor({ state: "visible" });
    await kanCard.getByText("₹138", { exact: false }).first().waitFor({ state: "visible" });
    console.log("PASS  UI Language switcher persists vv.lang and bills Kannada order (₹138)");
  } finally {
    await browser.close();
  }
}

await runApiChecks();
await runUiChecks();
console.log("\nAll M6 Pan-India & Voice Q&A checks passed!");
