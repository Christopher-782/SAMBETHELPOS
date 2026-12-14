# SAMBETHELPOS 3.1.2 — Dynamic Product Lookup

Based on the full 3.1.1 invoice-performance package. No invoice calculation or posting functions changed.

## Installation
1. Back up the application and database. Validate on staging first. Ensure migrations 001–013 are installed (apply missing migrations in order, not already applied migrations).
2. Run `supabase/migrations/202608090014_dynamic_product_lookup.sql` in Supabase SQL Editor. Index creation can briefly block writes; schedule a maintenance window for a large production catalogue. The migration is transactional and does not modify stock or invoices.
3. Run `supabase/TEST_DYNAMIC_PRODUCT_LOOKUP_STAGING.sql` against staging. It uses existing active location/product data, is read-only, and includes an EXPLAIN ANALYZE example. Test known barcode(s), multiple barcodes, SKU, name prefix, interior name, punctuation, zero stock, other-branch stock and product selection. Existing invoice reconciliation/testing remains necessary.
4. Extract the application, restore the private `.env` (not included), `npm ci`, `npm run test:invoice`, `npm run test:lookup`, then `npm start` or `npm run dev`. Hard refresh (Ctrl+Shift+R).

## Behavior
- POS, purchase invoice product picker, stock transfer picker and carton/piece product picker use one shared branch-authorized RPC instead of repeated barcode and product fetches. Authentication and authorization remain intact.
- Exact barcode/SKU matches take priority and suppress broad matching. Otherwise name, SKU and barcode prefixes rank first, then partial name/SKU, partial barcode, brand/category. Single character searches use prefixes; substring barcode/category/brand starts at three characters. Maximum 40 results from the application (POS displays first 30), type more to narrow. Literal `%`, `_` and `!` are escaped.
- 120 ms typing delay; old requests canceled and stale responses ignored. Scanner Enter bypasses delay. POS auto-adds ONLY on Enter for a unique exact code; click a suggestion otherwise. Configure scanner suffix to Enter/CR. Purchase invoice Enter adds a unique exact match, or use arrow keys and Enter / click for other results. Ambiguous codes require explicit selection.
- POS and transfer return only products with available stock at the authorized branch. Purchase and conversion pickers also show active catalogue products with zero stock or no branch stock row, so receiving/conversion can select them. Only the selected branch's stock is returned; transaction validations are unchanged.
- No price or stock cache is introduced. Browser cancellation does not guarantee an already-running SQL statement stops. Product catalogue management listing and authentication internals are not rewritten in this release.
- The database index and SQL plan improvements need staging measurement. No live Supabase or browser session was available for this build; no measured end-to-end speed is claimed. The Node tests mock the database and check request/response contracts, not SQL execution.
