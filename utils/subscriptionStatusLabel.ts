export function formatSubscriptionStatus(status: string | null, shopifyBilled: boolean) {
  const normalized = String(status || "").toLowerCase();

  if (!normalized) return "Not started";
  if (normalized === "grandfathered") return "Grandfathered";
  if (normalized === "trialing" || normalized === "subscription_trialing") return "Trial active";
  if (normalized === "active" || normalized === "subscription_active") return "Active";
  if (normalized === "past_due" || normalized === "subscription_past_due") return "Past due";
  if (normalized === "canceled" || normalized === "cancelled" || normalized === "subscription_cancelled") return shopifyBilled ? "Free" : "Canceled";
  if (normalized === "incomplete" || normalized === "subscription_incomplete") return "Incomplete";
  if (normalized === "subscription_required") return "Subscription required";

  return normalized.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}
