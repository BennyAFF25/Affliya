export type Offer = {
  id: string; title: string; description: string | null; commission: number;
  participation_mode: string; archived_at: string | null; distribute_publicly: boolean;
  meta_page_id: string | null; meta_ad_account_id: string | null;
};

export function eligible(o: Offer) {
  return o.distribute_publicly === true && o.archived_at === null &&
    ["open", "approval_required"].includes(o.participation_mode) &&
    Boolean(o.title?.trim()) && Number(o.commission) > 0 && Number(o.commission) <= 100;
}

export function invitation(o: Offer, delivery: string) {
  if (!eligible(o)) throw new Error("Unavailable offer");
  const title = o.title.replace(/[^\p{L}\p{N} &'-]/gu, " ").slice(0, 90);
  return [title + " · " + o.commission + "% commission on eligible sales",
    o.meta_page_id && o.meta_ad_account_id ? "Organic or paid promotion" : "Organic promotion",
    o.participation_mode === "open" ? "Open to affiliates" : "Brand approval required",
    "https://nettmark.com/go/offer/" + delivery].join("\n");
}

export async function deliver(channel: string, target: string, content: string, send = fetch) {
  const discord = channel === "discord";
  if (discord ? !/^https:\/\/discord\.com\/api\/webhooks\/\d+\/[\w.-]+$/.test(target)
    : channel !== "telegram" || !/^-?\d+$|^@[\w]+$/.test(target) || !process.env.NETTMARK_TELEGRAM_TOKEN)
    throw new Error("Invalid destination");
  const response = await send(discord ? target + "?wait=true" :
    "https://api.telegram.org/bot" + process.env.NETTMARK_TELEGRAM_TOKEN + "/sendMessage", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(discord ? {content, allowed_mentions: {parse: []}} : {chat_id: target, text: content})
  });
  if (!response.ok) throw new Error("Delivery failed");
  const data = await response.json();
  const id = discord ? data.id : data.result?.message_id;
  if (!id) throw new Error("Unconfirmed delivery");
  return String(id);
}
