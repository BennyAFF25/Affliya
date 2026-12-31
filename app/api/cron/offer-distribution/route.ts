import db from "../../../../utils/supabase/server-client";
import { publicOffer } from "../../../../lib/distribution/offer";
import { deliver, invitation } from "../../../../lib/distribution/core";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== "Bearer "+secret) return new Response(null,{status:401});
  if (process.env.OFFER_POSTING !== "1" || process.env.NEXT_PUBLIC_OFFER_DISTRIBUTION !== "1")
    return Response.json({disabled:true});
  const targets = {discord:process.env.NETTMARK_DISCORD_WEBHOOK, telegram:process.env.NETTMARK_TELEGRAM_CHAT};
  let sent = 0, failed = 0;
  for (const [channel,target] of Object.entries(targets)) {
    if (!target) continue;
    const {data:job,error} = await db.from("offer_deliveries").select("id,offer_id")
      .eq("state","queued").eq("channel",channel).order("created_at").limit(1).maybeSingle();
    if (error) return new Response(null,{status:503});
    if (!job) continue;
    const {data:claimed,error:claimError} = await db.from("offer_deliveries").update({state:"sending"})
      .eq("id",job.id).eq("state","queued").select("id").maybeSingle();
    if (claimError) return new Response(null,{status:503});
    if (!claimed) continue;
    try {
      const offer = await publicOffer(job.offer_id);
      if (!offer) throw new Error("Unavailable");
      const message_id = await deliver(channel,target,invitation(offer,job.id));
      const result = await db.from("offer_deliveries").update({state:"sent",message_id}).eq("id",job.id);
      if (result.error) return new Response(null,{status:503});
      sent++;
    } catch {
      // A timeout can follow a successful post. Reconcile before requeueing.
      await db.from("offer_deliveries").update({state:"failed"}).eq("id",job.id).eq("state","sending");
      failed++;
    }
  }
  return Response.json({sent,failed},{status:failed?502:200});
}
