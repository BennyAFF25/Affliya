export const SHOPIFY_ERROR_COOKIE = "shopify_error_flash";

export const shopifyConnectionErrors: Record<string, string> = {
  unauthorized: "Please sign in as a business and try again.",
  forbidden: "Please sign in as a business and try again.",
  invalid_shop: "Please start installation from Shopify and try again.",
  shop_already_connected: "This store is already connected to another Nettmark business.",
  pending_expired: "Your Shopify install link expired — please start the install again from Shopify",
  reauth_required: "Please reconnect Shopify to renew access.",
  missing_scopes: "Shopify didn't grant the permissions Nettmark needs. Please approve all requested permissions.",
};

export function normalizeShopifyError(value: string | null | undefined): string {
  return value && /^[a-z_]{1,64}$/.test(value) ? value : "connection_failed";
}

export function shopifyErrorMessage(value: string): string {
  return Object.prototype.hasOwnProperty.call(shopifyConnectionErrors, value)
    ? shopifyConnectionErrors[value]
    : "Could not connect Shopify. Please start the install again from Shopify and try again.";
}

type CookieResponse = {
  cookies: {
    set(name: string, value: string, options: { path: string; maxAge: number; sameSite: "lax"; secure: boolean; httpOnly: boolean }): unknown;
  };
};

// Contains only a connection error code. Readable by the browser so the notice survives redirects.
export function setShopifyErrorFlash(response: CookieResponse, destination: URL, secure: boolean) {
  const error = destination.searchParams.has("shopify_error");
  const connected = destination.searchParams.get("shopify") === "connected";
  if (!error && !connected) return;
  response.cookies.set(SHOPIFY_ERROR_COOKIE,
    error ? normalizeShopifyError(destination.searchParams.get("shopify_error")) : "",
    { path: "/", maxAge: error ? 30 * 60 : 0, sameSite: "lax", secure, httpOnly: false });
}
