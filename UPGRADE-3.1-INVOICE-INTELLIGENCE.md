# SAMBETHELPOS 3.1 — Invoice intelligence
 
**For version 3.1.1, also follow `UPGRADE-3.1.1-PERFORMANCE.md` and apply migration 013 after 012. The five-second polling described below was replaced.**

This package builds on the uploaded 3.0.0-supabase-full source and migration 011. It contains an application implementation, not a deployed production service. JavaScript syntax and three notification middleware tests passed. PostgreSQL integration and browser acceptance tests have not been executed; do not deploy to production until the staging checks below pass.

## What changed

- Existing Purchase invoices page now requires one of four terms on new invoices: 70% Payment Plan, Payment on Delivery, Agreed Timeline (days/weeks/months), or SOR (90%).
- Posting an invoice is the existing stock receipt action and is treated as delivery confirmation. The complete outstanding balance becomes eligible at the applicable threshold; it is not automatically transferred to the supplier.
- FIFO receipt-level stock lots preserve the original invoice line through sales, accepted inter-branch transfers, and carton/piece conversions. Voided sales restore their allocations. Stock adjustments do not count as sales. Older opening balances are unattributed and consumed first. Legacy posted invoices are flagged for review rather than inventing past sales.
- The register shows sales progress, terms and payment eligibility. Actions → View details shows received quantities, net sold, on-hand equivalents, per-product percentage, allocated line revenue and last sale. Revenue excludes allocation of order-wide discounts and tax. Existing average-cost/P&L calculations remain unchanged.
- Managers and directors may record actual full/partial payments when eligible. The server rechecks eligibility and available balance, stores a reference, rejects duplicate references with conflicting details, and retains a payment history. This does not initiate bank transfers. Supervisors can view invoices but cannot record new-workflow payments.
- The existing authenticated Socket.IO connection delivers an invalidation signal after successful HTTP mutations; the invoice page re-fetches scoped data. A 5-second foreground polling fallback covers disconnected sockets, direct database changes and elapsed timelines. No financial data is carried by the socket signal.

## Business assumptions requiring sign-off

1. Percentage = net sold original invoice-unit equivalents / total received original invoice-unit quantities. For example, 12 pieces sold from a 24-piece carton = 0.5 original carton. Different invoiced units (cartons, pieces, kilograms etc.) are summed in their original invoiced units, not weighted by cost; suppliers must agree this basis before relying on eligibility for mixed-unit invoices.
2. FIFO is accounting attribution, not physical batch identification. Existing stock is not attributed retroactively. A historical invoice cannot use automated settlement until separately reconciled by management.
3. Days/weeks/months are counted from posting/confirmed delivery in Africa/Lagos. Months are calendar months, not fixed 30-day periods. Time-based payments are labelled overdue after 24 hours past their due timestamp; no grace period delays eligibility. Threshold-based invoices become due while the threshold is satisfied. Voiding a sale may put an unpaid remainder back into not-due; recorded payments are retained.
4. Stock adjustments remove FIFO lots without counting them as sold. The original invoiced quantity remains the denominator. Supplier-return credits, partial customer refunds, physical batch selection, settlement reversal and multi-stage payment approval are not implemented in this release. Tracked partial/full refund status changes are blocked until a proper reversal workflow exists. A paid invoice cannot be voided. The application records actual authorized payments; it is not a cash/bank integration or separate accounting ledger.
5. Existing historical draft invoices can retain legacy terms; new invoices must choose a term. Historical drafts with recorded payments cannot change to a new term without reconciliation. Existing historical posted invoices remain in review.

## Installation — staging first

1. Make a complete copy of the existing application and a Supabase database backup. Use a separate staging Supabase project with migrations 001–011 and a valid active director account. Stop all app instances, stock workers and other database writers before migration.
2. Extract this ZIP into a separate directory. Preserve the real `.env` securely from your original deployment; the ZIP intentionally excludes `.env`, `.git`, node_modules and historical backups. Ensure the staging `.env` points only to the staging project. Use Node.js 20+.
3. In **staging Supabase Dashboard → SQL Editor**, run the contents of `supabase/migrations/202608090012_invoice_intelligence.sql`. For an existing database, do not rerun 001–011, `RUN_AFTER_PHASE2_FULL_FUNCTIONALITY.sql`, or the old bootstrap scripts; they may overwrite transactional functions. Migration 012 is a one-time transactional migration. For a fresh database apply 001–012 in chronological order, then bootstrap as required by the base project.
4. In the extracted project directory run `npm ci`, `npm run test:invoice`, and `npm start`. For local development use `npm run dev` instead of `npm start`.
5. Open `http://localhost:3000`, sign in as a director or inventory manager and open Inventory → Purchase invoices. Confirm new drafts cannot be posted without a payment term; then exercise all four terms. Verify existing invoices and balances remain unchanged.
6. Run `supabase/TEST_INVOICE_INTELLIGENCE_STAGING.sql` in the staging SQL Editor. The test uses synthetic data inside a rollback-only transaction. It requires an active director linked to Supabase Auth. Verify the final PASS notice, and check any SQL errors. No actual supplier payments occur. The script is supplied but was not executed in the build environment.
7. Run `supabase/AUDIT_INVOICE_STOCK_RECONCILIATION.sql`. Inspect mismatches; no rows from the first query is the goal. Investigate missing movement records rather than adjusting invoice lots manually. Test concurrent checkouts, sales voids, transfers, conversions (both directions), month-end timelines, duplicate payment submissions, user roles, and branch restrictions. Confirm Socket.IO updates in two separate browser sessions and fallback polling with the socket disconnected. Test legacy draft handling and paid-invoice void prevention. Perform a browser review on desktop and mobile.
8. Only after staging and business acceptance: take a fresh production backup, schedule a maintenance window, stop all writers, run migration 012 exactly once, install the upgraded application files while preserving the production `.env`, run npm ci, restart, and reconcile. Do not simply deploy the new JS without the database migration.

## Rollback

A production rollback after new transactions requires a coordinated database/application restore or a forward repair plan. Do not drop the new tables or revert the SQL functions independently: that would destroy invoice attribution or cause inconsistent stock records. The original uploaded ZIP is unchanged.

## Changed files

- `supabase/migrations/202608090012_invoice_intelligence.sql`
- `supabase/TEST_INVOICE_INTELLIGENCE_STAGING.sql`
- `supabase/AUDIT_INVOICE_STOCK_RECONCILIATION.sql`
- `controllers/purchaseController.js`, `routes/purchaseRouter.js`
- `Public/purchase-invoices.html`, `Public/purchase-invoices.js`, `Public/accounting.css`
- `server.js`, `middleware/invoiceMonitoring.js`
- `tests/invoice-monitoring.test.js`, `package.json`, `package-lock.json`

All other application modules are carried forward from the uploaded project. No live Supabase database was accessed or modified during this build.
