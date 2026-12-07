# Bank Statement Analytics App — Incremental Build Roadmap

## 1. Project objective

Build a simple, secure, full-stack application where a user can upload bank or credit-card statements, extract and normalize transactions, categorize spending once with a local model, review and correct imported data, and view reports that match the sample in `OutputExamples/Credit card spending May-Nov 2026.pdf`.

The application should be built incrementally. Each phase should leave the project in a working, testable state before the next phase begins.

Categorization is done by a local Ollama model (`llama3.1`), not by the coding assistant and not by a cloud LLM. The model is called once per uploaded file. Its categories, inclusion decisions, and notes are stored in PostgreSQL. Dashboards, filters, and searches read that stored data and do not call the model again.

### MVP outcomes

A user can:

1. Create an account and sign in.
2. Upload a supported statement (start with CSV; add PDF after the import pipeline is stable).
3. Watch a processing bar with an estimated percent complete while the file is parsed and categorized.
4. Have every transaction from that file categorized by local `llama3.1` in a single pass, then stored.
5. Review and correct stored descriptions, dates, amounts, categories, and whether a row counts as spending. Corrections are saved in the database and do not call the model again.
6. Open a dashboard that follows the sample report: summary cards, spending by statement period, category breakdown, a category-by-statement table, and category detail with merchant notes.
7. Choose previously submitted monthly statements one at a time or as a set, and search or filter that statement list.
8. Switch the same dashboard across Last 3 months, Last 6 months, year to date (YTD), all time, or an individual calendar year.
9. Re-upload a statement without creating duplicate transactions.

### Non-goals for the first release

Do not implement these until the MVP is complete:

- Direct bank-account connections or Open Banking integrations.
- Investment, credit-score, or tax functionality.
- Budgeting and financial goal features.
- Multi-user organizations or sharing.
- Cloud or third-party LLM APIs. Categorization stays on local Ollama.
- A second model call when a dashboard, filter, search, or date preset is opened.
- Complex distributed job infrastructure. A single in-process processing run with a stored progress percent is enough.
- Mobile-native applications.
- Exporting the dashboard to PDF. The on-screen report should resemble the sample; file export can wait.

---

## 2. Technology stack

Use a TypeScript-first web application with a small Python service dedicated to document parsing.

| Layer | Technology | Responsibility |
|---|---|---|
| Frontend | React + TypeScript + Vite | Application UI |
| Styling/components | Tailwind CSS + shadcn/ui | Consistent responsive UI |
| Charts | Recharts | Spending and income visualizations |
| Frontend routing | React Router | Page navigation |
| Server state | TanStack Query | API requests, caching, mutations |
| Backend API | Node.js + Express + TypeScript | Authentication, business logic, API |
| ORM | Prisma | Database access and migrations |
| Database | Existing local PostgreSQL database `TallyHo`, schema `public` | Users, accounts, statements, transactions, stored categories |
| Categorization | Local Ollama, model `llama3.1` | One categorization pass per uploaded file |
| Document parser | Python + FastAPI | CSV/PDF extraction and normalization |
| PDF text extraction | PyMuPDF | Extract text from text-based PDFs |
| OCR fallback | Tesseract, introduced later | Scanned PDFs when required |
| Testing | Vitest, Supertest, Pytest, Playwright | Unit, API, parser, and end-to-end tests |

### Architecture principles

- The Express API is the application's system of record and owns authorization and persistence.
- The Python service extracts data; it does not connect directly to PostgreSQL.
- The frontend communicates with Express only. It does not call the Python parser or Ollama directly.
- Express calls local Ollama at `http://127.0.0.1:11434` with model `llama3.1`. One request per upload. Persist the result before the processing run is marked complete.
- All monetary values must use decimal-safe representations. Do not use JavaScript floating-point arithmetic for persisted money.
- Store original transaction data separately from user edits where useful, so imports can be audited and corrected.
- Keep parsing, normalization, categorization, and analytics as separate modules.
- Processing runs inside the API process and writes `progressPercent` and `progressStage` on the statement row so the UI can poll. Do not add a separate queue service for the MVP.
- SQL scripts, Prisma, and migrations use database `TallyHo` and schema `public`. Do not create a second database name.
- Dashboards aggregate stored rows. They never send transactions back to the model.

---

## 3. High-level architecture

```text
┌───────────────────────────────┐
│ React + TypeScript            │
│                               │
│ Upload · Progress · Dashboard │
└───────────────┬───────────────┘
                │ HTTP / JSON
                ▼
┌───────────────────────────────┐
│ Express API (TypeScript)      │
│                               │
│ Auth · Validation · Progress  │
│ One Ollama pass · Analytics   │
└────────┬──────────┬───────────┘
         │          │
         │          │ HTTP / JSON
         ▼          ▼
┌────────────────┐  ┌──────────────────────┐
│ PostgreSQL     │  │ Python FastAPI       │
│ database       │  │                      │
│ TallyHo        │  │ CSV/PDF extraction   │
│ schema public  │  │ Normalization        │
└────────────────┘  └──────────┬───────────┘
                               │
                               │ one request per upload
                               ▼
                    ┌──────────────────────┐
                    │ Local Ollama         │
                    │ model llama3.1       │
                    └──────────────────────┘
```

### Import lifecycle

