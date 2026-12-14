# SAMBETHELPOS 3.1.10 — Direct supplier payments

This cumulative release supersedes the payment request/approval instructions in UPGRADE-3.1.9-SUPPLIER-FINANCE.md. The earlier migrations are retained for existing installations and fresh database history.

## Install
1. Back up the application and database. Use a staging Supabase project first. Pause application writes during the migration and coordinate the database and application switch.
2. If 001–021 are already applied, execute only `supabase/migrations/202608090022_direct_supplier_payments.sql`. Otherwise apply any missing migrations in order through 022. Do not rerun applied migrations.
3. Run `supabase/AUDIT_INVOICE_STOCK_RECONCILIATION.sql` and the updated `supabase/TEST_SUPPLIER_FINANCE_STAGING.sql` in staging. The latter needs one active Auth-linked director, creates fixtures, and rolls back. Investigate any error before production.
4. Extract this release, restore the private `.env` (not included), then run `npm ci`, `npm run test:invoice`, `npm run test:lookup`, `npm start`. Hard-refresh the browser.

## Accountant workflow
The application has no dedicated Accountant role. A person using the existing Manager or Director role may record supplier payments, subject to branch access. Managers are not an accountant-only permission set. Supervisor and Cashier cannot record supplier payments. No request, approval or second director is required.

Purchase Invoices → Actions → Mark as paid / record payment (for due/overdue posted invoices), or View details → Supplier Finance. Confirm the actual amount, method (bank transfer, cash, card), and unique payment reference or receipt number for that invoice. The form defaults to the remaining balance, rounded down to payable kobo. Lower the amount for a partial payment. Confirm only funds already paid. This does not initiate a transfer. The supplier statement and forecast are recalculated from the authoritative invoice balance when loaded. The invoice register and finance detail refresh after recording. The form and endpoint retain eligibility checks: 70%, 90%, delivery or agreed timeline. Legacy/unverified invoices require reconciliation. Fractional-kobo balances, if present, require a properly authorized financial correction; do not record fictitious payments.

## Preservation and safeguards
- Pending and approved but unrecorded historical payment requests are cancelled by migration 022, not deleted. Check whether funds actually moved for any such request; if so, record the actual payment against the original invoice. Recorded payments, reversals and old request records remain in the database. No request or approval actions remain exposed in the current app; old request RPC actions are disabled.
- Direct recording uses the original validated payment routine under an invoice row lock. It validates access, posted status, contractual eligibility and outstanding balance. Repeated invoice/reference/amount/method is an idempotent replay; conflicting or reversed references are rejected. Use the same reference if retrying after a network error. Duplicate detection is invoice-specific.
- Directors can reverse incorrect accounting records with reason and evidence reference. This is not a refund or money movement. The prior record remains.
- Supplier statements are current snapshots, not a historical running ledger. Existing notes/returns, invoice amendments and forecasts are retained. No change to stock quantities or sale allocation is introduced by this migration.

## Validation
21 Node.js tests passed (17 invoice and 4 product lookup). JavaScript syntax checks passed. SQL staging integration and browser acceptance still need to be performed on your own staging installation. This release does not add a dedicated accountant role or offline/local-first lookup.
