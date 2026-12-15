#!/usr/bin/env node
// Run all browser suites against the caller's local app. Chromium is managed by
// the pinned Playwright package; install it first with npm run test:browser:install.
import { spawnSync } from "node:child_process";

const base = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");
const suites = [
  "test-keyboard-tabs.mjs",
  "test-sync-state.mjs",
  "test-m3.mjs",
  "test-p3.mjs",
  "test-provider-modes.mjs",
  "test-whisper-language.mjs",
  "test-finale-e2e.mjs",
  "test-m6.mjs",
  "test-m7.mjs",
  "test-m8.mjs",
  "test-smoke.mjs",
  "test-local-upgrades.mjs",
];

for (const suite of suites) {
  console.log(`\n=== ${suite} ===`);
  const result = spawnSync(process.execPath, [`scripts/${suite}`, base], {
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

console.log("\nAll browser suites passed.");
