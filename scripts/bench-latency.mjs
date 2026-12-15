#!/usr/bin/env node
// Latency benchmark harness: fires N=30 varied utterances at POST /api/parse
// and reports min / p50 / p95 / p99 / max for Local mode (and Model mode if API key set).
// Usage: node scripts/bench-latency.mjs [baseUrl]

const base = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");

const UTTERANCES = [
  "5 kg chawal Gupta store ko bhej do",
  "Sharma kirana se 300 wasooli",
  "2 packet dove aur 3 dibbi surf Mehta store ko bhej do",
  "chawal bhej do",
  "Gupta store ka 250 rs udhaar likh do",
  "10 kg chini Patel mart ko kal bhej do",
  "५ किलो चावल गुप्ता स्टोर को भेज दो",
  "Gupta store ge 5 kg akki kalisi",
  "ಗುಪ್ತಾ ಸ್ಟೋರ್ ಗೆ 3 ಕಿಲೋ ಸಕ್ಕರೆ ಕೊಡಿ",
  "சர்மா ஸ்டோர் 4 கிலோ பருப்பு அனுப்புங்க",
  "Reddy kirana ki 3 kg biyyam pampandi",
  "शर्मा स्टोर ला 2 किलो साखर पाठवा",
  "send 2 kg rice and 1 litre oil to Patel Mart",
  "Gupta store ka kitna baki hai?",
  "Chawal kitna bacha hai?",
  "Aaj ki total sale aur hisaab batao",
  "Gupta store ko 5 kg chawal udhaar pe bhej do",
  "Shyam Trader ke liye 5 peti oil add karo aur Suresh ka 500 udhaar likho",
  "aadha kg chini Gupta store ko bhej do",
  "saadhe teen kg chawal Patel Mart ko bhej do",
  "Ramesh se 500 mila",
  "1 kg Tata namak Sharma kirana ko bhej do",
  "2 packet Amul butter Patel Mart ko bhej do",
  "bees kg chini Reddy store ko bhej do",
  "char dibbi ghee Nair traders ko bhej do",
  "Patel mart 3 kg sakkarai anuppunga",
  "Gupta store ki 2 kg pappu pampandi",
  "Verma store 2 kg sakhar dya",
  "received 400 from Sharma kirana",
  "give 500 rupees credit to Gupta store",
];

function pct(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function summarize(values) {
  const s = [...values].sort((a, b) => a - b);
  return {
    min: s[0] ?? 0,
    p50: pct(s, 50),
    p95: pct(s, 95),
    p99: pct(s, 99),
    max: s[s.length - 1] ?? 0,
  };
}

async function runBatch(label, apiKey) {
  const serverMsList = [];
  const rttMsList = [];
  let tokenTotal = 0;
  let tokenSamples = 0;
  let modelHits = 0;
  let degradedHits = 0;

  for (const utterance of UTTERANCES) {
    const t0 = performance.now();
    const headers = { "Content-Type": "application/json" };
    if (apiKey) headers["x-api-key"] = apiKey;
    const res = await fetch(`${base}/api/parse`, {
      method: "POST",
      headers,
      body: JSON.stringify(apiKey ? { utterance, budgetMs: 15000 } : { utterance }),
    });
    const rttMs = Math.round(performance.now() - t0);
    if (!res.ok) {
      throw new Error(`${label} failed (${res.status}) on "${utterance}"`);
    }
    const hdr = Number(res.headers.get("x-parse-ms"));
    const body = await res.json();
    const srvMs = Number.isFinite(hdr) ? hdr : (body.durationMs ?? rttMs);
    serverMsList.push(srvMs);
    rttMsList.push(rttMs);
    if (body.mode === "model") modelHits += 1;
    if (body.degraded) degradedHits += 1;
    if (body.usage?.promptTokens || body.usage?.completionTokens) {
      tokenTotal += (body.usage.promptTokens || 0) + (body.usage.completionTokens || 0);
      tokenSamples += 1;
    }
  }

  const srvStats = summarize(serverMsList);
  const rttStats = summarize(rttMsList);
  console.log(`\n=== ${label} (N=${UTTERANCES.length}) ===`);
  console.log("Metric         | min   | p50   | p95   | p99   | max");
  console.log(
    `Server X-Parse | ${String(srvStats.min).padStart(3)}ms | ${String(srvStats.p50).padStart(3)}ms | ${String(srvStats.p95).padStart(3)}ms | ${String(srvStats.p99).padStart(3)}ms | ${String(srvStats.max).padStart(3)}ms`,
  );
  console.log(
    `Client RTT     | ${String(rttStats.min).padStart(3)}ms | ${String(rttStats.p50).padStart(3)}ms | ${String(rttStats.p95).padStart(3)}ms | ${String(rttStats.p99).padStart(3)}ms | ${String(rttStats.max).padStart(3)}ms`,
  );
  if (apiKey) {
    console.log(`Modes: ${modelHits} model, ${degradedHits} local-fallback`);
  }
  if (tokenSamples > 0) {
    console.log(`Avg tokens/utterance: ${Math.round(tokenTotal / tokenSamples)}`);
  }
}

await runBatch("Local Mode (zero-key local-nlu parser)", "");

const envKey =
  process.env.GROQ_API_KEY ||
  process.env.GEMINI_API_KEY ||
  process.env.OPENAI_API_KEY ||
  "";
if (envKey) {
  await runBatch("Model Mode (live API key)", envKey);
} else {
  console.log("\n(Skipped live Model Mode bench — no GROQ_API_KEY/GEMINI_API_KEY/OPENAI_API_KEY in env)");
}
