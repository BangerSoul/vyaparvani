#!/usr/bin/env node
// End-to-end audio evaluation harness for VyaparVani.
// Usage:
//   node scripts/eval-audio.mjs --transcripts [baseUrl]   # skips /api/transcribe, checks clips + manifest parse
//   GROQ_API_KEY=... node scripts/eval-audio.mjs [baseUrl] # sends audio clips -> /api/transcribe -> /api/parse

import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
let useTranscriptsOnly = false;
let base = "http://127.0.0.1:3000";

for (const arg of args) {
  if (arg === "--transcripts") useTranscriptsOnly = true;
  else if (!arg.startsWith("--")) base = arg.replace(/\/$/, "");
}

const apiKey =
  process.env.GROQ_API_KEY ||
  process.env.GEMINI_API_KEY ||
  process.env.OPENAI_API_KEY ||
  "";

if (!useTranscriptsOnly && !apiKey) {
  console.error(
    "ERROR: Real audio mode requires GROQ_API_KEY, GEMINI_API_KEY, or OPENAI_API_KEY (or pass --transcripts for offline CI mode).",
  );
  process.exit(1);
}

const manifestPath = path.resolve("eval/audio/manifest.json");
const manifestDir = path.dirname(manifestPath);
const summaryOutPath = path.join(manifestDir, "last-run.json");
const clips = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

function getIstDate(daysAhead = 0) {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const dayMs = 24 * 60 * 60 * 1000;
  return new Date(Date.now() + istOffsetMs + daysAhead * dayMs).toISOString().slice(0, 10);
}

function resolveDueDate(val) {
  if (typeof val !== "string") return "";
  const m = /^IST\+(\d+)$/.exec(val.trim());
  return m ? getIstDate(Number(m[1])) : val;
}

