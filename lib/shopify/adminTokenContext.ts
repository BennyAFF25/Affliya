import { AsyncLocalStorage } from 'node:async_hooks';

export type AdminTokenRefresh = { shop: string; refresh: (rejectedToken: string) => Promise<string> };
const storage = new AsyncLocalStorage<AdminTokenRefresh>();

/** Run Admin API calls with a refresher that the transport uses once after a 401. */
export function withAdminTokenRefresh<T>(context: AdminTokenRefresh, fn: () => Promise<T>): Promise<T> {
  return storage.run(context, fn);
}
export function adminTokenRefresh(shop: string): AdminTokenRefresh | undefined {
  const context = storage.getStore();
  return context && context.shop === shop ? context : undefined;
}
