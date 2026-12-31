// Updated implementation with brand styling, skeletons, filtering, and a sleeker table
"use client";

import React, { useEffect, useMemo, useState } from "react";
import { supabase } from "@/../utils/supabase/pages-client";
import { formatRecurringTermDetail } from "@/../utils/recurringTerms";

// Types
type WPayout = {
  id: string;
  business_email: string;
  affiliate_email: string;
  offer_id: string | null;
  amount: number;
  gross_charge_amount?: number | null;
  nettmark_fee_amount?: number | null;
  stripe_fee_amount?: number | null;
  stripe_transfer_id: string | null;
  status: "pending" | "paid" | "completed" | "failed" | string;
  created_at: string;
  available_at?: string | null;
  cycle_number?: number | null;
  is_recurring?: boolean | null;
  recurring_instance_id?: string | null;
  recurring_term_months?: number | null;
  recurring_payout_mode?: string | null;
  recurring_payout_interval?: string | null;
  source_event_id?: string | null;
  /** Store order id of the conversion behind this payout (e.g. Shopify order id), when known. */
  order_id?: string | null;
};

/** Adds the store order id from each payout's source conversion event (order id only; no buyer data). */
async function attachOrderIds(client: typeof supabase, rows: WPayout[]): Promise<WPayout[]> {
  const ids = Array.from(new Set(rows.map((r) => r.source_event_id).filter(Boolean))) as string[];
  if (!ids.length) return rows;
  try {
    const { data, error } = await client.from("campaign_tracking_events").select("id,event_data").in("id", ids);
    if (error || !data) return rows;
    const byEvent: Record<string, string> = {};
    (data as { id: string; event_data?: { order_id?: unknown } | null }[]).forEach((e) => {
      const orderId = e.event_data?.order_id;
      if (orderId != null && String(orderId).trim()) byEvent[e.id] = String(orderId);
    });
    return rows.map((r) => ({ ...r, order_id: r.source_event_id ? byEvent[r.source_event_id] || null : null }));
  } catch {
    return rows;
  }
}

type RecurringInstance = {
  id: string;
  affiliate_email: string;
  offer_id: string;
  status: "active" | "paused" | "cancelled" | "completed" | string;
  term_months: number;
  monthly_commission_amount: number;
  payout_mode: "upfront" | "spread" | string;
  payout_interval: string | null;
  current_cycle: number;
  next_payout_at?: string | null;
};

type AffiliateStripeRow = {
  email: string | null;
  stripe_account_id: string | null;
};

function isSettledStatus(status: string) {
  return status === "paid" || status === "completed";
}

function normalizePayoutStatus(status: string) {
  return isSettledStatus(status) ? "completed" : status;
}

function toMoney(value: number | string | null | undefined) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function calculateEstimatedGrossCharge(principalAmount: number | string | null | undefined, feeBps: number) {
  const principal = toMoney(principalAmount);
  const nettmarkFee = toMoney(principal * feeBps / 10000);
  const grossCharge = toMoney(principal + nettmarkFee);

  return {
    principal,
    nettmarkFee,
    grossCharge,
  };
}

type OfferRow = { id: string; title: string | null };

type AdSpendSettlementSummary = {
  transferred: number;
  pending: number;
  blocked: number;
  failed: number;
};

function resolveAvailableAt(payout: WPayout) {
  if (payout.available_at) return new Date(payout.available_at);
  const d = new Date(payout.created_at || Date.now());
  d.setDate(d.getDate() + 14);
  return d;
}

function getSettlementBlockReason(payout: WPayout, hasStripe: boolean) {
  if (payout.status !== "pending") return "Already settled or failed";
  if (!hasStripe) return "Affiliate has not connected Stripe";
  const availableAt = resolveAvailableAt(payout);
  if (availableAt > new Date()) {
    return `In 14-day connect window until ${availableAt.toLocaleDateString()}`;
  }
  return "Ready to settle";
}

