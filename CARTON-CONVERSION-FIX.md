# Carton / Piece Conversion 500 Error Fix

## What was wrong

The conversion page allowed a carton/piece rule to be used when one product did not yet have a `stocks` row at the selected location. The Supabase function `convert_product_stock` required both rows to exist and raised an exception, which the production API returned as HTTP 500.

This was most visible for **Pieces → Carton** when the piece product had stock but the carton product had never previously been stocked at that location.

## What was changed

- `convert_product_stock` now creates missing zero-balance stock rows atomically before locking the carton and piece records.
- The source side still has to contain enough available stock; insufficient stock is rejected normally.
- Conversion-specific business errors are returned as useful 4xx responses instead of a generic 500.
- The browser checks the displayed source availability before posting.
- The original fresh-install transaction migration was updated as well.

## Existing deployed database: required step

Replacing the JavaScript files alone is not enough because the live Supabase database already contains the old stored function.

1. Open **Supabase Dashboard → SQL Editor**.
2. Open `supabase/APPLY_CARTON_CONVERSION_FIX.sql` from this project.
3. Copy the SQL contents into the SQL Editor and click **Run**.
4. Redeploy/restart the Node application with the updated files.
5. Refresh the Carton & Piece Conversion page and retry **Pieces → Carton**.

The migration-equivalent file is `supabase/migrations/202608090011_fix_carton_piece_conversion.sql`.
