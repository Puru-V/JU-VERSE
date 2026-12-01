# Parakh360 — Phase 0 & Phase 1 Foundation Notes

## Scope
Phase 0 & Phase 1 establish the verified monorepo foundation:
- Chrome Manifest V3 side-panel extension with active-tab URL detection for Amazon India and Flipkart product pages.
- Local FastAPI backend (`localhost:8000`) with async SQLAlchemy 2.0 + Psycopg 3 + Alembic setup and an extensible async HTTPX Scrapingdog client.
- Verified extension-to-backend communication via `GET /health`, `GET /api/v1/status`, and `POST /api/v1/products/validate`.

Full SpecPolice, AfterBuy, and comparison engines are intentionally deferred to subsequent phases.

## URL Validation Contract (Frontend & Backend)
Only **product-detail pages** are accepted:
- **Amazon India**: `amazon.in`, `www.amazon.in`, `m.amazon.in` with `/dp/<10-char-ASIN>`, `/gp/product/<10-char-ASIN>`, or `/gp/aw/d/<10-char-ASIN>`.
- **Flipkart**: `flipkart.com`, `www.flipkart.com`, `dl.flipkart.com` with `/<slug>/p/<item-id>` or `/p/<item-id>`.

Homepages, search results, category listings, non-India Amazon domains, and all other domains are rejected.

## Initial API Endpoints
- `GET /health`: Fast liveness check (no external or DB calls).
- `GET /api/v1/status`: Reports service metadata, database configuration/connectivity status, and Scrapingdog configuration status (boolean only; never exposes secrets).
- `POST /api/v1/products/validate`: Accepts `{ "url": "https://..." }`, validates strictly on the backend, and returns normalized `{ supported, marketplace, product_id, canonical_url, message }`.

## Environment Variables (`backend/.env`)
- `DATABASE_URL`: Supabase PostgreSQL URL using Psycopg 3 driver (`postgresql+psycopg://...`). Use Session Pooler (port `5432`) for Alembic migrations. For Transaction Pooler (port `6543`), keep `DB_DISABLE_PREPARED_STATEMENTS=true`.
- `SCRAPINGDOG_API_KEY`: Single developer Scrapingdog key. Never committed or exposed to the extension.
- `GEMINI_API_KEY`: Reserved placeholder for Phase 2+.

## Zero-Credit Scrapingdog Credential Check
Run manually only when `SCRAPINGDOG_API_KEY` is configured in `backend/.env`:
```bash
cd backend
source .venv/bin/activate
python -m app.clients.scrapingdog
```
This calls Scrapingdog's `/account` endpoint, which validates the key without consuming scraping credits.
