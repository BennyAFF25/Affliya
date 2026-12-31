import db from "../../utils/supabase/server-client";
import { eligible, type Offer } from "./core";
import { UUID } from "../../utils/affiliate/onboarding";

export async function publicOffer(id: string) {
  if (!UUID.test(id) || process.env.NEXT_PUBLIC_OFFER_DISTRIBUTION !== "1") return null;
  const {data, error} = await db.from("offers")
    .select("id,title,description,commission,participation_mode,archived_at,distribute_publicly,meta_page_id,meta_ad_account_id")
    .eq("id",id).eq("distribute_publicly",true).is("archived_at",null).maybeSingle();
  if (error) throw new Error("Cannot verify public offer");
  const row = data as Offer | null;
  return row && eligible(row) ? row : null;
}
