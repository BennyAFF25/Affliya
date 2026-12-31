import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs";
import supabaseAdmin from "@/../utils/supabase/server-client";

import { getBusinessFunnelMetadata } from "../../../utils/businessOnboardingServer";

const ALLOWED_EVENT_TYPES = new Set([
  "content_library_asset_uploaded",
  "content_library_asset_updated",
  "affiliate_brand_content_viewed",
  "affiliate_brand_content_selected",
  "promotion_started",
  "paid_promotion_submitted",
  "organic_promotion_submitted",
  "onboarding_started",
  "promotion_preference_selected",
  "nettmark_partner_offer_activated",
  "first_creative_viewed",
  "first_creative_selected",
  "first_tracking_link_created",
  "first_promotion_ready",
  "onboarding_completed",
  "business_signup_completed",
  "business_dashboard_viewed",
  "offer_create_viewed",
  "offer_create_step",
  "offer_publish_clicked",
  "offer_publish_failed",
  "offer_published",
  "plan_choice_viewed",
  "plan_free_clicked",
  "plan_growth_clicked",
  "plan_growth_checkout_started",
  "plan_growth_activated",
  "dashboard_action_clicked",
  "meta_connect_clicked",
  "tracking_setup_clicked",
  "affiliate_requests_viewed",
  "content_review_clicked",
]);

export async function POST(req: Request) {
  try {
    const supabase = createRouteHandlerClient({ cookies });
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user?.email) {
      // Analytics is best effort: a beacon sent during sign-out has no session. Drop it quietly.
      return new NextResponse(null, { status: 204 });
    }

    const body = await req.json().catch(() => null);
    const eventType = String(body?.eventType || "").trim();

    if (!ALLOWED_EVENT_TYPES.has(eventType)) {
      return NextResponse.json({ ok: false, error: "Invalid event type" }, { status: 400 });
    }

    const offerId = body?.offerId ? String(body.offerId).trim() : null;
    const businessCreativeId = body?.businessCreativeId
      ? String(body.businessCreativeId).trim()
      : null;
    const promotionType = body?.promotionType ? String(body.promotionType).trim() : null;
    const rawMeta = body?.meta && typeof body.meta === "object" && !Array.isArray(body.meta) ? body.meta : {};

    const { data: businessProfile, error: businessProfileError } = await (supabaseAdmin as any)
      .from("business_profiles")
      .select("id")
      .eq("business_email", user.email)
      .limit(1)
      .maybeSingle();

    if (businessProfileError) {
      console.warn("[product-events] business role lookup failed", businessProfileError);
    }

    const actorRole = businessProfile?.id ? "business" : "affiliate";
    const meta = { ...rawMeta };
    // Confirmed choices and billing facts originate only in their server handlers.
    for (const key of ["business_id", "business_onboarding_funnel", "business_onboarding_rollout_at", "choice_confirmed", "livemode", "invoice_amount_paid"]) delete meta[key];
    if (businessProfile?.id) {
      if (["plan_growth_checkout_started", "plan_growth_activated", "plan_free_clicked"].includes(eventType)) return NextResponse.json({ ok: false, error: "Server-only milestone" }, { status: 400 });
      Object.assign(meta, await getBusinessFunnelMetadata(supabaseAdmin as any, businessProfile.id));
      if (eventType === "offer_published") {
        const { data: offer } = await (supabaseAdmin as any).from("offers").select("id").eq("id", offerId).eq("business_email", user.email).maybeSingle();
        if (!offer) return NextResponse.json({ ok: false, error: "Offer not found" }, { status: 403 });
      }
    }

    const { error } = await (supabaseAdmin as any).from("product_events").insert({
      event_type: eventType,
      actor_email: user.email,
      actor_role: actorRole,
      offer_id: offerId,
      business_creative_id: businessCreativeId,
      promotion_type: promotionType,
      meta,
    });

    if (error) {
      console.error("[product-events] insert error", error);
      return NextResponse.json({ ok: false, error: "Failed to log event" }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[product-events] unexpected error", error);
    return NextResponse.json({ ok: false, error: "Unexpected error" }, { status: 500 });
  }
}
