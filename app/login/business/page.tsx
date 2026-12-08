"use client";
import { getAccountRole } from "../../../utils/affiliate/accountRole";
import { safeBusinessReturnTo } from "../../../utils/safeBusinessReturnTo";
import { businessLoginDestination, SHOPIFY_COMPLETE_PATH } from "../../../utils/businessLoginDestination";

import React, { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import MarketingHeader from "@/components/marketing/MarketingHeader";
import { supabase } from "@/../utils/supabase/pages-client";


export default function BusinessLogin() {
  const router = useRouter();
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const next = safeBusinessReturnTo(query.get("next")) ||
      safeBusinessReturnTo(query.get("returnTo"));
    setReturnTo(next);
    let cancelled = false;
    void (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.user || await getAccountRole(session.user.id) !== "business") {
          if (!cancelled) setCheckingSession(false);
          return;
        }
        const destination = await businessLoginDestination(next);
        if (cancelled) return;
        // /business/shopify/complete is a server route, not a page: use a full navigation so its redirect is followed.
        if (destination === SHOPIFY_COMPLETE_PATH) window.location.assign(destination);
        else router.replace(destination);
      } catch {
        if (!cancelled) {
          setError("Login failed. Please try again.");
          setCheckingSession(false);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");

    const trimmedEmail = email.trim();
    const trimmedPassword = password.trim();

    if (!trimmedEmail || !trimmedPassword) {
      setError("Enter your email and password.");
      setLoading(false);
      return;
    }

    try {
      const { data, error: signInError } =
        await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password: trimmedPassword,
        });

      if (signInError) {
        console.error("[Business login] signIn error", signInError);
        setError(
          signInError.message || "Login failed. Check your credentials.",
        );
        return;
      }

      if (data?.user) {
        // Profiles are provisioned during signup, not at login. The previous
        // upsert attempted an RLS-protected write on every sign-in (HTTP 403).
        // Check the existing role without mutating the user's profile.
        const role = await getAccountRole(data.user.id);
        if (role !== "business") {
          setError("This account is not registered as a business.");
          return;
        }
        const destination = await businessLoginDestination(returnTo);
        if (destination === SHOPIFY_COMPLETE_PATH) window.location.assign(destination);
        else router.replace(destination);
      }
    } catch (err) {
      console.error("[Business login] unexpected error", err);
      setError("Login failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* eslint-disable-next-line react/no-unknown-property -- Next.js styled-jsx attributes. */}
      <style jsx global>{`
        input:-webkit-autofill,
        input:-webkit-autofill:hover,
        input:-webkit-autofill:focus,
        input:-webkit-autofill:active {
          -webkit-box-shadow: 0 0 0 30px var(--input-background) inset !important;
          -webkit-text-fill-color: var(--foreground) !important;
          transition: background-color 5000s ease-in-out 0s;
        }
      `}</style>
      <div className="marketing-auth-theme min-h-screen w-full flex flex-col bg-gradient-to-b from-[#0b1a1b] via-[#0b0b0b] to-black">
        <MarketingHeader />
        <main className="flex flex-1 items-center justify-center px-4 py-8">
          {checkingSession ? (
            <div role="status" className="flex flex-col items-center justify-center gap-4 py-12 text-center">
              <Loader2 aria-hidden="true" className="h-10 w-10 animate-spin text-[var(--primary)]" />
              <p className="text-base font-medium text-[var(--foreground)]">Signing you in…</p>
            </div>
          ) : (
          <div className="relative w-full max-w-md">
            {/* Soft glow behind card */}
            <div
              className="pointer-events-none absolute -inset-x-10 -top-16 h-56 blur-3xl opacity-60"
              style={{
                background:
                  "radial-gradient(60% 80% at 50% 10%, rgba(0,194,203,0.32), transparent 65%)",
              }}
            />

            <div className="relative rounded-2xl border border-white/10 bg-[#05070a] px-8 py-8 shadow-[0_18px_60px_rgba(0,0,0,0.7)]">
              {/* Accent bar */}
              <div className="absolute inset-x-0 top-0 h-[2px] rounded-t-2xl bg-gradient-to-r from-[#00C2CB] via-[#7ff5fb] to-[#00C2CB]" />

              {/* Mini header / badge row */}
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#00C2CB]/10 border border-[#00C2CB]/40 text-[#7ff5fb] text-sm">
                    ✦
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[11px] uppercase tracking-[0.16em] text-white/40">
                      Nettmark
                    </span>
                    <span className="text-xs text-white/70">
                      Business portal
                    </span>
                  </div>
                </div>
                <span className="inline-flex items-center rounded-full border border-white/15 bg-white/[0.03] px-2.5 py-1 text-[10px] text-white/60">
                  For brands only
                </span>
              </div>

              <h1 className="text-2xl font-semibold text-white mb-1">
                Business Login
              </h1>
              <p className="text-xs text-white/65 mb-6">
                {returnTo
                  ? "Sign in to continue to your business."
                  : "Sign in to manage offers, campaigns, and payouts for your brand."}
              </p>

              {returnTo === "/business/shopify/complete" && <p className="mb-4 text-xs text-white/65">New to Nettmark? <a className="text-[#00C2CB]" href={`/create-account?role=business&next=${encodeURIComponent(returnTo)}`}>Create a business account</a> to finish connecting Shopify.</p>}
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-[11px] text-white/60 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    placeholder="you@example.com"
                    className="w-full rounded-lg bg-black/40 border border-white/15 px-3 py-2 text-sm text-white placeholder-white/40 focus:outline-none focus:ring-1 focus:ring-[#00C2CB]"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-white/60 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      placeholder="••••••••"
                      className="w-full rounded-lg bg-black/40 border border-white/15 px-3 py-2 pr-16 text-sm text-white placeholder-white/40 focus:outline-none focus:ring-1 focus:ring-[#00C2CB]"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute inset-y-0 right-3 flex items-center text-[11px] text-white/50 hover:text-[#00C2CB]"
                      aria-label={
                        showPassword ? "Hide password" : "Show password"
                      }
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </div>
                </div>

                <p className="text-right text-[11px] text-white/60">
                  <a
                    href="/auth/reset-password"
                    className="text-[#00C2CB] hover:text-[#7ff5fb] hover:underline"
                  >
                    Forgot your password?
                  </a>
                </p>

                <button
                  type="submit"
                  disabled={loading}
                  className="mt-2 w-full rounded-full bg-[#00C2CB] px-4 py-2.5 text-sm font-semibold text-black hover:bg-[#00b0b8] shadow-[0_0_20px_#00C2CB40] hover:shadow-[0_0_28px_#00C2CB80] transition disabled:opacity-60"
                >
                  {loading ? "Loading..." : "Login"}
                </button>

                {/* Trust line */}
                <p className="mt-3 flex items-center justify-center gap-2 text-[10px] text-white/50">
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-white/20 bg-black/40 text-[9px]">
                    🔒
                  </span>
                  Your login is secured with Nettmark authentication.
                </p>

                {error && (
                  <p className="text-[11px] text-rose-400 mt-2 text-center">
                    {error}
                  </p>
                )}
              </form>
            </div>
          </div>
          )}
        </main>
      </div>
    </>
  );
}
