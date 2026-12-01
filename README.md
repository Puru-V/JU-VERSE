# Parakh360

AI-powered pre-purchase intelligence Chrome extension (Manifest V3 Side Panel) combining **SpecPolice** (verifying marketplace specifications & packaged-food labels against official manufacturer sources), **AfterBuy** (India-calibrated 1/3/5-year ownership cost modeling with usage presets), **Trustified Lab Reports**, **Community Notes**, **Buyer Risk Alerts**, and **Compare** (same-category side-by-side decision view) across Amazon India (`amazon.in`), Flipkart (`flipkart.com`), Swiggy Instamart, and Blinkit.

## Architecture & Monorepo Structure

Modular monolith: one Chrome extension, one FastAPI backend, one Supabase PostgreSQL database, and one shared investigation engine.

```text
Parakh360/
├── extension/   # WXT + React + TypeScript + Tailwind + shadcn/ui + Zustand + Recharts
├── backend/     # Python 3.12 + FastAPI + SQLAlchemy 2.0 async + Psycopg 3 + Alembic + HTTPX
├── docs/        # Architecture and foundation notes
├── AGENTS.md    # Engineering rules and approved tech stack
└── .gitignore
```

## Prerequisites

- **Python 3.12**
- **Node.js 20+ & npm**
- **Google Chrome**
- A **Supabase PostgreSQL** database (or local PostgreSQL) for persistent investigation reuse & manufacturer caching
- A **Scrapingdog API key** (local developer key; never committed or exposed in `extension/`)
- Optional: a **Gemini API key** (`gemini-3.1-flash-lite`) for fast grounded SpecPolice verification

---

## Fresh Clone Setup

### 1. Backend Setup (`backend/`)

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Edit local untracked `backend/.env` (never commit secrets):

| Variable | Required? | Default / Example | Purpose |
| :--- | :--- | :--- | :--- |
| `SCRAPINGDOG_API_KEY` | **Required** for live investigations | *(your key)* | Live marketplace scraping & official manufacturer discovery |
| `DATABASE_URL` | **Required** for persistence & Supabase reuse | `postgresql+psycopg://postgres.<ref>:<pass>@...pooler.supabase.com:5432/postgres?sslmode=require` | Supabase PostgreSQL connection string (`postgresql+psycopg://` scheme; falls back to in-memory store if omitted) |
| `GEMINI_API_KEY` | **Recommended** (optional) | *(your key)* | Preferred grounded LLM reviewer for SpecPolice (`gemini-3.1-flash-lite`); falls back to deterministic verification when unset |
| `DB_DISABLE_PREPARED_STATEMENTS` | Optional | `true` | Keep `true` when using Supabase Transaction Pooler (port `6543`) |
| `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` | Optional | `5` / `5` | Small async connection pool sizing |
| `SPECPOLICE_ENABLE_LLM` | Optional | `true` | Set `false` to force deterministic-only SpecPolice verification |
| `GEMINI_MODEL` | Optional | `gemini-3.1-flash-lite` | Gemini model ID used by the LLM adapter |
| `INVESTIGATION_TTL_HOURS` | Optional | `24` | Freshness window for reusing saved product investigations |
| `MANUFACTURER_CACHE_TTL_HOURS` | Optional | `168` | Freshness window (7 days) for cached official manufacturer specs |
| `INVESTIGATION_TIMEOUT_SECONDS` | Optional | `90` | Timeout before an in-progress investigation is marked failed |
| `HOST` / `PORT` | Optional | `127.0.0.1` / `8000` | Local FastAPI bind address |

> **Tip:** If your Supabase password has special characters, URL-encode it and do not include literal square brackets `[` `]`.

### 2. Run Supabase Database Migration

From `backend/` with `.venv` active and `DATABASE_URL` set in `backend/.env`:

```bash
alembic upgrade head
```

This creates the core `investigations` and `cache_entries` tables (`0001_phase2_investigation_core`).

### 3. Start the FastAPI Backend

```bash
cd backend
.venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Verify locally:
- `GET http://127.0.0.1:8000/health` → `{"status": "ok", ...}`
- `GET http://127.0.0.1:8000/api/v1/status` → confirms `database.status: "connected"` and `scrapingdog.configured: true`

### 4. Build & Load the Chrome Extension (`extension/`)

```bash
cd extension
npm install
cp .env.example .env
npm run build
```

**Load unpacked in Chrome (first time):**
1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select `extension/.output/chrome-mv3`.
4. Pin **Parakh360** to the Chrome toolbar and click its icon to open the side panel (`API online` should appear in the header).

**Reload after code changes:**
1. Re-run `npm run build` in `extension/`.
2. Open `chrome://extensions` and click the **Reload (↻)** icon on the **Parakh360** card.
3. Reopen or refresh the side panel.

---

## Short Demo Walkthrough

1. **Check a product:** Open any supported Amazon India (`amazon.in/dp/...`), Flipkart (`flipkart.com/.../p/...`), Swiggy Instamart, or Blinkit product page and click **Check** in the Parakh360 side panel.
   - Re-checking the same product within 24 hours reuses the saved database result instantly with zero Scrapingdog credits.
   - On Instamart and Blinkit, Parakh360 silently detects your active delivery location/PIN from the page (with an inline manual PIN override if needed).
2. **Review Overview (`Overview` tab):** Inspect the verdict summary, 3-tier **Buyer Risk Alert** (when verified discrepancies or corroborated scam/counterfeit reports exist), and inline **Manufacturer Evidence / Pack & Nutrition Profile** with 2–3 line expandable summaries and official source links.
3. **Explore Ownership Costs or Lab Reports (`Costs` / `Lab` tab):**
   - **Electronics & Appliances (`Costs` tab):** Switch between **Light**, **Moderate**, and **Heavy** usage presets to recalculate 1-, 3-, and 5-year Indian ownership costs instantly (0 extra API calls), plus a personal adapter toggle when chargers are sold separately.
   - **Packaged Food (`Lab` tab):** Inspect independent blind-tested **Trustified** lab reports (batch status, laboratory, report date, and tested parameters) strictly separated from manufacturer label verification.
4. **Check Buyer Sentiment (`Community` tab):** Browse public **Reddit and X** buyer discussions, positives, watch-outs, and cited post links.
5. **Compare Products (`Compare` tab):**
   - Select 2–3 checked products in the **same category** (strictly isolating tech/appliances from packaged food).
   - Review the **Takeaway**, upfront vs. 3-year ownership cost cards (or nutrition, pack size & lab status for packaged food), category-prioritized **Key specs**, and expandable full details.

---

## Running Tests & Checks

**Backend (`backend/`):**
```bash
cd backend
.venv/bin/pytest -v
```

**Extension (`extension/`):**
```bash
cd extension
npm test
npm run typecheck
npm run build
```

See [docs/foundation.md](docs/foundation.md) for API contracts and early foundation notes.
