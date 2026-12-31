import { addWooUtms } from '../../../lib/woocommerce/orders';
import { cookies } from "next/headers";
import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs";
import { isOwnerPreview } from "../../../utils/tracking/ownerPreview";
import { isUuid } from "../../../utils/tracking/campaignIdentity";
import { isLikelyAutomatedVisit, isPreviewHeadlessLandingVisit } from "../../../utils/tracking/visitMetrics";
// app/go/[ref]/route.ts
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { parseTrackingRef } from "../../../utils/tracking/parseTrackingRef";
import { assertAffiliateOfferApproved } from "@/../utils/approvals/enforcement";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

type SourceTable = "live_campaigns" | "ad_ideas" | "live_ads" | "offers" | null;

export async function GET(request: NextRequest, context: any) {
  const { ref } = await context.params as { ref: string };
  console.log("[go/ref] Incoming tracking link:", ref);

  // --------------------------------------------------
  // 1. Parse ref -> campaignId + affiliateId + type
  // --------------------------------------------------
  const splitParts = parseTrackingRef(ref);

  if (splitParts.length < 2) {
    console.warn("[go/ref] Invalid ref format:", ref);
    return new NextResponse(
      `<html><body style="font-family:sans-serif;text-align:center;margin-top:100px">
        <h2>Invalid tracking link</h2>
        <p>We couldn&apos;t read this tracking code: <code>${ref}</code>.</p>
        <p>Please regenerate the link from Nettmark and try again.</p>
      </body></html>`,
      { status: 400, headers: { "Content-Type": "text/html" } },
    );
  }

  const [campaignId, legacyAffiliateId, campaignType = "meta"] = splitParts;
  let affiliateId = legacyAffiliateId;
  if (isUuid(affiliateId)) {
    const { data: profile, error } = await supabaseAdmin.from("profiles")
      .select("email").eq("id", affiliateId).eq("role", "affiliate").maybeSingle();
    if (error || !profile?.email) return new NextResponse("Invalid affiliate identity", { status: 400 });
    affiliateId = profile.email;
  }
  console.log("[go/ref] Parsed:", { campaignId, affiliateId, campaignType });

  // --------------------------------------------------
  // 2. Resolve campaign / offer for this tracking link
  // --------------------------------------------------
  let offerId: string | null = null;
  let status: string | null = null;
  let sourceTable: SourceTable = null;
  let canonicalCampaignId: string | null = null;
  let resolvedAffiliateEmail: string | null = affiliateId || null;

  // 2.1 – Organic / live_campaigns
  try {
    const { data, error } = await supabaseAdmin
      .from("live_campaigns")
      .select("id,offer_id,status,affiliate_email")
      .eq("id", campaignId)
      .maybeSingle();

    if (data?.offer_id) {
      offerId = data.offer_id as string;
      status = (data as any).status ?? null;
      canonicalCampaignId = data.id as string;
      resolvedAffiliateEmail = (data as any).affiliate_email || resolvedAffiliateEmail;
      sourceTable = "live_campaigns";
      console.log("[go/ref] Matched live_campaigns:", { offerId, status });
    } else if (error) {
      console.log("[go/ref] live_campaigns lookup error:", error.message);
    }
  } catch (e) {
    console.log("[go/ref] live_campaigns lookup exception:", e);
  }

  // 2.2 – Paid / ad_ideas
  if (!offerId) {
    try {
      const { data, error } = await supabaseAdmin
        .from("ad_ideas")
        .select("id,offer_id,status,affiliate_email")
        .eq("id", campaignId)
        .maybeSingle();

      if (data?.offer_id) {
        offerId = data.offer_id as string;
        status = (data as any).status ?? null;
        canonicalCampaignId = data.id as string;
        resolvedAffiliateEmail = (data as any).affiliate_email || resolvedAffiliateEmail;
        sourceTable = "ad_ideas";
        console.log("[go/ref] Matched ad_ideas:", { offerId, status });
      } else if (error) {
        console.log("[go/ref] ad_ideas lookup error:", error.message);
      }
    } catch (e) {
      console.log("[go/ref] ad_ideas lookup exception:", e);
    }
  }

  // 2.3 – Paid / live_ads
  if (!offerId) {
    try {
      const { data, error } = await supabaseAdmin
        .from("live_ads")
        .select("id,offer_id,status,affiliate_email,created_at")
        .eq("id", campaignId)
        .maybeSingle();

      if (data?.offer_id) {
        offerId = data.offer_id as string;
        status = (data as any).status ?? null;
        canonicalCampaignId = data.id as string;
        resolvedAffiliateEmail = (data as any).affiliate_email || resolvedAffiliateEmail;
        sourceTable = "live_ads";
        console.log("[go/ref] Matched live_ads:", { offerId, status });
      } else if (error) {
        console.log("[go/ref] live_ads lookup error:", error.message);
      }
    } catch (e) {
      console.log("[go/ref] live_ads lookup exception:", e);
    }
  }

  // 2.3b – Legacy paid ref: offer_id + affiliate_email -> most recent live_ad
  if (!offerId && affiliateId) {
    try {
      const { data, error } = await supabaseAdmin
        .from("live_ads")
        .select("id,offer_id,status,affiliate_email,created_at")
        .eq("offer_id", campaignId)
        .eq("affiliate_email", affiliateId)
        .order("created_at", { ascending: false })
        .limit(10);

      const rows = (data || []) as Array<{ id: string; offer_id: string; status?: string | null; affiliate_email?: string | null }>;
      const chosen =
        rows.find((row) => {
          const s = String(row.status || '').toLowerCase();
          return s === 'active' || s === 'live';
        }) || rows[0];

      if (chosen?.offer_id) {
        offerId = chosen.offer_id as string;
        status = chosen.status ?? null;
        canonicalCampaignId = chosen.id as string;
        resolvedAffiliateEmail = chosen.affiliate_email || resolvedAffiliateEmail;
        sourceTable = "live_ads";
        console.log("[go/ref] Legacy live_ads offer ref canonicalized:", {
          offerId,
          canonicalCampaignId,
          status,
        });
      } else if (error) {
        console.log("[go/ref] legacy live_ads offer ref lookup error:", error.message);
      }
    } catch (e) {
      console.log("[go/ref] legacy live_ads offer ref lookup exception:", e);
    }
  }

  // 2.4 – Legacy / offers (campaignId is directly the offer id)
  if (!offerId) {
    try {
      const { data, error } = await supabaseAdmin
        .from("offers")
        .select("id")
        .eq("id", campaignId)
        .maybeSingle();

      if (data?.id) {
        offerId = data.id as string;
        status = "ACTIVE";
        canonicalCampaignId = null;
        sourceTable = "offers";
        console.log("[go/ref] Legacy direct offers match:", { offerId });
      } else if (error) {
        console.log("[go/ref] offers lookup error:", error.message);
      }
    } catch (e) {
      console.log("[go/ref] offers lookup exception:", e);
    }
  }

  if (!offerId) {
    console.error("[go/ref] No campaign/offer found for tracking code:", {
      ref,
      campaignId,
    });

    return new NextResponse(
      `<html><body style="font-family:sans-serif;text-align:center;margin-top:70px">
        <h2>Tracking link not configured</h2>
        <p>We couldn&apos;t find any campaign or offer for this tracking code.</p>
        <p><strong>ref:</strong> <code>${ref}</code></p>
        <p><strong>campaignId:</strong> <code>${campaignId}</code></p>
      </body></html>`,
      { status: 404, headers: { "Content-Type": "text/html" } },
    );
  }

  console.log("[go/ref] Resolved offer:", { offerId, sourceTable, status });

  if (!resolvedAffiliateEmail) {
    return new NextResponse(
      `<html><body style="font-family:sans-serif;text-align:center;margin-top:100px">
        <h2>Invalid tracking link</h2>
        <p>This tracking link is missing affiliate approval context.</p>
      </body></html>`,
      { status: 400, headers: { "Content-Type": "text/html" } },
    );
  }

  // Legacy refs remain valid, but attribution comes from resolved ownership.
  affiliateId = resolvedAffiliateEmail;

  const approval = await assertAffiliateOfferApproved(supabaseAdmin as any, {
    offerId,
    affiliateEmail: resolvedAffiliateEmail,
  });

  if (!approval.ok) {
    return new NextResponse(
      `<html><body style="font-family:sans-serif;text-align:center;margin-top:100px">
        <h2>Tracking link unavailable</h2>
        <p>This affiliate is not currently approved to promote this offer.</p>
      </body></html>`,
      { status: approval.status, headers: { "Content-Type": "text/html" } },
    );
  }

  // Hard stop for paused campaigns
  const campaignStatus = status ? String(status).toUpperCase() : "";
  if (campaignStatus === "PAUSED") {
    console.warn("[go/ref] Campaign paused, blocking redirect:", {
      campaignId,
      affiliateId,
      sourceTable,
    });

    return new NextResponse(
      `<html><body style="font-family:sans-serif;text-align:center;margin-top:100px;color:#e5e7eb;background:#020617">
        <h2 style="font-size:24px;margin-bottom:12px;">Campaign temporarily paused</h2>
        <p style="font-size:14px;line-height:1.6;max-width:520px;margin:0 auto;">
          This tracking link has been temporarily disabled by the business.
          <br/><br/>
          Please check back later or contact the brand/affiliate manager if you believe this is a mistake.
        </p>
      </body></html>`,
      { status: 200, headers: { "Content-Type": "text/html" } },
    );
  }

  // --------------------------------------------------
  // 3. Get website from offers
  // --------------------------------------------------
  const { data: offer, error: offerError } = await supabaseAdmin
    .from("offers")
    .select("website")
    .eq("id", offerId)
    .single();

  console.log("[go/ref] Offer lookup result:", { website: offer?.website });

  if (offerError || !offer?.website) {
    console.error("[go/ref] No website found for offer:", {
      offerId,
      offerError,
    });

    return new NextResponse(
      `<html><body style="font-family:sans-serif;text-align:center;margin-top:100px">
        <h2>Invalid or missing destination</h2>
        <p>This campaign link is not properly configured.<br/>
        Please contact support if you believe this is an error.</p>
      </body></html>`,
      { status: 404, headers: { "Content-Type": "text/html" } },
    );
  }

  const { data: affiliateProfile, error: affiliateProfileError } = await supabaseAdmin
    .from("profiles").select("id").eq("email", affiliateId).maybeSingle();
  if (affiliateProfileError || !affiliateProfile?.id) {
    return new NextResponse("Affiliate identity temporarily unavailable", { status: 503 });
  }

  let ownerPreview = false;
  if (request.nextUrl.searchParams.get("preview") === "1") {
    try {
      const client = createRouteHandlerClient({ cookies });
      const { data, error } = await client.auth.getUser();
      ownerPreview = !error && isOwnerPreview(true, data?.user?.email, resolvedAffiliateEmail);
    } catch { /* Unverified flags count as normal visits. */ }
  }
  if (ownerPreview) {
    const destination = new URL(/^https?:\/\//i.test(offer.website) ? offer.website : `https://${offer.website}`);
    for (const key of ["nm_aff", "nm_camp", "nm_src"]) destination.searchParams.delete(key);
    const response = NextResponse.redirect(destination, 307);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  // --------------------------------------------------
  // 4. Log click
  // --------------------------------------------------
  const referer = request.headers.get("referer") || "";
  const userAgent = request.headers.get("user-agent") || "";
  const ipAddress =
    request.headers.get("x-forwarded-for") ||
    request.headers.get("X-Real-IP") ||
    "unknown";

  console.log("[go/ref] Click context:", { referer, userAgent, ipAddress });

  const automated = isLikelyAutomatedVisit(userAgent) || request.headers.get("purpose") === "prefetch" || request.headers.get("sec-purpose")?.includes("prefetch");
  // Shopify stores have no Nettmark tracker script, and the Shopify pixel only sends purchases, so a /go
  // redirect to a connected Shopify store is recorded as an unverified landing visit for the campaign.
  const countShopifyLandingVisit = !automated || (
    isPreviewHeadlessLandingVisit(userAgent) &&
    request.headers.get("purpose") !== "prefetch" &&
    !request.headers.get("sec-purpose")?.includes("prefetch")
  );
  if (countShopifyLandingVisit && offerId && (canonicalCampaignId || campaignId)) {
    try {
      const { data: offerOwner } = await supabaseAdmin.from("offers").select("business_email").eq("id", offerId).maybeSingle();
      const ownerEmail = String(offerOwner?.business_email || "").trim();
      if (ownerEmail) {
        const { data: owner } = await supabaseAdmin.from("business_profiles").select("id").ilike("business_email", ownerEmail).limit(1).maybeSingle();
        if (owner?.id) {
          const { data: shopifyStore } = await supabaseAdmin.from("shopify_stores").select("id")
            .eq("business_id", owner.id).eq("status", "connected").limit(1).maybeSingle();
          if (shopifyStore?.id) {
            const { error: visitError } = await supabaseAdmin.from("campaign_tracking_events").insert({
              event_type: "page_view",
              affiliate_id: affiliateId,
              campaign_id: canonicalCampaignId || campaignId,
              offer_id: offerId,
              business_id: owner.id,
              event_data: { source: "nettmark_go", platform: "shopify" },
            });
            if (visitError) console.warn("[go/ref] Shopify landing visit not recorded", { code: visitError.code });
          }
        }
      }
    } catch {
      console.warn("[go/ref] Shopify landing visit lookup failed");
    }
  }

  if (!automated) {
    try {
      // clicks.affiliate_id is a UUID; affiliateId above is the resolved affiliate email.
      const click = {
        offer_id: offerId,
        affiliate_id: affiliateProfile.id,
        ref_code: ref,
        ip_address: ipAddress,
        campaign_type: campaignType,
        campaign_id: canonicalCampaignId || campaignId,
      };
      let { error: clickError } = await supabaseAdmin.from("clicks").insert([{ ...click, platform_violation: false }]);
      // Some databases no longer have the legacy platform_violation column.
      if (clickError && (clickError.code === "PGRST204" || clickError.code === "42703") &&
          clickError.message?.includes("platform_violation")) {
        ({ error: clickError } = await supabaseAdmin.from("clicks").insert([click]));
      }
      if (clickError) console.warn("[go/ref] Click not recorded", { code: clickError.code });
    } catch {
      // Click logging must not prevent the redirect.
      console.warn("[go/ref] Click not recorded");
    }
  }

  // --------------------------------------------------
  // 5. Build redirect URL (same pattern as organic)
  // --------------------------------------------------
  if (affiliateId && !automated) {
    try {
      await supabaseAdmin.rpc("increment_shop_hit", {
        p_affiliate_email: affiliateId,
        p_kind: "click",
      });
    } catch (err) {
      console.warn("[go/ref] increment shop click failed", err);
    }
  }

  let redirectUrl = offer.website as string;
  redirectUrl = redirectUrl.startsWith("http")
    ? redirectUrl
    : `https://${redirectUrl}`;

  const urlObj = new URL(redirectUrl);

  urlObj.searchParams.set("nm_aff", affiliateProfile.id);
  if (!urlObj.searchParams.has("nm_camp")) {
    urlObj.searchParams.set("nm_camp", canonicalCampaignId || campaignId);
  }
  if (!urlObj.searchParams.has("nm_src")) {
    urlObj.searchParams.set("nm_src", "nettmark");
  }

  // Optional integration lookup must never prevent the existing redirect.
  try {
    const { data: connected, error } = await supabaseAdmin.rpc("woocommerce_offer_connected", { p_offer: offerId })
      .abortSignal(AbortSignal.timeout(1000));
    if (!error && connected === true) addWooUtms(urlObj);
  } catch { /* Fail open to existing attribution. */ }

  const finalUrl = urlObj.toString();
  console.log("[go/ref] Redirecting to:", finalUrl);

  const cookieName = "nettmark_affiliate_id";
  const cookieValue = encodeURIComponent(affiliateProfile.id);
  const cookieMaxAge = 60 * 60 * 24 * 7; // 7 days

  const response = NextResponse.redirect(finalUrl, 307);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.append(
    "Set-Cookie",
    `${cookieName}=${cookieValue}; Path=/; Max-Age=${cookieMaxAge}; HttpOnly; Secure; SameSite=None`,
  );

  return response;
}
