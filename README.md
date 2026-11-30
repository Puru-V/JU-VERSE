# JU-VERSE

AI-powered Chrome extension for product specification verification (**SpecPolice**), ownership-cost analysis (**AfterBuy**), and intelligent product comparison using Scrapingdog.

## Monorepo Structure

```text
JU-VERSE/
├── extension/   # WXT + React + TypeScript + Tailwind + shadcn/ui (Manifest V3 Side Panel)
├── backend/     # Python 3.12 + FastAPI + SQLAlchemy 2.0 async + Psycopg 3 + Alembic + HTTPX
├── docs/        # Architecture and local runbook documentation
├── AGENTS.md    # Engineering rules and approved stack
└── .gitignore
```

## Quick Start (Local Development)

### 1. Backend (`localhost:8000`)

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Optional: add DATABASE_URL and SCRAPINGDOG_API_KEY to backend/.env
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Verify:
- `GET http://127.0.0.1:8000/health`
- `GET http://127.0.0.1:8000/api/v1/status`
- `POST http://127.0.0.1:8000/api/v1/products/validate`

Run backend tests:
```bash
cd backend
source .venv/bin/activate
pytest
```

### 2. Chrome Extension (Developer Mode)

```bash
cd extension
npm install
cp .env.example .env
npm run build
```

Load in Chrome:
1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select `extension/.output/chrome-mv3`
4. Open an Amazon India (`amazon.in`) or Flipkart (`flipkart.com`) product page and click the JU-VERSE toolbar icon to open the side panel.

Run extension tests & typechecks:
```bash
cd extension
npm test
npm run typecheck
npm run build
```

See [docs/foundation.md](docs/foundation.md) for API contracts, environment variables, and Phase 0/1 verification notes.
