#!/usr/bin/env node
// Test microphone upload and active language propagation without physical audio or keys.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";

const base = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const fakeKey = `sk-${randomBytes(20).toString("hex")}`;
await context.addInitScript((key) => {
  sessionStorage.setItem("vyaparvani.key", key);
  delete window.SpeechRecognition;
  delete window.webkitSpeechRecognition;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }], getAudioTracks: () => [] }) },
  });
  class MockRecorder {
    static isTypeSupported() { return true; }
    state = "inactive";
    mimeType = "audio/webm";
    ondataavailable = null;
    onstop = null;
    onerror = null;
    start() { this.state = "recording"; setTimeout(() => this.ondataavailable?.({ data: new Blob(["audio"], { type: this.mimeType }) }), 40); }
    stop() { this.state = "inactive"; setTimeout(() => this.onstop?.(), 0); }
  }
  window.MediaRecorder = MockRecorder;
}, fakeKey);
const page = await context.newPage();
let uploadedForm = "";

try {
  await page.route("**/api/parse", async (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ hasServerKey: false, serverProvider: null }) });
    }
    return route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ entries: [{ intent: "entry", queryKind: null, language: "kannada", billToKhata: false, type: "order", ledgerAction: null, items: [{ product: "chawal", quantity: 1, unit: "kg" }], party: "Whisper Test", dueDate: "", amount: null, confidence: 0.99, missing: [], clarification: "" }], mode: "model", provider: "openai", durationMs: 10 }),
    });
  });
  await page.route("**/api/transcribe", async (route) => {
    uploadedForm = route.request().postData() || "";
    assert(uploadedForm.includes('name="language"\r\n\r\nkannada'), "active Kannada hint must be sent with the Whisper audio upload");
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ text: "Gupta store ge 1 kg chawal kalisi", provider: "openai", durationMs: 10 }) });
  });

  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Select counter language" }).click();
  await page.getByRole("radiogroup", { name: "Counter language" }).getByRole("radio", { name: /Kannada/ }).click();
  await page.getByRole("button", { name: "Start recording" }).click();
  await page.getByText("Audio record ho raha hai…").waitFor({ timeout: 5000 });
  await page.waitForTimeout(150);
  await page.getByRole("button", { name: "Stop recording" }).click();
  await page.locator("article", { hasText: "Whisper Test" }).waitFor({ timeout: 8000 });
  assert(uploadedForm.length > 0, "audio upload should reach the mocked Whisper endpoint");
  console.log("PASS mocked microphone capture uploads audio with the selected Kannada language hint");
} finally {
  await browser.close();
}
