# VyaparVani Desk — Atlassian Forge App (Codegeist 2026)

**Track:** Apps for Specialized Industries (+ Best Rovo Agents & Best Atlassian MCP App)  
**Theme:** *Build with Context. Ship with Confidence.*

VyaparVani Desk brings a voice-first, 7-language Indian retail, Kirana, and FMCG distributor operations workspace directly into **Jira** and **Atlassian Rovo** — sharing `src/lib/*` and `src/components/*` with the standalone Stitch Warm Ledger web app (`vite.config.ts` `@/` alias).

---

## Included Forge Modules (`manifest.yml`)

| Module | Key | Capability |
|---|---|---|
| `jira:globalPage` | `vyaparvani-global-page` | Standalone top-level Jira navigation entry launching the full counter workspace. |
| `jira:projectPage` | `vyaparvani-counter-page` | Stitch Warm Ledger 4-tab Counter (`Hisaab`, `Khaata`, `Stock`, `Setup`) with Dark Mode toggle (`theme`), Guide modal, `HeldBillsBar` parallel bills, mic VAD capture across 7 languages, scannable UPI QR Kaccha Bill (`58mm`/`80mm`/PNG), `computeConfirmedOrderValue` MTD summary, Local Ask AI RAG, and 1-tap Jira sync. |
| `jira:issuePanel` | `vyaparvani-issue-panel` | Reads active Jira issue context (`party-*` labels & summary), surfaces pending customer Khata credit & dynamic month Billing/Wasooli, detects credit threshold risk, and logs orders or Wasooli payments as ADF issue comments (with print-isolated `BillModal`). |
| `rovo:agent` | `vyaparvani-distributor-agent` | **VyaparVani Desk** Rovo agent fluent in Hinglish, Hindi, Kannada, Tamil, Telugu, Marathi, and English commerce utterances. |
| `rovo:mcp` | `vyaparvani-commerce-mcp` | **VyaparVani Commerce MCP** exposing all 5 commerce & Jira actions over Model Context Protocol. |
| `action` (×5) | `parse-distributor-utterance`, `get-party-khata-context`, `check-sku-stock`, `create-jira-order`, `record-wasooli-or-restock` | Structured actions backed by `src/lib/local-nlu.ts`, `src/lib/local-ask-ai.ts`, `@forge/kvs`, and Jira REST v3 (`/rest/api/3/issue`, `/rest/api/3/search/jql`, `/comment`). |

---

## Local Verification (No Atlassian Login Needed)

From the repository root using **Node.js 22 LTS** (`22.24.0`):

```bash
npm --prefix forge-app install
npm --prefix forge-app/custom-ui install
npm --prefix forge-app test
npm --prefix forge-app run typecheck
npm --prefix forge-app/custom-ui run typecheck
npm --prefix forge-app run build
```

Run the Playwright E2E suite against the compiled Custom UI build:

```bash
npm --prefix forge-app/custom-ui run preview -- --host 127.0.0.1 --port 4173 --strictPort &
node scripts/test-forge-ui.mjs http://127.0.0.1:4173
```

---

## Deploy & Install to Atlassian Cloud

1. Use **Node 22.x** with `@forge/cli`:
   ```bash
   cd forge-app
   npm install && npm --prefix custom-ui install
   npm run build
   forge login
   ```
2. Lint, deploy to `production` (and/or `development`), and install onto your Jira site:
   ```bash
   forge lint
   forge deploy -e production
   forge install --product jira --site <your-site>.atlassian.net --environment production
   ```
3. Optional: set `GROQ_API_KEY` encrypted on Forge for server-side LLM speedup (works zero-key offline via `local-nlu` and `@forge/kvs`):
   ```bash
   forge variables set --encrypt GROQ_API_KEY <your-groq-key>
   ```
