#!/usr/bin/env node
import assert from "node:assert/strict";

const base = process.argv[2] || "http://127.0.0.1:3000";

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS  ${name}`);
}

await test("GET /api/health reports provider='demo' and mode='demo' without keys", async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.status, "healthy");
  assert.equal(data.mode, "demo");
  assert.equal(data.provider, "demo");
});

await test("GET /api/parse reports hasServerKey=false and serverProvider=null without keys", async () => {
  const res = await fetch(`${base}/api/parse`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.hasServerKey, false);
  assert.equal(data.serverProvider, null);
});

await test("POST /api/parse returns provider='demo' in zero-key Demo mode", async () => {
  const res = await fetch(`${base}/api/parse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ utterance: "5 kg chawal Gupta store ko bhej do" }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.mode, "demo");
  assert.equal(data.provider, "demo");
  assert.equal(data.entries[0].party, "Gupta Store");
});

await test("POST /api/parse routes invalid Groq/Gemini/OpenAI keys cleanly without 500", async () => {
  for (const [label, key] of [
    ["Groq", "gsk_invalid_test_key_123"],
    ["Gemini", "AIzaInvalidTestKey123456"],
    ["OpenAI", "sk-invalid_test_key_123"],
  ]) {
    const res = await fetch(`${base}/api/parse`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key,
      },
      body: JSON.stringify({ utterance: "5 kg chawal Gupta store ko bhej do" }),
    });
    assert.ok(res.status === 401 || res.status === 429 || res.status === 502, `${label} returned ${res.status}`);
    const data = await res.json();
    assert.ok(typeof data.error === "string" && data.error.length > 0);
  }
});

await test("POST /api/transcribe routes invalid Groq/Gemini/OpenAI keys cleanly without 500", async () => {
  for (const [label, key] of [
    ["Groq", "gsk_invalid_test_key_123"],
    ["Gemini", "AIzaInvalidTestKey123456"],
    ["OpenAI", "sk-invalid_test_key_123"],
  ]) {
    const form = new FormData();
    form.append("audio", new Blob(["dummy-audio-bytes"], { type: "audio/webm" }), "rec.webm");
    const res = await fetch(`${base}/api/transcribe`, {
      method: "POST",
      headers: { "x-api-key": key },
      body: form,
    });
    assert.ok(res.status === 401 || res.status === 429 || res.status === 502, `${label} returned ${res.status}`);
    const data = await res.json();
    assert.ok(typeof data.error === "string" && data.error.length > 0);
  }
});

console.log(`\nAll ${passed} multi-provider verification checks passed!`);
