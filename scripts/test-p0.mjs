#!/usr/bin/env node
import assert from "node:assert/strict";

const base = process.argv[2] || "http://127.0.0.1:3000";

function istDate(daysAhead = 0) {
  const istMs = Date.now() + 5.5 * 60 * 60 * 1000 + daysAhead * 24 * 60 * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

async function postParse(payload) {
  const res = await fetch(`${base}/api/parse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS  ${name}`);
}

// 1. Empty / invalid JSON returns 400
await test("empty utterance returns 400", async () => {
  const { status, data } = await postParse({ utterance: "   " });
  assert.equal(status, 400);
  assert.ok(typeof data.error === "string" && data.error.length > 0);
});

// 2. 0 kg chawal does NOT crash with 500; returns quantity === 0 and missing quantity
await test("0 kg chawal returns 200 with quantity 0 & missing quantity", async () => {
  const { status, data } = await postParse({ utterance: "0 kg chawal Gupta store ko bhej do" });
  assert.equal(status, 200);
  assert.equal(data.mode, "local");
  assert.equal(data.entries.length, 1);
  const e = data.entries[0];
  assert.equal(e.type, "order");
  assert.equal(e.party, "Gupta Store");
  assert.equal(e.items.length, 1);
  assert.equal(e.items[0].quantity, 0);
  assert.ok(e.items[0].product.includes("chawal"));
  assert.ok(e.missing.includes("quantity"));
  assert.ok(e.confidence < 0.6);
});

// 3. Devanagari input
await test("Devanagari utterance parses cleanly", async () => {
  const { status, data } = await postParse({ utterance: "५ किलो चावल गुप्ता स्टोर को भेज दो" });
  assert.equal(status, 200);
  const e = data.entries[0];
  assert.equal(e.type, "order");
  assert.equal(e.party, "Gupta Store");
  assert.deepEqual(e.items, [{ product: "chawal (rice)", quantity: 5, unit: "kg" }]);
});

// 4. Nameless ledger requires party
await test("nameless ledger sets missing party and asks Khata clarification", async () => {
  const { status, data } = await postParse({ utterance: "500 rupaye udhaar likh do" });
  assert.equal(status, 200);
  const e = data.entries[0];
  assert.equal(e.type, "ledger");
  assert.equal(e.amount, 500);
  assert.equal(e.party, "");
  assert.ok(e.missing.includes("party"));
  assert.ok(e.confidence <= 0.55);
  assert.equal(e.clarification, "Kis ke khate mein likhna hai?");
});

// 5. Attached currency and units (250rs, ₹500, 500/-, 5kg)
await test("attached currency 250rs, ₹500, 500/- and unit 5kg", async () => {
  const r1 = await postParse({ utterance: "Gupta store ka 250rs udhaar likh do" });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.entries[0].type, "ledger");
  assert.equal(r1.data.entries[0].amount, 250);
  assert.equal(r1.data.entries[0].party, "Gupta Store");

  const r2 = await postParse({ utterance: "Gupta store ka ₹500 udhaar likh do" });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.entries[0].type, "ledger");
  assert.equal(r2.data.entries[0].amount, 500);
  assert.equal(r2.data.entries[0].party, "Gupta Store");

  const r3 = await postParse({ utterance: "5kg chawal Gupta store ko bhej do" });
  assert.equal(r3.status, 200);
  assert.deepEqual(r3.data.entries[0].items, [{ product: "chawal (rice)", quantity: 5, unit: "kg" }]);
});

// 6. Indian fractions (aadha, dedh, saadhe teen)
await test("Indian fractions aadha, dedh, saadhe teen", async () => {
  const r1 = await postParse({ utterance: "aadha kg chini Gupta store ko bhej do" });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.entries[0].items[0].quantity, 0.5);
  assert.ok(r1.data.entries[0].items[0].product.includes("chini"));

  const r2 = await postParse({ utterance: "dedh litre tel Gupta store ko bhej do" });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.entries[0].items[0].quantity, 1.5);
  assert.equal(r2.data.entries[0].items[0].unit, "litre");

  const r3 = await postParse({ utterance: "saadhe teen kg atta Sharma kirana ko bhej do" });
  assert.equal(r3.status, 200);
  assert.equal(r3.data.entries[0].items[0].quantity, 3.5);
  assert.equal(r3.data.entries[0].party, "Sharma Kirana");
});

