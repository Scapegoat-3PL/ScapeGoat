# Custom Formfill Stripe checkout

The checkout is a card-only Stripe Payment Element, guest checkout, USD 200000 cents fixed server-side. All customer details are captured by the server; a Stripe-signed webhook retrieves and verifies the PaymentIntent before writing a purchase and queuing delivery jobs. Test jobs are routed only to the configured test email. The n8n workflow is Scapegoat — Custom Formfill Purchase Delivery (J40dYeYwy2bPXszC).

## Configuration (Supabase Edge Function Secrets)

Test credentials remain STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY, STRIPE_WEBHOOK_SECRET. For live mode add CUSTOM_FORMFILL_STRIPE_LIVE_SECRET_KEY (prefer an rk_live_ restricted key with Payment Intents read/write permission; sk_live_ remains supported), CUSTOM_FORMFILL_STRIPE_LIVE_PUBLISHABLE_KEY, CUSTOM_FORMFILL_STRIPE_LIVE_WEBHOOK_SECRET. Configure Stripe test and live webhook endpoints for payment_intent.succeeded at https://dtmeaqjtreawxnlzkenq.supabase.co/functions/v1/custom-formfill-checkout/webhook. Each mode uses its own signing secret and corresponding PaymentIntent API key. Keep both signing secrets for retries of existing events.

CUSTOM_FORMFILL_MODE=test or live, CUSTOM_FORMFILL_LIVE_ENABLED=true only after successful test and live credential configuration. CUSTOM_FORMFILL_STATUS_SECRET is a random secret of at least 32 chars; CUSTOM_FORMFILL_QUESTIONNAIRE_URL=https://form.jotform.com/262937894386074; CUSTOM_FORMFILL_INTERNAL_EMAIL=josh@hawkishllc.com,sean@hawkishllc.com; CUSTOM_FORMFILL_TEST_EMAIL=josh@hawkishllc.com. Never commit secrets. The live pricing page accepts live mode only, while custom-formfill-checkout-test.html accepts test mode only; a mode change between config and intent returns 409. The status token verifies submitted attempts on refresh, and completed status is retained in the tab until explicitly starting a new purchase.

## Tests and release

Run node --test tests/custom-formfill-checkout.test.mjs. The actual Stripe test-mode guest payment was verified 2026-12-18 on the isolated preview using the test card. Supabase recorded 200000 USD cents with all customer fields; both n8n test messages were marked sent. Test and live payments remain distinguished. Review any stuck 'sending' delivery jobs manually before retry to avoid duplicate emails. Before enabling real payments confirm live Stripe keys and signing secret, deploy pricing checkout, verify /config reports live enabled and check the form without submitting a charge. Remove/disable test preview at final cutover.
