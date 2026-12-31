BEGIN;
CREATE TABLE public.shopify_webhook_events (
  webhook_id text PRIMARY KEY,
  topic text NOT NULL,
  shop text NOT NULL,
  triggered_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'failed', 'completed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shopify_webhook_events_recovery_idx ON public.shopify_webhook_events (status, updated_at);
ALTER TABLE public.shopify_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shopify_webhook_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.shopify_webhook_events TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
