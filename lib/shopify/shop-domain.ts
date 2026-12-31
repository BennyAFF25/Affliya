/** Parse only Shopify-owned hosts; never accept credentials, ports or lookalike domains. */
export function normalizeShopInput(input: string): string {
  const value = input.trim().toLowerCase();
  if (/^[a-z0-9][a-z0-9-]*$/.test(value)) return `${value}.myshopify.com`;
  let url: URL;
  try { url = new URL(value.includes('://') ? value : `https://${value}`); } catch { throw new Error('invalid_shop'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error('invalid_shop');
  if (url.hostname === 'admin.shopify.com') {
    const match = url.pathname.match(/^\/store\/([a-z0-9][a-z0-9-]*)(?:\/|$)/);
    if (match) return `${match[1]}.myshopify.com`;
  }
  if (/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(url.hostname) &&
      (url.pathname === '/' || /^\/admin(?:\/|$)/.test(url.pathname))) return url.hostname;
  throw new Error('invalid_shop');
}
