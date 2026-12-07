# Followbulk background order-status automation

## Current production state

The production scheduler is a Supabase `pg_cron` job named `followbulk-order-status-every-10-minutes`. It is active and runs every 10 minutes (`*/10 * * * *`), calling the `gcsmm-order-status-cron` Edge Function.

The cron request reads `order_status_cron_secret` from Supabase Vault and sends it in the private `x-followbulk-cron-secret` header. The Edge Function has platform JWT verification disabled intentionally and validates that private header itself before using server-side credentials.

The separate GitHub Actions workflow at `.github/workflows/followbulk-order-status-sync.yml` is manual-only (`workflow_dispatch`). It is not the production scheduler.

## Worker limits and safety

- Checks only existing orders with a nonblank GCSMM provider order ID and status pending, processing, or in_progress.
- Claims at most 10 eligible orders per run.
- Uses row locks with `SKIP LOCKED` and a 10-minute retry cooldown to reduce duplicate concurrent polling.
- Applies updates only when the order/user/provider reference and original update snapshot still match.
- Does not create or resubmit orders, cancel orders, approve wallet top-ups, issue wallet refunds, or change wallet balances.
- Customer-page status refresh remains separately available while the customer is signed in.

## Operational checks

In Supabase SQL Editor, inspect the scheduler with:

```sql
select jobid, jobname, schedule, active
from cron.job
where jobname = 'followbulk-order-status-every-10-minutes';
```

Inspect recent scheduler invocations with:

```sql
select jobid, status, start_time, end_time, return_message
from cron.job_run_details
where jobid = 2
order by start_time desc
limit 10;
```

A successful scheduler invocation confirms that the scheduled SQL ran; it is not by itself proof that every provider order was updated. Continue monitoring Edge Function responses, stale orders, missing provider references, GCSMM availability, and wallet reconciliation.

## Secrets

Keep `SUPABASE_SERVICE_ROLE_KEY`, `GCSMM_API_KEY`, and `ORDER_STATUS_CRON_SECRET` server-side. The cron secret is stored in Supabase Vault and Edge Function secrets. Never place secrets in browser code, public repository files, screenshots, or chat.

The manual GitHub Actions fallback requires the repository secrets documented in its workflow. Keep that workflow manual-only unless the production scheduling design is deliberately changed and reviewed.
