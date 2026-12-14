# SAMBETHELPOS 3.1.3 — Posted invoice amendments and supplier payment centre

Base: 3.1.2 dynamic product lookup. Local-first product caching is intentionally deferred. No dependency changes.

## Deploy safely

1. Back up the application, `.env`, and Supabase database. Use a staging copy, with staging credentials. Stop application writes during migration.
2. Ensure migrations 001–014 have already succeeded. Apply only outstanding migrations in sequence. For an installation at 3.1.2, run `supabase/migrations/202608090015_posted_invoice_amendments.sql` in the staging SQL Editor. The file is transactional and is not intended to be rerun after successful application.
3. Run `supabase/AUDIT_INVOICE_STOCK_RECONCILIATION.sql` and review the first two result sets (zero rows expected). Resolve discrepancies before production use; never delete inventory to clear a mismatch.
4. Run `supabase/TEST_POSTED_INVOICE_AMENDMENTS_STAGING.sql` on staging only. The fixture needs an active director linked to Supabase Auth; the transaction rolls back. Also run outstanding prior staging tests for migrations 012–014. SQL tests have been supplied, not executed in the build environment.
5. Restore the original private `.env` pointing to staging, run `npm ci`, `npm run test:invoice`, `npm run test:lookup`, then `npm start`. Hard refresh (`Ctrl+Shift+R`). Test browser behaviour for a manager and a director, supervisor denial, and branch isolation.
6. Promote only after successful staging SQL and browser tests; take a fresh production backup before applying migration 015. Do not downgrade the database or remove audit records after amendments have been committed without a documented data recovery plan.

## Features

- Purchase invoice register → Actions → Edit posted invoice. Only directors/managers may amend a posted invoice. Managers remain branch-scoped. Draft editing is unchanged. Supply a reason of 5–500 characters. Invoice ID, internal invoice number, receiving branch, original delivery date and existing payment history stay unchanged.
- Reference and notes may be edited after posting, even if a payment exists. Payment terms and their timeline can be amended only before payment; percentage-based terms need verified stock tracking. Deadlines use the original posting/delivery timestamp in Africa/Lagos. New terms must reflect supplier agreement.
- Optional financial correction changes existing line quantities, costs, line discounts, invoice discount and tax. This deliberately conservative first release requires the entire invoice to be unpaid and all original lots to be untouched, unreserved, reconciled, and the sole stock at the receiving branch for each product. Later branch stock movements, conversions, allocations, or changed purchase costs block the correction. All financial changes are committed together, including stock balances, exact original lots, inventory valuation, product cost, movement records, and invoice totals. Adding/removing products, changing supplier identity/branch, changing original delivery or invoice dates, mixed-cost stock, already-sold stock, supplier credits and payment reversals are not supported by this amendment workflow. Do not bypass these guards manually.
- The amendment RPC verifies role/branch, locks records, checks the invoice timestamp, and uses a unique request ID for safe retries. Audit snapshots retain before/after header and line data, actor and reason. Use Actions → Amendment history; stock movements show Invoice Amendment. Existing records are not backfilled. SQL changes are atomic; concurrent conflicting writes can be rejected and require a reload.
- Supplier Payment Centre: button beside New purchase invoice. Branch and eligibility filters, outstanding/due/overdue/not due/review/paid summary, paginated queue and invoice details for existing authorized payment recording. Review items are not included in payable totals. It loads on demand and refreshes manually, avoiding extra polling. It records payment through the existing workflow, not a bank transfer or new approval workflow.

## Validation performed locally

JavaScript syntax checks and Node tests (8 invoice tests and 4 lookup tests). These tests include mocked RPC routing, scope forwarding, role denial, version preservation, and error mapping. No live Supabase database, browser acceptance, or network performance measurements were available. SQL and actual concurrency behaviour require staging validation. The staging fixture checks financial correction, retry idempotency, stale writes, threshold changes, sale and payment restrictions, queue totals and stock reconciliation.
