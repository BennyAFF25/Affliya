"use client";
import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { SHOPIFY_ERROR_COOKIE, normalizeShopifyError, shopifyErrorMessage } from "../lib/shopify/error-flash";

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
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => {
      const params = new URLSearchParams(window.location.search);
      if (params.has("shopify_error")) {
        const value = normalizeShopifyError(params.get("shopify_error"));
        writeCookie(value);
        setError(value);
      } else if (params.get("shopify") === "connected") {
        writeCookie("");
        setError(null);
      } else {
        const saved = readCookie();
        setError(saved ? normalizeShopifyError(saved) : null);
      }
    };
    sync();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, [pathname]);

  if (!error) return null;
  const dismiss = () => { writeCookie(""); setError(null); };
  return (
    <div role="alert" className="fixed inset-x-4 bottom-4 z-[100] mx-auto max-w-xl rounded-2xl border border-amber-300/40 bg-[#1c1912] p-4 text-sm text-white shadow-2xl">
      <p className="font-medium leading-6">{shopifyErrorMessage(error)}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <a href="/api/shopify/install" onClick={dismiss}
          className="inline-flex min-h-11 items-center rounded-full bg-amber-300 px-4 text-xs font-bold text-black">
          Start again from Shopify
        </a>
        <button type="button" onClick={dismiss}
          className="inline-flex min-h-11 items-center rounded-full border border-white/25 px-4 text-xs font-semibold text-white">
          Dismiss
        </button>
      </div>
    </div>
  );
}
