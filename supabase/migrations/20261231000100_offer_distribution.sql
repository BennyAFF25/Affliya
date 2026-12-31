begin;
alter table public.offers add column distribute_publicly boolean not null default false;

create table public.offer_deliveries (
 id uuid primary key default gen_random_uuid(),
 offer_id uuid not null references public.offers(id) on delete cascade,
 channel text not null,
 state text not null default 'queued' check (state in ('queued','sending','sent','failed')),
 message_id text,
 created_at timestamptz not null default now(),
 unique(offer_id,channel)
);
create table public.offer_referrals (
 delivery_id uuid not null references public.offer_deliveries(id) on delete cascade,
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 joined_at timestamptz,
 affiliate_id uuid references auth.users(id) on delete set null
);
create index offer_referrals_delivery on public.offer_referrals(delivery_id);
alter table public.offer_deliveries enable row level security;
alter table public.offer_referrals enable row level security;
revoke all on public.offer_deliveries, public.offer_referrals from public, anon, authenticated;
grant select,insert,update on public.offer_deliveries,public.offer_referrals to service_role;

create function public.queue_offer_distribution() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 if new.distribute_publicly and new.archived_at is null and new.participation_mode in ('open','approval_required') then
   insert into public.offer_deliveries(offer_id,channel)
   select new.id, unnest(array['discord','telegram']) on conflict do nothing;
 end if;
 return new;
end $$;
revoke all on function public.queue_offer_distribution() from public,anon,authenticated;
create trigger queue_offer_distribution after insert or update of distribute_publicly,participation_mode,archived_at
on public.offers for each row execute function public.queue_offer_distribution();
commit;
