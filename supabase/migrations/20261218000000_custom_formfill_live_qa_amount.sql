-- Permit the temporary one-time live verification charge without misreporting it as $2,000.
alter table public.custom_formfill_purchases drop constraint custom_formfill_purchases_amount_cents_check;
alter table public.custom_formfill_purchases add constraint custom_formfill_purchases_amount_cents_check check (amount_cents=200000 or (mode='live' and amount_cents=50));
create function public.sg_record_custom_formfill_purchase_at_amount(p_intent text,p_event text,p_mode text,p_customer jsonb,p_questionnaire text,p_internal text,p_test text,p_amount integer)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if p_mode<>'live' or p_amount<>50 then raise exception 'Invalid live QA amount'; end if;
 insert into public.custom_formfill_purchases(stripe_payment_intent,stripe_event_id,mode,amount_cents,customer_name,company,email,phone,website)
 values(p_intent,p_event,p_mode,p_amount,p_customer->>'name',p_customer->>'company',p_customer->>'email',p_customer->>'phone',p_customer->>'website')
 on conflict(stripe_payment_intent) do nothing;
 insert into public.custom_formfill_delivery_jobs(stripe_payment_intent,kind,recipient,questionnaire_url)
 values(p_intent,'customer',p_customer->>'email',p_questionnaire),(p_intent,'internal',p_internal,p_questionnaire)
 on conflict(stripe_payment_intent,kind) do nothing;
end $$;
revoke all on function public.sg_record_custom_formfill_purchase_at_amount(text,text,text,jsonb,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.sg_record_custom_formfill_purchase_at_amount(text,text,text,jsonb,text,text,text,integer) to service_role;
create function public.sg_claim_custom_formfill_delivery_with_amount()
returns table(job_id bigint,kind text,recipient text,questionnaire_url text,mode text,stripe_payment_intent text,customer_name text,company text,email text,phone text,website text,amount_cents integer)
language sql security invoker set search_path='' as $$
 with candidate as (select j.id from public.custom_formfill_delivery_jobs j where j.state='pending' order by j.id limit 1 for update skip locked),
 claimed as (update public.custom_formfill_delivery_jobs j set state='sending',claimed_at=now() from candidate c where j.id=c.id returning j.*)
 select j.id,j.kind,j.recipient,j.questionnaire_url,p.mode,p.stripe_payment_intent,p.customer_name,p.company,p.email,p.phone,p.website,p.amount_cents
 from claimed j join public.custom_formfill_purchases p using(stripe_payment_intent);
$$;
revoke all on function public.sg_claim_custom_formfill_delivery_with_amount() from public,anon,authenticated;
grant execute on function public.sg_claim_custom_formfill_delivery_with_amount() to service_role;
