# FolioBrief — Private Document Intelligence & Grounded RAG Workspace

FolioBrief is a full-stack TypeScript application built with a **Next.js App Router + Tailwind CSS** frontend (`frontend/`) and a **separate Express.js** backend service (`backend/`). Users can upload private documents (PDF, DOCX, TXT, MD, CSV, JSON, HTML), manage version replacements safely, inspect extracted tables, and ask questions grounded strictly in active documents with page-level citations.

---

## Architecture & Tech Stack

### 1. Separated Frontend & Backend Services
- **Frontend (`frontend/`)**: Next.js 16 App Router + React 19 + TypeScript + Tailwind CSS v4
  - Public routes: `/` (Landing Page), `/login`, `/signup`
  - Authenticated workspace routes: `/dashboard`, `/documents`, `/documents/[id]`, `/chat`, `/settings`, `/profile`, `/dev/monitor` (developer diagnostics, excluded from user-facing sidebar)
  - API boundary: `frontend/src/lib/api.ts` targets `NEXT_PUBLIC_API_URL` (for split-origin Cloud Run deployments with `credentials: 'include'` and Bearer fallback) or routes `/api/*` via `frontend/next.config.ts` rewrites to `BACKEND_INTERNAL_URL` in local dev.
- **Backend (`backend/`)**: Standalone Express 4 + TypeScript API server (`backend/src/server.ts`, `backend/src/app.ts`)
  - Runs independently on port `4000` (`BACKEND_PORT`) with zero Vite or frontend HTML serving.
  - Strict CORS allowlist (`FRONTEND_ORIGIN` / `APP_URL`, `credentials: true`), Zod validation, centralized error middleware, and `/api/health` database + storage readiness probe.
  - Domain routers: `/api/auth`, `/api/documents`, `/api/conversations`, `/api/dashboard`, `/api/monitor`.

### 2. Persistent Database & Object Storage
- **Production (`NODE_ENV=production`)**: Fail-fast startup checks enforce:
  - `DATABASE_URL` → **PostgreSQL + `pgvector`** (`backend/src/db/postgres.ts`, schema in `backend/src/db/migrations/001_init.sql` with HNSW vector index on `vector(3072)` and `tsvector` GIN full-text index).
  - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` → **Private Supabase Storage** (`backend/src/storage/supabase.ts`) storing files under `users/<userId>/documents/<documentId>/v<version>/<versionId>.<ext>` with short-lived owner-authorized signed download URLs or proxied downloads.
  - `SESSION_SECRET` (at least 32 characters).
- **Local Development / Test Fallback (`NODE_ENV !== 'production'`)**: When `DATABASE_URL` and `SUPABASE_*` are unset, FolioBrief uses Node 22 built-in SQLite (`data/foliobrief.db`) and local confined storage (`data/uploads/<userId>/`) so `npm run dev` and `npm test` run cleanly offline.

### 3. RAG Pipeline, Versioning & Hard Deletion (`backend/src/`)
- **Pre-Storage Signature Validation (`backend/src/storage/validation.ts`)**: Rejects unsupported extensions, empty files, oversized payloads, invalid `%PDF-` / DOCX ZIP headers, and binary null bytes synchronously with HTTP `400` before writing to storage.
- **Async Background Queue (`backend/src/queue.ts`)**: Non-blocking `202 Accepted` uploads, startup crash recovery (`recoverPendingJobs()`), bounded worker concurrency (`DOC_WORKER_CONCURRENCY`), content SHA-256 deduplication, per-user chunk embedding reuse, `50`-chunk / `45k`-char batched `embedContent` requests (`gemini-embedding-2`), and quota/RPM classification (`waiting_quota` vs bounded backoff).
- **Layout- & Table-Aware Parsing (`backend/src/parser.ts`)**: Coordinate-clustered PDF table reconstruction (`pdfjs-dist`), Gemini multimodal fallback for scanned PDFs, DOCX table extraction (`mammoth`), and header-repeating table chunk splits.
- **Atomic Version Replacement & Isolation (`backend/src/rag.ts`)**: Uploading `v2` keeps `v1` active (`is_active = 1, status = 'ready'`) until `v2` completes indexing inside a database transaction. Failed replacements leave `v1` active. Retrieval filters strictly by `user_id` AND `is_active = 1`.
- **Verifiable Hard Deletion**: Deleting a document or version purges `processing_jobs`, `chunks`, embeddings, and `document_versions`, removes objects from storage (recording retryable tombstones if an upstream delete temporarily fails), and flags prior chat citations with `documentDeleted: true`.

---

## How to Run

### Prerequisites
- **Node.js 22+**
- `GEMINI_API_KEY` set in `.env` or environment variables
- For production persistence: **PostgreSQL with `pgvector`** (`DATABASE_URL`) and a **private Supabase Storage bucket** (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`)

### Local Development (Two Separate Processes: Express `:4000` + Next.js `:3000`)
```bash
npm install
npm run dev
```
This starts the Express.js backend on `http://127.0.0.1:4000` (polling `/api/health`) and the Next.js frontend on `http://localhost:3000`.

### Production Build & Start
```bash
npm run build
NODE_ENV=production npm start
```
To run the two services independently in separate containers (e.g., Google Cloud Run):
1. **Backend Service (`backend/`)**: `npm --prefix backend install && npm --prefix backend run build && npm --prefix backend start`
   - Required env: `NODE_ENV=production`, `GEMINI_API_KEY`, `SESSION_SECRET`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `FRONTEND_ORIGIN=https://<frontend-url>`
2. **Frontend Service (`frontend/`)**: `npm --prefix frontend install && npm --prefix frontend run build && npm --prefix frontend start`
   - Required env: `NEXT_PUBLIC_API_URL=https://<backend-url>` (or `BACKEND_INTERNAL_URL` if routing internally)

### Non-Destructive SQLite → PostgreSQL + Supabase Migration
Existing local records in `data/foliobrief.db` and `data/uploads/` can be migrated non-destructively using:
```bash
# Validate every row, vector, and target object key without modifying Postgres or SQLite
npm run migrate:postgres -- --dry-run

# Run idempotent migration into PostgreSQL + private Supabase Storage
DATABASE_URL=... SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... SUPABASE_STORAGE_BUCKET=... npm run migrate:postgres
```

### Verification & Automated Tests
```bash
# TypeScript checks (backend + frontend) and Next.js ESLint
npm run lint

# Unit & API integration tests (Vitest + Supertest)
npm test

# Headless Chromium Playwright E2E suite (while dev/prod server is running on port 3000)
node tests/e2e/browser.mjs
```