// 7. NUM_WORDS directly before KNOWN_PRODUCTS without matching verb 'do'
await test("paanch chawal parses 5 chawal and ignores verb do", async () => {
  const { status, data } = await postParse({ utterance: "paanch chawal Gupta store ko bhej do" });
  assert.equal(status, 200);
  const e = data.entries[0];
  assert.equal(e.type, "order");
  assert.equal(e.party, "Gupta Store");
  assert.equal(e.items.length, 1);
  assert.equal(e.items[0].quantity, 5);
  assert.ok(e.items[0].product.includes("chawal"));
});

// 8. lastProduct binding across multiple <product> <qty> <unit> items
await test("lastProduct binds chawal 5 kg aur dal 2 kg", async () => {
  const { status, data } = await postParse({ utterance: "chawal 5 kg aur dal 2 kg Gupta store ko" });
  assert.equal(status, 200);
  const e = data.entries[0];
  assert.equal(e.type, "order");
  assert.equal(e.party, "Gupta Store");
  assert.deepEqual(e.items, [
    { product: "chawal (rice)", quantity: 5, unit: "kg" },
    { product: "dal", quantity: 2, unit: "kg" },
  ]);
});

// 9. Price-order misclassification fix
await test("50 rupaye ka chawal parses as order with amount 50", async () => {
  const { status, data } = await postParse({ utterance: "50 rupaye ka chawal Gupta store ko bhej do" });
  assert.equal(status, 200);
  const e = data.entries[0];
  assert.equal(e.type, "order");
  assert.equal(e.party, "Gupta Store");
  assert.equal(e.amount, 50);
  assert.equal(e.items.length, 1);
  assert.ok(e.items[0].product.includes("chawal"));
});

// 10. Ledger party extraction: amount-first + 'se' + multi-word party
await test("amount-first ledger and se postposition party extraction", async () => {
  const r1 = await postParse({ utterance: "500 rupaye ka udhaar Ramesh ka likh do" });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.entries[0].type, "ledger");
  assert.equal(r1.data.entries[0].party, "Ramesh");
  assert.equal(r1.data.entries[0].amount, 500);

  const r2 = await postParse({ utterance: "Sharma se 300 wasooli" });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.entries[0].type, "ledger");
  assert.equal(r2.data.entries[0].party, "Sharma");
  assert.equal(r2.data.entries[0].amount, 300);

  const r3 = await postParse({ utterance: "5 kg dal New Patel Mart ko bhej do" });
  assert.equal(r3.status, 200);
  assert.equal(r3.data.entries[0].party, "New Patel Mart");
});

// 11. IST dueDate
await test("kal resolves to IST tomorrow", async () => {
  const { status, data } = await postParse({ utterance: "5 kg chawal Gupta store ko kal bhej do" });
  assert.equal(status, 200);
  assert.equal(data.entries[0].dueDate, istDate(1));
});

// 12. Structured clarification merges (REC-04)
await test("clarify merge: chawal bhej do -> 5 kg -> Gupta store", async () => {
  const step1 = await postParse({ utterance: "chawal bhej do" });
  assert.equal(step1.status, 200);
  const e1 = step1.data.entries[0];
  assert.ok(e1.confidence < 0.6);

  const step2 = await postParse({
    utterance: "5 kg",
    existingEntry: { ...e1, source: "chawal bhej do" },
  });
  assert.equal(step2.status, 200);
  const e2 = step2.data.entries[0];
  assert.deepEqual(e2.items, [{ product: "chawal (rice)", quantity: 5, unit: "kg" }]);
  assert.ok(e2.missing.includes("party"));

  const step3 = await postParse({
    utterance: "Gupta store",
    existingEntry: { ...e2, source: "chawal bhej do — 5 kg" },
  });
  assert.equal(step3.status, 200);
  const e3 = step3.data.entries[0];
  assert.deepEqual(e3.items, [{ product: "chawal (rice)", quantity: 5, unit: "kg" }]);
  assert.equal(e3.party, "Gupta Store");
  assert.deepEqual(e3.missing, []);
  assert.ok(e3.confidence >= 0.6);
});

await test("clarify merge: 5 kg bhej do Gupta store ko -> chawal", async () => {
  const step1 = await postParse({ utterance: "5 kg bhej do Gupta store ko" });
  assert.equal(step1.status, 200);
  const e1 = step1.data.entries[0];
  assert.equal(e1.party, "Gupta Store");
  assert.ok(e1.missing.includes("product"));

  const step2 = await postParse({
    utterance: "chawal",
    existingEntry: { ...e1, source: "5 kg bhej do Gupta store ko" },
  });
  assert.equal(step2.status, 200);
  const e2 = step2.data.entries[0];
  assert.deepEqual(e2.items, [{ product: "chawal (rice)", quantity: 5, unit: "kg" }]);
  assert.equal(e2.party, "Gupta Store");
  assert.deepEqual(e2.missing, []);
  assert.ok(e2.confidence >= 0.6);
});

