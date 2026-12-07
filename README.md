# TallyHo

Local web app for uploading bank and credit-card statements, categorizing each file once with Ollama, and reviewing spending from the saved rows.

The app uses the existing PostgreSQL database `TallyHo`, schema `public`. It does not create another database.

## Prerequisites

- Node.js 22 or newer
- Python 3.12
- PostgreSQL with database `TallyHo` and schema `public`
- Ollama running locally with the `llama3.1` model pulled. Each statement import calls it once.

## Setup

```bash
cp .env.example .env
```

Edit `.env` so `DATABASE_URL` uses your local PostgreSQL role, database `TallyHo`, and `schema=public`:

```text
postgresql://USER@localhost:5432/TallyHo?schema=public
```

Then install dependencies:

```bash
npm install
python3 -m venv services/parser/.venv
services/parser/.venv/bin/pip install -r services/parser/requirements.txt
```

## Run

```bash
npm run dev
```

| Service | URL |
|---|---|
| Web | http://localhost:5174 |
| API health | http://127.0.0.1:4010/api/health |
| Parser health | http://localhost:8000/health |

`npm run dev:web`, `npm run dev:api`, and `npm run dev:parser` start one service each.

The landing page calls `/api/health` through the Vite proxy. That check confirms the API is connected to database `TallyHo` on schema `public`. The browser does not call the parser.

Sign in from the landing page. The session is an HTTP-only cookie that expires after 14 days. Passwords are stored with Argon2id. Archiving an account hides it and keeps the row.

## Statement PDFs

Upload one or more BMO credit-card statement PDFs from Statements. The statement period is read from each file, and each file is imported on its own. CSV files are not accepted.

The import stores every row or none of them. A bad row fails that file and leaves no transactions. Retry on the statement runs that same file again. Uploading the same bytes again is rejected. Personal sample statements belong in `sample-data/`, which is gitignored.

After the rows are normalized, the import calls `llama3.1` once and stores a category, subcategory, spending flag, and note on each row. The progress bar stays in Categorizing until that reply is saved, then finishes at 100%. If Ollama does not answer, or the statement cannot fit in one request, the import fails and no transactions are saved. An unrecognized category name is stored as Uncategorized and the note keeps the name the model returned.

Opening statements, searching, or editing a category does not call the model. Categorize again on a statement is the only second call, and it replaces that statement's stored categories. A manual category change stays until then. Categories lists the seeded names and lets you rename, recolor, or add your own.

The dashboard adds up those stored rows for the statements you select. It does not call Ollama. Payments onto the card and transfers to your own account stay out of the spending totals, and a refund can make a period or category negative.

Open Transactions to search those rows by description or merchant, and to filter by account, statement, category, direction, and date. Editing a description keeps the imported wording. Choosing a category or marking a transfer updates that row only.

## Checks

```bash
npm test
npm run lint
npm run typecheck
```

## Database

Migrations and seeds run against database `TallyHo`, schema `public`.

```bash
npm run db:migrate
npm run db:seed
```

`npm test` applies the migration and seed before the API tests. Seeding the default categories again updates the same rows and does not create duplicates.

Original statement files are not stored in PostgreSQL. The API keeps each PDF in a private directory outside the web root (`data/statements`, or `STATEMENT_STORAGE_DIR`) until that statement is deleted.

Do not commit `.env`, uploaded statements, `sample-data/`, or the local sample reports in `OutputExamples/`.