```text
Upload file
   ↓
Validate file type and size
   ↓
Create statement row (status: processing, progress 0)
   ↓
Parse and normalize (progress advances by stage)
   ↓
Detect likely duplicates
   ↓
One llama3.1 request for this file
   ↓
Persist transactions, categories, and notes in one database transaction
   ↓
Mark statement imported (progress 100)
   ↓
Dashboard reads stored rows only
```

Show a loading bar for the whole run. The percent is an estimate from pipeline stages, not a claim of exact token progress:

| Stage | Approximate range | What it means |
|---|---|---|
| Received | 0–10% | File accepted and statement row created |
| Parsing | 10–35% | Parser is extracting rows |
| Normalizing | 35–50% | Dates, amounts, and direction are cleaned |
| Categorizing | 50–90% | The single `llama3.1` request is in flight. Advance this band from elapsed time against a conservative expected duration, or from streamed output length when Ollama streams tokens |
| Saving | 90–100% | Rows are committed to `TallyHo` |

The frontend polls statement progress. A failed run sets status to `failed`, leaves `progressPercent` where it stopped, and does not insert a partial transaction set. Insert transactions only after parsing and the single model response both succeed, inside one database transaction.

User review happens after that save. Edits update stored rows. They do not call Ollama. An explicit reprocess action is the only way to call the model again for a file, and it replaces stored categorization for that statement rather than running quietly in the background.

---

## 4. Suggested repository structure

Use a monorepo so the frontend, API, parser, and local infrastructure can be developed together.

```text
bank-statement-analytics/
├── apps/
│   ├── web/                       # React + Vite + TypeScript
│   │   ├── src/
│   │   │   ├── app/
│   │   │   ├── components/
│   │   │   ├── features/
│   │   │   │   ├── auth/
│   │   │   │   ├── accounts/
│   │   │   │   ├── statements/
│   │   │   │   ├── transactions/
│   │   │   │   ├── categories/
│   │   │   │   ├── processing/
│   │   │   │   └── analytics/
│   │   │   ├── hooks/
│   │   │   ├── lib/
│   │   │   └── routes/
│   │   └── ...
│   └── api/                       # Express + TypeScript
│       ├── src/
│       │   ├── config/
│       │   ├── middleware/
│       │   ├── modules/
│       │   │   ├── auth/
│       │   │   ├── accounts/
│       │   │   ├── statements/
│       │   │   ├── transactions/
│       │   │   ├── categories/
│       │   │   ├── categorization/
│       │   │   └── analytics/
│       │   ├── services/
│       │   ├── lib/
│       │   └── server.ts
│       ├── prisma/
│       │   ├── schema.prisma
│       │   └── migrations/
│       └── ...
├── services/
│   └── parser/                    # Python + FastAPI
│       ├── app/
│       │   ├── api/
│       │   ├── parsers/
│       │   ├── normalization/
│       │   ├── schemas/
│       │   └── main.py
│       ├── tests/
│       └── requirements.txt
├── docs/
│   ├── architecture.md
│   └── supported-formats.md
├── .env.example
├── .gitignore
└── README.md
```

The exact structure can be adjusted to match the repository's existing conventions. Do not move or rename existing files unnecessarily if starting from an existing codebase.

---

# 5. Incremental implementation plan

## Phase 0 — Repository inspection and implementation plan

### Objective

Inspect the current repository before writing code. Establish whether it is empty or contains an existing application.

### Tasks

- [ ] Inspect the repository tree and existing package/configuration files.
- [ ] Identify existing frontend, backend, database, and test tooling.
- [ ] Check installed runtime versions.
- [ ] Identify existing conventions that should be retained.
- [ ] Propose the smallest set of changes needed to reach the target architecture.
- [ ] Create or update the README with project setup instructions.
- [ ] Create `.env.example` with placeholders only; never add real credentials.
- [ ] Confirm `.gitignore` excludes secrets, local databases, uploads, and generated files.

### Acceptance criteria

- The existing repository is understood and documented.
- No existing working code is overwritten without a reason.
- A clear implementation sequence is agreed before major changes begin.

---

## Phase 1 — Project scaffolding and local development environment

### Objective

Create a working monorepo and run the frontend, API, and parser against the existing local PostgreSQL database.

The database is already created. Its name is `TallyHo`. Objects live in schema `public`. `DATABASE_URL` must select that database and schema, for example `postgresql://USER:PASSWORD@localhost:5432/TallyHo?schema=public`. Do not create a Docker Postgres service or a second database name for the app.

### Tasks

- [x] Initialize the repository structure.
- [x] Configure TypeScript for the frontend and API.
- [x] Create the React/Vite application.
- [x] Create the Express API application with a health endpoint.
- [x] Create the FastAPI parser application with a health endpoint.
- [x] Point the API at the existing local database `TallyHo`, schema `public`.
- [x] Add environment-variable loading and validation, including `DATABASE_URL`, `OLLAMA_BASE_URL` (default `http://127.0.0.1:11434`), and `OLLAMA_MODEL` (`llama3.1`).
- [x] Add root-level scripts or documented commands to run each service.
- [x] Add basic structured logging without logging uploaded statement contents or model prompts.
- [x] Add linting and formatting configuration.
- [x] Add a basic test command for each application.
- [x] Document that Ollama must be running locally with `llama3.1` pulled before categorization is used. Phase 1 only needs the env placeholders.

### Initial endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | API health |
| GET | `/health` | Parser health |

