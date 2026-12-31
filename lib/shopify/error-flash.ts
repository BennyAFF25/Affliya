const validShop = (shop: string) => /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop);
export const SHOPIFY_ERROR_COOKIE = "shopify_error_flash";

export const shopifyConnectionErrors: Record<string, string> = {
  unauthorized: "Please sign in as a business and try again.",
  forbidden: "Please sign in as a business and try again.",
  invalid_shop: "The Shopify store address is invalid.",
  shop_already_connected: "This store is already connected to another Nettmark business.",
  pending_expired: "Your Shopify install link expired.",
  reauth_required: "Please reconnect Shopify to renew access.",
  missing_scopes: "Shopify didn't grant the permissions Nettmark needs. Please approve all requested permissions.",
};

export function normalizeShopifyError(value: string | null | undefined): string {
  return value && /^[a-z_]{1,64}$/.test(value) ? value : "connection_failed";
}

export type ShopifyFlow = "nettmark" | "app_store";
export function shopifyErrorMessage(value: string, flow: ShopifyFlow = "app_store"): string {
  if (flow === "nettmark") return `${shopifyConnectionErrors[value] || "Could not connect Shopify."} Enter your Shopify store address and try again.`;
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
export function setShopifyErrorFlash(response: CookieResponse, destination: URL, secure: boolean, flow: ShopifyFlow = "app_store", owner: string | null = null, retryShop: string | null = null, listingAvailable = false) {
  const error = destination.searchParams.has("shopify_error");
  const connected = destination.searchParams.get("shopify") === "connected";
  if (!error && !connected) return;
  response.cookies.set(SHOPIFY_ERROR_COOKIE,
    error ? JSON.stringify({ version: 2, flow, code: normalizeShopifyError(destination.searchParams.get("shopify_error")), owner, retryShop: owner && retryShop && validShop(retryShop) ? retryShop : null, listingAvailable }) : "",
    { path: "/", maxAge: error ? 30 * 60 : 0, sameSite: "lax", secure, httpOnly: false });
}

export type ShopifyFlash = { version: 2; flow: ShopifyFlow; code: string; owner: string | null; retryShop?: string | null; listingAvailable?: boolean };
export function readShopifyFlash(raw: string | null): ShopifyFlash | null {
  try {
    const value = JSON.parse(decodeURIComponent(raw || ""));
    if (value.version !== 2 || !["nettmark", "app_store"].includes(value.flow) || typeof value.code !== "string" || !(value.owner === null || (typeof value.owner === "string" && value.owner))) return null;
    return { version: 2, flow: value.flow, code: normalizeShopifyError(value.code), owner: value.owner, retryShop: typeof value.retryShop === "string" && validShop(value.retryShop) ? value.retryShop : null, listingAvailable: value.listingAvailable === true };
  } catch { return null; }
}
export function flashForUser(flash: ShopifyFlash | null, userId: string | null): ShopifyFlash | null {
  if (!flash || (flash.owner && flash.owner !== userId)) return null;
  return flash.owner === null && userId ? { ...flash, owner: userId } : flash;
}

export function validAppStoreListing(value: string | undefined): boolean {
  try { const url = new URL(value || ""); return url.protocol === "https:" && url.hostname === "apps.shopify.com" && !url.username && !url.password && !url.port; } catch { return false; }
}
