import { protectedCallbackUrl } from '../../../../lib/shopify/admin';
import { NextResponse } from 'next/server';
import { requireBusiness, webhookBaseUrl } from '../../../../lib/shopify/server';
import { billingRow, changeShopifyPlan } from '../../../../lib/shopify/billing';
import { recordBusinessFunnelEvent } from '../../../../utils/businessOnboardingServer';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(req: Request) {
  let session: Awaited<ReturnType<typeof requireBusiness>> | null = null;
  try {
    const { admin, businessId } = session = await requireBusiness();
    const body = await req.json();
    if (body.plan !== 'free' && body.plan !== 'growth') return NextResponse.json({ error: 'Invalid plan' }, { status: 400 });
    const result = await changeShopifyPlan(admin, businessId, body.plan, protectedCallbackUrl(`${webhookBaseUrl(req)}/api/shopify/billing/confirm`));
    // The plan gate treats Free as chosen only when a confirmed plan_free_clicked event exists (as the Stripe
    // choose-free route records). Without it a Shopify-billed brand on Free was sent back to choose-plan forever.
    if (body.plan === 'free') {
      const { data: profile } = await admin.from('business_profiles').select('business_email').eq('id', businessId).maybeSingle();
      if (profile?.business_email) await recordBusinessFunnelEvent(admin, {
        eventType: 'plan_free_clicked', businessId, email: profile.business_email,
        meta: { source: 'plan_choice', choice_confirmed: true, billing_provider: 'shopify' },
      });
    }
    return NextResponse.json(result);
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    if (['reauth_required', 'shop_not_owned'].includes(reason) && session) {
      try {
        const row = await billingRow(session.admin, session.businessId);
        const own = row ? null : await session.admin.from('shopify_stores').select('shop_domain').eq('business_id', session.businessId).in('status', ['disconnected', 'uninstalled']).limit(1).maybeSingle();
        if (own?.error) throw new Error('database', { cause: error });
        const shop = row?.shop_domain || own?.data?.shop_domain;
        if (shop) {
          const { data: connected, error: lookupError } = await session.admin.from('shopify_stores').select('business_id').eq('shop_domain', shop).eq('status', 'connected').maybeSingle();
          if (lookupError) throw new Error('database', { cause: error });
          if (!connected || connected.business_id === session.businessId) return NextResponse.json({ code: 'reconnect_required', error: 'Your Shopify connection expired. Reconnect your store to continue', shop }, { status: 409 });
          return NextResponse.json({ error: 'Could not change Shopify plan.' }, { status: 403 });
        }
      } catch { return NextResponse.json({ error: 'Could not change Shopify plan.' }, { status: 503 }); }
    }
    if (reason !== 'unauthorized') console.error('[shopify-billing] plan change failed', { reason });
    const status = reason === 'unauthorized' ? 401 : ['forbidden', 'shop_not_owned'].includes(reason) ? 403 : reason === 'stripe_billing_required' ? 409 : 503;
    if (reason === 'growth_unavailable_currency') return NextResponse.json({ code: reason, error: 'Growth is unavailable in your Shopify billing currency until a USD price is configured. You can still choose Free.' }, { status: 409 });
    return NextResponse.json({ error: status === 409 ? 'This business must use Stripe billing.' : 'Could not change Shopify plan. Retry, or contact support if an approval is already pending.' }, { status });
  }
}
