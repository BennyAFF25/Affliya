# Production rollout SQL: Shopify App Store readiness + Shopify Billing

For the release of PRs #39 and #41 (and #50 / #51 stacked on them) to `main`. **Needs Ben's go-live OK. Nothing here has been run on production.**

Production project: `gpaccxkfvcxzzpilsjww`. Production had **no Shopify store rows** when checked read-only on 8 Dec 2026 (ACDT), so no live connection is affected by the new token constraint.

## Order
1. **Backup** (on the box, never committed):
   `pg_dump` of `public.business_entitlements`, `public.business_entitlement_events`, `public.shopify_stores` and the schema (`--schema-only` for `public`), plus `select * from supabase_migrations.schema_migrations`. Store in `/workspace/db-backups/prod-shopify-<date>/` with a `GOLIVE-LOG.md`, the same as the Growth Partner rollout.
2. Run `00-precheck.sql` (read-only) and compare against the expected comments.
3. Apply `01-apply-shopify-review-readiness.sql` as migration **shopify_review_readiness**.
4. Apply `02-apply-shopify-billing.sql` as migration **shopify_billing**.
   - The two files are verbatim copies of the repo migrations. They are out of timestamp order compared with production history (Growth Partners, terms and billing emails were applied later), so apply them explicitly with `apply_migration`, **not** `supabase db push`.
   - Both are additive. Nothing existing is rewritten: `billing_provider` defaults to `stripe` for all 283 entitlements.
5. Run `03-verify.sql`.
6. Set production env vars, then merge/deploy the release:
   - `SHOPIFY_CLIENT_ID` = `504d490cc8b4e692142ff5713bfa6de3`
   - `SHOPIFY_CLIENT_SECRET` (production app secret)
   - `SHOPIFY_TOKEN_ENCRYPTION_KEY` (new 32-byte key, kept in the backup notes' secret store, never committed)
   - `SHOPIFY_BILLING_TEST` (`true` until the review charge test, then `false`)
   - `SHOPIFY_GROWTH_PRICE_AMOUNT=49.00`
   - `SHOPIFY_APP_STORE_URL` once the listing URL exists
   - `NEXT_PUBLIC_BASE_URL` is already `https://www.nettmark.com`.
7. Smoke test, then `shopify app deploy` of `shopify.app.toml` (www URLs, compliance webhooks, scopes `write_pixels,read_customer_events`).

## Undo
`99-undo.sql`: roll back the app deployment first (code reads `billing_provider`), then billing, then readiness.
