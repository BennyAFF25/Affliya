# Shopify webhook reliability

Status: completed. Explicit request: acknowledge verified events after durable recording, process asynchronously with retry and recovery, preserve billing and reinstall safeguards, fix expiry markers, pixel activation and install error origin. This supports documented reliability and onboarding principles without changing the commercial model.

Existing: webhook route verifies raw HMAC then synchronously reconciles billing and handles lifecycle events; uninstall uses installed_at and event time guards. Token expiry clears scopes, but writes a pixel error forbidden by the pixel migration. Pixel activation queries before creating. Pending cookie code already supports legacy signatures.

Approach: service-only event ledger with idempotent insert, atomic conditional claim; no payload; bounded automatic recovery, with failed deliveries retried on redelivery. Processing claims older than 15 minutes are eligible for conditional recovery, well beyond the 60-second function duration. Retain event trigger timestamp as installation cutoff, including receipt time when absent. Preserve existing lifecycle and billing behavior. Create pixel first, update only on duplicate. Validate mocked Shopify suites and focused lint. SQL requires separate authorized deployment before code and has an undo; no remote operations authorized. Live database and runtime behavior remain unverified.

Validation: all scripts/shopify-*.test.ts suites and focused ESLint passed using offline mocks. SQL has not been executed; live database and after() runtime behavior require verification before rollout. The final review adds stale-claim recovery; function duration and runtime behavior still require deployment verification. Full typecheck was not run.


Final review follow-up (completed): recover processing claims older than 15 minutes via conditional claims, retry delivered failures twice, and use the authenticated existing minute cron for independent bounded recovery. Preserve billing and lifecycle guards and record no payloads. This follows the explicit reliability request and product principles; no commercial rules change. Live database and hosting behavior remain unverified.

Final review validation: all scripts/shopify-*.test.ts suites, focused ESLint and git diff --check passed with offline mocks. No SQL or remote operations were performed.
