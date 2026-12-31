-- Stop webhook ingestion and reconcile outstanding events before dropping the ledger.
BEGIN;
DROP TABLE IF EXISTS public.shopify_webhook_events;
NOTIFY pgrst, 'reload schema';
COMMIT;
