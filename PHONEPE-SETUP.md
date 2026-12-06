# PhonePe Payment Gateway Setup

This integration is deployed in Supabase but remains inactive until merchant credentials are configured and the customer page is connected.

## 1. Confirm gateway access

In the PhonePe Business merchant portal, confirm that **Payment Gateway / Online Payments** is activated for your merchant account. A normal Business QR code alone is not sufficient for automated website wallet credits.

Do not share credentials in GitHub, chat, screenshots, or frontend JavaScript.

## 2. Supabase Edge Function secrets

Open Supabase Dashboard → Project Settings → Edge Functions → Secrets (the menu may be labelled Edge Function Secrets) and add:

| Secret | Purpose |
|---|---|
| PHONEPE_CLIENT_ID | PhonePe PG client ID |
| PHONEPE_CLIENT_SECRET | PhonePe PG client secret |
| PHONEPE_CLIENT_VERSION | Version supplied in PhonePe PG credentials |
| PHONEPE_ENV | Set to SANDBOX during testing |
| PHONEPE_WEBHOOK_USERNAME | Webhook username configured in PhonePe |
| PHONEPE_WEBHOOK_PASSWORD | Webhook password configured in PhonePe |
| FOLLOWBULK_REDIRECT_URL | Exact public customer dashboard URL |

Supabase provides SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and the project anon/publishable key to Edge Functions automatically.

Never expose the service role key or PhonePe client secret in app.js, HTML, GitHub Pages, or a screenshot.

## 3. Configure PhonePe webhook

Webhook endpoint:

`https://genylcxbfrjkwfaepmjc.supabase.co/functions/v1/phonepe-webhook`

Configure the webhook in the PhonePe PG merchant dashboard using the exact username/password stored in Supabase. Enable the checkout order completed and failed events supported by the merchant portal. The webhook endpoint has JWT verification disabled because it authenticates using the configured PhonePe webhook credentials.

## 4. Sandbox first

Keep PHONEPE_ENV=SANDBOX until:
- PhonePe confirms sandbox credentials and API access.
- A sandbox checkout completes successfully.
- The signed webhook is received and validated.
- The wallet ledger receives exactly one credit for the matching amount.
- Duplicate webhook delivery does not create a second credit.

Do not change to PRODUCTION until PhonePe approves the merchant for live PG transactions and all sandbox tests pass.

## 5. Current implementation status

- phonepe_payments table and wallet-credit RPC: deployed.
- phonepe-create-payment Edge Function: deployed, JWT required.
- phonepe-webhook Edge Function: deployed, webhook authentication required.
- Customer checkout button / payment history UI: not yet connected.
- Merchant credentials and PhonePe webhook registration: must be supplied/configured by the merchant.

A UPI QR transfer or UTR entered by a customer must continue through manual admin verification unless a separate bank/PSP verification service is integrated.
