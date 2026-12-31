import { notFound } from "next/navigation";
import { publicOffer } from "../../../lib/distribution/offer";
import { affiliateOnboardingPath } from "../../../utils/affiliate/onboarding";

export const dynamic = "force-dynamic";

export default async function OfferPage({params}: {params: Promise<{offerId:string}>}) {
  const offer = await publicOffer((await params).offerId);
  if (!offer) notFound();
  const methods = [{mode:"organic", name:"Organic promotion",
    detail:"Use approved brand content or submit a post for review. Share your link when the campaign is live."}];
  if (offer.meta_page_id && offer.meta_ad_account_id) methods.push({mode:"ad", name:"Paid advertising",
    detail:"Fund a campaign through the brand’s ad account. The brand reviews your proposal before launch."});
  return <main className="min-h-screen bg-[#071416] px-6 py-12 text-white">
    <div className="mx-auto max-w-3xl">
      <a href="/" className="text-xl font-bold">Nettmark<span className="text-[#00c2cb]">.</span></a>
      <h1 className="mt-16 break-words text-4xl font-semibold">{offer.title}</h1>
      <p className="mt-4 text-2xl text-[#48e0df]">{offer.commission}% commission on eligible sales</p>
      <p className="mt-6 whitespace-pre-wrap break-words leading-7 text-white/75">{offer.description}</p>
      <h2 className="mt-12 text-xl font-semibold">How would you like to promote?</h2>
      {offer.participation_mode === "approval_required" && <p className="mt-2">The brand reviews applications before you can participate.</p>}
      <div className="mt-5 grid gap-4 sm:grid-cols-2">{methods.map(({mode,name,detail}) =>
        <section key={mode} className="flex flex-col rounded-2xl border border-white/15 bg-white/5 p-6">
          <h3 className="font-semibold">{name}</h3>
          <p className="mb-6 mt-2 flex-1 leading-6 text-white/70">{detail}</p>
          <a className="rounded-xl bg-[#00c2cb] p-3 text-center font-semibold text-black"
            href={"/create-account?role=affiliate&offerId="+offer.id+"&mode="+mode}>Create affiliate account</a>
          <a className="mt-4 text-center underline" href={"/login/affiliate?next="+encodeURIComponent(affiliateOnboardingPath(offer.id,mode))}>Sign in to continue</a>
        </section>)}</div>
    </div>
  </main>;
}
