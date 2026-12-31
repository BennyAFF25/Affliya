import { NextRequest, NextResponse, after } from "next/server";
import { createHash } from "node:crypto";
import { env, validShop, verifyWebhookHmac } from "../../../../lib/shopify/security";
import { recoverShopifyWebhookEvents } from "../../../../lib/shopify/webhook-worker";
import { createServerSupabaseClient } from "../../../../utils/supabase/createServerClient";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(req: NextRequest) {
  try {
    const raw = Buffer.from(await req.arrayBuffer());
    if (!verifyWebhookHmac(raw, req.headers.get("x-shopify-hmac-sha256"), env("SHOPIFY_CLIENT_SECRET"))) return new NextResponse(null, { status: 401 });
    const shop = req.headers.get("x-shopify-shop-domain") || "";
    if (!validShop(shop)) return new NextResponse(null, { status: 400 });
    const topic = req.headers.get("x-shopify-topic") || "";
    const parsed = Date.parse(req.headers.get("x-shopify-triggered-at") || "");
    const triggeredAt = new Date(Number.isFinite(parsed) ? parsed : Date.now()).toISOString();
    const webhookId = req.headers.get("x-shopify-webhook-id") || createHash("sha256").update(shop).update("\0").update(topic).update("\0").update(raw).digest("hex");
    const admin = createServerSupabaseClient();
    const { error } = await admin.from("shopify_webhook_events").upsert(
      { webhook_id: webhookId, topic, shop, triggered_at: triggeredAt },
      { onConflict: "webhook_id", ignoreDuplicates: true },
    );
    if (error) throw new Error("database");
    after(async () => { await recoverShopifyWebhookEvents(webhookId); });
    return new NextResponse(null, { status: 200 });
  } catch {
    return new NextResponse(null, { status: 503 });
  }
}