### Acceptance criteria

- [x] The API connects to the existing local database `TallyHo` on schema `public`.
- [x] Frontend starts and displays a basic landing page.
- [x] Express starts and returns a successful health response.
- [x] FastAPI starts and returns a successful health response.
- [x] All services can be started using documented commands.
- [x] No secrets are committed.

---

## Phase 2 — Database foundation and data model

### Objective

Create the initial relational model in the existing database and establish migrations and seed data.

All SQL runs against database `TallyHo`, schema `public`. Migrations and hand-written scripts should create objects as `public.<table>` (or set `search_path` to `public` and connect to database `TallyHo`). Prisma's datasource URL uses `schema=public`. Do not target a different database or schema.

### Initial entities

#### User

- `id`
- `email` (unique)
- `passwordHash`
- `createdAt`
- `updatedAt`

#### Account

Represents a bank account or credit-card account from which statements originate.

- `id`
- `userId`
- `name` (user-defined display name)
- `institutionName` (optional)
- `accountType` (chequing, savings, credit_card, other)
- `currency` (ISO 4217; default CAD)
- `createdAt`
- `updatedAt`

#### Statement

Represents one uploaded statement and its import status.

- `id`
- `userId`
- `accountId`
- `originalFilename`
- `fileType`
- `periodStart`
- `periodEnd`
- `openingBalance` (nullable decimal)
- `closingBalance` (nullable decimal)
- `status` (processing, imported, failed)
- `progressPercent` (integer 0–100, estimated)
- `progressStage` (received, parsing, normalizing, categorizing, saving, complete, failed)
- `periodLabel` (short label for the statement month, usually the period end, such as `Nov 17`)
- `fileChecksum`
- `categorizationModel` (nullable; `llama3.1` after the single pass)
- `categorizedAt` (nullable)
- `createdAt`
- `updatedAt`

Do not store the full file contents in a database column. Use private local storage during development, with a storage abstraction so private object storage can be introduced later. Define a retention policy for original files.

#### Transaction