await test("clarify merge: 500 udhaar likh do -> Ramesh", async () => {
  const step1 = await postParse({ utterance: "500 udhaar likh do" });
  assert.equal(step1.status, 200);
  const e1 = step1.data.entries[0];
  assert.equal(e1.type, "ledger");
  assert.equal(e1.amount, 500);
  assert.ok(e1.missing.includes("party"));

  const step2 = await postParse({
    utterance: "Ramesh",
    existingEntry: { ...e1, source: "500 udhaar likh do" },
  });
  assert.equal(step2.status, 200);
  const e2 = step2.data.entries[0];
  assert.equal(e2.type, "ledger");
  assert.equal(e2.amount, 500);
  assert.equal(e2.party, "Ramesh");
  assert.deepEqual(e2.missing, []);
  assert.ok(e2.confidence >= 0.6);
});

await test("per-unit price phrases & Hindi dukaan/kirana-shop party parsing", async () => {
  const r1 = await postParse({
    utterance: "25 किलो राजमा चावल श्रीकांत भाई के दुकान भेज दो किलो ₹25 में",
  });
  assert.equal(r1.status, 200);
  const e1 = r1.data.entries[0];
  assert.equal(e1.type, "order");
  assert.equal(e1.ledgerAction, null);
  assert.equal(e1.amount, null);
  assert.equal(e1.party, "Shrikant Bhai Dukaan");
  assert.deepEqual(e1.items, [{ product: "rajma chawal", quantity: 25, unit: "kg" }]);
  assert.ok(e1.confidence >= 0.6);

  const r2 = await postParse({
    utterance: "25 किलो राजमा चावल श्रीकांत भाई की किराना शॉप को किलो ₹25 में भेजो",
  });
  assert.equal(r2.status, 200);
  const e2 = r2.data.entries[0];
  assert.equal(e2.party, "Shrikant Bhai Kirana Shop");
  assert.equal(e2.amount, null);
  assert.equal(e2.ledgerAction, null);

  const r3 = await postParse({ utterance: "5 kg chawal ₹25/kg Gupta store ko bhej do" });
  assert.equal(r3.status, 200);
  assert.equal(r3.data.entries[0].amount, null);
  assert.equal(r3.data.entries[0].ledgerAction, null);
  assert.equal(r3.data.entries[0].party, "Gupta Store");
});

await test("noisy ASR numbers/fragments drop bogus products and require clarification", async () => {
  const { status, data } = await postParse({
    utterance: "26 kg 4 kg, Shrikan bhai ke dhukhan bhe kilo 50 kg bhe bhezda.",
  });
  assert.equal(status, 200);
  const e = data.entries[0];
  assert.deepEqual(e.items, []);
  assert.ok(e.missing.includes("product"));
  assert.ok(e.confidence < 0.6);
  assert.ok(e.clarification.length > 0);
});

await test("Khata adjustments: range change, minus, Telugu plus cheyi, additive khata me, canonical party", async () => {
  const r1 = await postParse({ utterance: "Samir Bhai ka udhaar 49,000 se 20,000 kar do" });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.entries[0].type, "ledger");
  assert.equal(r1.data.entries[0].ledgerAction, "payment_received");
  assert.equal(r1.data.entries[0].amount, 29000);
  assert.equal(r1.data.entries[0].party, "Samir Bhai");
  assert.equal(r1.data.entries[0].balanceFrom, 49000);
  assert.equal(r1.data.entries[0].balanceTarget, 20000);

  const r2 = await postParse({ utterance: "Ashok k account me se 7000 minus kardo" });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.entries[0].type, "ledger");
  assert.equal(r2.data.entries[0].ledgerAction, "payment_received");
  assert.equal(r2.data.entries[0].amount, 7000);
  assert.equal(r2.data.entries[0].party, "Ashok");

  const r3 = await postParse({ utterance: "Khizar anna khata lo 10000 plus cheyi" });
  assert.equal(r3.status, 200);
  assert.equal(r3.data.entries[0].type, "ledger");
  assert.equal(r3.data.entries[0].ledgerAction, "credit_given");
  assert.equal(r3.data.entries[0].amount, 10000);
  assert.equal(r3.data.entries[0].party, "Khizar Anna");
  assert.equal(r3.data.entries[0].language, "telugu");

  const r4 = await postParse({
    utterance: "sameer bhai k khata me 7000",
    knownParties: [{ party: "Samir Bhai", netBalance: 20000 }],
  });
  assert.equal(r4.status, 200);
  assert.equal(r4.data.entries[0].type, "ledger");
  assert.equal(r4.data.entries[0].ledgerAction, "credit_given");
  assert.equal(r4.data.entries[0].amount, 7000);
  assert.equal(r4.data.entries[0].party, "Samir Bhai");
});

