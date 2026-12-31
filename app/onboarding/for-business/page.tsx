"use client";

import { safeBusinessReturnTo, businessContinuationDestination } from "../../../utils/safeBusinessReturnTo";
import { onboardingSuccessStep, wizardResumeDecision, hasBusinessPlan } from "../../../utils/onboardingSuccessStep";
import { getBusinessEntitlement } from "utils/businessEntitlements";
import { OFFER_CURRENCIES, OFFER_CURRENCY_MESSAGE, isOfferCurrency, isOfferCurrencyCheckViolation } from "utils/currency/offerCurrencies";

import React, { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { normalizeOfferDestination } from "../../../utils/offers/presentation";
import { useRouter } from "next/navigation";
import { useSessionContext } from "@supabase/auth-helpers-react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ImagePlus,
  Package2,
  Percent,
  Rocket,
  Store,
} from "lucide-react";
import { supabase } from "utils/supabase/pages-client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { safeStorageFileName } from "../../../utils/storageFileName";
import { logProductEvent } from "../../../utils/productEvents";

import { OFFER_ONBOARDING_BASELINE, differsFromOfferOnboardingBaseline, offerOnboardingDraftKey, readOfferOnboardingDraft } from "../../../utils/offerOnboardingDraft";
import { businessOfferOnboardingSessionKey } from "../../../utils/businessOfferOnboardingNudge";