- `id`
- `userId`
- `statementId`
- `transactionDate`
- `postedDate` (nullable)
- `description`
- `normalizedDescription` (nullable)
- `merchant` (nullable)
- `amount` (decimal)
- `currency`
- `direction` (debit, credit)
- `categoryId` (nullable until categorization, then set)
- `subcategory` (nullable; merchant group inside the category, such as `Costco` under Groceries)
- `includeInSpending` (boolean; payments onto the card and transfers to the user's own account are false)
- `exclusionReason` (nullable)
- `categorizationNote` (nullable; short reason stored from the one model pass, including close calls)
- `categorySource` (model, manual)
- `isTransfer` (boolean, default false)
- `notes` (nullable user note)
- `sourceFingerprint` (nullable)
- `createdAt`
- `updatedAt`

Use a consistent sign convention. Recommended: store `amount` as a positive decimal and store whether it is a debit or credit in `direction`. Refunds stay positive amounts with direction `credit` and `includeInSpending` true so reports can subtract them. Convert to signed values only in reporting calculations.

#### Category

- `id`
- `userId` (nullable for system defaults)
- `name`
- `parentCategoryId` (nullable)
- `color` (nullable)
- `isSystem`
- `createdAt`
- `updatedAt`

Seed the categories used by the sample report, plus the exclusion buckets:

- Groceries
- Eating out
- Food delivery
- Alcohol
- Gas
- Uber
- Car maintenance
- Sports
- Flights
- Event tickets
- Subscriptions
- Home & garden
- Personal care
- Clothing and shoes
- Lodging
- Parking
- Fees and interest
- Other shopping and services
- Income
- Payment (excluded from spending)
- Transfer (excluded from spending)
- Uncategorized

Miscellaneous on the dashboard is a display rollup of categories whose share of spending is under 5%. It is not a category the model must assign.

#### CategorizationRun

One row per upload. This is the record that the model was called once.

- `id`
- `statementId` (unique)
- `model` (`llama3.1`)
- `status` (running, succeeded, failed)
- `requestedAt`
- `completedAt` (nullable)
- `createdAt`
- `updatedAt`

Store the structured result on transactions. Do not keep a second copy that the dashboard reads instead of the transaction rows.

### Relationships and constraints

- A user owns their accounts, statements, transactions, and custom categories.
- A statement has at most one categorization run.
- An account belongs to one user.
- A statement belongs to one account and one user.
- A transaction belongs to one statement and one user.
- A transaction category must be either a system category or a category owned by the same user.
- Add indexes for common filters: `userId`, `accountId`, `statementId`, `transactionDate`, and `categoryId`.
- Add appropriate foreign keys and deletion behavior. Avoid cascading deletion of financial records without an explicit product decision.
- Use PostgreSQL `NUMERIC` for amounts and balances.
- Store timestamps in UTC; treat statement dates as calendar dates rather than converting them through time zones.

### Tasks

- [x] Implement the Prisma schema against database `TallyHo`, schema `public`.
- [x] Generate and apply the first migration to that database.
- [x] Add a development seed script for the default categories above.
- [x] Add database access utilities.
- [x] Add tests for important constraints and relationships, including one categorization run per statement.

### Acceptance criteria

- [x] Migrations apply to database `TallyHo` and create tables in schema `public`.
- [x] Seed categories can be created repeatedly without duplicates.
- [x] Relationships and ownership constraints are tested.
- [x] Monetary values use decimal-safe database types.

---

## Phase 3 — Authentication and account management

### Objective

Allow a user to securely access their own data and create accounts representing bank or credit-card accounts.

### Tasks

- [x] Implement registration and login.
- [x] Hash passwords using Argon2id or bcrypt with an appropriate work factor.
- [x] Use secure, HTTP-only cookies for browser sessions where practical.
- [x] Implement logout and session expiration.
- [x] Add authentication middleware.
- [x] Add authorization checks to every user-owned resource.
- [x] Add frontend registration, login, and logout screens.
- [x] Add a protected application layout.
- [x] Add account list, create, edit, and archive flows.

### Suggested endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Register |
| POST | `/api/auth/login` | Login |
| POST | `/api/auth/logout` | Logout |
| GET | `/api/auth/me` | Current user |
| GET | `/api/accounts` | List accounts |
| POST | `/api/accounts` | Create account |
| PATCH | `/api/accounts/:id` | Update account |
| DELETE | `/api/accounts/:id` | Archive or delete account |

### Security requirements

- Validate all request bodies.
- Apply rate limiting to authentication endpoints.
- Configure CORS narrowly.
- Protect cookie-based authenticated requests against CSRF.
- Never return password hashes.
- Never trust a user ID supplied by the frontend; derive it from the authenticated session.
- Ensure users cannot access another user's account or statement by changing an ID in a URL.

### Acceptance criteria

- [x] A user can register, sign in, and sign out.
- [x] Protected routes reject unauthenticated requests.
- [x] User A cannot access User B's data.
- [x] A user can create and manage multiple accounts.

---

## Phase 4 — CSV statement import (first end-to-end feature)

### Objective

Build a reliable import flow using CSV before introducing PDF layout complexity.

### Scope

Support one clearly documented CSV format first. Do not attempt to automatically support every bank's CSV export in this phase.

### Tasks

- [x] Define the parser service request and response schemas.
- [x] Add CSV upload to the frontend, including the destination account and statement period (`periodStart`, `periodEnd`, `periodLabel`).
- [x] Validate file extension, MIME type, and maximum file size on the API.
- [x] Store uploaded files privately in a temporary location.
- [x] Create the statement row immediately with `status=processing` and `progressPercent=0`.
- [x] Show a processing bar that polls estimated percent complete and the current stage.
- [x] Send the file to the Python parser and advance progress through received, parsing, and normalizing.
- [x] Parse rows into a common raw-transaction structure.
- [x] Normalize date, description, amount, debit/credit direction, and currency.
- [x] Handle CSV headers and configurable column mapping.
- [x] Return row-level validation errors rather than silently dropping bad rows.
- [x] Leave the categorizing stage for Phase 6. In this phase, save parsed rows after normalizing and mark the statement imported once the save commits. Phase 6 inserts the single `llama3.1` call before that save and moves the final commit to after categorization.
- [x] Persist the statement's transactions in one database transaction. Do not insert a partial set.
- [x] Calculate a file checksum and detect repeated uploads.
- [x] Add a clear failed-import and retry flow. Retry is an explicit reprocess, not an automatic second pass.
- [x] After processing, show the stored transactions for review and correction.
- [x] Clean up temporary files after processing according to the retention policy.

### Parser response concept

```json
{
  "format": "csv",
  "transactions": [
    {
      "transactionDate": "2026-01-15",
      "postedDate": null,
      "description": "GROCERY STORE",
      "amount": "42.18",
      "currency": "CAD",
      "direction": "debit"
    }
  ],
  "warnings": [],
  "errors": []
}
```

Use decimal strings for amounts in JSON to avoid floating-point precision loss.

### Suggested endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/statements` | Upload a file and start processing |
| GET | `/api/statements/:id/progress` | Estimated percent, stage, and status |
| GET | `/api/statements` | List statements. Support `search`, `accountId`, `year`, `from`, and `to` |
| GET | `/api/statements/:id` | Statement details and stored transactions |
| DELETE | `/api/statements/:id` | Delete a statement, subject to confirmation and policy |

The browser does not send the parsed rows back to be trusted. The server keeps the parsed result and writes it. Search matches filename, account name, and `periodLabel`.

### Acceptance criteria

- [x] A valid CSV can be uploaded, parsed, and stored.
- [x] The processing bar shows an estimated percent and stage, and reaches 100% when the statement is imported.
- [x] Invalid rows are clearly identified and a failed file does not leave transaction rows behind.
- [x] The user can review and correct stored fields after processing.
- [x] Re-uploading the same file is detected.
- [x] The statement list can be searched and filtered.
- [x] A user cannot view or delete another user's import.

---

## Phase 5 — Transaction management

### Objective

Allow users to browse, search, filter, and manually correct imported transactions.

### Tasks

- [x] Build a paginated transaction table.
- [x] Display date, description, merchant, debit/credit, amount, and category.
- [x] Add filters for account, statement, date range, category, and direction.
- [x] Add search across description and merchant.
- [x] Add transaction detail/edit view.
- [x] Allow category changes and notes.
- [x] Allow users to mark transfers.
- [x] Add sorting by date and amount.
- [x] Add pagination or cursor-based loading.
- [x] Preserve the original imported description for audit/debugging if the displayed description is edited.
- [x] Refresh relevant reports after edits.

### Suggested endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/transactions` | List/filter transactions |
| GET | `/api/transactions/:id` | Transaction detail |
| PATCH | `/api/transactions/:id` | Edit transaction |
| DELETE | `/api/transactions/:id` | Delete transaction, if permitted |

### Acceptance criteria

- [x] A user can find transactions using filters and search.
- [x] A user can edit a transaction and see the change persist.
- [x] A user can only edit their own transactions.
- [x] Filters can be combined.
- [x] Large transaction lists remain usable through pagination.

---

## Phase 6 — One-time categorization with local llama3.1

### Objective

Categorize each uploaded file once with local Ollama model `llama3.1`, then store the result on the transactions. Later screens read the database.

The coding assistant does not categorize transactions. The running app calls Ollama.

### Model call

- Endpoint: `POST {OLLAMA_BASE_URL}/api/chat` (default `http://127.0.0.1:11434/api/chat`).
- Model: `llama3.1`.
- One request per statement upload. Put that statement's normalized transactions in a single prompt.
- If a file cannot fit in one context window, fail the import with a clear error. Do not silently split into several calls in the MVP.
- Ask for JSON only. Each row returns `category` (from the seeded list), `subcategory`, `includeInSpending`, `exclusionReason`, and `categorizationNote`.
- Map category names to category ids on the server. Reject unknown category names into Uncategorized and keep the note.
- Create one `CategorizationRun` for the statement. A second upload of a new file gets its own run. Opening a dashboard does not create a run.
- The only repeat call is an explicit reprocess of that statement, which replaces the stored categories for that statement and still counts as one call for that run.
- Manual edits set `categorySource` to `manual` and are kept until an explicit reprocess.

Guide the prompt with the same inclusion rules as the sample report:

- Count purchases, included cash advances, fees, and interest.
- Subtract refunds inside their category.
- Exclude payments onto the card.
- Exclude a cash advance or transfer sent to the user's own bank account. Keep the fee and the interest that followed, in Fees and interest.
- Pharmacy amounts that are clearly the small fixed liquor-style charge can be Alcohol when the note says so. Larger pharmacy purchases stay in Personal care.
- Costco household trips are Groceries unless the note says otherwise.
- Gas and grocery lines should be able to match a statement's own bonus categories when those lines are present. Record the exception in `categorizationNote` when a cap or a miscoded station applies.

Do not log the prompt or the full statement text.

### Progress

The categorizing stage occupies roughly 50–90% of the processing bar. While the model is running, move the estimate forward from streamed output or from elapsed time against an expected duration, and cap it at 90% until the save starts. Saving occupies 90–100%. The bar finishes only after the transaction rows and the categorization run are committed.

### Tasks

- [x] Add an Ollama client in the API, configured with `OLLAMA_BASE_URL` and `OLLAMA_MODEL=llama3.1`.
- [x] Insert the single model call into the upload pipeline after normalization and before the transaction insert.
- [x] Persist categories, subcategories, inclusion flags, exclusion reasons, and notes from that response.
- [x] Write and complete the `CategorizationRun` row in the same database transaction as the transactions.
- [x] Advance `progressStage` and `progressPercent` through categorizing and saving.
- [x] Build category list and rename/recolor screens for the seeded categories.
- [x] Allow a manual category correction on a stored transaction without calling Ollama.
- [x] Add an explicit reprocess action that is the only path back to the model.
- [x] Tests use a fake Ollama response. Do not require the live model for unit tests.

### Suggested endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/categories` | List categories |
| POST | `/api/categories` | Create category |
| PATCH | `/api/categories/:id` | Update category |
| DELETE | `/api/categories/:id` | Delete or reassign category |
| POST | `/api/statements/:id/reprocess` | Explicit second categorization of one stored statement |

### Acceptance criteria

- [x] A successful upload calls `llama3.1` once and stores categories before the statement is marked imported.
- [x] Listing statements, searching, filtering, and opening the dashboard perform zero Ollama requests.
- [x] A failed model call leaves the statement failed and inserts no transactions.
- [x] Manual category changes persist and do not call the model.
- [x] Reprocess is explicit, replaces that statement's stored categorization, and is still a single request.
- [x] The processing bar moves through the categorizing stage and completes at 100% only after the save.
- [x] Unrecognized model categories are stored as Uncategorized with the original note.

---

## Phase 7 — Dashboard in the shape of the sample report

### Objective

Build the dashboard from stored transactions so it produces the same kind of report as `OutputExamples/Credit card spending May-Nov 2026.pdf`.

Every number on this page is an aggregate of rows already saved. This phase does not call Ollama.

### What the user can select

The same report redraws for whichever selection is active. All cards, the chart, the matrix, and the category detail use that selection.

Presets:

- Last 3 months
- Last 6 months
- Year to date (YTD)
- All time
- One calendar year (a year picker of years that have statements)

Statements:

- A searchable, filterable list of previously submitted statements.
- Search by filename, account name, and period label (for example `Nov 17`).
- Filter by account and year.
- Select one statement, or several. Selecting one month shows that statement. Selecting several shows the combined report, with one column per statement in the matrix.
- The preset and the manual selection stay in sync: choosing Last 6 months selects the six most recent imported statements; choosing a year selects the statements in that year; the user can then remove or add individual statements.

Month identity is the statement period, not the calendar month of each transaction. Label columns with `periodLabel`. A dash in the matrix means that category had nothing on that statement.

### Reporting definitions

Use these for the sample-style spending report:

- **Net spending:** purchases, included cash advances, fees, and interest, minus refunds. Rows with `includeInSpending = false` are left out. Payments onto the card are left out. A transfer or cash advance to the user's own account is left out; its fee and interest stay in.
- **Average per statement:** net spending divided by the number of selected statements.
- **Largest statement:** the selected statement with the greatest net spending, named by its period label.
- **Largest category:** the category with the greatest net spending in the selection.
- **Category total:** included debits minus included refunds in that category. A total may be negative when a refund lands in a later statement.
- **Share:** category total divided by net spending.
- **Miscellaneous:** on the main category chart only, roll categories under 5% of net spending into one lighter bar. The matrix and the later detail still show those categories on their own.
- **Subcategory lines:** group by stored `subcategory` (merchant or merchant group) inside a category, with amount and share of that category.

Chart dollar labels may be rounded to the nearest dollar. Table amounts stay exact to the cent. A short computed note under the period chart should name the largest statement, a refund that pulls a later period down, and the lightest period, using stored amounts and categorization notes. Do not write that note with the model.

### Report sections

Follow the sample's order:

1. Title, account, how many statements, and the date span. One sentence on what is included and what is excluded.
2. Four summary figures: net spending, average per statement, largest statement, largest category.
3. Spending by statement period. Horizontal or vertical bars in statement order. Highlight the largest period. Caption the date span each label covers.
4. Where the money went. Category bars sorted by amount. Miscellaneous is the lighter bar when small categories are rolled up. Labels rounded to the nearest dollar.
5. By statement. A table of category by selected statement, plus total and share. Zero cells are a dash. Negative cells stay negative.
6. Inside the categories. For each category, a table of subcategory or merchant, amount, and share, plus the stored close-call notes that matter for that category.
7. Miscellaneous breakout. The categories that were folded into the lighter bar, each with amount and share of spending.
8. How close calls were sorted. A short list taken from stored `categorizationNote` values, not a new model summary.

### Tasks

- [x] Implement analytics queries scoped to the authenticated user and the selected statements.
- [x] Add preset resolution for last 3 months, last 6 months, YTD, all time, and a chosen year.
- [x] Reuse statement search and filters from Phase 4 on the dashboard picker.
- [x] Build the eight report sections above.
- [x] Add empty, loading, and error states.
- [x] Test totals, shares, refunds, excluded payments, and the under-5% Miscellaneous rollup against a fixture shaped like the sample.
- [x] Confirm that editing a stored category changes the report and does not call Ollama.

### Suggested endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/analytics/report` | Full report for `preset` or `statementIds`, plus optional `accountId` and `year` |
| GET | `/api/statements` | Statement picker search and filters |

Prefer aggregation in PostgreSQL. Do not download every transaction to the browser to compute the totals.

### Acceptance criteria

- [x] Last 3 months, last 6 months, YTD, all time, and an individual year each change every section of the report.
- [x] The user can search and filter previous statements and select one month or several.
- [x] A one-statement selection and a multi-statement selection both render the sample's sections.
- [x] Payments and own-account transfers are excluded. Refunds can make a category cell negative.
- [x] Categories under 5% fold into Miscellaneous on the main chart and still appear in the breakout.
- [x] Known fixture totals match to the cent.
- [x] Building or refreshing the report does not call Ollama.
- [x] Users cannot see another user's statements or totals.

---

## Phase 8 — PDF statement extraction

### Objective

Replace CSV upload with PDF upload. The first layout is a BMO CashBack Mastercard statement. The statement period is read from the file. Several PDFs can be uploaded together.

Personal statements in `sample-data/` stay on this machine. They are listed in `.gitignore` and are not test fixtures.

### Strategy

PDF layouts vary significantly by financial institution. Start with one known statement format and add bank-specific parsers behind a common interface.

### Tasks

- [x] Ignore `sample-data/` so personal credit-card statements are never committed.
- [x] Accept PDF files only. Reject CSV and other types.
- [x] Accept several PDFs in one upload. Each file becomes its own statement.
- [x] Read the period start, period end, and period label from each PDF. Do not ask the user to type them.
- [x] Inspect whether the PDF contains selectable text.
- [x] Implement a parser for the BMO statement layout using PyMuPDF.
- [x] Extract transaction dates, posted dates, descriptions, and debit/credit amounts.
- [x] Handle multi-page statements and descriptions split across lines.
- [x] Normalize parsed rows into the same transaction schema used by the rest of the app.
- [x] Add parser diagnostics for unrecognized rows.
- [x] Add synthetic fixtures and regression tests. Do not commit the files in `sample-data/`.
- [ ] Add OCR fallback only for scanned PDFs that have no usable text layer.
- [ ] Keep OCR results reviewable; do not silently import uncertain rows.
- [ ] Display extraction confidence or warnings where appropriate.
- [ ] Add a supported-formats page explaining tested statement formats.

### Parser design

Create a common parser interface, conceptually:

```python
class StatementParser:
    def can_parse(self, document) -> bool:
        ...

    def parse(self, document) -> ParsedStatement:
        ...
```

Use a registry/factory to select a parser based on explicit user selection or reliable document characteristics. Do not pretend to support every bank based only on a generic PDF text extractor.

### Acceptance criteria

- [x] The upload screen and API accept PDF files only.
- [x] Several PDFs can be submitted together, and each becomes its own statement.
- [x] Period start, period end, and the period label come from the uploaded file.
- [x] `sample-data/` is gitignored. Parser tests use synthetic fixtures.
- [x] The first selected PDF format parses into the shared transaction schema.
- [x] Multi-page statements are supported.
- [x] Unrecognized rows are reported for review.
- [x] A PDF goes through the same processing bar and the same single `llama3.1` call, then the rows are stored. Review happens on the stored statement.

---

## Phase 9 — Reliability, security, and quality

### Objective

Harden the application before using it with real financial statements.

### Tasks

- [ ] Enforce upload size limits and allowlisted file types.
- [ ] Validate actual file content where possible; do not rely only on filename extensions.
- [ ] Store uploads outside the public web root.
- [ ] Generate server-side storage names; never use user filenames as filesystem paths.
- [ ] Prevent path traversal and unsafe archive/document handling.
- [ ] Ensure parser service is not publicly exposed.
- [ ] Add timeouts and safe error handling between Express and FastAPI.
- [ ] Add request validation and consistent error response formats.
- [ ] Add rate limits and authentication protections.
- [ ] Add database backups and test restoration.
- [ ] Define file retention and deletion behavior.
- [ ] Avoid logging account numbers, full statement text, or transaction descriptions.
- [ ] Add dependency scanning and update vulnerable packages.
- [ ] Add end-to-end tests for upload through report generation.
- [ ] Test duplicate imports, malformed files, empty files, large files, and partial parser failures.
- [ ] Add accessibility checks and responsive layout testing.

### Acceptance criteria

- [ ] All financial data endpoints enforce ownership.
- [ ] Upload validation rejects disallowed and oversized files.
- [ ] Temporary files are cleaned up on both success and failure.
- [ ] A failed parser request cannot create partial transactions.
- [ ] Backups can be restored in a test environment.
- [ ] The core user journey passes automated end-to-end tests.

---

## Phase 10 — Optional enhancements

Only start these after the MVP is stable and used with representative statements.

Potential enhancements:

- [ ] Additional bank-specific CSV and PDF formats.
- [ ] OFX/QFX import.
- [ ] Recurring transaction detection.
- [ ] Merchant normalization and alias management.
- [ ] Transfers between the user's own accounts.
- [ ] Refund and reversal matching.
- [ ] Budgets and monthly targets.
- [ ] Export filtered transactions to CSV.
- [ ] Export the on-screen report to PDF.
- [ ] Optional deterministic categorization rules as a supplement to the stored `llama3.1` result.
- [ ] Splitting an oversized statement across more than one model call.
- [ ] Background jobs for large statements.
- [ ] Cloud deployment and private object storage.
- [ ] Optional bank data integrations, subject to availability and consent.

---

# 6. Core UI pages

Build the following pages incrementally as their backend capabilities become available.

| Route | Page | Main purpose |
|---|---|---|
| `/login` | Login | Authenticate |
| `/register` | Registration | Create user |
| `/` | Dashboard | Sample-style spending report for the current selection |
| `/accounts` | Accounts | Manage bank/card accounts |
| `/statements` | Statements | Search, filter, and open uploaded statements |
| `/statements/upload` | Upload | Upload a statement and watch processing progress |
| `/statements/:id` | Statement detail | Stored summary, transactions, and corrections |
| `/transactions` | Transactions | Search and edit all transactions |
| `/categories` | Categories | Manage categories |

### UI guidelines

- Keep the visual design clean and data-focused, in the spirit of the sample report.
- The upload screen shows a processing bar with estimated percent complete and the current stage.
- The dashboard offers Last 3 months, Last 6 months, YTD, all time, and individual years, plus search and filters over previously submitted statements.
- Use a consistent currency formatter and date formatter. Table amounts are exact. Chart labels may round to the nearest dollar.
- Show the currency beside totals when multiple currencies are possible.
- Use clear debit/credit indicators; do not rely on color alone. The largest statement period and the Miscellaneous bar may use a distinct color, as in the sample.
- Include loading, empty, error, and success states.
- Make transaction tables usable on smaller screens.
- Provide clear confirmation before destructive actions.

---

# 7. API conventions

Use consistent conventions across all endpoints.

### Response shape

Success:

```json
{
  "data": {},
  "meta": {}
}
```

Error:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request could not be processed.",
    "details": []
  }
}
```

### General rules

- Use appropriate HTTP status codes.
- Validate route parameters, query parameters, and request bodies.
- Use pagination for potentially large collections.
- Use ISO 8601 date strings for API date values.
- Use decimal strings for monetary values.
- Never expose internal stack traces to the frontend.
- Scope database queries by authenticated user.
- Keep API contracts documented and covered by tests.

---

# 8. Testing strategy

Testing should be added alongside each phase, not postponed until the end.

| Area | Tool | Examples |
|---|---|---|
| Frontend units | Vitest + React Testing Library | Form validation, formatting, filters |
| API units/integration | Vitest + Supertest | Auth, ownership, CRUD, analytics |
| Database | Test PostgreSQL database | Constraints, migrations, transactions |
| Parser | Pytest | CSV rows, PDF layouts, malformed input |
| End-to-end | Playwright | Upload → progress bar → stored rows → dashboard presets |

### Essential test fixtures

Create synthetic or redacted statements containing:

- Regular debit transactions.
- Credit/income transactions.
- Refunds.
- Transfers.
- Duplicate-looking merchant descriptions.
- Transactions spanning multiple pages.
- Different date formats.
- Negative and positive amount representations.
- Empty and malformed rows.
- Multiple currencies only when multi-currency support is implemented.

Never commit real, unredacted bank statements to the repository.

---

# 9. Cursor Composer execution instructions

## How to use this roadmap

Give Cursor Composer this file and ask it to implement **one phase at a time**. Do not ask it to implement the entire roadmap in one prompt.

At the start of each phase:

1. Ask Cursor to read this roadmap and inspect the current repository.
2. Tell it the exact phase to implement.
3. Require it to list the files it plans to create or modify before making broad changes.
4. Ask it to implement the phase, including tests and documentation.
5. Ask it to run the relevant tests, type checks, linting, and build commands.
6. Ask it to fix failures caused by its changes.
7. Require a concise completion report listing files changed, commands run, test results, known limitations, and the next phase.
8. Review the changes before moving on.

### Master prompt for Cursor Composer

Copy this prompt when beginning work:

```text
Read roadmap.md completely before making changes.

