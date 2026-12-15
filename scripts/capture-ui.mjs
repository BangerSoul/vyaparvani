#!/usr/bin/env node
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

async function launchBrowser() {
  return chromium.launch({ headless: true });
}

const args = process.argv.slice(2);
let gifOut = "";
const positional = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--gif" && i + 1 < args.length) {
    gifOut = args[++i];
  } else if (args[i].startsWith("--gif=")) {
    gifOut = args[i].slice("--gif=".length);
  } else {
    positional.push(args[i]);
  }
}

const baseUrl = positional[0] || "http://127.0.0.1:3000";
const outPath = positional[1] || "decks/assets/ui-screenshot.png";
const resolvedOut = resolve(outPath);
mkdirSync(dirname(resolvedOut), { recursive: true });

const frameDir = gifOut ? join(tmpdir(), `vv-gif-${Date.now()}`) : "";
if (frameDir) mkdirSync(frameDir, { recursive: true });
const frames = [];

async function snap(page, name) {
  if (!frameDir) return;
  const p = join(frameDir, name);
  await page.screenshot({ path: p, fullPage: false });
  frames.push(p);
}

const browser = await launchBrowser();
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();

  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator("header").waitFor({ timeout: 15000 });
  await snap(page, "01-ready.png");

  const input = page.locator("#typed");
  const submitBtn = page.getByRole("button", { name: "OK", exact: true });

  // 1. Create a confirmed mixed order + udhaar entry (also triggers Low stock: surf pulse)
  await input.fill("3 packet surf Gupta store ko bhej do aur unka 200 udhaar tha");
  await submitBtn.click();

  const guptaCard = page.locator("article", { hasText: "Gupta Store" }).first();
  await guptaCard.waitFor({ timeout: 15000 });
  await snap(page, "02-draft-gupta.png");

  await guptaCard.getByRole("button", { name: "Confirm & save" }).click();
  await guptaCard.getByText("✓ Saved", { exact: false }).waitFor({ timeout: 10000 });
  await snap(page, "03-confirmed-lowstock.png");

  // 2. Create a draft entry with an inline Hinglish clarification question
  await input.fill("chawal bhej do");
  await submitBtn.click();

  const draftCard = page.locator("article", { hasText: "Ye entry pakki nahi hai" }).first();
  await draftCard.waitFor({ timeout: 15000 });
  await draftCard.getByRole("button", { name: "Clarify kijiye" }).waitFor({ timeout: 10000 });

  // Clean up input, dismiss toast, focus, and scroll before capturing the static deck screenshot
  await input.fill("");
  const dismissToast = page.getByRole("button", { name: "Dismiss notification" });
  if (await dismissToast.isVisible().catch(() => false)) {
    await dismissToast.click();
  }
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(300);

  await page.screenshot({ path: resolvedOut, fullPage: true });
  console.log(`Captured UI screenshot to ${resolvedOut}`);
  await snap(page, "04-clarify-draft.png");

  // Extra frames only when generating the hero walkthrough GIF
  if (gifOut) {
    // Configure UPI ID in Setup for real scannable UPI QR on Kaccha Bill
    await page.getByRole("tab", { name: /^Setup$/i }).click();
    await page.getByLabel("Business name").fill("Shree Ganesh Kirana");
    await page.getByLabel("UPI ID").fill("ganeshkirana@okaxis");
    await page.getByRole("button", { name: "Save Profile" }).click();
    await page.getByRole("tab", { name: /^Hisaab$/i }).click();

    // 3. Patch draft, Hold parallel bill & add continuation item
    await draftCard.getByRole("button", { name: "Clarify kijiye" }).click();
    await input.fill("5 kg Verma store");
    await submitBtn.click();
    const vermaDraft = page.locator("article", { hasText: "Verma Store" }).first();
    await vermaDraft.waitFor({ timeout: 10000 });
    await snap(page, "05-clarified-verma.png");

    await vermaDraft.getByRole("button", { name: "Hold" }).click();
    await page.getByRole("region", { name: "Held bills" }).waitFor({ timeout: 5000 });
    await input.fill("20 kg chawal Patel Mart ko udhaar pe bhej do");
    await submitBtn.click();
    const patelDraft = page.locator("article", { hasText: "Patel Mart" }).first();
    await patelDraft.waitFor({ timeout: 10000 });
    await patelDraft.getByRole("button", { name: "Confirm & save" }).click();
    await patelDraft.getByText("✓ Saved · Udhaar").waitFor({ timeout: 10000 });
    await snap(page, "06-held-bill-guardrail.png");

    // 4. Ask AI sheet & Voice Q&A check
    await page.getByRole("button", { name: "Ask AI" }).click();
    await page.getByRole("dialog", { name: "Ask AI Actions and Suggestions" }).waitFor({ timeout: 5000 });
    await snap(page, "07-ask-ai.png");
    await page.getByRole("button", { name: "Close Ask AI" }).click();

    // 5. Kaccha Bill modal with scannable UPI QR
    await patelDraft.getByRole("button", { name: "Bill / Print" }).click();
    await page.getByRole("dialog", { name: "Kaccha Bill" }).waitFor({ timeout: 5000 });
    await snap(page, "08-kaccha-bill.png");
    await page.getByRole("button", { name: "Close Kaccha Bill" }).click();

    // 6. Dark Mode toggle preview
    await page.getByRole("button", { name: "Toggle dark mode" }).click();
    await page.waitForTimeout(250);
    await snap(page, "09-dark-mode.png");
    await page.getByRole("button", { name: "Toggle dark mode" }).click();
    await page.waitForTimeout(250);

    // 7. Khaata (with MTD & Customer Detail drilldown) tab
    await page.getByRole("tab", { name: /^Khaata$/i }).click();
    await page.locator("h2", { hasText: "Khata (Parties)" }).waitFor({ timeout: 5000 });
    await snap(page, "10-khata.png");

    // 8. Stock tab
    await page.getByRole("tab", { name: /^Stock$/i }).click();
    await snap(page, "11-stock.png");

    const resolvedGif = resolve(gifOut);
    mkdirSync(dirname(resolvedGif), { recursive: true });
    execFileSync(
      "python3",
      [
        "-c",
        `
import sys
from PIL import Image
paths = sys.argv[2:]
imgs = []
resample_fn = getattr(getattr(Image, "Resampling", Image), "LANCZOS", Image.BICUBIC)
for p in paths:
    im = Image.open(p).convert("RGB")
    w = 900
    h = int(im.height * (w / im.width))
    im = im.resize((w, h), resample_fn).quantize(colors=128)
    imgs.append(im)
imgs[0].save(sys.argv[1], save_all=True, append_images=imgs[1:], duration=1600, loop=0, optimize=True)
print("Generated hero GIF:", sys.argv[1], len(imgs), "frames")
`,
        resolvedGif,
        ...frames,
      ],
      { stdio: "inherit" },
    );
  }
} finally {
  if (frameDir) rmSync(frameDir, { recursive: true, force: true });
  await browser.close();
}