export default function BusinessPayoutsPage() {
  const [businessPayoutFeeBps, setBusinessPayoutFeeBps] = useState<number | null>(null);
  // Until the fee summary has loaded, show a neutral loading line instead of "Fee estimate unavailable".
  const [businessPayoutFeeLoaded, setBusinessPayoutFeeLoaded] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [payouts, setPayouts] = useState<WPayout[]>([]);
  const [offersById, setOffersById] = useState<Record<string, string>>({});
  const [affiliateStripeByEmail, setAffiliateStripeByEmail] = useState<Record<string, string | null>>({});
  const [tab, setTab] = useState<"pending" | "history">("pending");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [running, setRunning] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [adSpendSummary, setAdSpendSummary] = useState<AdSpendSettlementSummary>({
    transferred: 0,
    pending: 0,
    blocked: 0,
    failed: 0,
  });
  const [recurringInstances, setRecurringInstances] = useState<RecurringInstance[]>([]);
  const [managingRecurringId, setManagingRecurringId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<
    "all" | "pending" | "completed" | "failed"
  >("all");

  // --- Helpers
  const currencyFmt = useMemo(
    () =>
      new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }),
    [],
  );

  const selectedIds = useMemo(
    () =>
      Object.keys(selected).filter((k) => {
        if (!selected[k]) return false;
        const row = payouts.find((p) => p.id === k);
        if (!row) return false;
        const hasStripe = Boolean(affiliateStripeByEmail[row.affiliate_email]);
        return row.status === "pending" && resolveAvailableAt(row) <= new Date() && hasStripe;
      }),
    [selected, payouts, affiliateStripeByEmail],
  );

  // --- Load session & payouts
  useEffect(() => {
    let mounted = true;
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!mounted) return;
      const userEmail = user?.email ?? null;
      setEmail(userEmail);
      if (!userEmail) {
        setBusinessPayoutFeeLoaded(true);
        setLoading(false);
        return;
      }

      const { data, error } = await supabase
        .from("wallet_payouts")
        .select("*")
        .eq("business_email", userEmail)
        .order("created_at", { ascending: false });

      if (error) {
        console.error("[payouts.load] error", error);
        setBusinessPayoutFeeLoaded(true);
        setLoading(false);
        return;
      }

      const rows = await attachOrderIds(supabase, (data || []) as unknown as WPayout[]);
      setPayouts(rows);

      const { data: recurringData, error: recurringError } = await supabase
        .from("recurring_commission_instances")
        .select("id, affiliate_email, offer_id, status, term_months, monthly_commission_amount, payout_mode, payout_interval, current_cycle, next_payout_at")
        .eq("business_email", userEmail)
        .order("created_at", { ascending: false });

      if (!recurringError) {
        setRecurringInstances((recurringData || []) as RecurringInstance[]);
      }

      const affiliateEmails = Array.from(new Set(rows.map((r) => r.affiliate_email).filter(Boolean)));
      if (affiliateEmails.length) {
        const { data: affiliates } = await supabase
          .from("affiliate_profiles")
          .select("email, stripe_account_id")
          .in("email", affiliateEmails);
        const stripeMap: Record<string, string | null> = {};
        ((affiliates || []) as AffiliateStripeRow[]).forEach((a) => {
          stripeMap[String(a.email)] = a.stripe_account_id || null;
        });
        setAffiliateStripeByEmail(stripeMap);
      }

      // This financial ledger is server-only. The existing endpoint verifies
      // the session/business role and scopes every settlement to its owner.
      try {
        const response = await fetch("/api/business/dashboard/summary", { cache: "no-store" });
        if (response.ok) {
          const summary = await response.json();
          if (typeof summary.businessPayoutFeeBps === "number") setBusinessPayoutFeeBps(summary.businessPayoutFeeBps);
          if (summary.adSpendSummary) setAdSpendSummary(summary.adSpendSummary);
        }
      } catch { /* Optional summary must not prevent commission history loading. */ }
      setBusinessPayoutFeeLoaded(true);

      const offerIds = Array.from(
        new Set(rows.map((r) => r.offer_id).filter(Boolean)),
      ) as string[];
      if (offerIds.length) {
        const { data: offers, error: offersErr } = await supabase
          .from("offers")
          .select("id,title")
          .in("id", offerIds);
        if (!offersErr && offers) {
          const map: Record<string, string> = {};
          (offers as OfferRow[]).forEach((o) => {
            if (o && o.id) map[o.id] = o.title || "—";
          });
          setOffersById(map);
        }
      }

      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [supabase]);

  const pending = useMemo(() => {
    const now = new Date();
    return payouts.filter((p) => {
      if (p.status !== "pending") return false;
      if (!p.available_at) return true;
      const available = new Date(p.available_at);
      return available <= now;
    });
  }, [payouts]);

  const history = useMemo(() => {
    const now = new Date();
    return payouts.filter((p) => {
      if (p.status !== "pending") return true;
      if (!p.available_at) return false;
      const available = new Date(p.available_at);
      return available > now;
    });
  }, [payouts]);

  // Filter by query + status on whichever tab is active
  const filteredRows = useMemo(() => {
    const list = tab === "pending" ? pending : history;
    const q = query.trim().toLowerCase();
    const byStatus =
      statusFilter === "all"
        ? list
        : list.filter((r) => normalizePayoutStatus(r.status) === statusFilter);
    if (!q) return byStatus;
    return byStatus.filter((r) => {
      const offerTitle = r.offer_id ? offersById[r.offer_id] || r.offer_id : "";
      return (
        r.affiliate_email.toLowerCase().includes(q) ||
        String(offerTitle).toLowerCase().includes(q)
      );
    });
  }, [tab, pending, history, query, statusFilter, offersById]);

  const pendingTotal = useMemo(
    () =>
      pending.reduce((sum, p) => {
        const storedGross = toMoney(p.gross_charge_amount);
        if (storedGross > 0) return sum + storedGross;
        return sum + calculateEstimatedGrossCharge(p.amount, businessPayoutFeeBps ?? 0).grossCharge;
      }, 0),
    [pending, businessPayoutFeeBps],
  );

  // --- Actions
  async function runSelectedPayouts(event?: React.MouseEvent<HTMLButtonElement>) {
    event?.preventDefault();
    event?.stopPropagation();

    if (selectedIds.length === 0) {
      setBanner("Select at least one payout first.");
      return;
    }

    setRunning(true);
    setBanner(`Processing ${selectedIds.length} payout${selectedIds.length === 1 ? "" : "s"}…`);
    try {
      const failures: string[] = [];
      let successCount = 0;

      for (const id of selectedIds) {
        const res = await fetch("/api/run-payout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ payout_id: id }),
        });

        const payload = await res.json().catch(() => ({} as Record<string, unknown>));

        const apiSucceeded =
          res.ok &&
          typeof payload === "object" &&
          payload !== null &&
          (((payload as Record<string, unknown>).ok === true) || ((payload as Record<string, unknown>).alreadyCompleted === true));

        if (!apiSucceeded) {
          console.error("[run-payout] failed", id, payload);
          const message =
            typeof payload.message === "string" && payload.message.trim()
              ? payload.message
              : typeof payload.error === "string" && payload.error.trim()
                ? payload.error
                : `Unexpected payout response (${res.status})`;
          failures.push(message);
          continue;
        }

        successCount += 1;
      }

      const { data } = await supabase
        .from("wallet_payouts")
        .select("*")
        .eq("business_email", email!)
        .order("created_at", { ascending: false });
      setPayouts(await attachOrderIds(supabase, (data || []) as WPayout[]));

      const { data: recurringData } = await supabase
        .from("recurring_commission_instances")
        .select("id, affiliate_email, offer_id, status, term_months, monthly_commission_amount, payout_mode, payout_interval, current_cycle, next_payout_at")
        .eq("business_email", email!)
        .order("created_at", { ascending: false });
      setRecurringInstances((recurringData || []) as RecurringInstance[]);

      setSelected({});

      if (failures.length > 0) {
        const firstFailure = failures[0];
        setBanner(
          successCount > 0
            ? `${successCount} payout${successCount === 1 ? "" : "s"} processed, ${failures.length} failed — ${firstFailure}`
            : `Payout failed — ${firstFailure}`,
        );
      } else {
        setBanner(`Processed ${successCount} payout${successCount === 1 ? "" : "s"}.`);
      }
    } catch (e) {
      console.error(e);
      setBanner("Unexpected error while running payouts.");
    } finally {
      setRunning(false);
    }
  }

  function toggleAll(v: boolean) {
    const map: Record<string, boolean> = {};
    filteredRows.forEach((p) => {
      const hasStripe = Boolean(affiliateStripeByEmail[p.affiliate_email]);
      const canSettle = p.status === "pending" && resolveAvailableAt(p) <= new Date() && hasStripe;
      map[p.id] = v ? canSettle : false;
    });
    setSelected(map);
  }

  async function manageRecurringInstance(id: string, action: "pause" | "resume" | "cancel") {
    setManagingRecurringId(id);
    try {
      const res = await fetch(`/api/business/recurring-commissions/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.error || payload.message || `Failed to ${action} recurring schedule`);
      }

      setRecurringInstances((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                status:
                  action === "pause"
                    ? "paused"
                    : action === "resume"
                      ? "active"
                      : "cancelled",
                next_payout_at: action === "cancel" ? null : item.next_payout_at,
              }
            : item,
        ),
      );

      if (action === "cancel") {
        setPayouts((prev) =>
          prev.map((row) =>
            row.recurring_instance_id === id && row.status === "pending"
              ? { ...row, status: "cancelled" }
              : row,
          ),
        );
      }

      setBanner(
        action === "pause"
          ? "Recurring commission schedule paused."
          : action === "resume"
            ? "Recurring commission schedule resumed."
            : "Future unpaid recurring cycles cancelled.",
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : null;
      setBanner(message || `Failed to ${action} recurring schedule.`);
    } finally {
      setManagingRecurringId(null);
    }
  }

  // --- Render
  return (
    <div className="min-h-screen w-full bg-[var(--background)] px-5 py-6 text-[var(--foreground)]">
      <div className="mx-auto max-w-7xl p-6 text-[var(--foreground)]">
        {/* Hero / Header */}
        <div className="relative mb-8 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-[0_0_0_1px_rgba(0,0,0,0.4),0_8px_30px_rgba(0,0,0,0.35)]">
          <div className="absolute inset-0 pointer-events-none">
            <div className="absolute -top-24 -right-16 h-56 w-56 rounded-full bg-[var(--primary)]/10 blur-3xl" />
            <div className="absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-[var(--primary)]/10 blur-3xl" />
          </div>
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-[var(--primary)]">
                Payouts
              </h1>
              <p className="mt-1 text-sm text-[var(--muted-foreground)]">
                Review pending affiliate payouts, settle with Stripe, and view
                your payment history.
              </p>
              <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                {!businessPayoutFeeLoaded ? "Loading payout fee details…" : businessPayoutFeeBps === 0 ? "Your business pays payout principal only. The Nettmark payout fee is waived." : businessPayoutFeeBps == null ? "Fee estimate unavailable. Final charges are determined securely when settling." : "Businesses are charged payout principal plus the Nettmark payout fee. The affiliate still receives principal only."}
              </p>
              <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                Payouts are only settleable after the 14-day Stripe connect window and once the affiliate has connected Stripe.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="rounded-md bg-[var(--secondary)] px-4 py-2 text-sm text-[var(--muted-foreground)] shadow-inner">
                Pending Total:{" "}
                <span className="font-semibold text-[var(--foreground)]">
                  {businessPayoutFeeBps == null && pending.some((p) => p.gross_charge_amount == null) ? "Unavailable" : currencyFmt.format(pendingTotal)}
                </span>
              </div>
              <button
                type="button"
                className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-[var(--primary-foreground)] ring-1 ring-black/10 transition hover:brightness-95 disabled:opacity-40"
                disabled={running}
                aria-disabled={running || selectedIds.length === 0}
                onClick={runSelectedPayouts}
              >
                {running ? "Processing…" : `Settle ${selectedIds.length > 0 ? selectedIds.length : "selected"}`}
              </button>
            </div>
          </div>

          <div className="relative z-10 mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <SettlementCard label="Ad spend transferred" value={currencyFmt.format(adSpendSummary.transferred)} tone="good" />
            <SettlementCard label="Pending ad spend transfer" value={currencyFmt.format(adSpendSummary.pending)} tone="neutral" />
            <SettlementCard label="Blocked transfer" value={currencyFmt.format(adSpendSummary.blocked)} tone="warn" />
            <SettlementCard label="Failed transfer attempts" value={currencyFmt.format(adSpendSummary.failed)} tone="danger" />
          </div>

          {/* Toolbar */}
          <div className="relative z-10 mt-4 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 px-4 py-3 text-xs text-[var(--muted-foreground)]">
            <span className="font-semibold text-[var(--foreground)]">Fee disclosure:</span>{" "}
            {businessPayoutFeeBps === 0
              ? "payout principal = affiliate amount. The Nettmark fee is waived for brands billed through the Shopify App Store, and the Stripe fee is shown separately when available."
              : "payout principal = affiliate amount, Nettmark fee = platform fee charged on top, and Stripe fee is shown separately when available."}
          </div>

          <div className="relative z-10 mt-6 flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-lg bg-[var(--secondary)] p-1 ring-1 ring-[var(--border)]">
              <TabButton
                active={tab === "pending"}
                onClick={() => setTab("pending")}
              >
                Pending ({pending.length})
              </TabButton>
              <TabButton
                active={tab === "history"}
                onClick={() => setTab("history")}
              >
                History ({history.length})
              </TabButton>
            </div>

            <div className="ml-auto flex items-center gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search affiliate or offer…"
                className="w-64 rounded-md border border-[var(--border)] bg-[var(--input-background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] outline-none focus:border-[var(--ring)]"
              />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as "all" | "pending" | "completed" | "failed")}
                className="rounded-md border border-[var(--border)] bg-[var(--input-background)] px-3 py-2 text-sm text-[var(--foreground)] outline-none focus:border-[var(--ring)]"
              >
                <option value="all">All statuses</option>
                <option value="pending">Pending</option>
                <option value="completed">Completed</option>
                <option value="failed">Failed</option>
              </select>
            </div>
          </div>
        </div>

        {banner && (
          <div className="mb-6 rounded-md border border-[var(--primary)]/40 bg-[var(--card)] px-4 py-3 text-sm text-[var(--foreground)]">
            {banner}
          </div>
        )}

        {recurringInstances.length > 0 && (
          <div className="mb-6 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 shadow-[0_0_0_1px_rgba(0,0,0,0.18)]">
            <div className="mb-4">
              <h2 className="text-lg font-semibold text-[var(--foreground)]">Recurring commission schedules</h2>
              <p className="mt-1 text-sm text-[var(--muted-foreground)]">
                Manage fixed-term recurring commitments created from verified acquisitions. Cancelling only affects future unpaid cycles.
              </p>
            </div>
            <div className="space-y-3">
              {recurringInstances.map((instance) => {
                const offerTitle = offersById[instance.offer_id] || instance.offer_id;
                const stateTone =
                  instance.status === "active"
                    ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-200"
                    : instance.status === "paused"
                      ? "border-amber-500/20 bg-amber-500/10 text-amber-200"
                      : instance.status === "cancelled"
                        ? "border-rose-500/20 bg-rose-500/10 text-rose-200"
                        : "border-[var(--border)] bg-[var(--secondary)]/50 text-[var(--muted-foreground)]";

                return (
                  <div key={instance.id} className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/40 p-4">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-medium text-[var(--foreground)]">{offerTitle}</h3>
                          <span className={`rounded-full border px-2 py-1 text-[11px] uppercase tracking-wide ${stateTone}`}>
                            {instance.status}
                          </span>
                        </div>
                        <div className="mt-1 text-sm text-[var(--muted-foreground)]">
                          {instance.affiliate_email} · {instance.payout_mode === "upfront" ? "Recurring term upfront" : "Recurring term spread"}
                        </div>
                        <div className="mt-2 text-xs text-[var(--muted-foreground)]">
                          {instance.term_months} month term · {currencyFmt.format(Number(instance.monthly_commission_amount || 0))} per month · completed cycles {instance.current_cycle}/{instance.term_months}
                          {instance.next_payout_at ? ` · next cycle ${new Date(instance.next_payout_at).toLocaleDateString()}` : ""}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {instance.status === "active" && instance.payout_mode !== "upfront" ? (
                          <button
                            type="button"
                            onClick={() => manageRecurringInstance(instance.id, "pause")}
                            disabled={managingRecurringId === instance.id}
                            className="rounded-md border border-[var(--border)] px-3 py-2 text-xs text-[var(--foreground)] disabled:opacity-50"
                          >
                            Pause
                          </button>
                        ) : null}
                        {instance.status === "paused" ? (
                          <button
                            type="button"
                            onClick={() => manageRecurringInstance(instance.id, "resume")}
                            disabled={managingRecurringId === instance.id}
                            className="rounded-md border border-[var(--border)] px-3 py-2 text-xs text-[var(--foreground)] disabled:opacity-50"
                          >
                            Resume
                          </button>
                        ) : null}
                        {instance.status !== "cancelled" && instance.status !== "completed" && instance.payout_mode !== "upfront" ? (
                          <button
                            type="button"
                            onClick={() => manageRecurringInstance(instance.id, "cancel")}
                            disabled={managingRecurringId === instance.id}
                            className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 disabled:opacity-50"
                          >
                            Cancel future cycles
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-[0_0_0_1px_rgba(0,0,0,0.35)]">
          {loading ? (
            <SkeletonTable />
          ) : (
            <Table
              rows={filteredRows}
              offersById={offersById}
              affiliateStripeByEmail={affiliateStripeByEmail}
              currencyFmt={currencyFmt}
              businessPayoutFeeBps={businessPayoutFeeBps}
              selectable={tab === "pending"}
              selected={selected}
              onToggle={(id, v) => setSelected((s) => ({ ...s, [id]: v }))}
              onToggleAll={toggleAll}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function SettlementCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "neutral" | "good" | "warn" | "danger";
}) {
  const toneClass =
    tone === "good"
      ? "border-emerald-500/20 bg-emerald-500/10"
      : tone === "warn"
        ? "border-amber-500/20 bg-amber-500/10"
        : tone === "danger"
          ? "border-rose-500/20 bg-rose-500/10"
          : "border-[var(--border)] bg-[var(--secondary)]/60";

  return (
    <div className={`rounded-xl border p-4 ${toneClass}`}>
      <div className="text-xs uppercase tracking-[0.16em] text-[var(--muted-foreground)]">
        {label}
      </div>
      <div className="mt-2 text-xl font-semibold text-[var(--foreground)]">{value}</div>
    </div>
  );
}

function TabButton({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md px-3 py-2 text-sm transition ${
        active
          ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
          : "bg-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
      }`}
    >
      {children}
    </button>
  );
}

