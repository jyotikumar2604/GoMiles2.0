# Razorpay payments: setup and how it works

**Status:** implemented and tested with a fake gateway. **Not verified against real Razorpay.** Use Razorpay **test mode** first.

## How a payment flows
1. The owner issues a quote that includes an **advance amount** (an owner decision, set per quote; 0 means no advance).
2. The customer accepts the quote on the booking status page. The booking is now "accepted", **not confirmed**.
3. The customer clicks **Pay advance**. The browser asks OUR server for an order. **The server decides the amount** from the accepted quote; the browser cannot choose it.
4. Razorpay's payment window opens. After payment the browser sends back three values; **our server recomputes Razorpay's signature** (HMAC-SHA256 of `order_id|payment_id` with the key secret) and only then marks the payment verified.
5. Razorpay also calls our **webhook**. Its signature (HMAC-SHA256 of the exact raw body with the webhook secret) is checked. Repeat deliveries are harmless; a different second payment on the same order, or an amount that does not match, is flagged for the owner and not counted.
6. The owner presses **Confirm booking**. It works only if the quote is accepted, the route has not changed, and the verified advance covers the required advance.
7. Refunds are decided and approved by the owner (amount capped by what was paid) and sent to Razorpay from the booking screen. No refund is ever automatic.

## Setup
1. Create a Razorpay account (business KYC is needed for live mode). Start in **Test mode**.
2. Dashboard > Settings > API Keys > generate keys. Put them in `server/.env`:
   `RAZORPAY_KEY_ID=...` and `RAZORPAY_KEY_SECRET=...` (never in the frontend, never in Git). The key **id** is public and is sent to the browser with each order; the **secret** never leaves the server.
3. Dashboard > Settings > Webhooks > add a webhook:
   * URL: `https://YOUR-API-HOST/api/webhooks/razorpay` (must be public HTTPS; for local tests use a tunnel such as ngrok).
   * Secret: choose a long random text and put the same text in `RAZORPAY_WEBHOOK_SECRET`.
   * Events: `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`.
4. Make sure payments are **auto-captured** in your Razorpay settings (otherwise a payment stays "authorized" and the webhook for capture never arrives).
5. Restart the server. The dashboard Overview shows whether Razorpay orders and the webhook secret are configured.
6. Test: make a booking, quote it with an advance of at least ₹1, accept as the customer, pay using a test method from Razorpay's own test-mode documentation, then confirm in the dashboard. Check Dashboard > Webhooks for 200 responses.

## Safety rules built in
* Amounts are whole paise and decided on the server. The minimum order is ₹1 (100 paise).
* A browser "success" screen alone never marks a payment paid.
* The same payment id can be recorded only once (database-unique); repeated verification or webhook calls return success without duplicating.
* Paying never confirms a booking. Only the owner does, after the advance is verified.
* Secrets and keys are never logged or returned; error text is redacted.
* If Razorpay is not configured, payment screens say so and the owner can record cash/UPI/bank receipts instead.

## Not built / decisions needed
Invoices and GST receipts · automatic balance reminders (needs a notification channel and a scheduler) · refund policy and percentages · accepted balance-payment methods.
