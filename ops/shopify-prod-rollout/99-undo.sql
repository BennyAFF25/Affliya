-- MANUAL ROLLBACK ONLY. Roll back the application deployment FIRST (to the pre-release production deployment),
-- stop Shopify billing and reconcile any Shopify charges, then run billing undo before readiness undo.
-- Undo A: supabase/undo/20261116120000_shopify_billing.undo.sql
-- Stop Shopify billing and reconcile outstanding subscriptions before rollback.
BEGIN;
DROP FUNCTION IF EXISTS public.sync_shopify_billing(uuid,text,jsonb,timestamptz);
DROP FUNCTION IF EXISTS public.claim_shopify_billing(uuid,text);
DROP FUNCTION IF EXISTS public.reserve_stripe_billing(uuid);
ALTER TABLE public.business_entitlements DROP COLUMN IF EXISTS stripe_billing_reserved;
DROP TABLE IF EXISTS public.shopify_app_subscriptions;
ALTER TABLE public.business_entitlements DROP COLUMN IF EXISTS billing_provider;
COMMIT;

-- Undo B: supabase/undo/20261114120000_shopify_review_readiness.undo.sql
-- MANUAL ROLLBACK ONLY, never place in migrations/ or run as a forward migration.
-- Roll back application code first. This deletes pending grants and refresh credentials;
-- reconnect every store before running expiring-token application code again.
-- Existing access ciphertext remains under the original connected-token constraint.
-- Rolled-back legacy code cannot refresh it and it will expire (typically within an hour).
-- This is an emergency code/schema rollback, not a way to restore permanent tokens.
BEGIN;
DROP TABLE IF EXISTS public.shopify_pending_installs;
ALTER TABLE public.shopify_stores DROP CONSTRAINT IF EXISTS shopify_expiring_connected_token;
ALTER TABLE public.shopify_stores
  DROP COLUMN IF EXISTS refresh_token_encrypted,
  DROP COLUMN IF EXISTS access_token_expires_at,
  DROP COLUMN IF EXISTS refresh_token_expires_at;
COMMIT;

-- Then remove the history rows so a later re-apply is clean:
-- DELETE FROM supabase_migrations.schema_migrations WHERE name IN ('shopify_billing','shopify_review_readiness');
