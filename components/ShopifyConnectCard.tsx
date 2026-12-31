"use client";
import { Dialog, DialogPanel, DialogTitle, Description } from "@headlessui/react";
import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { offerOnboardingDraftKey, readOfferOnboardingDraft } from "../utils/offerOnboardingDraft";
import { normalizeShopInput } from "../lib/shopify/shop-domain";
import { stripShopifyParams } from "../lib/shopify/callback-params";

type Store = { pixel_id?: string | null; scopes?: string[] | null; id: string; shop_domain: string; status: string; pixel_status?: string; pixel_error?: string | null };
const connectionErrors: Record<string, string> = {
  unauthorized: "Please sign in as a business and try again.",
  forbidden: "Please sign in as a business and try again.",
  invalid_shop: "Please start installation from Shopify and try again.",
  shop_already_connected: "This store is already connected to another Nettmark business.",
  pending_expired: "This Shopify connection expired. Please connect again.",
  reauth_required: "Please reconnect Shopify to renew access.",
  missing_scopes: "Shopify didn't grant the permissions Nettmark needs. Please approve all requested permissions.",
};
const buttonClass = "mt-4 inline-flex min-h-[44px] items-center justify-center rounded-full border border-[#00C2CB]/30 bg-[#00C2CB]/10 px-4 text-xs font-bold text-[#7ff5fb] disabled:opacity-50";
export default function ShopifyConnectCard({ onTrackingChange }: { onTrackingChange?: () => void } = {}) {
  const router = useRouter();
  const [disconnectStore, setDisconnectStore] = useState<Store | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [shop, setShop] = useState("");
  const [touched, setTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  let normalized = "";
  try { normalized = normalizeShopInput(shop); } catch { /* Show validation only after interaction. */ }
  async function load() {
    const response = await fetch("/api/shopify/status", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load Shopify connection. Please try again.");
    const data = await response.json();
    setStores(data.stores);
    let draftWebsite = "";
    try { draftWebsite = readOfferOnboardingDraft(localStorage.getItem(offerOnboardingDraftKey(data.userId)))?.websiteUrl || ""; } catch { /* Storage may be unavailable. */ }
    const expired = (data.stores || []).find((store: Store) => store.status === "disconnected" && ((Array.isArray(store.scopes) && store.scopes.length === 0) || store.pixel_id != null));
    const candidates = [expired?.shop_domain, ...(data.websites || []), draftWebsite, ...(data.stores || []).map((store: Store) => store.shop_domain)];
    for (const candidate of candidates) {
      if (typeof candidate !== "string" || !/[./]/.test(candidate)) continue;
      try { const domain = normalizeShopInput(candidate); setShop(current => current || domain); break; } catch { /* Try the next prefill. */ }
    }
  }
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // Connection errors are displayed by the persistent global ShopifyErrorNotice.
    if (params.get("shopify") === "connected" && !params.has("shopify_error")) setMessage("Shopify store connected.");
    const search = stripShopifyParams(window.location.search);
    if (search !== null) {
      router.replace(`${window.location.pathname}${search}${window.location.hash}`, { scroll: false });
    }
    load().catch(error => setMessage(error.message)).finally(() => setLoading(false));
  }, [router]);
  useEffect(() => {
    if (loading) return;
    const focus = () => { if (window.location.hash === "#shopify-store-address") document.getElementById("shopify-store-address")?.focus(); };
    focus();
    window.addEventListener("hashchange", focus);
    return () => window.removeEventListener("hashchange", focus);
  }, [loading]);
  async function disconnect(id: string) {
    setBusy(true);
    try {
      const response = await fetch("/api/shopify/disconnect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      if (!response.ok) throw new Error("Could not disconnect Shopify. Please try again.");
      onTrackingChange?.();
      await load();
      setDisconnectStore(null);
      setMessage("Shopify disconnected.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not disconnect Shopify."); }
    finally { setBusy(false); }
  }
  async function activate(id: string) {
    setBusy(true);
    try {
      const response = await fetch("/api/shopify/pixel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        if (result.error === "reauth_required") {
          onTrackingChange?.();
          await load();
          throw new Error(connectionErrors.reauth_required);
        }
        throw new Error("Could not turn on tracking. Please try again.");
      }
      onTrackingChange?.();
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not turn on tracking."); }
    finally { setBusy(false); }
  }
  const expired = stores.find(store => store.status === "disconnected" && ((Array.isArray(store.scopes) && store.scopes.length === 0) || store.pixel_id != null));
  const connected = stores.filter(store => store.status === "connected");
  return (
    <section className="rounded-2xl border border-white/[0.08] bg-black/10 p-4" aria-label="Shopify connection">
      <h3 className="text-sm font-bold text-white">Connect Shopify store</h3>
      <p className="mt-1 text-xs leading-5 text-slate-400">Connect your store to automatically track affiliate sales. Product import is coming later.</p>
      {loading ? <p className="mt-3 text-xs text-slate-400">Loading connection…</p> : connected.length ? connected.map(store => (
        <div key={store.id} className="mt-3">
          <p className="break-all text-sm text-white">{store.shop_domain} · Connected</p>
          <p className="mt-1 text-xs text-slate-400">Tracking: {store.pixel_status === "active" ? "Active" : "Not active"}</p>
          {store.pixel_status !== "active" && <>
            {store.pixel_error && <p className="mt-1 text-xs text-slate-400">{store.pixel_error === "extension_not_deployed" ? "The tracking extension has not been deployed yet." : "Tracking could not be activated. Please retry."}</p>}
            <button type="button" className={buttonClass} disabled={busy} onClick={() => activate(store.id)}>{store.pixel_status === "error" ? "Retry tracking" : "Turn on tracking"}</button>
          </>}
          <button type="button" className={buttonClass} disabled={busy} onClick={() => setDisconnectStore(store)}>Disconnect</button>
        </div>
      )) : (
        <form noValidate onSubmit={event => { event.preventDefault(); setSubmitted(true); if (normalized) window.location.assign(`/api/shopify/install?origin=nettmark&shop=${encodeURIComponent(normalized)}`); }}>
          {expired && <p className="mt-3 text-sm text-amber-200">{expired.shop_domain} was disconnected because its Shopify connection expired.</p>}
          <label htmlFor="shopify-store-address" className="mt-3 block text-xs text-slate-300">Shopify store address</label>
          <input id="shopify-store-address" type="text" value={shop} onChange={event => setShop(event.target.value)} onBlur={() => setTouched(true)} aria-invalid={(touched || submitted) && !normalized} className={`mt-2 min-h-10 w-full rounded-xl border bg-black/20 px-3 text-sm text-white ${(touched || submitted) && !normalized ? "border-red-500" : "border-white/10"}`} placeholder="mystore.myshopify.com" />
          <p className="mt-1 text-xs text-slate-400">If your store uses a custom domain, enter its .myshopify.com address.</p>
          {(touched || submitted) && !normalized && <p role="alert" className="mt-1 text-xs text-red-400">Enter a valid Shopify store address.</p>}
          <button type="submit" className={buttonClass}>Connect Shopify store</button>
        </form>
      )}
      <Dialog open={!!disconnectStore} onClose={() => { if (!busy) setDisconnectStore(null); }} className="relative z-50">
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm" aria-hidden="true" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="w-full max-w-lg rounded-3xl border border-white/10 bg-[#151718] p-6 text-gray-200 shadow-2xl">
            <DialogTitle className="break-words text-xl font-semibold">Disconnect {disconnectStore?.shop_domain}?</DialogTitle>
            <Description className="mt-4 text-sm leading-6 text-gray-300">This removes Nettmark tracking from your store and uninstalls the app. Affiliate sales from this store will no longer be tracked.</Description>
            <div className="mt-6 flex gap-3">
              <button data-autofocus type="button" disabled={busy} onClick={() => setDisconnectStore(null)} className={buttonClass}>Cancel</button>
              <button type="button" disabled={busy} onClick={() => disconnectStore && disconnect(disconnectStore.id)} className={buttonClass}>{busy ? "Disconnecting…" : "Disconnect store"}</button>
            </div>
            {message && <p role="status" className="mt-3 text-xs text-slate-400">{message}</p>}
          </DialogPanel>
        </div>
      </Dialog>
      {message && <p role="status" className="mt-3 text-xs text-slate-400">{message}</p>}
    </section>
  );
}
