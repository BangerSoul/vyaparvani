#!/usr/bin/env node
import assert from "node:assert/strict";

const base = process.argv[2] || "http://127.0.0.1:3000";

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS  ${name}`);
}

await test("GET /api/health reports provider='local-nlu' and mode='local' without keys", async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.status, "healthy");
  assert.equal(data.mode, "local");
  assert.equal(data.provider, "local-nlu");
});

await test("GET /api/parse reports cloudAiEnabled=false without exposing provider names or keys", async () => {
  const res = await fetch(`${base}/api/parse`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.cloudAiEnabled, false);
  assert.equal(data.whisperFallbackEnabled, false);
  assert.equal(data.serverProvider, undefined);
});

await test("POST /api/parse returns provider='local-nlu' and X-Parse-Ms header in zero-key Local mode", async () => {
  const res = await fetch(`${base}/api/parse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ utterance: "5 kg chawal Gupta store ko bhej do" }),
  });
  assert.equal(res.status, 200);
  const hdrMs = Number(res.headers.get("x-parse-ms"));
  assert.ok(Number.isFinite(hdrMs) && hdrMs >= 0, `Expected X-Parse-Ms header, got ${res.headers.get("x-parse-ms")}`);
  const data = await res.json();
  assert.equal(data.mode, "local");
  assert.equal(data.provider, "local-nlu");
  assert.equal(typeof data.durationMs, "number");
  assert.equal(data.entries[0].party, "Gupta Store");
});

await test("Local parser distinguishes cash, SKU-rate credit, and wasooli amounts", async () => {
  const cases = [
    { text: "50 rupaye ka tel Gupta store ko bhej do", amount: 50, action: null, product: "tel (oil)" },
    { text: "2 kg dal Sharma kirana ko udhaar pe bhej do", amount: null, action: "credit_given", product: "dal", billToKhata: true },
    { text: "Sharma kirana se 300 wasooli", amount: 300, action: "payment_received", product: null },
  ];
  for (const item of cases) {
    const res = await fetch(`${base}/api/parse`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ utterance: item.text }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    const entry = data.entries?.[0];
    assert.equal(entry?.amount, item.amount, `amount mismatch for parser case ${cases.indexOf(item) + 1}`);
    assert.equal(entry?.ledgerAction ?? null, item.action, `ledger action mismatch for parser case ${cases.indexOf(item) + 1}`);
    if (item.billToKhata) assert.equal(entry?.billToKhata, true, "credit order should be flagged for Khata billing");
    if (item.product) assert.ok(entry?.items?.some((line) => line.product === item.product), `expected ${item.product} line item`);
  }
});

await test("POST /api/parse remains responsive in local mode with a short voice budget", async () => {
  const started = Date.now();
  const res = await fetch(`${base}/api/parse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      utterance: "5 kg chawal Gupta store ko bhej do",
      budgetMs: 1,
    }),
  });
  const elapsed = Date.now() - started;
  assert.equal(res.status, 200, "Expired voice budget should degrade cleanly to 200 local fallback");
  const data = await res.json();
  assert.equal(data.mode, "local");
  assert.equal(data.provider, "local-nlu");
  assert.equal(data.degraded, undefined);
  assert.equal(data.entries[0].party, "Gupta Store");
  assert.ok(elapsed < 1200, `Expected degraded fallback fast, took ${elapsed}ms`);
});

await test("POST /api/transcribe rejects missing server config locally without external calls", async () => {
  const form = new FormData();
  form.append("audio", new Blob(["dummy-audio-bytes"], { type: "audio/webm" }), "rec.webm");
  form.append("language", "kannada");
  const res = await fetch(`${base}/api/transcribe`, { method: "POST", body: form });
  assert.equal(res.status, 400);
  assert.ok((await res.json()).error.includes("not configured"));
});

console.log(`\nAll ${passed} multi-provider verification checks passed!`);
