# Followbulk

Followbulk is a customer/admin SMM reseller panel built with a static GitHub Pages frontend, Supabase Auth/database/Edge Functions, and GCSMM as the upstream provider.

## Live pages

- Storefront: https://thundermighty24.github.io/followbulk/
- Customer panel: https://thundermighty24.github.io/followbulk/customer.html
- Admin panel: https://thundermighty24.github.io/followbulk/admin.html

## Current application features

- Customer sign-up/login and separate admin access
- Customer service catalogue through a restricted catalogue RPC
- Customer order submission through the server-side `gcsmm-place-order` Edge Function
- Idempotency protection for unresolved order submissions
- Customer order history and provider status refresh while the customer page is open
- Admin pricing controls for default, category, and individual-service markups
- UPI top-up requests with UTR reference; credits are posted only after an administrator verifies the actual payment
- Duplicate UTR protection and wallet ledger reconciliation
- Admin order review, including orders that need a provider reference checked against GCSMM
- Admin stale-order monitoring
- Customer-selectable dashboard themes

## Architecture and security

- Browser code uses only the Supabase public/publishable key.
- Never expose `SUPABASE_SERVICE_ROLE_KEY`, the GCSMM API key, or the order-status scheduler secret in browser code or public files.
- Customer catalogue data and admin catalogue/pricing data are served through role-checked RPC functions.
- Wallet credits require the admin approval path; a UTR/reference alone is not proof of payment.
- Failed or ambiguous provider submissions must be reviewed before retrying. Never create a replacement order simply because the browser did not show a response.
- The scheduled order-status worker is included in the repository but is **not active until its SQL migration, Edge Function deployment, secrets, and first manual GitHub Actions run are completed**.

## Background order-status automation

The production Supabase `pg_cron` job `followbulk-order-status-every-10-minutes` is active and invokes `gcsmm-order-status-cron` every 10 minutes using a private secret stored in Supabase Vault. The GitHub Actions workflow is manual-only (`workflow_dispatch`) and is not the production scheduler. The worker checks at most 10 existing provider-linked active orders per run. It does not place orders, cancel orders, issue refunds, or change wallet balances.

See [ORDER-STATUS-AUTOMATION-SETUP.md](ORDER-STATUS-AUTOMATION-SETUP.md) for the current deployment notes and safe manual fallback.

## Before accepting public customers

- Confirm Supabase Auth Site URL and allowed redirect URLs use the intended public domain.
- Confirm at least one separate test customer and one admin login; never use an admin account for customer purchases.
- Verify an actual UPI payment in the bank/UPI app before approving a top-up.
- Reconcile each pending top-up against the wallet ledger.
- Monitor provider-linked orders, missing provider references, stale statuses, and GCSMM balance/availability.
- Publish clear Terms, Privacy, Refund/Delivery, and Support information before actively soliciting customers.
- Review every catalogue item against the relevant social platform's rules and applicable law. Do not claim artificial likes, followers, views, or other engagement manipulation is platform-approved or risk-free.

## Operational note

A successful test order proves that the tested path worked once; it does not prove every failure, refund, provider timeout, payment dispute, concurrent order, or account-recovery scenario. Start with a small, controlled rollout and monitor every order and wallet movement.