export default function BusinessOnboardingPage() {
  const router = useRouter();
  const { session, isLoading } = useSessionContext();

  const [step, setStep] = useState(1);
  const [returnTo, setReturnTo] = useState<string | null>(null);
  useEffect(() => { setReturnTo(safeBusinessReturnTo(new URLSearchParams(window.location.search).get("next"))); }, []);
  const planPath = returnTo ? `/business/choose-plan?next=${encodeURIComponent(returnTo)}` : "/business/choose-plan";
  const [hasPlan, setHasPlan] = useState(false);
  const savedOfferId = useRef<string | null>(null);
  const candidateOfferId = useRef<string | null>(null);
  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    if (isLoading || !session?.user?.id) return;
    if (openedFor.current !== session.user.id) {
      void logProductEvent({ eventType: "offer_create_viewed", actorRole: "business", meta: { source: "business_onboarding" } })
        .then(ok => { if (ok) openedFor.current = session.user.id; });
    }
    void logProductEvent({ eventType: "offer_create_step", actorRole: "business", meta: { source: "business_onboarding", step } });
  }, [isLoading, session?.user?.id, step]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [offerName, setOfferName] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [productPrice, setProductPrice] = useState("");
  const [commissionPercent, setCommissionPercent] = useState("");
  const [description, setDescription] = useState("");
  const [currency, setCurrency] = useState("AUD");
  const newBusinessPlanFirst = session?.user?.user_metadata?.business_plan_first_v2 === true;
  const [planChecked, setPlanChecked] = useState(false);
  // Until we know whether this brand already published an offer, don't paint the wizard intro or a
  // "Draft restored" note: after publishing, a reload/remount briefly showed both before "Your offer is live".
  const [resumeChecked, setResumeChecked] = useState(false);
  const [participationMode, setParticipationMode] = useState<
    "open" | "approval_required" | "private"
  >("open");
  const [offerType, setOfferType] = useState<"one-time" | "recurring">(
    "one-time",
  );
  const [conversionScope, setConversionScope] = useState<
    "store_wide" | "specific_products"
  >("store_wide");
  const [eligibleProductIdsText, setEligibleProductIdsText] = useState("");
  const [eligibleVariantIdsText, setEligibleVariantIdsText] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState("");
  const [productImageFiles, setProductImageFiles] = useState<File[]>([]);
  const [productImagePreviews, setProductImagePreviews] = useState<string[]>([]);

  const draftKey = session?.user?.id ? offerOnboardingDraftKey(session.user.id) : null;
  const [draftReady, setDraftReady] = useState<string | null>(null);
  const draftCleared = useRef(false);
  const [draftNote, setDraftNote] = useState<string | null>(null);
  const draftFields = useMemo(() => ({ offerName, websiteUrl, productPrice, commissionPercent, description,
    currency, participationMode, offerType, conversionScope, eligibleProductIdsText, eligibleVariantIdsText }),
    [offerName, websiteUrl, productPrice, commissionPercent, description, currency, participationMode,
      offerType, conversionScope, eligibleProductIdsText, eligibleVariantIdsText]);

  useEffect(() => {
    if (!draftKey) return;
    draftCleared.current = false;
    let fields = { ...OFFER_ONBOARDING_BASELINE };
    try {
      const restored = readOfferOnboardingDraft(localStorage.getItem(draftKey));
      if (restored) { fields = restored; setDraftNote("Draft restored. Re-select any images before publishing."); }
      else { localStorage.removeItem(draftKey); setDraftNote(null); }
    } catch { setDraftNote("Draft storage is unavailable on this device."); }
    setOfferName(fields.offerName); setWebsiteUrl(fields.websiteUrl); setProductPrice(fields.productPrice);
    setCommissionPercent(fields.commissionPercent); setDescription(fields.description); setCurrency(fields.currency);
    setParticipationMode(fields.participationMode as typeof participationMode);
    setOfferType(fields.offerType as typeof offerType); setConversionScope(fields.conversionScope as typeof conversionScope);
    setEligibleProductIdsText(fields.eligibleProductIdsText); setEligibleVariantIdsText(fields.eligibleVariantIdsText);
    setDraftReady(draftKey);
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey || draftReady !== draftKey || draftCleared.current) return;
    try {
      if (differsFromOfferOnboardingBaseline(draftFields)) localStorage.setItem(draftKey, JSON.stringify(draftFields));
      else localStorage.removeItem(draftKey);
    } catch { setDraftNote("Draft could not be saved on this device. Keep this page open to retain your work."); }
  }, [draftKey, draftReady, draftFields]);

  // Reload/return after a successful publish: show the success step, never the wizard intro or a stale draft.
  useEffect(() => {
    const email = session?.user?.email;
    if (!email || !draftKey || !planChecked) return;
    let active = true;
    void (async () => {
      try {
        const { count, error: countError } = await supabase.from("offers").select("id", { count: "exact", head: true }).eq("business_email", email);
        if (!active || countError || wizardResumeDecision(count) !== "published") return;
        draftCleared.current = true;
        try { localStorage.removeItem(draftKey); } catch { /* Storage may be unavailable. */ }
        setDraftNote(null);
        const entitlement = await getBusinessEntitlement({ businessEmail: email, supabase }).catch(() => null);
        if (!active) return;
        setHasPlan(hasBusinessPlan(entitlement));
        setStep(5);
      } catch { /* Fail open to the wizard. */ }
      finally { if (active) setResumeChecked(true); }
    })();
    return () => { active = false; };
  }, [session?.user?.email, draftKey, planChecked]);
  // Signed out or no draft key: nothing to resume.
  useEffect(() => { if (!isLoading && !session?.user?.id) setResumeChecked(true); }, [isLoading, session?.user?.id]);

  const dismissOnboarding = () => {
    try { if (session?.user?.id) sessionStorage.setItem(businessOfferOnboardingSessionKey(session.user.id), "1"); } catch { /* Navigation remains available without storage. */ }
    router.push(returnTo || "/business/dashboard");
  };

  const progressItems = ["Product", "Commission", "Publish"];
  const progressPercent =
    step === 1 ? 8 : step === 2 ? 34 : step === 3 ? 67 : step === 4 ? 88 : 100;

  if (!isLoading && !session?.user) {
    router.replace("/login?role=business&next=/onboarding/for-business");
  }

  useEffect(() => {
    if (isLoading || !session?.user?.email) return;
    if (!newBusinessPlanFirst) { setPlanChecked(true); return; }
    let active = true;
    void fetch("/api/business-subscription/plan-step-status", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not verify your Growth plan choice.");
        const data = await response.json();
        if (!active) return;
        if (data.required) router.replace(planPath);
        else setPlanChecked(true);
      })
      .catch(() => { if (active) router.replace(planPath); });
    return () => { active = false; };
  }, [isLoading, session?.user?.email, newBusinessPlanFirst, router, planPath]);

  const parseIdList = (value: string) =>
    value
      .split(/[\n,]/)
      .map((entry) => entry.trim())
      .filter(Boolean);

  const productStepComplete = Boolean(
    offerName.trim() && websiteUrl.trim() && description.trim(),
  );

  const commissionStepComplete = Boolean(
    productPrice.trim() &&
      commissionPercent.trim() &&
      (conversionScope === "store_wide" ||
        parseIdList(eligibleProductIdsText).length > 0 ||
        parseIdList(eligibleVariantIdsText).length > 0),
  );

  const previewCurrency = currency === "AUD" ? "A$" : currency === "USD" ? "US$" : currency === "CAD" ? "CA$" : currency === "GBP" ? "£" : currency + " ";

  const commissionPreviewAmount = useMemo(() => {
    const priceValue = Number(productPrice || 0);
    const commissionValue = Number(commissionPercent || 0);
    if (!Number.isFinite(priceValue) || !Number.isFinite(commissionValue)) {
      return 0;
    }
    return (priceValue * commissionValue) / 100;
  }, [productPrice, commissionPercent]);

  const onLogoChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) {
      setLogoFile(null);
      setLogoPreview("");
      return;
    }
    if (!file.type.startsWith("image/")) {
      setError("Logo must be an image file.");
      return;
    }

    setError(null);
    setLogoFile(file);
    setLogoPreview(URL.createObjectURL(file));
  };

  const onProductImagesChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);

    if (!files.length) {
      setProductImageFiles([]);
      setProductImagePreviews([]);
      return;
    }

    const invalid = files.find((file) => !file.type.startsWith("image/"));
    if (invalid) {
      setError("Product images must be image files.");
      return;
    }

    setError(null);
    setProductImageFiles(files);
    setProductImagePreviews(files.map((file) => URL.createObjectURL(file)));
  };

  const handlePublish = async () => {
    if (!session?.user?.email || !session.user.id) return;
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    const complete = async (offerId: string) => {
      const response = await fetch("/api/profile/onboarding-complete", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ offerId }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error?.startsWith("Your offer is saved") ? result.error : `Your offer is saved. ${result?.error || "Please retry to finish setup."}`);
      if (!newBusinessPlanFirst && result?.treatment) router.replace(planPath);
      else { setHasPlan(result?.hasPlan === true); setStep(5); }
    };
    void logProductEvent({ eventType: "offer_publish_clicked", actorRole: "business", meta: { source: "business_onboarding", retry_completion: Boolean(savedOfferId.current) } });

    try {
      if (savedOfferId.current) { await complete(savedOfferId.current); return; }
      if (!isOfferCurrency(currency)) throw new Error(OFFER_CURRENCY_MESSAGE);
      const destination = normalizeOfferDestination(websiteUrl);
      if (!destination) throw new Error("Enter a complete website or product URL.");
      let uploadedLogoUrl: string | null = null;
      if (logoFile) {
        const logoPath = `${session.user.id}/logos/${Date.now()}_${safeStorageFileName(logoFile.name)}`;
        const { error: logoError } = await supabase.storage
          .from("offer-logos")
          .upload(logoPath, logoFile, {
            cacheControl: "3600",
            upsert: false,
            contentType: logoFile.type,
          });

        if (logoError) {
          throw new Error(
            `Logo upload failed for "${logoFile.name}": ${logoError.message || "please try again or continue without a logo."}`,
          );
        }

        const { data: logoData } = supabase.storage
          .from("offer-logos")
          .getPublicUrl(logoPath);
        uploadedLogoUrl = logoData?.publicUrl || null;
      }

      let uploadedHeroUrl: string | null = null;
      const uploadedImageUrls: string[] = [];

      for (const file of productImageFiles) {
        const imagePath = `${session.user.id}/products/${Date.now()}_${safeStorageFileName(file.name)}`;
        const { error: imageError } = await supabase.storage
          .from("profile-images")
          .upload(imagePath, file, {
            cacheControl: "3600",
            upsert: false,
            contentType: file.type,
          });

        if (imageError) {
          throw new Error(
            `Product image upload failed for "${file.name}": ${imageError.message || "please try again or continue without an image."}`,
          );
        }

        const { data: imageData } = supabase.storage
          .from("profile-images")
          .getPublicUrl(imagePath);

        const publicUrl = imageData?.publicUrl || null;
        if (publicUrl) {
          uploadedImageUrls.push(publicUrl);
          if (!uploadedHeroUrl) uploadedHeroUrl = publicUrl;
        }
      }

      const priceValue = Number(productPrice || 0);
      const commissionValue = Number(commissionPercent || 0);
      const eligibleProductIds = parseIdList(eligibleProductIdsText);
      const eligibleVariantIds = parseIdList(eligibleVariantIdsText);

      if (
        conversionScope === "specific_products" &&
        eligibleProductIds.length === 0 &&
        eligibleVariantIds.length === 0
      ) {
        throw new Error(
          "Add at least one eligible product ID, variant ID, or SKU.",
        );
      }

      if (!candidateOfferId.current) candidateOfferId.current = crypto.randomUUID();
      const payload: Record<string, unknown> = {
        id: candidateOfferId.current,
        title: offerName.trim(),
        description: description.trim(),
        business_email: session.user.email,
        website: destination,
        commission: commissionValue,
        price: priceValue,
        currency,
        participation_mode: participationMode,
        commission_value:
          Math.round((((priceValue * commissionValue) / 100) + Number.EPSILON) * 100) / 100,
        type: offerType,
        conversion_scope: conversionScope,
        eligible_product_ids:
          conversionScope === "specific_products" ? eligibleProductIds : null,
        eligible_variant_ids:
          conversionScope === "specific_products" ? eligibleVariantIds : null,
        created_at: new Date().toISOString(),
        logo_url: uploadedLogoUrl,
        hero_image_url: uploadedHeroUrl,
        image_urls: uploadedImageUrls.length ? uploadedImageUrls : null,
      };

      const { error: insertError } = await (
        supabase as unknown as {
          from: (table: string) => {
            insert: (
              values: Record<string, unknown>[],
            ) => Promise<{ error: { message?: string } | null }>;
          };
        }
      )
        .from("offers")
        .insert([payload]);

      if (insertError) {
        if (isOfferCurrencyCheckViolation(insertError)) throw new Error(OFFER_CURRENCY_MESSAGE);
        // A lost response may hide a successful insert; never create another offer.
        const { data: persisted } = await (supabase as unknown as SupabaseClient).from("offers").select("id")
          .eq("id", candidateOfferId.current).eq("business_email", session.user.email).maybeSingle();
        if (!persisted) throw new Error(insertError.message || "Could not publish offer.");
      }
      draftCleared.current = true;
      try { if (draftKey) localStorage.removeItem(draftKey); } catch { /* The offer is already saved. */ }
      setDraftNote(null);
      savedOfferId.current = candidateOfferId.current;
      await complete(candidateOfferId.current);
    } catch (err: unknown) {
      void logProductEvent({ eventType: "offer_publish_failed", actorRole: "business", offerId: savedOfferId.current,
        meta: { source: "business_onboarding", stage: savedOfferId.current ? "completion" : "save" } });
      setError(err instanceof Error ? err.message : "Could not publish offer.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!resumeChecked && step < 5) return <main className="min-h-screen bg-[#0f0f0f] p-8 text-slate-300" role="status">Loading your offer setup… <a href="/logout" className="ml-4 underline">Sign out</a></main>;
  if (newBusinessPlanFirst && !planChecked) return <main className="min-h-screen bg-[#0f0f0f] p-8 text-slate-300" role="status">Checking your plan choice… <a href="/logout" className="ml-4 underline">Sign out</a></main>;

  const inputClass =
    "mt-1.5 w-full rounded-2xl border border-white/10 bg-[#0b1011] px-4 py-3.5 text-sm text-white outline-none transition placeholder:text-white/26 focus:border-[#00C2CB]/70 focus:ring-2 focus:ring-[#00C2CB]/15";

  return (
    <main className="min-h-screen bg-[#05080b] px-3 py-4 text-white sm:px-6 lg:py-10">
      <div className="mx-auto w-full max-w-3xl">
        <div className="mb-4 flex items-center justify-between text-sm"><span>Step 3 of 3 · Set up your offer</span><a href="/logout" className="inline-flex min-h-11 items-center underline">Sign out</a></div>
        {step < 5 && <div className="mb-4 flex items-center justify-between gap-3 text-sm text-slate-300">
          <p role="status">{draftNote}</p>
          <button type="button" onClick={dismissOnboarding} disabled={submitting} className="min-h-11 shrink-0 text-[#63e8ee] underline">Finish later</button>
        </div>}
        <div className="rounded-[30px] border border-white/10 bg-[#101516]/95 p-4 shadow-[0_24px_80px_rgba(0,0,0,0.42)] sm:p-6 lg:p-8">
          {step < 5 && (
            <div className="mb-7 rounded-2xl border border-white/10 bg-white/[0.025] px-4 py-4 sm:px-5">
              <div className="flex items-center justify-between gap-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-white/38">
                {progressItems.map((item, index) => {
                  const activeIndex = step <= 2 ? 0 : step === 3 ? 1 : 2;
                  const isActive = index === activeIndex;
                  const isComplete = index < activeIndex;

                  return (
                    <span
                      key={item}
                      className={
                        isActive || isComplete ? "text-[#7ff5fb]" : "text-white/36"
                      }
                    >
                      {item}
                    </span>
                  );
                })}
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-[#00C2CB] transition-all duration-300"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          )}

          {step === 1 && (
            <section className="mx-auto max-w-xl py-9 text-center sm:py-12">
              <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#00C2CB]/25 bg-[#00C2CB]/10">
                <Store className="h-6 w-6 text-[#7ff5fb]" />
              </div>
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#7ff5fb]">
                Get your business live
              </p>
              <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
                Put your first product in front of affiliates
              </h1>
              <p className="mx-auto mt-3 max-w-lg text-sm leading-6 text-white/64 sm:text-base">
                Show affiliates what to promote, choose what they earn, then publish your offer.
              </p>
              <button
                onClick={() => setStep(2)}
                className="mt-7 inline-flex w-full max-w-xs items-center justify-center gap-2 rounded-2xl bg-[#00C2CB] px-5 py-3.5 text-sm font-semibold text-black transition hover:bg-[#28d3da]"
              >
                Get started <ChevronRight className="h-4 w-4" />
              </button>
              <p className="mt-3 text-xs text-white/38">About 2 minutes.</p>
            </section>
          )}

          {step === 2 && (
            <section>
              <div className="mb-6">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#00C2CB]/10 text-[#7ff5fb]">
                  <Package2 className="h-5 w-5" />
                </div>
                <p className="mt-4 text-xs font-semibold uppercase tracking-[0.22em] text-[#7ff5fb]">
                  Product
                </p>
                <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
                  What should affiliates promote?
                </h2>
                <p className="mt-2 text-sm leading-6 text-white/58">
                  Add the essentials. Images are optional and can be added later.
                </p>
              </div>

              <div className="space-y-5">
                <label className="block text-sm font-medium text-white/82">
                  Product or offer name
                  <input
                    value={offerName}
                    onChange={(e) => setOfferName(e.target.value)}
                    placeholder="Example: Summer skincare bundle"
                    className={inputClass}
                  />
                </label>

                <label className="block text-sm font-medium text-white/82">
                  Where can customers buy it?
                  <input
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                    placeholder="https://yourstore.com/product"
                    className={inputClass}
                  />
                </label>

                <label className="block text-sm font-medium text-white/82">
                  Short description
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={3}
                    placeholder="A quick description of what affiliates will promote."
                    className={inputClass}
                  />
                </label>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-white/10 bg-white/[0.025] p-4">
                    <div className="flex items-center gap-2">
                      <ImagePlus className="h-4 w-4 text-[#7ff5fb]" />
                      <p className="text-sm font-medium text-white/82">
                        Business logo <span className="text-white/38">(optional)</span>
                      </p>
                    </div>
                    <label
                      htmlFor="business-logo-upload"
                      className="mt-3 flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-[#0b1011] px-3.5 py-3 text-xs text-white/58 transition hover:border-[#00C2CB]/45"
                    >
                      <span className="truncate">
                        {logoFile?.name || "Choose logo"}
                      </span>
                      <span className="font-semibold text-[#7ff5fb]">Upload</span>
                    </label>
                    <input
                      id="business-logo-upload"
                      type="file"
                      accept="image/*"
                      onChange={onLogoChange}
                      className="sr-only"
                    />
                    {logoPreview && (
                      <img
                        src={logoPreview}
                        alt="Logo preview"
                        className="mt-3 h-14 w-14 rounded-xl border border-white/10 object-cover"
                      />
                    )}
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-white/[0.025] p-4">
                    <div className="flex items-center gap-2">
                      <ImagePlus className="h-4 w-4 text-[#7ff5fb]" />
                      <p className="text-sm font-medium text-white/82">
                        Product image <span className="text-white/38">(optional)</span>
                      </p>
                    </div>
                    <label
                      htmlFor="product-images-upload"
                      className="mt-3 flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-[#0b1011] px-3.5 py-3 text-xs text-white/58 transition hover:border-[#00C2CB]/45"
                    >
                      <span>
                        {productImageFiles.length
                          ? `${productImageFiles.length} added`
                          : "Choose image"}
                      </span>
                      <span className="font-semibold text-[#7ff5fb]">Upload</span>
                    </label>
                    <input
                      id="product-images-upload"
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={onProductImagesChange}
                      className="sr-only"
                    />
                    {productImagePreviews.length > 0 && (
                      <div className="mt-3 flex gap-2 overflow-hidden">
                        {productImagePreviews.slice(0, 3).map((src, i) => (
                          <img
                            key={`${src}-${i}`}
                            src={src}
                            alt={`Product preview ${i + 1}`}
                            className="h-14 w-14 rounded-xl border border-white/10 object-cover"
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {error && <p className="mt-5 text-sm text-red-400">{error}</p>}

              <button
                onClick={() => {
                  setError(null);
                  setStep(3);
                }}
                disabled={!productStepComplete}
                className="mt-7 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#00C2CB] px-5 py-3.5 text-sm font-semibold text-black transition hover:bg-[#28d3da] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Continue <ChevronRight className="h-4 w-4" />
              </button>
            </section>
          )}

          {step === 3 && (
            <section>
              <div className="mb-6">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#00C2CB]/10 text-[#7ff5fb]">
                  <Percent className="h-5 w-5" />
                </div>
                <p className="mt-4 text-xs font-semibold uppercase tracking-[0.22em] text-[#7ff5fb]">
                  Commission
                </p>
                <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
                  What should someone earn for bringing you a customer?
                </h2>
                <p className="mt-2 text-sm leading-6 text-white/58">
                  You only pay this commission when an eligible tracked sale is made.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium text-white/82">
                  Product price
                  <input
                    value={productPrice}
                    onChange={(e) => setProductPrice(e.target.value)}
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="100.00"
                    className={inputClass}
                  />
                </label>

                <label className="block text-sm font-medium text-white/82">
                  Affiliate commission
                  <div className="relative">
                    <input
                      value={commissionPercent}
                      onChange={(e) => setCommissionPercent(e.target.value)}
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      placeholder="20"
                      className={`${inputClass} pr-10`}
                    />
                    <span className="pointer-events-none absolute right-4 top-[18px] text-sm text-white/42">
                      %
                    </span>
                  </div>
                </label>
              </div>

              <div className="mt-4 rounded-2xl border border-[#00C2CB]/25 bg-[#00C2CB]/10 p-4">
                <p className="text-xs uppercase tracking-[0.16em] text-[#7ff5fb]">
                  Affiliate earns
                </p>
                <p className="mt-1 text-2xl font-bold tracking-tight text-white">
                  {previewCurrency}{commissionPreviewAmount.toFixed(2)}
                  <span className="ml-2 text-sm font-normal text-white/50">per sale</span>
                </p>
                <p className="mt-2 text-xs leading-5 text-white/48">
                  You keep the customer and fulfil the order as normal.
                </p>
              </div>

              <div className="mt-5 rounded-2xl border border-white/10 bg-white/[0.02]">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((value) => !value)}
                  className="flex w-full items-center justify-between px-4 py-4 text-left"
                >
                  <div>
                    <p className="text-sm font-semibold text-white/82">Advanced settings</p>
                    <p className="mt-0.5 text-xs text-white/40">
                      Defaults are already set for most businesses.
                    </p>
                  </div>
                  <ChevronDown
                    className={`h-4 w-4 text-white/40 transition ${
                      advancedOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {advancedOpen && (
                  <div className="space-y-4 border-t border-white/8 px-4 pb-4 pt-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="block text-sm font-medium text-white/72">
                        Currency
                        <select
                          value={currency}
                          onChange={(e) => { setCurrency(e.target.value); }}
                          className={inputClass}
                        >
                          {OFFER_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
                        </select>
                      </label>

                      <label className="block text-sm font-medium text-white/72">
                        Offer type
                        <select
                          value={offerType}
                          onChange={(e) =>
                            setOfferType(e.target.value as "one-time" | "recurring")
                          }
                          className={inputClass}
                        >
                          <option value="one-time">One-time</option>
                          <option value="recurring">Recurring</option>
                        </select>
                      </label>
                    </div>

                    <label className="block text-sm font-medium text-white/72">
                      Participation
                      <select
                        value={participationMode}
                        onChange={(e) =>
                          setParticipationMode(
                            e.target.value as
                              | "open"
                              | "approval_required"
                              | "private",
                          )
                        }
                        className={inputClass}
                      >
                        <option value="open">Open — affiliates can start immediately</option>
                        <option value="approval_required">
                          Approval required — review each affiliate first
                        </option>
                        <option value="private">Private — keep this offer restricted</option>
                      </select>
                    </label>

                    <label className="block text-sm font-medium text-white/72">
                      Commission applies to
                      <select
                        value={conversionScope}
                        onChange={(e) =>
                          setConversionScope(
                            e.target.value as "store_wide" | "specific_products",
                          )
                        }
                        className={inputClass}
                      >
                        <option value="store_wide">Whole store</option>
                        <option value="specific_products">Specific product or SKU</option>
                      </select>
                    </label>

                    {conversionScope === "specific_products" && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="block text-sm font-medium text-white/72">
                          Product IDs
                          <textarea
                            value={eligibleProductIdsText}
                            onChange={(e) => setEligibleProductIdsText(e.target.value)}
                            rows={3}
                            placeholder="One per line or comma-separated"
                            className={inputClass}
                          />
                        </label>
                        <label className="block text-sm font-medium text-white/72">
                          Variant IDs or SKUs
                          <textarea
                            value={eligibleVariantIdsText}
                            onChange={(e) => setEligibleVariantIdsText(e.target.value)}
                            rows={3}
                            placeholder="Example: SKU-RED-L"
                            className={inputClass}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {error && <p className="mt-5 text-sm text-red-400">{error}</p>}

              <div className="mt-7 grid grid-cols-[auto_1fr] gap-3">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="rounded-2xl border border-white/10 px-4 py-3.5 text-sm font-semibold text-white/70 transition hover:bg-white/[0.03]"
                >
                  Back
                </button>
                <button
                  onClick={() => {
                    setError(null);
                    setStep(4);
                  }}
                  disabled={!commissionStepComplete}
                  className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#00C2CB] px-5 py-3.5 text-sm font-semibold text-black transition hover:bg-[#28d3da] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  See my offer <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </section>
          )}

          {step === 4 && (
            <section>
              <div className="mb-6">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#00C2CB]/10 text-[#7ff5fb]">
                  <Rocket className="h-5 w-5" />
                </div>
                <p className="mt-4 text-xs font-semibold uppercase tracking-[0.22em] text-[#7ff5fb]">
                  Publish
                </p>
                <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
                  Here&apos;s what affiliates will see
                </h2>
                <p className="mt-2 text-sm leading-6 text-white/58">
                  One final look, then publish your offer and choose how to activate it on Nettmark.
                </p>
              </div>

              <div className="overflow-hidden rounded-[24px] border border-white/10 bg-[#0b1011]">
                {productImagePreviews[0] && (
                  <img
                    src={productImagePreviews[0]}
                    alt="Offer preview"
                    className="h-44 w-full object-cover sm:h-56"
                  />
                )}

                <div className="p-5">
                  <div className="flex items-start gap-3">
                    {logoPreview && (
                      <img
                        src={logoPreview}
                        alt="Business logo"
                        className="h-11 w-11 rounded-xl border border-white/10 object-cover"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-xl font-bold tracking-tight text-white">
                        {offerName}
                      </h3>
                      <p className="mt-1 line-clamp-2 text-sm leading-5 text-white/52">
                        {description}
                      </p>
                    </div>
                  </div>

                  <div className="mt-5 grid grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-white/8 bg-white/[0.025] p-3.5">
                      <p className="text-[10px] uppercase tracking-[0.16em] text-white/35">
                        Product price
                      </p>
                      <p className="mt-1 text-base font-semibold text-white">
                        {previewCurrency}{productPrice}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-[#00C2CB]/20 bg-[#00C2CB]/8 p-3.5">
                      <p className="text-[10px] uppercase tracking-[0.16em] text-[#7ff5fb]/70">
                        Affiliate earns
                      </p>
                      <p className="mt-1 text-base font-semibold text-[#7ff5fb]">
                        {currency} ${commissionPreviewAmount.toFixed(2)}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2 text-xs text-white/48">
                    <span className="rounded-full border border-white/8 bg-white/[0.025] px-3 py-1.5">
                      {commissionPercent}% commission
                    </span>
                    <span className="rounded-full border border-white/8 bg-white/[0.025] px-3 py-1.5">
                      {participationMode === "open"
                        ? "Open to affiliates"
                        : participationMode === "approval_required"
                          ? "Approval required"
                          : "Private"}
                    </span>
                  </div>

                  <div className="mt-5 rounded-2xl border border-white/8 bg-white/[0.025] p-4">
                    <p className="text-sm font-medium text-white/82">
                      Affiliates can now discover this offer and start distributing it.
                    </p>
                    <p className="mt-1 text-xs leading-5 text-white/42">
                      They can promote organically or use their own ad budget where your offer allows it.
                    </p>
                  </div>
                </div>
              </div>

              {error && <p className="mt-5 text-sm text-red-400">{error}</p>}

              <div className="mt-7 grid grid-cols-[auto_1fr] gap-3">
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  disabled={submitting || Boolean(savedOfferId.current)}
                  className="rounded-2xl border border-white/10 px-4 py-3.5 text-sm font-semibold text-white/70 transition hover:bg-white/[0.03]"
                >
                  Edit
                </button>
                <button
                  onClick={handlePublish}
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#00C2CB] px-5 py-3.5 text-sm font-semibold text-black transition hover:bg-[#28d3da] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting ? "Saving…" : savedOfferId.current ? "Finish setup" : "Publish offer"}
                </button>
              </div>
            </section>
          )}

          {step === 5 && (
            <section className="mx-auto max-w-xl py-9 text-center sm:py-12">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-[#00C2CB]/40 bg-[#00C2CB]/10">
                <CheckCircle2 className="h-7 w-7 text-[#7ff5fb]" />
              </div>
              <h2 className="mt-4 text-3xl font-bold tracking-tight">
                Your offer is live
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-white/64">
                {onboardingSuccessStep(hasPlan).message}
              </p>
              <button
                onClick={() => router.replace(businessContinuationDestination(onboardingSuccessStep(hasPlan).href, returnTo))}
                className="mt-6 w-full max-w-xs rounded-2xl bg-[#00C2CB] px-5 py-3.5 text-sm font-semibold text-black transition hover:bg-[#28d3da]"
              >
                {onboardingSuccessStep(hasPlan).buttonLabel}
              </button>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
