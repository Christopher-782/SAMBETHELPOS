# SAMBETHELPOS 3.1.4 — Mixed-stock posted invoice amendments

Based on the supplied 3.1.3 archive. This release changes the existing amendment RPC and the purchase-invoice screen. It does not change checkout or introduce local catalogue caching.

## Installation (staging first)

1. Back up database and source. Ensure migrations 001–015 are already installed, particularly 015. Apply any missing predecessor migrations in order; never blindly replay an already-applied migration.
2. In Supabase SQL Editor run `supabase/migrations/202608090016_mixed_stock_amendments.sql` as database owner. It replaces the existing `amend_posted_invoice` function with the same signature and service-role permissions. No data rewrite is performed by the migration.
3. Run `supabase/AUDIT_INVOICE_STOCK_RECONCILIATION.sql` (read-only). Its first two result sets should have zero mismatches. Then run `supabase/TEST_POSTED_INVOICE_AMENDMENTS_STAGING.sql` and `supabase/TEST_MIXED_STOCK_AMENDMENTS_STAGING.sql` on staging only, each as a separate query. Both require an active Auth-linked director and create fixtures inside a transaction with final ROLLBACK. On any exception, ensure the test transaction is rolled back before retrying. Do not run fixture tests against a live business database.
4. Extract application package, restore your private `.env` file, and run `npm ci`, `npm run test:invoice`, `npm run test:lookup`, then `npm start` (or `npm run dev`). Hard refresh the browser.
5. Inventory / Purchase Invoices / Actions / Edit posted invoice. Select financial correction, change only the affected product and enter reason. Verify stock, invoice details, supplier balance, payment eligibility, and amendment history before release to production.

## Behaviour

- Multiple purchase receipts of the same SKU no longer automatically block amendments. The specific target invoice lot must still exist in full at its original branch. The aggregate physical stock must match lot totals. Other stock lots are not modified.
- Only changed lines (including changes to allocated invoice discounts) go through stock-specific financial checks. An unchanged sold line no longer prevents a correction to a different eligible line. A header-only tax adjustment does not revalue inventory.
- The new balance is `current_quantity - old_invoice_quantity + corrected_invoice_quantity`. The new stored average uses `current_quantity * current_average - old_invoice_quantity * old_effective_cost + corrected_invoice_quantity * corrected_effective_cost`, divided by the new balance, rounded to four decimals. This preserves the existing moving-average accounting basis; small accumulated rounding differences are possible. Tax is not included in effective cost, consistent with the existing receipt logic.
- Receipt-only mixing after receipt is supported; any subsequent non-receipt stock movement for the changed product at that branch (apart from its own previous amendments) still blocks editing, even if it consumed another lot. Transfers, conversions, reservations, unverified historical stock and paid invoices remain restricted. Do not edit or delete movement history to circumvent these controls.
- Newer branch or global purchase-price metadata is preserved. Last purchase price is amended only if the original receipt can be identified as the latest and existing metadata matches; ambiguous timestamps or independently changed costs are preserved. Historic sale costs are never rewritten.
- Original FIFO lot dates remain unchanged; correcting a received quantity represents a correction to the original receipt, not a new delivery. New deliveries should be separate purchase invoices.
- Same request ID is idempotent; stale versions, role checks, audit history, stock locks, reconciliation trigger and transaction rollback remain intact. Stock valuation before and after is recorded in amendment JSON and shown in history. A changed invoice quantity recalculates current payment eligibility. Changes to agreed obligations require supplier approval and manager review.

## Validation and remaining work

Existing Node tests (controller and middleware mocks): 12/12 passed in build environment. JavaScript syntax and package integrity checked. SQL integration and live browser acceptance were not executed; no database credentials or PostgreSQL/Supabase instance were used. The staging tests are executable checks, not evidence of a passed live database test.

This release does not implement supplier returns, credit/debit notes, invoice line additions/removals, partial/full paid invoice corrections or payment reversals. Those require explicit financial adjustment and inventory provenance workflows. It also does not resolve a failed amendment if the target line was consumed, transferred, converted, reserved, unverified, or has a valuation discrepancy. The original 3.1.3 fixture location-code problem is fixed by uppercase tokens. The sold-product rejection test now changes a quantity rather than sending an unchanged patch.
