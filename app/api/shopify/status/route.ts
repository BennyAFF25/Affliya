import { NextResponse } from "next/server";
import { requireBusiness, errorReason, errorStatus } from "../../../../lib/shopify/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const { admin, businessId, user } = await requireBusiness();
    const { data, error } = await admin.from("shopify_stores").select("id,shop_domain,status,installed_at,uninstalled_at,pixel_status,pixel_id,pixel_error,pixel_updated_at,scopes").eq("business_id", businessId).order("created_at");
    if (error) throw new Error("database");
    let websites: string[] = [];
    try {
      const result = await admin.from("offers").select("website,site_host").eq("business_email", user.email).limit(10);
      websites = (result.data || []).flatMap((offer: { website?: string; site_host?: string }) => [offer.website, offer.site_host]).filter((value: unknown): value is string => typeof value === "string");
    } catch { /* Prefill must never prevent status from loading. */ }
    const metadata = user.user_metadata || {};
    websites.push(...[metadata.website, metadata.website_url, metadata.websiteUrl].filter((value): value is string => typeof value === "string"));
    return NextResponse.json({ stores: data || [], websites, userId: user.id }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const reason = errorReason(error);
    return NextResponse.json({ error: reason }, { status: errorStatus(reason) });
  }
}
