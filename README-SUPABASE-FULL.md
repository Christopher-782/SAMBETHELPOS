> **Version 3.1:** For this invoice upgrade use `UPGRADE-3.1-INVOICE-INTELLIGENCE.md` first. The installation instructions below describe the older baseline; do not rerun older operational SQL on an existing 3.0 database.

# SAMBETHELPOS — Supabase Full Functionality

This is the cumulative Supabase-first application build. It replaces the Phase 2 placeholder routes and connects the existing SAMBETHELPOS interface to Supabase PostgreSQL.

## Modules included

- Supabase Auth login, sessions, users, roles, and location permissions
- Dashboard and branch-scoped summaries
- POS catalogue, barcode/SKU search, cart checkout, discounts, and receipts
- Products, categories, brands, multiple barcodes, stock adjustment, imports, exports, and labels
- Strict location stock visibility
- Suppliers and purchase invoices, including quick supplier/product creation
- Sales history, details, edits, voiding, and audit-safe stock reversal
- Stock movements and inter-location transfers
- Carton-to-piece and piece-to-carton conversion rules and history
- Expenses and approval/voiding workflow
- Professional Profit and Loss and stock valuation reports with PDF/Excel exports
- User/location administration and password resets
- Human resources and private staff passport storage
- Staff chat, direct messages, branch chat, announcements, and unread receipts

## Prerequisite

The fresh database and Phase 2 migrations `001` through `004` must already be installed and the first administrator must already exist. Do not rerun the bootstrap command merely to install this package.

## 1. Back up the current application

Stop Node or nodemon before installation. The installer creates a timestamped backup of files that it replaces, but keep an independent copy of the project as well.

## 2. Run the operational SQL

Open this file locally:

`app-files/supabase/RUN_AFTER_PHASE2_FULL_FUNCTIONALITY.sql`

Copy the **contents inside the file** into **Supabase Dashboard → SQL Editor**, then click **Run**.

Do not type or paste the filename itself into the SQL editor.

The SQL adds the transactional inventory, sales, purchase, transfer, report-support, Storage, and validation functions required by this build.

## 3. Install the application files

From PowerShell in the extracted package folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\install-supabase-full.ps1 -Target "C:\Users\USER\Desktop\SAMBETHELPOS"
```

The installer preserves `.env`, `node_modules`, `package-lock.json`, uploaded files, and unrelated files.

## 4. Confirm `.env`

Keep your real values private. Ensure the main project `.env` contains these settings:

```env
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_key
SUPABASE_SECRET_KEY=sb_secret_your_server_key
DB_PROVIDER=supabase

JWT_SECRET=a_random_value_of_at_least_32_characters
JWT_EXPIRES_IN=1d
JWT_REMEMBER_EXPIRES_IN=30d

DNS_RESULT_ORDER=ipv4first
SUPABASE_STARTUP_STRICT=false
SUPABASE_HEALTH_RETRIES=4
SUPABASE_HEALTH_TIMEOUT_MS=10000
SUPABASE_STAFF_PASSPORT_BUCKET=staff-passports

SUPABASE_USER_CACHE_TTL_MS=15000
SLOW_REQUEST_THRESHOLD_MS=500
KEEP_ALIVE_TIMEOUT_MS=65000
HEADERS_TIMEOUT_MS=66000
REQUEST_TIMEOUT_MS=120000
PORT=3000
NODE_ENV=development
```

Never place the secret key in `Public`, HTML, browser JavaScript, Git, or screenshots.

## 5. Install dependencies and validate

```powershell
cd C:\Users\USER\Desktop\SAMBETHELPOS
npm install
npm run supabase:check
npm run supabase:full:validate
```

A successful full validation reports schema version:

`full-202607310007`

It also verifies the operational database functions and the private `staff-passports` Storage bucket.

## 6. Start the system

```powershell
npm start
```

Open `http://localhost:3000` and log in with the Supabase administrator account.

## Recommended first test

1. Create one test product at OGBA with an opening quantity of 10.
2. Search for it on POS and complete a sale of 1 unit.
3. Confirm the remaining branch stock is 9 and the stock movement exists.
4. Save a supplier and post a small purchase invoice.
5. Confirm stock increases and the invoice appears in reports.
6. Record a test expense and open the Profit and Loss report.
7. Send a staff-chat message and a management announcement.
8. Add a staff record and upload a small JPG/PNG/WebP passport.

Use staging or a backup project for the first complete test. This package has been statically validated, but it has not been executed against your private live Supabase secret key or production data.
