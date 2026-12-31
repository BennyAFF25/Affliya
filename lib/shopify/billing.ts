import type { SupabaseClient } from '@supabase/supabase-js';
import { adminGraphql } from './admin';
import { validAccessToken, forceRefreshAccessToken, withShopToken } from './tokens';
import { withAdminTokenRefresh } from './adminTokenContext';
import { isStripeBillingEligible, resolveBillingRoute } from './billingRoute';
import { BUSINESS_GROWTH_TRIAL_DAYS } from '../../utils/businessSubscriptions';

export type ShopifySubscription = { id: string; status: string; currentPeriodEnd?: string | null; test?: boolean; createdAt?: string; trialDays?: number };
export function billingConfig(environment: Record<string, string | undefined> = process.env) {
  const amount = environment.SHOPIFY_GROWTH_PRICE_AMOUNT?.trim() || '49.00';
  if (!/^\d+(\.\d{1,2})?$/.test(amount) || !Number.isFinite(Number(amount)) || Number(amount) <= 0) throw new Error('configuration');
  return { amount, currencyCode: 'AUD', test: !(environment.SHOPIFY_BILLING_TEST === 'false' && environment.VERCEL_ENV === 'production') };
}
export function growthPrice(currency: string, environment: Record<string, string | undefined> = process.env) {
  if (currency === 'AUD') return billingConfig(environment);
  const amount = environment.SHOPIFY_GROWTH_PRICE_USD_AMOUNT?.trim() || '';
  if (!/^\d+(\.\d{1,2})?$/.test(amount) || !Number.isFinite(Number(amount)) || Number(amount) <= 0) throw new Error('growth_unavailable_currency');
  return { ...billingConfig(environment), amount, currencyCode: 'USD' };
}
// Reviewer-verified trial history; incomplete evidence fails closed.
export function shopifyTrialEligible(history: Record<string, unknown>, row: Record<string, unknown>) {
  return history.growth_trial_used === false && !history.growth_trial_started_at && !history.stripe_subscription_id && !row.trial_used && !row.trial_started_at;
}
export function subscriptionCreateVariables(returnUrl: string, trialEligible: boolean, environment: Record<string, string | undefined> = process.env, currency = 'AUD') {
  const { amount, currencyCode, test } = growthPrice(currency, environment);
  return { name: 'Nettmark Growth', returnUrl, test, trialDays: trialEligible ? BUSINESS_GROWTH_TRIAL_DAYS : 0,
    replacementBehavior: 'APPLY_IMMEDIATELY',
    lineItems: [{ plan: { appRecurringPricingDetails: { price: { amount, currencyCode }, interval: 'EVERY_30_DAYS' } } }] };
}
export function mapShopifyStatus(status: string, trialEnd?: string | null, now = Date.now()) {
  switch (status) {
    case 'ACTIVE': return trialEnd && Date.parse(trialEnd) > now ? 'subscription_trialing' : 'subscription_active';
    case 'FROZEN': return 'subscription_past_due';
    case 'PENDING': return 'subscription_incomplete';
    case 'CANCELLED': case 'DECLINED': case 'EXPIRED': return 'subscription_cancelled';
    default: throw new Error('invalid_subscription_status');
  }
}
export async function billingGraphql(shop: string, token: string, query: string, variables: Record<string, unknown>, request = fetch) {
  const body = await adminGraphql(shop, token, query, variables, request, 'billing_unavailable');
  if (body.errors?.length || !body.data) throw new Error('billing_unavailable');
  return body.data;
}
const fields = 'id status currentPeriodEnd test createdAt trialDays';
export async function appSubscriptionCreate(shop: string, token: string, returnUrl: string, trialEligible: boolean, request = fetch) {
  const preferences = await billingGraphql(shop, token, 'query BillingPreferences { shopBillingPreferences { currency } }', {}, request);
  const currency = preferences.shopBillingPreferences?.currency;
  if (typeof currency !== 'string') throw new Error('billing_unavailable');
  const variables = subscriptionCreateVariables(returnUrl, trialEligible, process.env, currency);
  const data = await billingGraphql(shop, token,
    `mutation Growth($name: String!, $returnUrl: URL!, $test: Boolean!, $trialDays: Int!, $lineItems: [AppSubscriptionLineItemInput!]!, $replacementBehavior: AppSubscriptionReplacementBehavior!) {
      appSubscriptionCreate(name: $name, returnUrl: $returnUrl, test: $test, trialDays: $trialDays, lineItems: $lineItems, replacementBehavior: $replacementBehavior) {
        confirmationUrl appSubscription { ${fields} } userErrors { field message } } }`,
    variables, request);
  const result = data.appSubscriptionCreate;
  if (result?.userErrors?.length) {
    // Shopify's validation messages carry no secrets; log them so a rejected charge is diagnosable from runtime logs.
    console.error('[shopify-billing] appSubscriptionCreate rejected', { shop, userErrors: result.userErrors.map((e: { field?: string[] | null; message?: string }) => ({ field: e.field ?? null, message: e.message })) });
    throw new Error('billing_create_rejected');
  }
  if (!result?.appSubscription?.id || !result.confirmationUrl) throw new Error('billing_create_failed');
  return result as { confirmationUrl: string; appSubscription: ShopifySubscription };
}
export async function appSubscriptionCancel(shop: string, token: string, id: string, request = fetch) {
  const data = await billingGraphql(shop, token,
    `mutation Cancel($id: ID!) { appSubscriptionCancel(id: $id, prorate: false) { appSubscription { ${fields} } userErrors { field message } } }`, { id }, request);
  if (data.appSubscriptionCancel?.userErrors?.length) throw new Error('billing_cancel_rejected');
  if (data.appSubscriptionCancel?.appSubscription?.status !== 'CANCELLED') throw new Error('billing_cancel_failed');
}
export async function querySubscription(shop: string, token: string, id: string | null, request = fetch): Promise<ShopifySubscription | null> {
  const data = await billingGraphql(shop, token,
    id ? `query Billing($id: ID!) { currentAppInstallation { activeSubscriptions { ${fields} } } node(id: $id) { ... on AppSubscription { ${fields} } } }`
      : `query Billing { currentAppInstallation { activeSubscriptions { ${fields} } } }`,
    id ? { id } : {}, request);
  if (!data.currentAppInstallation || !Array.isArray(data.currentAppInstallation.activeSubscriptions)) throw new Error('billing_unavailable');
  const active = data.currentAppInstallation.activeSubscriptions as ShopifySubscription[];
  // An unknown live charge is unsafe to replace or silently ignore.
  if (active.some(sub => sub.id !== id)) throw new Error('subscription_reconciliation_required');
  const subscription = active.find(sub => sub.id === id) || data.node || null;
  if (id && (!subscription || subscription.id !== id)) throw new Error('subscription_reconciliation_required');
  return subscription;
}
export async function billingRow(admin: SupabaseClient, businessId: string) {
  const result = await admin.from('shopify_app_subscriptions').select('*').eq('business_id', businessId).maybeSingle();
  if (result.error) throw new Error('database');
  return result.data;
}
/**
 * shopify_app_subscriptions.shop_domain is unique. When a shop uninstalls, its billing row stays
 * with the previous Nettmark business (until shop/redact, 48h later). If the shop is then installed
 * by a different business, the claim insert for the new business violated that unique constraint and
 * surfaced as a generic database error, leaving the new brand on Stripe billing.
 * After an uninstall the previous owner no longer has the shop connected, so move its billing row
 * (keeping trial evidence, so the shop cannot restart a free trial) to the business that now owns
 * the connected shop. If another business still has the shop connected, refuse with a clear error.
 */
