-- READ-ONLY. Production (gpaccxkfvcxzzpilsjww) precheck before the Shopify App Store rollout.
-- Checked read-only on 8 Dec 2026: 0 shopify_stores rows, no refresh/expiry columns,
-- no shopify_pending_installs / shopify_app_subscriptions, no billing_provider column, 283 entitlements.
select status, count(*) from public.shopify_stores group by status;                       -- expect [] (or only non-connected)
select column_name from information_schema.columns
 where table_schema='public' and table_name='shopify_stores'
   and column_name in ('refresh_token_encrypted','access_token_expires_at','refresh_token_expires_at'); -- expect none
select column_name from information_schema.columns
 where table_schema='public' and table_name='business_entitlements'
   and column_name in ('billing_provider','stripe_billing_reserved','growth_trial_used','growth_trial_started_at'); -- expect only growth_trial_*
select to_regclass('public.shopify_pending_installs') as pending, to_regclass('public.shopify_app_subscriptions') as subs; -- expect null, null
select count(*) as entitlements from public.business_entitlements;
select version, name from supabase_migrations.schema_migrations
 where name in ('shopify_review_readiness','shopify_billing');                             -- expect none
