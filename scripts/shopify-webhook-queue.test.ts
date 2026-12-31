import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { NextRequest } from 'next/server';

type Row = Record<string, string | number>;
const events: Row[] = [];
const callbacks: Array<() => Promise<void>> = [];
const delays: number[] = [];
let cronRecoverFails = false;
let fail = false;
let processingFails = false;
const processed: string[] = [];
const db = { from(table: string) {
  assert.equal(table, 'shopify_webhook_events');
  let rows = [...events], update: Row | undefined, remove = false;
  const filters: Array<(row: Row) => boolean> = [];
  const execute = () => {
    rows = rows.filter(row => filters.every(filter => filter(row)));
    if (update) rows.forEach(row => Object.assign(row, update));
    if (remove) rows.forEach(row => events.splice(events.indexOf(row), 1));
    return { data: rows.map(row => ({ ...row })), error: null };
  };
  const query = {
    async upsert(value: Row) {
      if (fail) return { error: { code: 'failed' } };
      if (!events.some(row => row.webhook_id === value.webhook_id)) events.push({ ...value, status: 'pending', attempts: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      return { error: null };
    },
    select() { return query; },
    in(key: string, values: unknown[]) { rows = rows.filter(row => values.includes(row[key])); return query; },
    or() { rows = rows.filter(row => row.status === 'pending' || row.status === 'failed'); return query; },
    order() { return query; }, limit() { return query; },
    update(value: Row) { update = value; return query; },
    delete() { remove = true; return query; },
    eq(key: string, value: unknown) { filters.push(row => row[key] === value); return query; },
    neq(key: string, value: unknown) { filters.push(row => row[key] !== value); return query; },
    lt(key: string, value: string | number) { filters.push(row => row[key] < value); return query; },
    lte(key: string, value: string | number) { filters.push(row => row[key] <= value); return query; },
    async maybeSingle() { const result = execute(); return { ...result, data: result.data[0] || null }; },
    then(resolve: (value: unknown) => unknown) { return Promise.resolve(execute()).then(resolve); },
  };
  return query;
} };
const loader = Module as unknown as { _load: (name: string, parent: unknown, isMain: boolean) => unknown };
const original = loader._load;
loader._load = function(name, parent, isMain) {
  if (name === 'next/server') return { ...original.call(this, name, parent, isMain) as object, after: (fn: () => Promise<void>) => callbacks.push(fn) };
  if (name.includes('utils/businessSubscriptions')) return { createServerSupabaseClient: () => db };
  if (name.includes('utils/affiliateAssistantWebhook')) return { deliverPendingAffiliateWebhookEvents: async () => ({ delivered: 1 }) };
  if (name.includes('lib/shopify/webhook-worker') && cronRecoverFails) return { recoverShopifyWebhookEvents: async () => { throw new Error('private'); } };
  if (name === './webhooks' || name.includes('lib/shopify/webhooks')) return { handleWebhook: async (topic: string) => { processed.push(topic); if (processingFails) throw new Error('private payload'); } };
  if (name.includes('supabase/createServerClient')) return { createServerSupabaseClient: () => db };
  return original.call(this, name, parent, isMain);
};
async function main() {
  process.env.SHOPIFY_CLIENT_SECRET = 'test-secret';
  const originalTimeout = global.setTimeout;
  global.setTimeout = ((fn: () => void, delay: number) => { delays.push(delay); fn(); return 0; }) as typeof setTimeout;
  const route = createRequire(__filename)('../app/api/shopify/webhooks/route') as { POST(req: NextRequest): Promise<Response> };
  const request = (signature = true) => {
    const body = '{}';
    return new NextRequest('https://example.test', { method: 'POST', body, headers: { 'x-shopify-webhook-id': 'id-1', 'x-shopify-topic': 'customers/redact', 'x-shopify-shop-domain': 'test.myshopify.com', 'x-shopify-hmac-sha256': signature ? createHmac('sha256', 'test-secret').update(body).digest('base64') : 'invalid' } });
  };
  assert.equal((await route.POST(request(false))).status, 401);
  fail = true; assert.equal((await route.POST(request())).status, 503); fail = false;
  assert.equal((await route.POST(request())).status, 200);
  assert.equal(events[0].status, 'pending');
  assert.equal((await route.POST(request())).status, 200);
  assert.equal(events.length, 1);
  await Promise.all(callbacks.map(fn => fn()));
  assert.equal(events[0].status, 'completed');
  assert.equal(events[0].attempts, 1);
  processingFails = true;
  events.push({ webhook_id: 'failed-old', shop: 'test.myshopify.com', topic: 'old', status: 'failed', attempts: 3, created_at: '2000', updated_at: '2000', triggered_at: '2000' });
  const next = request(); next.headers.set('x-shopify-webhook-id', 'id-2'); next.headers.set('x-shopify-topic', 'new');
  assert.equal((await route.POST(next)).status, 200);
  await callbacks.pop()!();
  assert.deepEqual(processed.slice(-3), ['new', 'new', 'new']);
  assert.deepEqual(delays, [1000, 2000]);
  assert.equal(events.find(row => row.webhook_id === 'failed-old')!.attempts, 3);
  assert.equal(events.find(row => row.webhook_id === 'id-2')!.status, 'failed');
  processingFails = false;
  const duplicate = request(); duplicate.headers.set('x-shopify-webhook-id', 'id-2'); duplicate.headers.set('x-shopify-topic', 'new');
  assert.equal((await route.POST(duplicate)).status, 200);
  await callbacks.pop()!();
  assert.equal(events.find(row => row.webhook_id === 'id-2')!.status, 'completed');
  assert.equal(events.find(row => row.webhook_id === 'id-2')!.attempts, 4);
  const worker = createRequire(__filename)('../lib/shopify/webhook-worker') as { recoverShopifyWebhookEvents(): Promise<void> };
  events.push({ webhook_id: 'stale', shop: 'test.myshopify.com', topic: 'stale', status: 'processing', attempts: 1, created_at: '2000', updated_at: '2000', triggered_at: '2000' });
  events.push({ webhook_id: 'fresh', shop: 'test.myshopify.com', topic: 'fresh', status: 'processing', attempts: 1, created_at: '2000', updated_at: new Date().toISOString(), triggered_at: '2000' });
  events.push({ webhook_id: 'capped', shop: 'test.myshopify.com', topic: 'capped', status: 'processing', attempts: 3, created_at: '2000', updated_at: '2000', triggered_at: '2000' });
  await Promise.all([worker.recoverShopifyWebhookEvents(), worker.recoverShopifyWebhookEvents()]);
  assert.equal(events.find(row => row.webhook_id === 'stale')!.status, 'completed');
  assert.equal(events.find(row => row.webhook_id === 'stale')!.attempts, 2);
  assert.equal(events.find(row => row.webhook_id === 'fresh')!.status, 'processing');
  assert.equal(events.find(row => row.webhook_id === 'capped')!.attempts, 3);
  cronRecoverFails = true;
  process.env.CRON_SECRET = 'cron-test';
  const cron = createRequire(__filename)('../app/api/affiliate-assistant/webhook-delivery/route') as { GET(req: Request): Promise<Response> };
  const priorCallbacks = callbacks.length;
  assert.equal((await cron.GET(new Request('https://example.test'))).status, 401);
  assert.equal(callbacks.length, priorCallbacks);
  assert.equal((await cron.GET(new Request('https://example.test', { headers: { authorization: 'Bearer cron-test' } }))).status, 200);
  assert.equal(callbacks.length, priorCallbacks + 1);
  await callbacks.pop()!();
  global.setTimeout = originalTimeout;
  console.log('Shopify webhook queue: HMAC, persistence, idempotency and concurrent claim passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { loader._load = original; });