export async function releaseShopBillingFromPreviousOwner(admin: SupabaseClient, businessId: string, shop: string) {
  const { data: previous, error } = await admin.from('shopify_app_subscriptions').select('business_id,status').eq('shop_domain', shop).maybeSingle();
  if (error) throw new Error('database');
  if (!previous || previous.business_id === businessId) return;
  const { data: connected, error: storeError } = await admin.from('shopify_stores').select('business_id').eq('shop_domain', shop).eq('status', 'connected').maybeSingle();
  if (storeError) throw new Error('database');
  if (!connected || connected.business_id !== businessId) throw new Error('shop_already_connected');
  const own = await billingRow(admin, businessId);
  if (own && own.shop_domain !== shop) throw new Error('shop_already_connected');
  // The app was uninstalled for the previous owner, so any Shopify charge it held is gone.
  const { data: moved, error: moveError } = await admin.from('shopify_app_subscriptions')
    .update({ business_id: businessId, shopify_plan: 'free', status: 'CANCELLED', shopify_app_subscription_id: null,
      confirmation_url: null, current_period_end: null, mutation_pending: false, updated_at: new Date().toISOString() })
    .eq('shop_domain', shop).eq('business_id', previous.business_id).select('business_id').maybeSingle();
  if (moveError) throw new Error(moveError.code === '23505' ? 'shop_already_connected' : 'database');
  if (!moved) throw new Error('shop_already_connected');
  console.info('[shopify-billing] moved shop billing record from previous owner after reinstall', { shop });
}

