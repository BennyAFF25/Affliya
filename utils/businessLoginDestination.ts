import { safeBusinessReturnTo } from "./safeBusinessReturnTo";
export const SHOPIFY_COMPLETE_PATH = "/business/shopify/complete";
// Routing only. The server endpoint verifies identity, role and stored plan choice.
export async function businessLoginDestination(returnTo: string | null = null) {
  // A pending Shopify install must be finished BEFORE any plan gate, so a Shopify-installed brand
  // can never land on the Stripe card screen. /business/shopify/complete then routes to the Shopify plan choice.
  const pendingShopify = safeBusinessReturnTo(returnTo);
  if (pendingShopify && pendingShopify.split("?")[0] === SHOPIFY_COMPLETE_PATH) return SHOPIFY_COMPLETE_PATH;
  const response = await fetch("/api/business-subscription/plan-step-status", { cache: "no-store" });
  if (!response.ok) throw new Error("Could not verify your plan choice. Please try again.");
  const { required, onboardingCompleted, shopifyPending } = await response.json();
  if (shopifyPending === true) return SHOPIFY_COMPLETE_PATH;
  const next = safeBusinessReturnTo(returnTo);
  const suffix = next ? `?next=${encodeURIComponent(next)}` : "";
  if (required) return `/business/choose-plan${suffix}`;
  if (next && onboardingCompleted === false) return `/onboarding/for-business${suffix}`;
  return next || "/business/dashboard";
}