await test("Telugu & Kannada script transliteration, numerals, Khata & orders", async () => {
  const te1 = await postParse({ utterance: "రమేష్ కు 2 కిలో బియ్యం పంపండి" });
  assert.equal(te1.status, 200);
  assert.equal(te1.data.entries[0].language, "telugu");
  assert.equal(te1.data.entries[0].party, "Ramesh");
  assert.deepEqual(te1.data.entries[0].items, [{ product: "chawal (rice)", quantity: 2, unit: "kg" }]);

  const te2 = await postParse({ utterance: "ఖిజార్ అన్న ఖాతాలో 10000 ప్లస్ చేయి" });
  assert.equal(te2.status, 200);
  assert.equal(te2.data.entries[0].language, "telugu");
  assert.equal(te2.data.entries[0].ledgerAction, "credit_given");
  assert.equal(te2.data.entries[0].amount, 10000);
  assert.equal(te2.data.entries[0].party, "Khizar Anna");

  const te3 = await postParse({ utterance: "అశోక్ అకౌంట్ నుండి 7000 తీసేయి" });
  assert.equal(te3.status, 200);
  assert.equal(te3.data.entries[0].ledgerAction, "payment_received");
  assert.equal(te3.data.entries[0].amount, 7000);
  assert.equal(te3.data.entries[0].party, "Ashok");

  const kn1 = await postParse({ utterance: "ರಮೇಶ್ ಅಂಗಡಿಗೆ ೨ ಕೆಜಿ ಅಕ್ಕಿ ಕೊಡಿ" });
  assert.equal(kn1.status, 200);
  assert.equal(kn1.data.entries[0].language, "kannada");
  assert.equal(kn1.data.entries[0].party, "Ramesh Dukaan");
  assert.deepEqual(kn1.data.entries[0].items, [{ product: "chawal (rice)", quantity: 2, unit: "kg" }]);

  const kn2 = await postParse({ utterance: "ಅಶೋಕ್ ಖಾತೆಗೆ 500 ಹಾಕಿ" });
  assert.equal(kn2.status, 200);
  assert.equal(kn2.data.entries[0].language, "kannada");
  assert.equal(kn2.data.entries[0].ledgerAction, "credit_given");
  assert.equal(kn2.data.entries[0].amount, 500);
  assert.equal(kn2.data.entries[0].party, "Ashok");

  const kn3 = await postParse({ utterance: "ರಮೇಶ್ ಸಾಲ 4000 ಕಡಿಮೆ ಮಾಡಿ" });
  assert.equal(kn3.status, 200);
  assert.equal(kn3.data.entries[0].language, "kannada");
  assert.equal(kn3.data.entries[0].ledgerAction, "payment_received");
  assert.equal(kn3.data.entries[0].amount, 4000);
  assert.equal(kn3.data.entries[0].party, "Ramesh");
});

await test("Real-world kirana queries: total stocks, chawal kitna baki, unlisted SKU, party history", async () => {
  const q1 = await postParse({ utterance: "total Stocks Kithne he ?" });
  assert.equal(q1.status, 200);
  assert.equal(q1.data.entries[0].intent, "query");
  assert.equal(q1.data.entries[0].queryKind, "stock_level");
  assert.deepEqual(q1.data.entries[0].items, []);

  const q2 = await postParse({ utterance: "Chawal Kithna Baki he ?" });
  assert.equal(q2.status, 200);
  assert.equal(q2.data.entries[0].intent, "query");
  assert.equal(q2.data.entries[0].queryKind, "stock_level");
  assert.equal(q2.data.entries[0].items[0]?.product, "chawal (rice)");

  const q3 = await postParse({ utterance: "kya poha hai?" });
  assert.equal(q3.status, 200);
  assert.equal(q3.data.entries[0].intent, "query");
  assert.equal(q3.data.entries[0].queryKind, "stock_level");
  assert.equal(q3.data.entries[0].items[0]?.product, "poha");

  const q4 = await postParse({ utterance: "Gupta Store ne ab tak kya liya hai?" });
  assert.equal(q4.status, 200);
  assert.equal(q4.data.entries[0].intent, "query");
  assert.equal(q4.data.entries[0].queryKind, "party_balance");
  assert.equal(q4.data.entries[0].party, "Gupta Store");
});

console.log(`\nAll ${passed} P0 verification checks passed!`);
