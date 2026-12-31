import { confirmShopifyBilling, redactShopifyBilling, uninstallShopifyBilling } from './billing';
import { clearedTokens } from './tokens';
import { handleWebhook } from './webhooks';
import { createServerSupabaseClient } from '../../utils/supabase/createServerClient';

type Event = { webhook_id: string; topic: string; shop: string; triggered_at: string; status: string; attempts: number; updated_at: string };
const MAX_AUTOMATIC_ATTEMPTS = 3;
const RECOVERY_BATCH_SIZE = 5;
export async function recoverShopifyWebhookEvents(webhookId?: string) {
  const admin = createServerSupabaseClient();
  if (webhookId) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, attempt * 1000));
      const { data: event, error } = await admin.from("shopify_webhook_events").select("*").eq("webhook_id", webhookId).maybeSingle();
      if (error) { console.error("Shopify webhook event lookup failed"); break; }
      if (!event || !(await claimAndProcess(admin, event as Event, true))) break;
    }
  }
  const stale = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  for (const status of ["pending", "failed", "processing"]) {
    let query = admin.from("shopify_webhook_events").select("*").eq("status", status)
      .lt("attempts", MAX_AUTOMATIC_ATTEMPTS).order("created_at").limit(RECOVERY_BATCH_SIZE);
    if (status === "processing") query = query.lt("updated_at", stale);
    if (webhookId) query = query.neq("webhook_id", webhookId);
    const { data, error } = await query;
    if (error) { console.error("Shopify webhook recovery lookup failed"); continue; }
    for (const event of (data || []) as Event[]) await claimAndProcess(admin, event, false);
  }
}

async function claimAndProcess(admin: ReturnType<typeof createServerSupabaseClient>, event: Event, delivery: boolean) {
  if (event.status !== "pending" && event.status !== "failed" && !(event.status === "processing" && Date.parse(event.updated_at) < Date.now() - 15 * 60 * 1000)) return false;
  if (!delivery && event.attempts >= MAX_AUTOMATIC_ATTEMPTS) return false;
  const stamp = new Date().toISOString();
  const { data: claimed, error: claimError } = await admin.from("shopify_webhook_events")
    .update({ status: "processing", attempts: event.attempts + 1, updated_at: stamp })
    .eq("webhook_id", event.webhook_id).eq("status", event.status).eq("updated_at", event.updated_at).select("*").maybeSingle();
  if (claimError) { console.error("Shopify webhook claim failed"); return false; }
  if (!claimed) return false;
  try {
    await processEvent(claimed as Event);
    if (claimed.topic === "shop/redact") {
      const { error } = await admin.from("shopify_webhook_events").delete().eq("shop", claimed.shop).lte("created_at", claimed.created_at).neq("webhook_id", claimed.webhook_id).neq("status", "processing");
      if (error) throw new Error("database");
    }
    const { data: completed, error } = await admin.from("shopify_webhook_events").update({ status: "completed", updated_at: new Date().toISOString() })
      .eq("webhook_id", claimed.webhook_id).eq("status", "processing").eq("updated_at", stamp).select("webhook_id").maybeSingle();
    if (error || !completed) throw new Error("database");
    return false;
  } catch {
    console.error("Shopify webhook processing failed");
    const { error } = await admin.from("shopify_webhook_events").update({ status: "failed", updated_at: new Date().toISOString() })
      .eq("webhook_id", claimed.webhook_id).eq("status", "processing").eq("updated_at", stamp);
    if (error) console.error("Shopify webhook failure update failed");
    return !error;
  }
}
async function processEvent(event: Event) {
    const { topic, shop, triggered_at: triggeredAt } = event;
    if (topic === "customers/data_request") console.info("Shopify compliance webhook", { topic, shop });
    if (topic === "app_subscriptions/update") {
      // HMAC-authenticated event is a hint only: never activate from the payload.
      const admin = createServerSupabaseClient();
      const { data: store, error } = await admin.from("shopify_stores").select("business_id").eq("shop_domain", shop).eq("status", "connected").maybeSingle();
      if (error) throw new Error("database");
      if (store) {
        const { data: entitlement, error } = await admin.from("business_entitlements").select("billing_provider").eq("business_id", store.business_id).single();
        if (error) throw new Error("database");
        if (entitlement.billing_provider === "shopify") await confirmShopifyBilling(admin, store.business_id);
      }
    }
    await handleWebhook(topic, shop, {
      async uninstall(domain, triggeredAt) {
        const admin = createServerSupabaseClient();
        await uninstallShopifyBilling(admin, domain, triggeredAt);
        const { error } = await admin.from("shopify_stores").update({ status: "uninstalled", pixel_status: "inactive", pixel_id: null, pixel_error: null, pixel_updated_at: new Date().toISOString(), ...clearedTokens, uninstalled_at: triggeredAt, updated_at: new Date().toISOString() }).eq("shop_domain", domain).neq("status", "uninstalled").lt("installed_at", triggeredAt);
        if (error) throw new Error("database");
        const { data: inactive, error: lookupError } = await admin.from("shopify_stores").select("id").eq("shop_domain", domain).eq("status", "uninstalled").lt("installed_at", triggeredAt).maybeSingle();
        if (lookupError) throw new Error("database");
        if (inactive) {
          const { error: deleteError } = await admin.from("shopify_stores").delete().eq("id", inactive.id).eq("status", "uninstalled").lt("installed_at", triggeredAt);
          if (deleteError) throw new Error("database");
        }
        const { error: pendingError } = await admin.from("shopify_pending_installs").delete().eq("shop_domain", domain).lt("created_at", triggeredAt);
        if (pendingError) throw new Error("database");
      },
      async redact(domain) {
        const admin = createServerSupabaseClient();
        const { error: pendingError } = await admin.from("shopify_pending_installs").delete().eq("shop_domain", domain);
        if (pendingError) throw new Error("database");
        const { error: purgeError } = await admin.from("shopify_order_conversions").delete().eq("shop_domain", domain);
        if (purgeError) throw new Error("database");
        await redactShopifyBilling(admin, domain);
        const { error } = await admin.from("shopify_stores").delete().eq("shop_domain", domain);
        if (error) throw new Error("database");
      },
    }, triggeredAt);
 }