We are building the Bank Statement Analytics application described in the roadmap. Implement only the phase I specify below. Do not implement future phases or add unrelated features.

First inspect the existing repository, identify its current architecture and conventions, and compare it with the roadmap. Preserve working code and avoid unnecessary rewrites.

Before coding:
1. Summarize the current repository state.
2. Identify the requirements and acceptance criteria for the requested phase.
3. List the files you expect to create or modify.
4. Identify any assumptions or blockers.

Then implement the phase incrementally:
- Follow the roadmap's architecture and technology choices unless the existing repository provides a strong reason not to.
- Keep modules cohesive and responsibilities separated.
- Use TypeScript types and runtime validation at API boundaries.
- Add tests alongside implementation.
- Do not use placeholder implementations for required functionality.
- Do not add secrets or real financial data.
- Do not silently skip errors or discard unrecognized statement rows.
- Enforce user ownership on all user-specific data.
- Use decimal-safe handling for monetary values.
- Use the existing local PostgreSQL database `TallyHo`, schema `public`, for SQL and migrations.
- Call local Ollama model `llama3.1` at most once per upload. Dashboard, search, and filters must not call it.
- Keep the dashboard aligned with `OutputExamples/Credit card spending May-Nov 2026.pdf`.
- Keep documentation and .env.example up to date.