function normProduct(p) {
  return String(p ?? "")
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function checkOne(got, exp, label = "") {
  const diffs = [];
  const prefix = label ? `${label} ` : "";

  if (exp.intent !== undefined && (got?.intent ?? "entry") !== exp.intent) {
    diffs.push(`${prefix}intent: expected ${JSON.stringify(exp.intent)}, got ${JSON.stringify(got?.intent ?? "entry")}`);
  }
  if (exp.queryKind !== undefined && (got?.queryKind ?? null) !== exp.queryKind) {
    diffs.push(`${prefix}queryKind: expected ${JSON.stringify(exp.queryKind)}, got ${JSON.stringify(got?.queryKind ?? null)}`);
  }
  if (exp.billToKhata !== undefined && Boolean(got?.billToKhata) !== Boolean(exp.billToKhata)) {
    diffs.push(`${prefix}billToKhata: expected ${Boolean(exp.billToKhata)}, got ${Boolean(got?.billToKhata)}`);
  }
  if ((got?.type ?? null) !== (exp.type ?? null)) {
    diffs.push(`${prefix}type: expected ${JSON.stringify(exp.type ?? null)}, got ${JSON.stringify(got?.type ?? null)}`);
  }
  if (exp.ledgerAction !== undefined && (got?.ledgerAction ?? null) !== exp.ledgerAction) {
    diffs.push(`${prefix}ledgerAction: expected ${JSON.stringify(exp.ledgerAction)}, got ${JSON.stringify(got?.ledgerAction ?? null)}`);
  }
  if (exp.party !== undefined && (got?.party ?? "").toLowerCase() !== exp.party.toLowerCase()) {
    diffs.push(`${prefix}party: expected ${JSON.stringify(exp.party)}, got ${JSON.stringify(got?.party ?? "")}`);
  }
  if (exp.dueDate !== undefined) {
    const expDue = resolveDueDate(exp.dueDate);
    if ((got?.dueDate ?? "") !== expDue) {
      diffs.push(`${prefix}dueDate: expected ${JSON.stringify(expDue)}, got ${JSON.stringify(got?.dueDate ?? "")}`);
    }
  }
  if (exp.amount !== undefined && (got?.amount ?? null) !== exp.amount) {
    diffs.push(`${prefix}amount: expected ${JSON.stringify(exp.amount)}, got ${JSON.stringify(got?.amount ?? null)}`);
  }
  if ((got?.confidence < 0.6) !== !!exp.needsClarification) {
    diffs.push(`${prefix}needsClarification: expected ${!!exp.needsClarification}, got confidence=${got?.confidence}`);
  }

  const gotItems = (got?.items ?? []).map((it) => [normProduct(it.product), it.quantity, it.unit || ""]);
  const expItems = (exp.items ?? []).map((it) => [normProduct(it[0]), it[1], it[2] || ""]);
  if (JSON.stringify(gotItems) !== JSON.stringify(expItems)) {
    diffs.push(`${prefix}items: expected ${JSON.stringify(expItems)}, got ${JSON.stringify(gotItems)}`);
  }
  return diffs;
}

function check(got, exp) {
  const entries = Array.isArray(got?.entries) ? got.entries : [got];
  if (exp.multi) {
    if (entries.length !== exp.multi.length) {
      return [`entries.length: expected ${exp.multi.length}, got ${entries.length}`];
    }
    return exp.multi.flatMap((e, i) => checkOne(entries[i], e, `[${i}]`));
  }
  if (entries.length !== 1) return [`entries.length: expected 1, got ${entries.length}`];
  return checkOne(entries[0], exp);
}

function computeWer(refText, hypText) {
  const tokenize = (s) =>
    s
      .toLowerCase()
      .replace(/[.,!?।॥]/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  const r = tokenize(refText);
  const h = tokenize(hypText);
  if (r.length === 0) return h.length === 0 ? 0 : 1;

  const dp = Array.from({ length: r.length + 1 }, () => new Array(h.length + 1).fill(0));
  for (let i = 0; i <= r.length; i++) dp[i][0] = i;
  for (let j = 0; j <= h.length; j++) dp[0][j] = j;
  for (let i = 1; i <= r.length; i++) {
    for (let j = 1; j <= h.length; j++) {
      const cost = r[i - 1] === h[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return Number((dp[r.length][h.length] / r.length).toFixed(4));
}

function mimeFromFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".mp4" || ext === ".m4a") return "audio/mp4";
  if (ext === ".ogg") return "audio/ogg";
  if (ext === ".webm") return "audio/webm";
  return "audio/wav";
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

const results = [];
let passCount = 0;

for (const clip of clips) {
  const clipPath = path.join(manifestDir, clip.file);
  if (!fs.existsSync(clipPath) || fs.statSync(clipPath).size <= 0) {
    results.push({
      id: clip.id,
      language: clip.language,
      synthetic: Boolean(clip.synthetic),
      ok: false,
      wer: null,
      asrMs: 0,
      parseMs: 0,
      totalMs: 0,
      diffs: [`Missing or empty audio file: ${clip.file}`],
    });
    continue;
  }

  const totalStart = performance.now();
  let spokenText = clip.transcript;
  let asrMs = 0;
  let wer = null;
  let errMsg = null;

  try {
    if (!useTranscriptsOnly) {
      const bytes = fs.readFileSync(clipPath);
      const form = new FormData();
      form.append(
        "audio",
        new Blob([bytes], { type: mimeFromFile(clipPath) }),
        path.basename(clipPath),
      );
      const t0 = performance.now();
      const asrRes = await fetch(`${base}/api/transcribe`, {
        method: "POST",
        headers: { "x-api-key": apiKey },
        body: form,
      });
      asrMs = Math.round(performance.now() - t0);
      if (!asrRes.ok) {
        throw new Error(`/api/transcribe HTTP ${asrRes.status}`);
      }
      const asrJson = await asrRes.json();
      spokenText = asrJson.text || "";
      wer = computeWer(clip.transcript, spokenText);
    }

    const p0 = performance.now();
    const parseHeaders = { "Content-Type": "application/json" };
    if (!useTranscriptsOnly && apiKey) parseHeaders["x-api-key"] = apiKey;
    const parseRes = await fetch(`${base}/api/parse`, {
      method: "POST",
      headers: parseHeaders,
      body: JSON.stringify(
        !useTranscriptsOnly && apiKey
          ? { utterance: spokenText, budgetMs: 15000 }
          : { utterance: spokenText },
      ),
    });
    const parseMs = Math.round(performance.now() - p0);
    if (!parseRes.ok) throw new Error(`/api/parse HTTP ${parseRes.status}`);
    const parsed = await parseRes.json();
    const totalMs = Math.round(performance.now() - totalStart);
    const diffs = check(parsed, clip.expected);
    const ok = diffs.length === 0;
    if (ok) passCount++;

    results.push({
      id: clip.id,
      language: clip.language,
      synthetic: Boolean(clip.synthetic),
      ok,
      transcript: spokenText,
      wer,
      asrMs,
      parseMs,
      totalMs,
      diffs,
    });
  } catch (err) {
    errMsg = err instanceof Error ? err.message : String(err);
    results.push({
      id: clip.id,
      language: clip.language,
      synthetic: Boolean(clip.synthetic),
      ok: false,
      transcript: spokenText,
      wer,
      asrMs,
      parseMs: 0,
      totalMs: Math.round(performance.now() - totalStart),
      diffs: [errMsg],
    });
  }
}

for (const r of results) {
  const werLabel = r.wer === null ? "WER=n/a(--transcripts)" : `WER=${(r.wer * 100).toFixed(1)}%`;
  console.log(
    `${r.ok ? "PASS" : "FAIL"}  ${r.id.padEnd(18)} [${r.language.padEnd(8)}] ${werLabel} total=${r.totalMs}ms${r.synthetic ? " (synthetic)" : ""}`,
  );
  if (!r.ok) {
    for (const d of r.diffs) console.log(`      diff: ${d}`);
  }
}

const totals = results.map((r) => r.totalMs).sort((a, b) => a - b);
const p50 = percentile(totals, 50);
const p95 = percentile(totals, 95);
const werVals = results.map((r) => r.wer).filter((v) => typeof v === "number");
const avgWer =
  werVals.length > 0
    ? Number((werVals.reduce((a, b) => a + b, 0) / werVals.length).toFixed(4))
    : null;

const summary = {
  generatedAt: new Date().toISOString(),
  mode: useTranscriptsOnly ? "transcripts" : "audio-asr",
  total: results.length,
  passed: passCount,
  accuracyPct: results.length > 0 ? Math.round((passCount / results.length) * 100) : 0,
  avgWer,
  latencyP50Ms: p50,
  latencyP95Ms: p95,
  clips: results,
};
fs.writeFileSync(summaryOutPath, JSON.stringify(summary, null, 2) + "\n", "utf8");

console.log(
  `\nAudio eval (${summary.mode}): ${passCount}/${results.length} parse accuracy (${summary.accuracyPct}%), avgWER=${avgWer === null ? "n/a" : (avgWer * 100).toFixed(1) + "%"}, p50=${p50}ms, p95=${p95}ms`,
);
console.log(`Summary written to ${path.relative(process.cwd(), summaryOutPath)}`);
process.exitCode = passCount === results.length ? 0 : 1;
