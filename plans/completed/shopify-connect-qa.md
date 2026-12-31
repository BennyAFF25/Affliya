# Shopify connection QA

Status: in progress.

Problem and intent: Nettmark's domain-free link depends on an unconfigured listing URL. The founder requests a domain input, automatic tracking, and unchanged Stripe billing and fees. This aligns with documented measurable tracking and existing provider isolation; it supersedes the no-input direction in docs/SHOPIFY.md.

Existing flow: install signs state and binds the current business; callback connects and activates the pixel, while only App Store or anonymous grants can claim Shopify billing. Pending completion continues after login. The status endpoint scopes stores by business. The error flash currently loses origin. WooCommerce and optional billing email expose native invalid styling prematurely.

Approach: add strict shared domain parsing and scoped best-effort prefill, origin-only cookie and distinct retries; preserve signed OAuth and billing decisions. Validate mocked connection and failures, UI validation and changed-file lint. No database or configuration changes. Live Shopify behavior remains unverified.

Validation: offline Shopify integration, pixel, billing, fee-waiver and disconnect suites passed; changed-file ESLint and diff check passed. Live Shopify and browser verification remain outstanding. No database, environment, deployment, commit or push was performed. Status: completed.

Follow-up QA: scope flashes to verified OAuth or current user, claim anonymous flashes on first sign-in, clear on sign-out, and discard legacy flashes. Preserve App Store wording without a retry request when listing configuration is absent. Prefill explicit Shopify addresses from all candidates, refocus on repeated retries, retain development localhost WooCommerce URLs, and display Free for cancelled Shopify subscriptions. No billing or data behavior changes. Validation: Shopify integration, billing, pixel, fee waiver, disconnect and isolation mocks passed; changed-file ESLint passed. WooCommerce integration passed; transport test could not bind a local socket in the sandbox. Live browser and Shopify validation remain outstanding.