After implementation:
1. Run the relevant tests, linting, type checks, and build.
2. Fix issues introduced by this phase.
3. Report exactly what was implemented.
4. List files created and modified.
5. Report commands run and their results.
6. List known limitations and any manual setup still required.
7. Confirm each acceptance criterion as passed, failed, or not tested.
8. Recommend the next phase, but do not start it.

If a requirement is ambiguous, inspect the codebase and choose the simplest maintainable implementation. Ask me only when a decision materially affects data integrity, security, or the architecture.
```

### Phase-specific execution prompt

After the master prompt, append:

```text
Implement Phase [NUMBER] — [PHASE NAME] from roadmap.md.

Do not begin the next phase. Complete and verify this phase before stopping.
```

### Recommended implementation order

| Order | Phase | Completion gate |
|---:|---|---|
| 1 | Phase 0 — Repository inspection | Existing project understood |
| 2 | Phase 1 — Scaffolding | All services run locally |
| 3 | Phase 2 — Database | Migrations and seed work |
| 4 | Phase 3 — Authentication | User isolation verified |
| 5 | Phase 4 — CSV import | Upload, progress bar, and stored rows work |
| 6 | Phase 5 — Transactions | Search and edits work |
| 7 | Phase 6 — Categorization | One `llama3.1` pass per upload is stored |
| 8 | Phase 7 — Analytics | Sample-style report and period presets work |
| 9 | Phase 8 — PDF support | First PDF format works |
| 10 | Phase 9 — Hardening | Security and end-to-end tests pass |
| 11 | Phase 10 — Enhancements | Add only prioritized features |

---

# 10. Definition of done

The MVP is complete when all of the following are true:

- [ ] A user can register and securely sign in.
- [ ] A user can create multiple financial accounts.
- [ ] A user can upload a supported CSV statement and watch an estimated progress bar until processing finishes.
- [ ] The application extracts and normalizes transactions.
- [ ] Local `llama3.1` categorizes each file once, and those categories are stored in `TallyHo`.
- [ ] Dashboards, search, and filters do not call the model.
- [ ] The user can review and correct stored transactions after processing.
- [ ] Duplicate uploads are detected.
- [ ] Transactions and previous statements can be searched, filtered, and edited.
- [ ] The dashboard matches the sample report: summary figures, spending by statement period, category bars, a category-by-statement table, and category detail.
- [ ] The user can open one previous monthly statement or several, and can switch among Last 3 months, Last 6 months, YTD, all time, and an individual year.
- [ ] Payments onto the card and transfers to the user's own account do not inflate spending. Refunds can reduce a category.
- [ ] User data is isolated and protected.
- [ ] Core workflows have automated tests.
- [ ] Local setup is documented and reproducible.

## Final product principle

Prioritize **correct financial data over sophisticated automation**. A transparent import process with a review screen and dependable reports is more valuable than an impressive-looking dashboard built on incorrectly extracted or categorized transactions.
