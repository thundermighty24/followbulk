# Followbulk background order-status automation

This worker checks existing, provider-linked orders only. It does not create/resubmit orders, cancel orders, refund wallets, or approve top-ups.

## Before enabling

1. Apply `supabase/migrations/20261202_order_status_background_tracking.sql` in the Followbulk Supabase SQL Editor.
2. Deploy `supabase/functions/gcsmm-order-status-cron/index.ts` as an Edge Function named `gcsmm-order-status-cron`.
3. In that function's settings, set **Verify JWT** to **OFF**. The function authenticates its own private `x-followbulk-cron-secret` header before using the service-role key.
4. Confirm the function has the existing server secrets `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `GCSMM_API_KEY`.
5. Create a new random 32-byte hex secret in Supabase SQL Editor:
   `SELECT encode(gen_random_bytes(32), 'hex') AS order_status_cron_secret;`
   Copy it directly from the SQL result. Do not paste it in chat, source files, screenshots, or commit history.
6. Add that same value as an Edge Function secret named `ORDER_STATUS_CRON_SECRET`.
7. In GitHub repository Settings → Secrets and variables → Actions, add:
   - `FOLLOWBULK_SUPABASE_URL`: the Supabase project URL
   - `FOLLOWBULK_SUPABASE_PUBLISHABLE_KEY`: the project's publishable/anon public key
   - `FOLLOWBULK_ORDER_STATUS_CRON_SECRET`: the same random secret from step 5
8. Run the workflow once from Actions → Followbulk order status sync → Run workflow. Check the response has `success: true`.

## Schedule and limits

GitHub Actions is scheduled at minutes 7, 17, 27, 37, 47, and 57 of each hour (UTC). It is best-effort; GitHub may delay scheduled starts. Each run claims at most 10 eligible orders sequentially. A claimed order is eligible again after 10 minutes if it is still active. Customer-page refresh remains available separately.

## Safety properties

- Only orders with a nonblank GCSMM provider order ID and status pending/processing/in_progress are checked.
- Claiming uses row locks with SKIP LOCKED and a 10-minute cooldown to avoid duplicate concurrent polling.
- Updates are constrained by order ID, user ID, provider order ID, original updated_at snapshot, and active status. If another actor changed the order while the provider request was in flight, the worker skips that update.
- Only order status, start_count, remains, and updated_at may be changed. Wallet balances and ledger entries are never touched.
- The service-role key and cron secret stay server-side/GitHub Secrets. Never add either to the browser app or a public repository file.

## Important

This automation is an operational convenience, not a guarantee of instant status updates or a launch certification. Keep monitoring GCSMM, wallet reconciliation, failed orders, and customer support.
