#!/usr/bin/env node
// Verifies a configured but unavailable cloud store cannot report a durable write.
// Run against a server configured with invalid Upstash credentials.

import assert from "node:assert/strict";
import { deriveShopId } from "../src/lib/shop-identity.ts";

const base = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");
const timestamp = Date.now().toString(36);
const token = `store-failure-${timestamp}`;
const shopId = deriveShopId(`FAILURE-${timestamp}`, token);

const health = await fetch(`${base}/api/health`).then((response) => response.json());
assert.equal(health.storeBackend, "upstash", "health should identify the configured backend");

const put = await fetch(`${base}/api/store`, {
  method: "PUT",
  headers: { "Content-Type": "application/json", "x-shop-token": token },
  body: JSON.stringify({
    shopId,
    shopName: "Fallback Test Shop",
    writeToken: token,
    entries: [],
    stock: [],
  }),
});
const putBody = await put.json();
assert.equal(put.status, 503, `failed cloud write should return 503; got ${put.status}`);
assert.equal(putBody.ok, false);
assert.equal(putBody.backend, "upstash");
assert.equal(putBody.durableSync, false);
assert.equal(putBody.localBackup?.stored, true, "failed cloud write should report whether the local fallback was retained");

const get = await fetch(`${base}/api/store?shop=${encodeURIComponent(shopId)}`);
const getBody = await get.json();
assert.equal(get.status, 410, "public reads must remain disabled even when a local backup exists");
assert.equal(getBody.snapshot, undefined, "public read denial must not expose the local backup");

console.log("PASS  failed Upstash write reports retained local backup without exposing it through public reads");
