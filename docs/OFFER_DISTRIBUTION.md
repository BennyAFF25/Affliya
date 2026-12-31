# Offer distribution pilot

## Stage 1 — isolated review
Main uses an offer upsert and archived_at, with no status column in the inspected database. New offers default to internal visibility. This pilot reuses the affiliate onboarding path and POST start handler. Participation creation already sends a business email. It is distinct from approval of organic content or paid creative. Never issue a fabricated tracking URL at signup.

Use a disposable Supabase project with the existing schema, isolated mail and test users. Run the migration there first. Rebuild with NEXT_PUBLIC_OFFER_DISTRIBUTION=1. Keep OFFER_POSTING off. Run node --test scripts/distribution.test.mjs on Node 24, yarn typecheck and yarn build. Check both auth entry points with a new and returning affiliate, including email verification. Test an offer older than the 200-row window. Verify the requested brand, mode and terms, pending and approved states, duplicate start, wrong-role rejection and a single brand email. Confirm anonymous access to delivery tables fails. Check offer SELECT policies before release, including anonymous access to offers outside this page.

## Stage 2 — delivery rehearsal
Only use test destinations with permission. Set CRON_SECRET, NETTMARK_DISCORD_WEBHOOK, NETTMARK_TELEGRAM_TOKEN and NETTMARK_TELEGRAM_CHAT on the server. Review queued jobs before enabling OFFER_POSTING=1. Cron claims one per channel per 15 minutes. Two simultaneous invocations must send each job at most once. Test private, archived and opted-out offers before and after queueing. Do not enable publicly without moderation and per-brand limits.
Check the actual message and open the referral link after acknowledgement. Compare referral rows and joined_at by delivery and channel. Visits include bots. Joins include requests, not necessarily approvals. Last offer click on the same browser within seven days only. No payout decisions based on referral data.
Inspect failed and stuck sending jobs manually. If posted, reconcile message ID and mark sent. Only requeue after verifying absence. Remove stale posts manually. Disable posting first to stop sends. Disable the public flag and rebuild to close pages. Revert application code before rolling back the migration. Retain attribution data until exported.

## Stage 3 — before scaling
Add owner controls for revocation, edits, removal, moderated channel routing, reconciliation and delivery health. Confirm OfferVault and Affplus feed access, update semantics, pricing and per-offer deep links before adding adapters. Test with fixtures before credentials. Attribute approved activity and refunded sales separately from joins. Measure contribution after fees against an undistributed cohort.

## Stage 4 — commission UGC
Decide who funds creator commission, whether it reduces affiliate share, eligible net sale basis, attribution window, usage term, refunds and rounding. Record accepted terms per creative version. Require creator consent, brand approval and campaign binding. One campaign click must resolve both beneficiaries. Validate ledger conservation under duplicate orders, partial refunds, cancellations and expired licences before exposing a creator CTA. Keep existing paid and organic settlement unchanged until reconciled.
