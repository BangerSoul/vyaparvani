#!/usr/bin/env node
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

try {
  await page.goto(base, { waitUntil: "networkidle" });
  const tabs = page.getByRole("tab");
  assert.equal(await tabs.count(), 4, "counter should expose four tabs: Hisaab, Khaata, Stock, Setup");
  for (const tab of await tabs.all()) {
    const target = await tab.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
    }));
    assert(target.height >= 44, `counter tab should have a large touch target: ${target.height}px`);
    assert(target.fontSize >= 16, `counter tab text should be at least 16px: ${target.fontSize}px`);
  }

  const assertRovingFocus = async (selectedIndex) => {
    const keys = ["all", "khata", "stock", "setup"];
    for (let i = 0; i < 4; i++) {
      assert.equal(
        await tabs.nth(i).getAttribute("tabindex"),
        i === selectedIndex ? "0" : "-1",
        `tab ${i} should ${i === selectedIndex ? "be" : "not be"} in the tab sequence`,
      );
      assert.equal(
        await tabs.nth(i).getAttribute("aria-selected"),
        i === selectedIndex ? "true" : "false",
      );
    }
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-counter-tab")),
      keys[selectedIndex],
      "keyboard focus should remain on the activated tab",
    );
  };

  await tabs.nth(0).focus();
  await assertRovingFocus(0);
  await tabs.nth(0).press("ArrowRight");
  await assertRovingFocus(1);
  await tabs.nth(1).press("ArrowRight");
  await assertRovingFocus(2);
  await tabs.nth(2).press("ArrowRight");
  await assertRovingFocus(3);
  await tabs.nth(3).press("ArrowRight");
  await assertRovingFocus(0);
  await tabs.nth(0).press("ArrowLeft");
  await assertRovingFocus(3);
  await tabs.nth(3).press("Home");
  await assertRovingFocus(0);
  await tabs.nth(0).press("End");
  await assertRovingFocus(3);
  await tabs.nth(3).press("ArrowLeft");
  await assertRovingFocus(2);

  const panel = page.getByRole("tabpanel");
  assert.equal(await panel.getAttribute("aria-labelledby"), "counter-tab-stock");
  assert.equal(await tabs.nth(2).getAttribute("aria-controls"), await panel.getAttribute("id"));
  console.log("PASS  Counter 4 tabs (Hisaab, Khaata, Stock, Setup) use roving focus, wrap arrows, Home/End, and linked tabpanel");
} finally {
  await browser.close();
}
