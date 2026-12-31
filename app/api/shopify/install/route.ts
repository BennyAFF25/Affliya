import { setShopifyErrorFlash, validAppStoreListing } from '../../../../lib/shopify/error-flash';
import { NextRequest, NextResponse } from "next/server";
import { env, normalizeShop, nonce, signState, stateSecret, requiredScopes, verifyOAuthHmac } from "../../../../lib/shopify/security";
import { BUSINESS_PAGE, NONCE_COOKIE, nonceCookieOptions, optionalBusiness, errorReason, currentShopifyUserId } from "../../../../lib/shopify/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  let owner: string | null = null;
  let ownerKnown = false;
  try {
    const params = req.nextUrl.searchParams;
    if (params.has("hmac") && !verifyOAuthHmac(params, env("SHOPIFY_CLIENT_SECRET"))) throw new Error("invalid_hmac");
    if (params.get("retry") === "app_store" && !params.has("shop")) {
      if (!validAppStoreListing(process.env.SHOPIFY_APP_STORE_URL)) throw new Error("configuration");
      return NextResponse.redirect(new URL(process.env.SHOPIFY_APP_STORE_URL!));
    }
    const session = await optionalBusiness();
    owner = session?.user.id ?? null;
    ownerKnown = Boolean(session);
    if (!params.get("shop")?.trim()) throw new Error("missing_shop");
    const shop = normalizeShop(params.get("shop") || "");
    const randomNonce = nonce();
    const state = signState({ nonce: randomNonce, userId: session?.user.id ?? null, businessId: session?.businessId ?? null, shop, issuedAt: Date.now(),
      // Explicit Nettmark entry points are marked before the origin is signed into OAuth state.
      appStore: params.has("hmac") || params.get("origin") !== "nettmark" }, stateSecret());
    const url = new URL(`https://${shop}/admin/oauth/authorize`);
    url.searchParams.set("client_id", env("SHOPIFY_CLIENT_ID"));
    url.searchParams.set("scope", requiredScopes().join(","));
    url.searchParams.set("redirect_uri", `${req.nextUrl.origin}/api/shopify/callback`);
    url.searchParams.set("state", state);
    const response = NextResponse.redirect(url);
    response.cookies.set(NONCE_COOKIE, randomNonce, nonceCookieOptions);
    response.cookies.set("shopify_flow", params.has("hmac") || params.get("origin") !== "nettmark" ? "app_store" : "nettmark", { path: "/", sameSite: "lax", secure: req.nextUrl.protocol === "https:", maxAge: 3600 });
    return response;
  } catch (error) {
    const reason = errorReason(error);
    const url = new URL(BUSINESS_PAGE, req.nextUrl.origin);
    url.searchParams.set("shopify_error", reason);
    const response = reason === "invalid_hmac"
      ? NextResponse.json({ error: reason }, { status: 401 }) : NextResponse.redirect(url);
    response.cookies.set(NONCE_COOKIE, "", { ...nonceCookieOptions, maxAge: 0 });
    if (reason !== "invalid_hmac") {
      if (!ownerKnown) { try { owner = await currentShopifyUserId(); } catch { /* Unattributed flash remains isolated until claimed. */ } }
      setShopifyErrorFlash(response, url, req.nextUrl.protocol === "https:", paramsOrigin(req, reason), owner, req.nextUrl.searchParams.get("shop"), validAppStoreListing(process.env.SHOPIFY_APP_STORE_URL));
    }
    return response;
  }
}

function paramsOrigin(req: NextRequest, reason: string) {
  const params = req.nextUrl.searchParams;
  return !params.has("hmac") && params.get("retry") !== "app_store" && (params.get("origin") === "nettmark" || reason === "missing_shop") ? "nettmark" : "app_store";
}
