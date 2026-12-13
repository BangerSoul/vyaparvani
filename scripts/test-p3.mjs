#!/usr/bin/env node
import assert from "node:assert/strict";
import { chromium } from "playwright";

async function launchBrowser() {
  return chromium.launch({ headless: true });
}

const base = process.argv[2] || "http://127.0.0.1:3000";

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS  ${name}`);
}

await test("REC-13: html[lang='hi-Latn'], zero BYOK UI in Settings diagnostics, voice options + clarify cancel, fixed toast + dismiss, Aaj/Pichhle din", async () => {
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 900 } });
    const page = await context.newPage();
    await page.goto(base, { waitUntil: "networkidle" });

    // 1. <html lang="hi-Latn">
    const lang = await page.locator("html").getAttribute("lang");
    assert.equal(lang, "hi-Latn");

    // 2. Setup holds Voice & counter diagnostics with fallback status and zero BYOK inputs
    await page.getByRole("tab", { name: /^Setup$/i }).click();
    await page.getByText("Voice & counter diagnostics").click();
    await page.getByText("Whisper fallback status").waitFor({ timeout: 10000 });
    await page.getByText("Offline fallback status").waitFor({ timeout: 10000 });
    assert.equal(await page.locator("#api-key").count(), 0);
    assert.equal(await page.evaluate(() => sessionStorage.getItem("vyaparvani.key")), null);
    await page.getByRole("tab", { name: /^Hisaab$/i }).click();

    // 3. Voice controls (auto-dictation active without gate) + compact box OK button + clarify/cancel + mixed entry
    await page.getByRole("button", { name: "More voice options" }).click();
    await page.getByText("Voice & Wispr dictation: Auto-active").waitFor({ timeout: 5000 });

    const input = page.locator("#typed");
    const submitBtn = page.getByRole("button", { name: "OK", exact: true });
    const okBox = await submitBtn.boundingBox();
    assert.ok(
      okBox && okBox.width >= 44 && okBox.height >= 44 && okBox.width <= 80,
      `OK fallback button must be compact box >= 44x44px, got ${JSON.stringify(okBox)}`,
    );
    await input.fill("chawal bhej do");
    await submitBtn.click();
    const draftCard = page.locator("article", { hasText: "Ye entry pakki nahi hai" }).first();
    await draftCard.waitFor({ timeout: 10000 });
    await draftCard.getByRole("button", { name: "Clarify kijiye" }).click();
    await page.getByText("Clarifying draft:", { exact: false }).waitFor({ timeout: 5000 });
    await page.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await page.getByText("Clarifying draft:", { exact: false }).count(), 0);

    await input.fill("Shyam Trader ko 5 peti tel aur Suresh ka 500 udhaar");
    await submitBtn.click();
    await page.locator("article", { hasText: "Shyam Trader" }).first().waitFor({ timeout: 10000 });
    await page.locator("article", { hasText: "Suresh" }).first().waitFor({ timeout: 10000 });
    // Original ambiguous draft must remain unmerged with missing items/party
    await draftCard.getByText("Ye entry pakki nahi hai", { exact: false }).waitFor({ timeout: 5000 });

    // 4. Toast position: fixed + zIndex: 50 + dismiss button
    const toast = page.locator('div[role="status"][aria-live="polite"]');
    await toast.waitFor({ timeout: 5000 });
    const toastStyle = await toast.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { position: cs.position, zIndex: cs.zIndex };
    });
    assert.equal(toastStyle.position, "fixed");
    assert.equal(toastStyle.zIndex, "50");

    await page.getByRole("button", { name: "Dismiss notification" }).click();
    assert.equal(await toast.count(), 0);

    // 5. Aaj vs Pichhle din IST grouping across reload
    await page.evaluate(() => {
      const raw = localStorage.getItem("vyaparvani.entries.v1") || "[]";
      const list = JSON.parse(raw);
      const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
      list.push({
        id: "older-ist-entry",
        createdAt: threeDaysAgo,
        status: "confirmed",
        type: "order",
        ledgerAction: null,
        items: [{ product: "atta", quantity: 10, unit: "kg" }],
        party: "Purana Store",
        dueDate: "",
        amount: null,
        confidence: 1,
        missing: [],
        clarification: "",
        source: "10 kg atta Purana store ko bhej do",
        mode: "demo",
      });
      localStorage.setItem("vyaparvani.entries.v1", JSON.stringify(list));
    });
    await page.reload({ waitUntil: "networkidle" });

    await page.locator("h3", { hasText: "Aaj" }).waitFor({ timeout: 5000 });
    await page.locator("h3", { hasText: "Pichhle din" }).waitFor({ timeout: 5000 });

    // On Khaata tab, h2 updates to Khata (Parties) & MTD and Aaj/Pichhle din do not show
    await page.getByRole("tab", { name: /^Khaata$/i }).click();
    await page.locator("h2", { hasText: "Khata (Parties)" }).waitFor({ timeout: 5000 });
    assert.equal(await page.locator("h3", { hasText: "Pichhle din" }).count(), 0);
  } finally {
    await browser.close();
  }
});

await test("REC-13: edited?: boolean & No-edit accuracy KPI pill (clarify stays unedited, manual edit counts, persists across reload)", async () => {
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 900 } });
    const page = await context.newPage();
    await page.goto(base, { waitUntil: "networkidle" });

    await page.getByRole("tab", { name: /^Setup$/i }).click();
    await page.getByText("Voice & counter diagnostics").click();
    const kpi = page.getByLabel("No-edit accuracy");
    await kpi.waitFor({ timeout: 10000 });
    assert.equal((await kpi.innerText()).trim(), "No-edit accuracy: —");

    await page.getByRole("tab", { name: /^Hisaab$/i }).click();
    const input = page.locator("#typed");
    const submitBtn = page.getByRole("button", { name: "OK", exact: true });

    // 1st entry: typed entry confirmed without edit -> 100% (1/1)
    await input.fill("5 kg chawal Gupta store ko bhej do");
    await submitBtn.click();
    const guptaCard = page.locator("article", { hasText: "Gupta Store" }).first();
    await guptaCard.waitFor({ timeout: 10000 });
    await guptaCard.getByRole("button", { name: "Confirm & save" }).click();
    await guptaCard.getByText("✓ Saved", { exact: false }).waitFor({ timeout: 5000 });
    await page.getByRole("tab", { name: /^Setup$/i }).click();
    await page.getByText("Voice & counter diagnostics").click();
    assert.equal((await page.getByLabel("No-edit accuracy").innerText()).trim(), "No-edit accuracy: 100% (1/1)");

    // 2nd entry: guided inline clarification + confirm must NOT count as edited -> 100% (2/2)
    await page.getByRole("tab", { name: /^Hisaab$/i }).click();
    await input.fill("chawal bhej do");
    await submitBtn.click();
    const clarifyCard = page.locator("article", { hasText: "Ye entry pakki nahi hai" }).first();
    await clarifyCard.waitFor({ timeout: 10000 });
    await clarifyCard.getByRole("button", { name: "Clarify kijiye" }).click();
    await input.fill("2 kg Verma store");
    await submitBtn.click();
    const vermaCard = page.locator("article", { hasText: "Verma Store" }).first();
    await vermaCard.waitFor({ timeout: 10000 });
    await vermaCard.getByRole("button", { name: "Confirm & save" }).click();
    await vermaCard.getByText("✓ Saved", { exact: false }).waitFor({ timeout: 5000 });
    await page.getByRole("tab", { name: /^Setup$/i }).click();
    await page.getByText("Voice & counter diagnostics").click();
    assert.equal((await page.getByLabel("No-edit accuracy").innerText()).trim(), "No-edit accuracy: 100% (2/2)");

    // 3rd entry: manual Edit -> Save edits -> Confirm -> edited: true -> 67% (2/3)
    await page.getByRole("tab", { name: /^Hisaab$/i }).click();
    await input.fill("Sharma kirana se 300 wasooli");
    await submitBtn.click();
    const sharmaCard = page.locator("article", { hasText: "Sharma Kirana" }).first();
    await sharmaCard.waitFor({ timeout: 10000 });
    await sharmaCard.getByRole("button", { name: "Edit" }).click();
    const editingCard = page.locator("article", { hasText: "Save edits" }).first();
    await editingCard.getByPlaceholder("Gupta store").fill("Sharma Kirana Edited");
    await editingCard.getByRole("button", { name: "Save edits" }).click();
    const editedCard = page.locator("article", { hasText: "Sharma Kirana Edited" }).first();
    await editedCard.waitFor({ timeout: 5000 });
    await editedCard.getByRole("button", { name: "Confirm & save" }).click();
    await editedCard.getByText("✓ Saved", { exact: false }).waitFor({ timeout: 5000 });
    await page.getByRole("tab", { name: /^Setup$/i }).click();
    await page.getByText("Voice & counter diagnostics").click();
    assert.equal((await page.getByLabel("No-edit accuracy").innerText()).trim(), "No-edit accuracy: 67% (2/3)");

    // Reload and verify edited?: boolean & KPI persist via normalizeEntry()
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("tab", { name: /^Setup$/i }).click();
    await page.getByText("Voice & counter diagnostics").click();
    await page.getByLabel("No-edit accuracy").waitFor({ timeout: 10000 });
    assert.equal((await page.getByLabel("No-edit accuracy").innerText()).trim(), "No-edit accuracy: 67% (2/3)");

    const stored = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("vyaparvani.entries.v1") || "[]"),
    );
    const editedEntry = stored.find((e) => e.party === "Sharma Kirana Edited");
    const uneditedEntry = stored.find((e) => e.party === "Gupta Store");
    const clarifiedEntry = stored.find((e) => e.party === "Verma Store");
    assert.equal(editedEntry?.edited, true);
    assert.notEqual(uneditedEntry?.edited, true);
    assert.notEqual(clarifiedEntry?.edited, true);
  } finally {
    await browser.close();
  }
});

await test("Voice resilience: 'kg chawal gupta ji ko bhejdo', inline card Update, optional voice settings & blocked-speech recovery", async () => {
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 900 } });
    const page = await context.newPage();
    await page.goto(base, { waitUntil: "networkidle" });

    // 1. "kg chawal gupta ji ko bhejdo" keeps Gupta Ji + 0 kg chawal (rice) and clarifies inline
    await page.locator("#typed").fill("kg chawal gupta ji ko bhejdo");
    await page.getByRole("button", { name: "OK", exact: true }).click();

    const guptaCard = page.locator("article", { hasText: "Gupta Ji" }).first();
    await guptaCard.waitFor({ timeout: 10000 });
    await guptaCard.getByText("0 kg chawal (rice)", { exact: false }).waitFor({ timeout: 5000 });

    await guptaCard.getByRole("button", { name: "Clarify kijiye" }).click();
    await guptaCard.getByPlaceholder("Yahan jawaab likhein", { exact: false }).fill("5");
    await guptaCard.getByRole("button", { name: "Update" }).click();
    await guptaCard.getByText("5 kg chawal (rice)", { exact: false }).first().waitFor({ timeout: 5000 });

    // 2. Optional voice controls (Hands-free)
    await page.getByRole("button", { name: "More voice options" }).click();
    const handsFreeToggle = page.getByLabel(/Hands-free mode/i);
    await handsFreeToggle.check();
    assert.equal(await handsFreeToggle.isChecked(), true);

    // 3. Simulate blocked cloud WebSpeech ('network') without API key -> clean recovery alert + working typed input
    await page.evaluate(() => {
      class FakeBlockedSpeechRecognition {
        lang = "hi-IN";
        interimResults = true;
        continuous = true;
        onresult = null;
        onend = null;
        onerror = null;
        start() {
          setTimeout(() => {
            this.onerror?.({ error: "network" });
            this.onend?.();
          }, 50);
        }
        stop() {}
        abort() {}
      }
      window.SpeechRecognition = FakeBlockedSpeechRecognition;
      window.webkitSpeechRecognition = FakeBlockedSpeechRecognition;
    });
    const micBtn = page.getByRole("button", { name: "Start recording" });
    assert.equal(await micBtn.isDisabled(), false);
    await micBtn.click();

    const alertBox = page.locator('[role="alert"]', { hasText: "Whisper fallback" });
    await alertBox.waitFor({ timeout: 5000 });
    const alertText = await alertBox.innerText();
    assert.ok(
      alertText.includes("Whisper fallback") &&
        alertText.includes("type karke entry banayein") &&
        !alertText.includes("API key") &&
        !alertText.includes("Settings mein AI key") &&
        !alertText.includes("Setup mein"),
      `Unexpected fallback alert: ${alertText}`,
    );

    // Counter stays responsive and typed fallback works right after speech error
    await page.locator("#typed").fill("5 kg chawal Verma store ko bhej do");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.locator("article", { hasText: "Verma Store" }).first().waitFor({ timeout: 10000 });
  } finally {
    await browser.close();
  }
});

await test("Built-in microphone permission denial explains recovery and keeps typing available", async () => {
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error("NotAllowedError"));
      }
      class FakeDeniedSpeechRecognition {
        lang = "hi-IN";
        interimResults = true;
        continuous = true;
        onresult = null;
        onend = null;
        onerror = null;
        start() {
          setTimeout(() => {
            this.onerror?.({ error: "not-allowed" });
            this.onend?.();
          }, 30);
        }
        stop() {}
        abort() {}
      }
      window.SpeechRecognition = FakeDeniedSpeechRecognition;
      window.webkitSpeechRecognition = FakeDeniedSpeechRecognition;
    });
    await page.goto(base, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Start recording" }).click();
    const alert = page.getByRole("alert");
    await alert.getByText(/Allow it in browser site settings, reload, or type below/i).waitFor();
    await page.locator("#typed").fill("5 kg chawal Verma store ko bhej do");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.locator("article", { hasText: "Verma Store" }).first().waitFor({ timeout: 10000 });
    console.log("PASS microphone permission denial gives browser recovery steps and typed fallback remains functional");
  } finally {
    await browser.close();
  }
});

await test("P0-2: Mic meter visible while listening, barge-in cancels speech, 1-tap voice auto-submits cleanly even with getUserMedia blocked", async () => {
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 900 } });
    const page = await context.newPage();
    let parseCount = 0;
    page.on("request", (req) => {
      if (req.url().endsWith("/api/parse") && req.method() === "POST") parseCount++;
    });

    await page.addInitScript(() => {
      window.__cancelledSpeech = 0;
      const proto = window.speechSynthesis && Object.getPrototypeOf(window.speechSynthesis);
      if (proto) {
        const origCancel = proto.cancel;
        proto.cancel = function () {
          window.__cancelledSpeech += 1;
          return origCancel?.apply(this, arguments);
        };
      }
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error("NotAllowedError"));
      }
      class FakeWorkingSpeech {
        lang = "hi-IN";
        continuous = true;
        interimResults = true;
        onresult = null;
        onend = null;
        onerror = null;
        start() {
          setTimeout(() => {
            this.onresult?.({
              resultIndex: 0,
              results: {
                length: 1,
                0: { isFinal: true, 0: { transcript: "2 kg dal Gupta store ko bhej do" } },
              },
            });
          }, 120);
          setTimeout(() => {
            this.onend?.();
          }, 260);
        }
        stop() {
          this.onend?.();
        }
        abort() {}
      }
      window.SpeechRecognition = FakeWorkingSpeech;
      window.webkitSpeechRecognition = FakeWorkingSpeech;
    });

    await page.goto(base, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Start recording" }).click();

    await page.getByRole("meter", { name: "Mic audio level" }).waitFor({ timeout: 3000 });
    await page.getByText("“2 kg dal Gupta store ko bhej do”", { exact: true }).waitFor({ timeout: 3000 });
    await page.locator("article", { hasText: "Gupta Store" }).first().waitFor({ timeout: 10000 });
    assert.equal(parseCount, 1, "Single spoken sentence must produce exactly 1 /api/parse call");
    assert.ok((await page.evaluate(() => window.__cancelledSpeech)) >= 1, "Barge-in must cancel speechSynthesis");
    const voiceDraft = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("vyaparvani.entries.v1") || "[]").find(
        (entry) => entry.source === "2 kg dal Gupta store ko bhej do",
      ),
    );
    assert.equal(voiceDraft?.status, "draft", "direct microphone input must produce a reviewable draft, not auto-confirm");
    await page.locator("article", { hasText: "Gupta Store" }).first().getByRole("button", { name: "Confirm & save" }).waitFor();
  } finally {
    await browser.close();
  }
});

await test("P0-3: Mute toggle persists vv.muted, confirm speaks summary once, Suniye replays, mute silences", async () => {
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__spoken = [];
      const proto = window.speechSynthesis && Object.getPrototypeOf(window.speechSynthesis);
      if (proto) {
        proto.getVoices = () => [{ name: "Hindi Default", lang: "hi-IN" }];
        proto.cancel = () => {};
        proto.speak = (u) => {
          window.__spoken.push({ text: u?.text || "", lang: u?.lang || "" });
        };
      }
    });

    await page.goto(base, { waitUntil: "networkidle" });
    await page.getByRole("tab", { name: /^Setup$/i }).click();
    const muteBtn = page.getByRole("button", { name: "Mute sound" });
    await muteBtn.waitFor({ timeout: 5000 });
    assert.equal(await muteBtn.getAttribute("aria-pressed"), "false");

    await page.getByRole("tab", { name: /^Hisaab$/i }).click();
    await page.locator("#typed").fill("5 kg chawal Gupta store ko bhej do");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    const card = page.locator("article", { hasText: "Gupta Store" }).first();
    await card.getByRole("button", { name: "Confirm & save" }).click();

    const spokenAfterConfirm = await page.evaluate(() => window.__spoken.slice());
    assert.equal(spokenAfterConfirm.length, 1, "Confirm must speak summary exactly once");
    assert.ok(spokenAfterConfirm[0].text.includes("Gupta Store"));
    assert.ok(spokenAfterConfirm[0].text.includes("290"));

    // Suniye replay button speaks once
    await card.getByRole("button", { name: "Speak entry summary" }).click();
    assert.equal(await page.evaluate(() => window.__spoken.length), 2);

    // Mute toggle persists across reload and silences confirms
    await page.getByRole("tab", { name: /^Setup$/i }).click();
    await page.getByRole("button", { name: "Mute sound" }).click();
    const unmuteBtn = page.getByRole("button", { name: "Unmute sound" });
    await unmuteBtn.waitFor({ timeout: 5000 });
    assert.equal(await page.evaluate(() => localStorage.getItem("vv.muted")), "true");

    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("tab", { name: /^Setup$/i }).click();
    await page.getByRole("button", { name: "Unmute sound" }).waitFor({ timeout: 5000 });
    await page.evaluate(() => {
      window.__spoken = [];
    });

    await page.getByRole("tab", { name: /^Hisaab$/i }).click();
    await page.locator("#typed").fill("Sharma kirana se 300 wasooli");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    const card2 = page.locator("article", { hasText: "Sharma Kirana" }).first();
    await card2.getByRole("button", { name: "Confirm & save" }).click();
    assert.equal(await page.evaluate(() => window.__spoken.length), 0, "Muted confirm must stay silent");
  } finally {
    await browser.close();
  }
});

await test("Dictation auto-processes without ticking Wispr checkbox, while slow manual typing waits for OK", async () => {
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 900 } });
    const page = await context.newPage();
    await page.goto(base, { waitUntil: "networkidle" });

    // 1. Dictation/Wispr burst into #typed without touching More voice options or clicking OK
    const input = page.locator("#typed");
    await input.fill("2 kg dal Patel mart ko bhej do");
    await page.locator("article", { hasText: "Patel Mart" }).first().waitFor({ timeout: 5000 });

    // 2. Manual char-by-char typing waits instead of auto-submitting mid-thought
    await input.click();
    await input.type("3 kg atta Verma store ko", { delay: 75 });
    await page.waitForTimeout(1500);
    assert.equal(
      await page.locator("article", { hasText: "Verma Store" }).count(),
      0,
      "Slow manual typing must not prematurely auto-submit without clicking OK",
    );
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.locator("article", { hasText: "Verma Store" }).first().waitFor({ timeout: 5000 });
  } finally {
    await browser.close();
  }
});

await test("Live-audit fixes: mobile lang popover fit, cash-order labels & WhatsApp bill, low-conf confirm gate", async () => {
  const browser = await launchBrowser();
  try {
    // 1. Mobile 390x844 & 375x812: language popover stays completely inside viewport
    for (const vw of [390, 375]) {
      const mCtx = await browser.newContext({ viewport: { width: vw, height: 844 } });
      const mPage = await mCtx.newPage();
      await mPage.goto(base, { waitUntil: "networkidle" });
      await mPage.getByRole("button", { name: "Select counter language" }).click();
      const menu = mPage.getByRole("radiogroup", { name: "Counter language" });
      await menu.waitFor({ state: "visible" });
      const box = await menu.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= vw, `Lang menu clipped at ${vw}px: ${JSON.stringify(box)}`);
      await mCtx.close();
    }

    // 2. Desktop: cash-order label (never "Ledger udhaar"), low-conf confirm disabled, WhatsApp cash total
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(base, { waitUntil: "networkidle" });

    // Price-denominated non-credit order must NOT show "Ledger udhaar"
    await page.locator("#typed").fill("50 rupaye ka tel Gupta store ko bhej do");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    const cashPriceCard = page.locator("article", { hasText: "Gupta Store" }).first();
    await cashPriceCard.waitFor({ state: "visible" });
    await cashPriceCard.getByText("Cash amount entered: ₹50", { exact: false }).waitFor({ state: "visible" });
    assert.equal(await cashPriceCard.getByText("Ledger udhaar", { exact: false }).count(), 0);
    await cashPriceCard.getByRole("button", { name: "Delete" }).click();

    // Noisy/low-confidence draft requires clarification (Confirm & save disabled until clarified)
    await page.locator("#typed").fill("26 kg 4 kg bhe bhezda");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    const noisyCard = page.locator("article").first();
    await noisyCard.waitFor({ state: "visible" });
    assert.equal(
      await noisyCard.getByRole("button", { name: "Confirm & save" }).isDisabled(),
      true,
      "Low-confidence noisy draft must disable Confirm & save",
    );
    await noisyCard.getByRole("button", { name: "Delete" }).click();

    // Confirmed cash order quick WhatsApp link labels the catalog estimate correctly.
    await page.locator("#typed").fill("5 kg chawal Gupta Store ko bhej do");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    const orderCard = page.locator("article", { hasText: "Gupta Store" }).first();
    await orderCard.getByRole("button", { name: "Confirm & save" }).click();
    const waHref = await orderCard.getByRole("link", { name: "WhatsApp pe bhejein" }).getAttribute("href");
    const decoded = decodeURIComponent(waHref || "");
    assert.ok(decoded.includes("Gupta Store") && decoded.includes("SKU rate-card estimate: ₹290") && decoded.includes("not a tax invoice"), `Expected estimate/non-tax language in ${decoded}`);
  } finally {
    await browser.close();
  }
});

console.log(`\nAll ${passed} REC-13 (test-p3) verification checks passed!`);
