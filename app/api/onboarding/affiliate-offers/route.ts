import { computeOfferMetaReady, type MetaConnectionRow } from "@/../utils/offerMetaReadiness";
import { NextResponse } from "next/server";
import { UUID, onboardingBrandKey } from "@/../utils/affiliate/onboarding";
import { cookies } from "next/headers";
import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs";
import supabaseAdmin from "@/../utils/supabase/server-client";
import {
  visibleOnboardingOffer, rankOnboardingOffers, type OnboardingOffer,
} from "@/../utils/affiliate/onboarding";
import { eligibleCreative } from "@/../utils/affiliate/promotionPack";

import { termsAcceptanceCurrent, termsProfileColumns } from "@/../utils/legal/version";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const requested = req?.url ? new URL(req.url).searchParams.get("offerId") || "" : "";
  const supabase = createRouteHandlerClient({ cookies });
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user?.email) return NextResponse.json({ error: "Please sign in to continue." }, { status: 401 });
  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select(`role, ${termsProfileColumns()}`).eq("id", user.id).maybeSingle<{ role?: string | null; terms_accepted?: boolean | null; terms_version?: string | null }>();
  if (profileError) return NextResponse.json({ error: "Could not load your profile." }, { status: 503 });
  if (profile?.role !== "affiliate") return NextResponse.json({ error: "An affiliate account is required." }, { status: 403 });
  const [offerResult, requestResult] = await Promise.all([
    supabase.from("offers").select("*").is("archived_at", null).order("created_at", { ascending: false }).limit(200),
    supabase.from("affiliate_requests").select("offer_id, status").eq("affiliate_email", user.email),
  ]);
  if (offerResult.error || requestResult.error) return NextResponse.json({ error: "Could not load marketplace offers. Please try again." }, { status: 503 });
  const requests = new Map<string, string>((requestResult.data || []).map(row => [String(row.offer_id), String(row.status).toLowerCase()]));
  const candidates = (offerResult.data || []) as Record<string, unknown>[];
  if (UUID.test(requested) && !candidates.some(row => row.id === requested)) {
    const extra = await supabase.from("offers").select("*").eq("id",requested).is("archived_at",null).maybeSingle();
    if (extra.data) candidates.push(extra.data);
  }
  const visibleRows = candidates.filter(row => visibleOnboardingOffer(row, requests.get(String(row.id))));
  // A brand that re-created the same offer shows once: prefer one the affiliate
  // already requested, else the newest (rows arrive newest first).
  const byBrandTitle = new Map<string, Record<string, unknown>>();
  for (const row of visibleRows) {
    const key = onboardingBrandKey(row);
    const existing = byBrandTitle.get(key);
    if (row.id === requested || !existing || (existing.id !== requested && !requests.get(String(existing.id)) && requests.get(String(row.id)))) byBrandTitle.set(key, row);
  }
  const keep = new Set(byBrandTitle.values());
  const rows = visibleRows.filter(row => keep.has(row));
  // Only counts are exposed here; brand captions require approved offer access.
  const emails = [...new Set(rows.map(row => String(row.business_email)))];
  const connectionsByBusiness = new Map<string, MetaConnectionRow[]>();
  let assets: Record<string, unknown>[] | null = null;
  if (emails.length) {
    const [result, connections] = await Promise.all([
      supabaseAdmin.from("business_creatives").select("id,business_email,offer_id,allow_organic,organic_preapproved,is_active,archived_at,media_url")
        .in("business_email", emails).eq("is_active", true).is("archived_at", null),
      // Match marketplace content-readiness; never select or expose tokens.
      supabaseAdmin.from("meta_connections").select("business_email,page_id,ad_account_id").in("business_email", emails),
    ]);
    if (!result.error) assets = result.data as Record<string, unknown>[];
    if (!connections.error) for (const connection of connections.data || []) {
      const businessConnections = connectionsByBusiness.get(connection.business_email) || [];
      businessConnections.push(connection);
      connectionsByBusiness.set(connection.business_email, businessConnections);
    }
  }
  const numberOrNull = (value: unknown) => value != null && Number.isFinite(Number(value)) ? Number(value) : null;
  const textOrNull = (value: unknown) => typeof value === "string" && value.trim() ? value : null;
  const offers: OnboardingOffer[] = rows.map(row => ({
    metaReady: computeOfferMetaReady(row, connectionsByBusiness.get(String(row.business_email)) || []).metaReady,
    id: String(row.id), title: textOrNull(row.title) || "Brand offer",
    description: textOrNull(row.description) || "", logoUrl: textOrNull(row.logo_url),
    commission: numberOrNull(row.commission), commissionValue: numberOrNull(row.commission_value),
    currency: textOrNull(row.currency), type: textOrNull(row.type),
    price: numberOrNull(row.price),
    recurringMonthlyCommissionValue: numberOrNull(row.recurring_monthly_commission_value),
    recurringTermMonths: numberOrNull(row.recurring_term_months), payoutCycles: numberOrNull(row.payout_cycles),
    payoutMode: textOrNull(row.payout_mode), payoutInterval: textOrNull(row.payout_interval),
    participationMode: (row.participation_mode || "open") as OnboardingOffer["participationMode"],
    requestStatus: requests.get(String(row.id)) || null,
    readyOrganicCount: assets === null ? null : assets.filter(asset =>
      eligibleCreative(asset, row, "organic") && asset.organic_preapproved === true && !!asset.media_url).length,
  }));
  return NextResponse.json({
    offers: rankOnboardingOffers(offers), termsAccepted: termsAcceptanceCurrent(profile),
    userId: user.id,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
