# VyaparVani Desk — Atlassian Forge App (Codegeist 2026)

**Track:** Apps for Specialized Industries (+ Best Rovo Agents & Best Atlassian MCP App)  
**Theme:** *Build with Context. Ship with Confidence.*

VyaparVani Desk brings a voice-first, 7-language Indian retail, Kirana, and FMCG distributor operations workspace directly into **Jira** and **Atlassian Rovo**.

---

## Included Forge Modules (`manifest.yml`)

| Module | Key | Capability |
|---|---|---|
| `jira:projectPage` | `vyaparvani-counter-page` | Full Neo-Pop + Minimalism 4-tab Counter (`Hisaab`, `Khaata`, `Stock`, `Setup`), microphone VAD capture across 7 languages, printable Kaccha Bill / PNG export, customer-sorted MTD ledger, and 1-tap Jira sync. |
| `jira:issuePanel` | `vyaparvani-issue-panel` | Reads active Jira issue context (`party-*` labels & summary), surfaces pending customer Khata credit & MTD billing, detects credit threshold risk, and logs orders or Wasooli payments directly as ADF issue comments. |
| `rovo:agent` | `vyaparvani-distributor-agent` | **VyaparVani Desk** Rovo agent fluent in Hinglish, Hindi, Kannada, Tamil, Telugu, Marathi, and English commerce utterances. |
| `rovo:mcp` | `vyaparvani-commerce-mcp` | **VyaparVani Commerce MCP** exposing all 5 commerce & Jira actions over Model Context Protocol. |
| `action` (×5) | `parse-distributor-utterance`, `get-party-khata-context`, `check-sku-stock`, `create-jira-order`, `record-wasooli-or-restock` | Structured actions backed by shared `src/lib/*` deterministic parser, `@forge/kvs`, and Jira REST v3 (`/rest/api/3/issue`, `/rest/api/3/search/jql`, `/comment`). |

---

## Local Verification (No Atlassian Login Needed)

From the repository root using **Node.js 22 LTS** (or Node 24 LTS):

```bash
npm --prefix forge-app install
npm --prefix forge-app/custom-ui install
npm --prefix forge-app run build
npm --prefix forge-app test
```

Run the Playwright E2E suite against the compiled Custom UI build:

```bash
npm --prefix forge-app/custom-ui run preview -- --host 127.0.0.1 --port 4173 --strictPort &
node scripts/test-forge-ui.mjs http://127.0.0.1:4173
```

---

## Deploy & Install to Atlassian Cloud (Codegeist 2026 Judge Link)

1. Use **Node 22.x** (`22.23.4+`) or **24.x** (`24.22.1+`) with `@forge/cli`:
   ```bash
   cd forge-app
   npm install && npm --prefix custom-ui install
   npm run build
   forge login
   ```
2. Register this app to your Atlassian Developer account (updates `app.id` in `manifest.yml`), lint, and deploy:
   ```bash
   forge register
   forge lint
   forge deploy
   ```
3. Optional: enable optional Groq server-side LLM speedup (works zero-key without this via the deterministic 7-language engine):
   ```bash
   forge variables set --encrypt GROQ_API_KEY <your-groq-key>
   ```
4. Install onto your Atlassian Cloud Developer Site (`Jira` + `Rovo` enabled) and enable sharing for judges:
   ```bash
   forge install --product jira --site <your-site>.atlassian.net
   ```
   Then generate the **installation link** in the Atlassian Developer Console under **Distribution** so Codegeist judges can install and test immediately in their own Jira site.
