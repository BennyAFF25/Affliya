"use client";
import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { supabase } from "../utils/supabase/pages-client";
import { SHOPIFY_ERROR_COOKIE, flashForUser, readShopifyFlash, shopifyErrorMessage, type ShopifyFlash } from "../lib/shopify/error-flash";

function readCookie(): string | null {
  const prefix = SHOPIFY_ERROR_COOKIE + "=";
  const item = document.cookie.split("; ").find(part => part.startsWith(prefix));
  return item ? item.slice(prefix.length) : null;
}
function writeCookie(value: string) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = SHOPIFY_ERROR_COOKIE + "=" + encodeURIComponent(value) + "; Path=/; SameSite=Lax; Max-Age=" + (value ? "1800" : "0") + secure;
}

export default function ShopifyErrorNotice() {
  const pathname = usePathname();
  const [flash, setFlash] = useState<ShopifyFlash | null>(null);
  useEffect(() => {
    let active = true;
    let generation = 0;
    const sync = async () => {
      const current = ++generation;
      setFlash(null);
      const { data, error } = await supabase.auth.getUser();
      if (!active || current !== generation) return;
      if (error && error.name !== "AuthSessionMissingError") return;
      const raw = readCookie();
      const saved = readShopifyFlash(raw);
      if (raw && !saved) writeCookie(""); // Discard legacy unscoped cookies.
      const visible = flashForUser(saved, data.user?.id ?? null);
      if (saved?.owner && data.user?.id && saved.owner !== data.user.id) { writeCookie(""); document.cookie = "shopify_flow=; Path=/; SameSite=Lax; Max-Age=0"; }
      if (visible && saved && visible.owner !== saved.owner) writeCookie(JSON.stringify(visible));
      setFlash(visible);
    };
    void sync();
    const { data: listener } = supabase.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") { writeCookie(""); document.cookie = "shopify_flow=; Path=/; SameSite=Lax; Max-Age=0"; } generation++; setFlash(null); setTimeout(() => void sync(), 0); });
    window.addEventListener("focus", sync);
    return () => { active = false; generation++; listener.subscription.unsubscribe(); window.removeEventListener("focus", sync); };
  }, [pathname]);

  if (!flash) return null;
  const dismiss = () => { writeCookie(""); setFlash(null); };
  return (
    <div role="alert" className="fixed inset-x-4 bottom-4 z-[100] mx-auto max-w-xl rounded-2xl border border-amber-300/40 bg-[#1c1912] p-4 text-sm text-white shadow-2xl">
      <p className="font-medium leading-6">{shopifyErrorMessage(flash.code, flash.flow)}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        {flash.flow === "nettmark" ? <a href="/business/my-business#shopify-store-address" onClick={() => { dismiss(); if (window.location.pathname === "/business/my-business" && window.location.hash === "#shopify-store-address") { window.dispatchEvent(new HashChangeEvent("hashchange")); } }}
          className="inline-flex min-h-11 items-center rounded-full bg-amber-300 px-4 text-xs font-bold text-black">Enter store address</a> : (flash.listingAvailable || flash.retryShop) ? <a href={flash.listingAvailable ? "/api/shopify/install?retry=app_store" : `/api/shopify/install?shop=${encodeURIComponent(flash.retryShop!)}`} onClick={dismiss} className="inline-flex min-h-11 items-center rounded-full bg-amber-300 px-4 text-xs font-bold text-black">Start again from Shopify</a> : <span className="text-xs text-white">Open Nettmark from your Shopify admin to start again.</span>}
        <button type="button" onClick={dismiss} className="inline-flex min-h-11 items-center rounded-full border border-white/25 px-4 text-xs font-semibold text-white">Dismiss</button>
      </div>
    </div>
  );
}