export async function claimShopifyBilling(admin: SupabaseClient, businessId: string, shop: string, appStoreFirst: boolean) {
  const { data: entitlement, error } = await admin.from('business_entitlements').select('*').eq('business_id', businessId).maybeSingle();
  if (error || !entitlement) throw new Error('database');
  if (resolveBillingRoute(entitlement, appStoreFirst) !== 'shopify') return false;
  await releaseShopBillingFromPreviousOwner(admin, businessId, shop);
  const result = await admin.rpc('claim_shopify_billing', { p_business: businessId, p_shop: shop });
  if (result.error) {
    // Database messages carry no secrets; log them so a failed claim is diagnosable from runtime logs.
    console.error('[shopify-billing] claim_shopify_billing failed', { shop, code: result.error.code ?? null, message: result.error.message ?? null });
    throw new Error('database');
  }
  return result.data === true;
}
export async function ownedBilling(admin: SupabaseClient, businessId: string) {
  const row = await billingRow(admin, businessId);
  if (!row) throw new Error('shop_not_owned');
  const { data: store, error } = await admin.from('shopify_stores').select('business_id').eq('business_id', businessId).eq('shop_domain', row.shop_domain).eq('status', 'connected').maybeSingle();
  if (error) throw new Error('database');
  if (!store) throw new Error('shop_not_owned');
  if (!await claimShopifyBilling(admin, businessId, row.shop_domain, false)) throw new Error('stripe_billing_required');
  return row;
}
/** Shopify trial end: activation (createdAt) + trialDays. Null when the subscription has no trial. */
export function shopifyTrialEnd(subscription: Pick<ShopifySubscription, 'trialDays' | 'createdAt'>): string | null {
  if (!subscription.trialDays || subscription.trialDays <= 0 || !subscription.createdAt) return null;
  const created = Date.parse(subscription.createdAt);
  return Number.isFinite(created) ? new Date(created + subscription.trialDays * 86400000).toISOString() : null;
}

