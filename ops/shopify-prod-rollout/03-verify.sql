-- READ-ONLY verification after 01 + 02.
select column_name from information_schema.columns where table_schema='public' and table_name='shopify_stores'
   and column_name in ('refresh_token_encrypted','access_token_expires_at','refresh_token_expires_at');          -- expect 3
select billing_provider, count(*) from public.business_entitlements group by billing_provider;                   -- expect all 'stripe'
select relname, relrowsecurity from pg_class where relname in ('shopify_pending_installs','shopify_app_subscriptions'); -- expect RLS true
select grantee, privilege_type from information_schema.role_table_grants
 where table_name in ('shopify_pending_installs','shopify_app_subscriptions') and grantee in ('anon','authenticated'); -- expect none
select proname from pg_proc where proname in ('claim_shopify_billing','reserve_stripe_billing','sync_shopify_billing'); -- expect 3
select conname, convalidated from pg_constraint where conname='shopify_expiring_connected_token';               -- expect 1 row, convalidated=false