function SkeletonTable() {
  return (
    <div className="divide-y divide-[var(--border)]">
      <div className="sticky top-0 z-10 grid grid-cols-7 bg-[var(--secondary)] px-4 py-3 text-left text-sm text-[var(--muted-foreground)]">
        <div></div>
        <div>Affiliate</div>
        <div>Offer</div>
        <div>Payout / charge</div>
        <div>Status</div>
        <div>Readiness</div>
        <div>Created</div>
        <div>Stripe</div>
      </div>
      {[...Array(6)].map((_, i) => (
        <div key={i} className="grid grid-cols-7 items-center px-4 py-4">
          {[...Array(8)].map((__, j) => (
            <div
              key={j}
              className="h-4 animate-pulse rounded bg-[var(--secondary)]"
            />
          ))}
        </div>
      ))}
    </div>
  );
}

function Table({
  rows,
  offersById,
  affiliateStripeByEmail,
  currencyFmt,
  businessPayoutFeeBps,
  selectable = false,
  selected,
  onToggle,
  onToggleAll,
}: {
  rows: WPayout[];
  offersById: Record<string, string>;
  affiliateStripeByEmail: Record<string, string | null>;
  currencyFmt: Intl.NumberFormat;
  businessPayoutFeeBps: number | null;
  selectable?: boolean;
  selected?: Record<string, boolean>;
  onToggle?: (id: string, v: boolean) => void;
  onToggleAll?: (v: boolean) => void;
}) {
  const header = (
    <thead className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--secondary)] text-[var(--muted-foreground)]">
      <tr>
        <th className="px-4 py-3">
          {selectable && (
            <input
              type="checkbox"
              className="h-4 w-4 accent-[var(--primary)]"
              onChange={(e) =>
                onToggleAll && onToggleAll(e.currentTarget.checked)
              }
            />
          )}
        </th>
        <th className="px-4 py-3">Affiliate</th>
        <th className="px-4 py-3">Offer</th>
        <th className="px-4 py-3">Payout / charge</th>
        <th className="px-4 py-3">Status</th>
        <th className="px-4 py-3">Readiness</th>
        <th className="px-4 py-3">Created</th>
        <th className="px-4 py-3">Stripe</th>
      </tr>
    </thead>
  );

  if (rows.length === 0) {
    return (
      <div className="px-4 py-12 text-center">
        <div className="mx-auto mb-3 h-16 w-16 rounded-full border border-[var(--border)] bg-[var(--secondary)] p-4">
          <div className="h-full w-full rounded-full bg-[var(--primary)]/20" />
        </div>
        <p className="text-sm text-[var(--muted-foreground)]">No items.</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-left text-sm">
        {header}
        <tbody>
          {rows.map((r) => {
            const hasStripe = Boolean(affiliateStripeByEmail[r.affiliate_email]);
            const canSettle = r.status === "pending" && resolveAvailableAt(r) <= new Date() && hasStripe;
            return (
            <tr
              key={r.id}
              className="border-b border-[var(--border)] transition hover:bg-[var(--secondary)]"
            >
              <td className="px-4 py-3">
                {selectable && (
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--primary)]"
                    disabled={!canSettle}
                    checked={Boolean(selected?.[r.id])}
                    onChange={(e) =>
                      onToggle && onToggle(r.id, e.currentTarget.checked)
                    }
                  />
                )}
              </td>
              <td className="px-4 py-3 text-[var(--foreground)]">
                {r.affiliate_email}
              </td>
              <td className="px-4 py-3">
                <div className="text-[var(--foreground)]">
                  {r.offer_id ? offersById[r.offer_id] || r.offer_id : "—"}
                </div>
                {r.order_id && (
                  <div className="mt-1 text-xs text-[var(--muted-foreground)]">Order #{r.order_id}</div>
                )}
                {(r.is_recurring || r.recurring_instance_id) && (
                  <div className="mt-1 text-xs text-[var(--muted-foreground)]">
                    {formatRecurringTermDetail(null, r)}
                  </div>
                )}
              </td>
              <td className="px-4 py-3 text-[var(--foreground)]">
                <div className="font-semibold">
                  {currencyFmt.format(Number(r.amount || 0))}
                </div>
                <div className="mt-1 text-xs text-[var(--muted-foreground)]">
                  Principal to affiliate
                </div>
                {(() => {
                  if (businessPayoutFeeBps == null && r.gross_charge_amount == null) return <div>Fee estimate unavailable</div>;
                  const estimated = calculateEstimatedGrossCharge(r.amount, businessPayoutFeeBps ?? 0);
                  const nettmarkFee = r.nettmark_fee_amount != null
                    ? toMoney(r.nettmark_fee_amount)
                    : r.gross_charge_amount != null
                      ? toMoney(Math.max(0, toMoney(r.gross_charge_amount) - toMoney(r.amount)))
                      : estimated.nettmarkFee;
                  const grossCharge = toMoney(r.gross_charge_amount) > 0 ? toMoney(r.gross_charge_amount) : estimated.grossCharge;
                  const showBreakdown = nettmarkFee > 0 || grossCharge > 0 || toMoney(r.stripe_fee_amount) > 0;

                  if (!showBreakdown) return null;

                  return (
                    <div className="mt-2 space-y-1 text-xs text-[var(--muted-foreground)]">
                      {nettmarkFee > 0 ? (
                        <div>Nettmark fee: {currencyFmt.format(nettmarkFee)}</div>
                      ) : null}
                      {grossCharge > 0 ? (
                        <div className="text-[var(--foreground)]/85">
                          Business charged: {currencyFmt.format(grossCharge)}
                        </div>
                      ) : null}
                      {toMoney(r.stripe_fee_amount) > 0 ? (
                        <div>Stripe fee: {currencyFmt.format(toMoney(r.stripe_fee_amount))}</div>
                      ) : null}
                    </div>
                  );
                })()}
              </td>
              <td className="px-4 py-3">
                <StatusPill status={r.status} availableAt={r.available_at} hasStripe={hasStripe} />
              </td>
              <td className="px-4 py-3 text-xs text-[var(--muted-foreground)]">
                {getSettlementBlockReason(r, hasStripe)}
              </td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">
                {new Date(r.created_at).toLocaleString()}
              </td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">
                {r.stripe_transfer_id ? (
                  <span title={r.stripe_transfer_id}>
                    {r.stripe_transfer_id.slice(0, 10)}…
                  </span>
                ) : (
                  "—"
                )}
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function StatusPill({
  status,
  availableAt,
  hasStripe,
}: {
  status: string;
  availableAt?: string | null;
  hasStripe?: boolean;
}) {
  let label = status;
  let className: string;

  if (status === "pending") {
    if (!hasStripe) {
      label = "awaiting stripe";
    }
    if (availableAt) {
      const now = new Date();
      const available = new Date(availableAt);
      if (available > now) {
        label = hasStripe ? "scheduled" : "awaiting stripe";
      }
    }
    className = "bg-yellow-500/10 text-yellow-300";
  } else if (status === "cancelled") {
    label = "cancelled";
    className = "bg-slate-500/10 text-slate-300";
  } else if (isSettledStatus(status)) {
    label = "completed";
    className = "bg-emerald-500/10 text-emerald-300";
  } else {
    className = "bg-rose-500/10 text-rose-300";
  }

  return (
    <span className={`rounded-full px-2 py-1 text-xs capitalize ${className}`}>
      {label}
    </span>
  );
}
