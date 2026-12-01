# Parakh360 — Engineering & Agent Guidelines

## Project Overview
Parakh360 is a single AI-powered Chrome extension combining:
- **SpecPolice**: Verifies marketplace product specifications against official manufacturer information.
- **AfterBuy**: Estimates long-term ownership costs of products.
- Supporting capabilities: intelligent usage presets, side-by-side product comparison, and intelligent investigation reuse.

Architecture: **Modular monolith** (one Chrome extension, one FastAPI backend, one Supabase PostgreSQL database, one shared investigation engine).

## Approved Tech Stack
- **Extension (`extension/`)**: WXT + Manifest V3, React + TypeScript, Tailwind CSS + shadcn/ui, Lucide React, Recharts, Zustand, Chrome Storage / Tabs / Side Panel APIs, Vitest, npm (`package-lock.json`).
- **Backend (`backend/`)**: Python 3.12, FastAPI + Uvicorn (`localhost:8000`), HTTPX + asyncio, Pydantic + pydantic-settings, BeautifulSoup + lxml, Tenacity, python-dotenv, Pytest (`pytest-asyncio`), `venv` + pinned `requirements.txt`.
- **Database**: Supabase PostgreSQL, SQLAlchemy 2.0 (async engine), Psycopg 3 (async sessions), Alembic, JSONB, PostgreSQL-based TTL caching.
- **AI & Web Data**: Scrapingdog APIs (single `SCRAPINGDOG_API_KEY` per developer locally), Gemini API fallback, lightweight provider-independent LLM adapter.

## Strict Development Rules
1. Never hardcode or commit API keys, database URLs, or secrets. Keep secrets exclusively in local untracked `backend/.env`.
2. Never expose external API credentials in `extension/`.
3. Do not introduce unapproved technologies or infrastructure (no Redis, Celery, Docker, etc.).
4. Never fabricate API responses, product findings, or test results.
5. Never share SQLAlchemy async sessions across concurrent tasks; use small connection pools and per-request sessions.
6. Validate supported Amazon India (`amazon.in`) and Flipkart (`flipkart.com`) product-detail URLs strictly on both frontend and backend.
7. Do not push directly to `main` without approval. Work on feature branches.
8. Run automated tests and build checks before claiming completion.
