import { setShopifyErrorFlash } from '../../../../lib/shopify/error-flash';
import { claimShopifyBilling } from '../../../../lib/shopify/billing';
import { NextRequest, NextResponse } from 'next/server';
import { requireBusiness, webhookBaseUrl, BUSINESS_PAGE, errorReason, currentShopifyUserId } from '../../../../lib/shopify/server';
import { PENDING_COOKIE, pendingCookieOptions, takePending, COMPLETE_PATH } from '../../../../lib/shopify/pending';
import { requiredScopes, hasRequiredScopes } from '../../../../lib/shopify/security';
import { connectShop } from '../../../../lib/shopify/connect';

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const destination = new URL(BUSINESS_PAGE, req.nextUrl.origin);
  // Keep the pending cookie when auth/profile is not ready yet, so the grant can be completed after signup.
  let clearPending = false;
  let owner: string | null = null;
  let ownerKnown = false;
  try {
    owner = await currentShopifyUserId();
    ownerKnown = true;
    const { admin, user, businessId } = await requireBusiness();
    owner = user.id;
    const pending = await takePending(admin, req.cookies.get(PENDING_COOKIE)?.value, user.id, businessId);
    clearPending = true;
    if (!hasRequiredScopes(pending.scopes, requiredScopes())) throw new Error('missing_scopes');
    await connectShop(admin, businessId, pending.shop_domain, pending.scopes, {
      access_token_encrypted: pending.access_token_encrypted, refresh_token_encrypted: pending.refresh_token_encrypted,
      access_token_expires_at: pending.access_token_expires_at, refresh_token_expires_at: pending.refresh_token_expires_at,
    }, webhookBaseUrl(req));
    const claimed = await claimShopifyBilling(admin, businessId, pending.shop_domain, pending.appStore);
    if (pending.appStore && claimed) destination.pathname = '/business/choose-plan';
    destination.searchParams.set('shopify', 'connected');
  } catch (error) {
    if (error instanceof Error && error.message === 'unauthorized') {
      return NextResponse.redirect(new URL(`/login/business?next=${encodeURIComponent(COMPLETE_PATH)}`, req.nextUrl.origin));
    }
    destination.searchParams.set('shopify_error', errorReason(error));
    if (error instanceof Error && (error.message === 'forbidden' || error.message === 'business_profile_required')) {
      const errorResponse = NextResponse.redirect(destination);
      if (ownerKnown) setShopifyErrorFlash(errorResponse, destination, req.nextUrl.protocol === "https:", req.cookies.get("shopify_flow")?.value === "nettmark" ? "nettmark" : "app_store", owner);
      return errorResponse;
    }
  }
  const response = NextResponse.redirect(destination);
  if (ownerKnown) setShopifyErrorFlash(response, destination, req.nextUrl.protocol === "https:", req.cookies.get("shopify_flow")?.value === "nettmark" ? "nettmark" : "app_store", owner);
  if (clearPending) response.cookies.set(PENDING_COOKIE, '', { ...pendingCookieOptions, maxAge: 0 });
  return response;
}
