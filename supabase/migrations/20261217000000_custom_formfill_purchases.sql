-- Isolated paid Custom Formfill orders; no public read or write.
create table public.custom_formfill_purchases (
 stripe_payment_intent text primary key, stripe_event_id text not null unique,
 mode text not null check (mode in ('test','live')),
 amount_cents integer not null default 200000 check (amount_cents=200000),
 currency text not null default 'usd' check (currency='usd'),
 customer_name text not null, company text not null, email text not null, phone text not null, website text not null,
 verified_at timestamptz not null default now()
);
create table public.custom_formfill_delivery_jobs (
 id bigint generated always as identity primary key,
 stripe_payment_intent text not null references public.custom_formfill_purchases(stripe_payment_intent),
 kind text not null check(kind in ('customer','internal')),
 recipient text not null, questionnaire_url text not null,
 state text not null default 'pending' check(state in ('pending','sending','sent','review')),
 claimed_at timestamptz, sent_at timestamptz,
 unique(stripe_payment_intent,kind)
);
alter table public.custom_formfill_purchases enable row level security;
alter table public.custom_formfill_delivery_jobs enable row level security;
revoke all on public.custom_formfill_purchases,public.custom_formfill_delivery_jobs from public,anon,authenticated;
grant select,insert,update on public.custom_formfill_purchases,public.custom_formfill_delivery_jobs to service_role;
grant usage,select on sequence public.custom_formfill_delivery_jobs_id_seq to service_role;
create function public.sg_record_custom_formfill_purchase(p_intent text,p_event text,p_mode text,p_customer jsonb,p_questionnaire text,p_internal text,p_test text)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if p_mode not in ('test','live') or (p_mode='test' and coalesce(p_test,'')='') then raise exception 'Invalid mode configuration'; end if;
 insert into public.custom_formfill_purchases(stripe_payment_intent,stripe_event_id,mode,customer_name,company,email,phone,website)
 values(p_intent,p_event,p_mode,p_customer->>'name',p_customer->>'company',p_customer->>'email',p_customer->>'phone',p_customer->>'website')
 on conflict(stripe_payment_intent) do nothing;
 insert into public.custom_formfill_delivery_jobs(stripe_payment_intent,kind,recipient,questionnaire_url)
 values(p_intent,'customer',case when p_mode='test' then p_test else p_customer->>'email' end,p_questionnaire),
 (p_intent,'internal',case when p_mode='test' then p_test else p_internal end,p_questionnaire)
 on conflict(stripe_payment_intent,kind) do nothing;
end $$;
revoke all on function public.sg_record_custom_formfill_purchase(text,text,text,jsonb,text,text,text) from public,anon,authenticated;
grant execute on function public.sg_record_custom_formfill_purchase(text,text,text,jsonb,text,text,text) to service_role;
create function public.sg_claim_custom_formfill_delivery()
returns table(job_id bigint,kind text,recipient text,questionnaire_url text,mode text,stripe_payment_intent text,customer_name text,company text,email text,phone text,website text)
language sql security invoker set search_path='' as $$
 with candidate as (select j.id from public.custom_formfill_delivery_jobs j where j.state='pending' order by j.id limit 1 for update skip locked),
 claimed as (update public.custom_formfill_delivery_jobs j set state='sending',claimed_at=now() from candidate c where j.id=c.id returning j.*)
 select j.id,j.kind,j.recipient,j.questionnaire_url,p.mode,p.stripe_payment_intent,p.customer_name,p.company,p.email,p.phone,p.website
 from claimed j join public.custom_formfill_purchases p using(stripe_payment_intent);
$$;
revoke all on function public.sg_claim_custom_formfill_delivery() from public,anon,authenticated;
grant execute on function public.sg_claim_custom_formfill_delivery() to service_role;
