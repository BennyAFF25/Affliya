import { NextResponse } from "next/server";
import db from "../../../../utils/supabase/server-client";
import { UUID } from "../../../../utils/affiliate/onboarding";
import { publicOffer } from "../../../../lib/distribution/offer";

export async function GET(req: Request, {params}: {params: Promise<{delivery:string}>}) {
  const {delivery} = await params;
  if (!UUID.test(delivery)) return new Response(null,{status:404});
  const {data} = await db.from("offer_deliveries").select("offer_id").eq("id",delivery).eq("state","sent").maybeSingle();
  if (!data || !await publicOffer(data.offer_id)) return new Response(null,{status:404});
  const res = NextResponse.redirect(new URL("/offers/"+data.offer_id,req.url));
  res.headers.set("Cache-Control","private, no-store");
  const {data: visit} = await db.from("offer_referrals").insert({delivery_id:delivery}).select("id").single();
  if (visit) res.cookies.set("nm_offer_ref",data.offer_id+"."+visit.id,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:604800});
  return res;
}