export async function syncShopifyBilling(admin: SupabaseClient, businessId: string, shop: string, subscription: ShopifySubscription, observed: string) {
  mapShopifyStatus(subscription.status); // Reject unknown statuses before persistence.
  // Only trust trial fields when Shopify returned them; otherwise keep the stored trial end untouched.
  const trialKnown = typeof subscription.trialDays === 'number';
  const trialEnd = shopifyTrialEnd(subscription);
  const trialing = subscription.status === 'ACTIVE' && Boolean(trialEnd && Date.parse(trialEnd) > Date.now());
  // Shopify's currentPeriodEnd during a trial is the end of the first paid 30-day period after the trial.
  // While trialing, store the trial end instead, because the entitlement period end is what the app shows as "trial ends".
  const periodEnd = trialing ? trialEnd : subscription.currentPeriodEnd || null;
  // Record this subscription's own trial end before reconciling, so trialing/active is decided from it
  // (a previous subscription's trial end must not carry over).
  if (trialKnown) {
    const { error: trialError } = await admin.from('shopify_app_subscriptions').update({ trial_end: trialEnd })
      .eq('business_id', businessId).eq('shop_domain', shop).eq('shopify_app_subscription_id', subscription.id);
    if (trialError) throw new Error('database');
  }
  const { error } = await admin.rpc('sync_shopify_billing', { p_business: businessId, p_shop: shop,
    p_state: { id: subscription.id, status: subscription.status, currentPeriodEnd: periodEnd }, p_observed: observed });
  if (error) throw new Error('database');
}
export async function confirmShopifyBilling(admin: SupabaseClient, businessId: string, request = fetch) {
  const row = await ownedBilling(admin, businessId);
  if (row.mutation_pending) throw new Error('subscription_reconciliation_required');
  const observed = new Date().toISOString();
  const subscription = await withShopToken(admin, row.shop_domain, businessId, token => querySubscription(row.shop_domain, token, row.shopify_app_subscription_id, request), request);
  if (subscription) await syncShopifyBilling(admin, businessId, row.shop_domain, subscription, observed);
  return subscription;
}
export async function changeShopifyPlan(admin: SupabaseClient, businessId: string, plan: 'free' | 'growth', returnUrl: string, request = fetch) {
  await ownedBilling(admin, businessId);
  // Durable claim serializes concurrent plan mutations. Never auto-retry an uncertain external mutation.
  const { data: locked, error } = await admin.from('shopify_app_subscriptions').update({ mutation_pending: true })
    .eq('business_id', businessId).eq('mutation_pending', false).select('*').maybeSingle();
  if (error) throw new Error('database');
  if (!locked) throw new Error('subscription_reconciliation_required');
  const row = locked; // Use the state returned by the claim, not a stale pre-lock read.
  let mutationSent = false;
  const save = async (values: Record<string, unknown>, release = true) => {
    const { error } = await admin.from('shopify_app_subscriptions').update({ ...values, updated_at: new Date().toISOString(), mutation_pending: !release }).eq('business_id', businessId);
    if (error) throw new Error('database');
  };
  try {
    const token = await validAccessToken(admin, row.shop_domain, businessId, request);
    const shop = row.shop_domain;
    return await withAdminTokenRefresh({ shop, refresh: rejected => forceRefreshAccessToken(admin, shop, businessId, rejected, request) }, async () => {
    const current = await querySubscription(row.shop_domain, token, row.shopify_app_subscription_id, request);
    if (plan === 'free') {
      if (current && ['ACTIVE', 'FROZEN', 'PENDING'].includes(current.status)) {
        mutationSent = true;
        await appSubscriptionCancel(row.shop_domain, token, current.id, request);
      }
      await save({ shopify_plan: 'free', status: 'CANCELLED', confirmation_url: null }, false);
      const { error } = await admin.rpc('sync_shopify_billing', { p_business: businessId, p_shop: row.shop_domain,
        p_state: { id: row.shopify_app_subscription_id, status: 'CANCELLED', currentPeriodEnd: null }, p_observed: new Date().toISOString() });
      if (error) throw new Error('database');
      await save({});
      return { ok: true };
    }
    if (current && ['ACTIVE', 'FROZEN'].includes(current.status)) {
      await syncShopifyBilling(admin, businessId, row.shop_domain, current, new Date().toISOString());
      await save({});
      return { ok: true };
    }
    if (current?.status === 'PENDING') {
      if (!row.confirmation_url) throw new Error('subscription_reconciliation_required');
      await save({});
      return { url: row.confirmation_url };
    }
    const { data: history, error } = await admin.from('business_entitlements').select('*').eq('business_id', businessId).single();
    if (error) throw new Error('database');
    const trialEligible = shopifyTrialEligible(history, row);
    mutationSent = true;
    const created = await appSubscriptionCreate(row.shop_domain, token, returnUrl, trialEligible, request);
    const sub = created.appSubscription;
    await save({ shopify_app_subscription_id: sub.id, shopify_plan: 'growth', status: sub.status,
      test: sub.test ?? billingConfig().test, confirmation_url: created.confirmationUrl,
      trial_used: Boolean(row.trial_used || trialEligible), // Like Stripe subscription history, an offered trial cannot be restarted.
      trial_end: sub.trialDays && sub.createdAt ? new Date(Date.parse(sub.createdAt) + sub.trialDays * 86400000).toISOString() : null });
    return { url: created.confirmationUrl };
    });
  } catch (error) {
    if (!mutationSent || (error instanceof Error && ['billing_create_rejected', 'billing_cancel_rejected', 'growth_unavailable_currency', 'configuration'].includes(error.message))) await save({});
    throw error;
  }
}
// The verified uninstall event needs no token (Shopify revokes it). Preserve delayed-event protection.
export async function uninstallShopifyBilling(admin: SupabaseClient, shop: string, triggeredAt: string) {
  const { data: store, error } = await admin.from('shopify_stores').select('business_id').eq('shop_domain', shop).lt('installed_at', triggeredAt).maybeSingle();
  if (error) throw new Error('database');
  if (!store) return;
  const row = await billingRow(admin, store.business_id);
  if (!row || row.shop_domain !== shop) return;
  const { error: syncError } = await admin.rpc('sync_shopify_billing', { p_business: store.business_id, p_shop: shop,
    p_state: { id: row.shopify_app_subscription_id, status: 'CANCELLED', currentPeriodEnd: null }, p_observed: triggeredAt });
  if (syncError) throw new Error('database');
}

/**
 * shop/redact: delete the shop's Shopify billing row (shop domain + subscription id).
 * Trial evidence is carried onto the entitlement first, so a redacted shop cannot
 * restart a free trial through either billing provider.
 */
export async function redactShopifyBilling(admin: SupabaseClient, shop: string) {
  const { data: rows, error } = await admin.from('shopify_app_subscriptions').select('business_id,trial_used,trial_started_at').eq('shop_domain', shop);
  if (error) throw new Error('database');
  for (const row of (rows || []) as Array<{ business_id: string; trial_used: boolean | null; trial_started_at: string | null }>) {
    if (!row.trial_used && !row.trial_started_at) continue;
    const { error: trialError } = await admin.from('business_entitlements').update({ growth_trial_used: true }).eq('business_id', row.business_id);
    if (trialError) throw new Error('database');
  }
  const { error: deleteError } = await admin.from('shopify_app_subscriptions').delete().eq('shop_domain', shop);
  if (deleteError) throw new Error('database');
}

export async function stripeBillingEligible(admin: SupabaseClient, businessId: string, provider: string | undefined) {
  if (provider !== 'shopify') return true;
  const [row, stores] = await Promise.all([
    billingRow(admin, businessId),
    admin.from('shopify_stores').select('business_id').eq('business_id', businessId).eq('status', 'connected').limit(1).maybeSingle(),
  ]);
  if (stores.error) throw new Error('database');
  return isStripeBillingEligible(provider, Boolean(stores.data), row?.status);
}
