# Shopify connection billing repair

- **Problem:** Successful connections skip billing reconciliation for signed-in and pending flows, leaving previous owners' shop billing rows behind.
- **Product intent and impact:** Follow the explicit founder direction: retain Stripe billing and its fee for Nettmark connections, preserve per-shop trial history, and repair Shopify-billed reinstalls without taking a connected shop. This aligns with the existing separate billing routes in `docs/SHOPIFY.md` and `docs/MONEY_FLOW.md`.
- **Existing implementation:** `connectShop` protects connected ownership; `claimShopifyBilling` and the claim RPC determine eligibility and preserve trial evidence. Callback and pending completion currently conditionally call it. The install origin is not reliably identified.
- **Approach:** Mark Nettmark entry points explicitly in signed OAuth state, carry origin securely through pending completion, reconcile the billing row for each successful connection, and redirect eligible App Store claims to plan selection. Transfer existing shop history for Stripe owners without changing provider.
- **Risks:** The existing transfer and connection writes are separate, and a business with a billing row for another shop cannot accept a second row; retain the existing conflict guard. No remote database or configuration changes are authorized.
- **Validation:** Mock connection paths, transfer and ownership guards; run Shopify tests and focused lint. Skip full typecheck as requested.
- **Validation results:** Shopify integration, billing, and fee waiver mocked tests passed; focused ESLint passed; `git diff --check` passed. Full typecheck skipped as requested. SQL was not executed.
- **Status:** Completed. The existing transfer and connection writes remain separate; a conflicting existing billing row blocks transfer.
