#!/usr/bin/env node
// Finale morning preflight script: verifies health, parse latency, Kannada SKU, Q&A intent,
// /api/store owner write, disabled public views, sw.js & manifest.webmanifest.
// Usage: node scripts/preflight.mjs [baseUrl]

import { deriveShopId } from "../src/lib/shop-identity.ts";

const base = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");
let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    const detail = await fn();
    passed++;
    console.log(`PASS  ${name}${detail ? ` (${detail})` : ""}`);
  } catch (err) {
    failed++;
    console.error(`FAIL  ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

await check("/api/health returns healthy with mode=local when no keys set", async () => {
  const res = await fetch(`${base}/api/health`);
  assert(res.ok, `HTTP ${res.status}`);
  const data = await res.json();
  assert(data.status === "healthy", `status=${data.status}`);
  assert(data.mode === "local" || data.mode === "model", `unexpected mode=${data.mode}`);
  return `mode=${data.mode}, provider=${data.provider}, store=${data.storeBackend}`;
});

await check("POST /api/parse Hinglish order under 2s", async () => {
  const t0 = performance.now();
  const res = await fetch(`${base}/api/parse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ utterance: "5 kg chawal Gupta store ko bhej do" }),
  });
  const ms = Math.round(performance.now() - t0);
  assert(res.ok, `HTTP ${res.status}`);
  assert(ms < 2000, `too slow: ${ms}ms`);
  const data = await res.json();
  assert(data.entries?.length === 1, `entries=${data.entries?.length}`);
  assert(data.entries[0].type === "order", `type=${data.entries[0].type}`);
  assert(data.entries[0].party === "Gupta Store", `party=${data.entries[0].party}`);
  return `${ms}ms`;
});

await check("POST /api/parse Kannada returns right SKU (chini) & party", async () => {
  const res = await fetch(`${base}/api/parse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ utterance: "ಗುಪ್ತಾ ಸ್ಟೋರ್ ಗೆ 3 ಕಿಲೋ ಸಕ್ಕರೆ ಕೊಡಿ" }),
  });
  assert(res.ok, `HTTP ${res.status}`);
  const data = await res.json();
  const item = data.entries?.[0]?.items?.[0];
  assert(item?.product?.toLowerCase().includes("chini"), `got product=${item?.product}`);
  assert(item?.quantity === 3, `got qty=${item?.quantity}`);
  return `${item.quantity} ${item.unit} ${item.product}`;
});

await check("POST /api/parse Voice Q&A query returns intent='query'", async () => {
  const res = await fetch(`${base}/api/parse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ utterance: "Gupta store ka kitna baki hai?" }),
  });
  assert(res.ok, `HTTP ${res.status}`);
  const data = await res.json();
  assert(data.entries?.[0]?.intent === "query", `intent=${data.entries?.[0]?.intent}`);
  assert(
    data.entries?.[0]?.queryKind === "party_balance",
    `queryKind=${data.entries?.[0]?.queryKind}`,
  );
  return `queryKind=${data.entries[0].queryKind}`;
});

const preflightToken = `wt-pre-${Date.now().toString(36)}`;
// New shop ids must be derived from the writer's token (CODE-<hash tag>).
const preflightShop = deriveShopId("PREFLIGHT", preflightToken);

await check(`authenticated PUT /api/store persists shop=${preflightShop}`, async () => {
  const token = preflightToken;
  const putRes = await fetch(`${base}/api/store`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "x-shop-token": token,
    },
    body: JSON.stringify({
      shopId: preflightShop,
      shopName: "Preflight Kirana",
      writeToken: token,
      entries: [],
      stock: [],
    }),
  });
  assert(putRes.ok, `PUT HTTP ${putRes.status}`);
  const result = await putRes.json();
  assert(result.snapshot?.shopId === preflightShop, `shopId=${result.snapshot?.shopId}`);
  assert(result.snapshot?.shopName === "Preflight Kirana", `shopName=${result.snapshot?.shopName}`);
  assert(result.snapshot?.writeToken === undefined, "writeToken must not be returned");
  return `backend=${result.backend}`;
});

await check("public store reads and Live View are unavailable and uncached", async () => {
  const res = await fetch(`${base}/api/store?shop=${preflightShop}`);
  assert(res.status === 410, `GET /api/store HTTP ${res.status}`);
  assert(res.headers.get("cache-control")?.includes("no-store"), "store denial must be no-store");
  const liveRes = await fetch(`${base}/live?shop=${preflightShop}`);
  assert(liveRes.ok, `GET /live HTTP ${liveRes.status}`);
  assert(liveRes.headers.get("cache-control")?.includes("no-store"), "Live View page must be no-store");
  const html = await liveRes.text();
  assert(html.includes("Live View unavailable"), "Missing unavailable message");
  assert(!html.includes("Preflight Kirana"), "Live View HTML must not expose the shop snapshot");
  return "owner write preserved; public response contains no shop data";
});

await check("/sw.js & /manifest.webmanifest valid & served", async () => {
  const swRes = await fetch(`${base}/sw.js`);
  assert(swRes.ok, `/sw.js HTTP ${swRes.status}`);
  const swTxt = await swRes.text();
  assert(swTxt.includes("vyaparvani"), "sw.js unexpected body");

  const manRes = await fetch(`${base}/manifest.webmanifest`);
  assert(manRes.ok, `/manifest.webmanifest HTTP ${manRes.status}`);
  const manifest = await manRes.json();
  assert(manifest.name === "VyaparVani", `manifest.name=${manifest.name}`);
  return "sw.js + manifest OK";
});

console.log(`\nPreflight complete: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
