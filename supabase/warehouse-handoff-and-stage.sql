create table if not exists sg_portal_private.handoff_plans(
 warehouse_id uuid not null references public.warehouses(warehouse_id),
 lead_id text not null, requested_onboarding date, expected_first_inbound date, planned_closing date, operational_notes text not null default '',
 updated_by uuid not null references auth.users(id), updated_at timestamptz not null default now(),
 primary key(warehouse_id,lead_id)
);
alter table sg_portal_private.handoff_plans enable row level security;
revoke all on sg_portal_private.handoff_plans from public,anon,authenticated;
create or replace function sg_portal_private.handoff_workspace(p_action text,p_warehouse uuid,p_lead text,p_data jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare u uuid:=auth.uid(); r text; d boolean; j jsonb; note text; onboard date; inbound date; closing date;
begin
 if u is null or not exists(select 1 from auth.users where id=u and email_confirmed_at is not null) then raise exception 'Verified account required' using errcode='42501'; end if;
 select m.role,w.is_onboarding_validation and w."Active" is not true into r,d from sg_portal_private.members m join public.warehouses w using(warehouse_id) where m.user_id=u and m.warehouse_id=p_warehouse;
 if r is null then raise exception 'Organization membership required' using errcode='42501'; end if;
 if not ((d and exists(select 1 from sg_portal_private.demo_opportunities where warehouse_id=p_warehouse and lead_id=p_lead)) or (not d and exists(select 1 from public."VacancyChain" where warehouse_id=p_warehouse and lead_id=p_lead))) then raise exception 'Opportunity access denied' using errcode='42501'; end if;
 if p_action='handoff_save' then
 if r='viewer' then raise exception 'Read-only role' using errcode='42501'; end if;
 note:=trim(coalesce(p_data->>'operational_notes','')); if length(note)>4000 then raise exception 'Operational notes too long'; end if;
 onboard:=nullif(p_data->>'requested_onboarding','')::date; inbound:=nullif(p_data->>'expected_first_inbound','')::date; closing:=nullif(p_data->>'planned_closing','')::date;
 insert into sg_portal_private.handoff_plans(warehouse_id,lead_id,requested_onboarding,expected_first_inbound,planned_closing,operational_notes,updated_by)
 values(p_warehouse,p_lead,onboard,inbound,closing,note,u)
 on conflict(warehouse_id,lead_id) do update set requested_onboarding=excluded.requested_onboarding,expected_first_inbound=excluded.expected_first_inbound,planned_closing=excluded.planned_closing,operational_notes=excluded.operational_notes,updated_by=u,updated_at=now();
 insert into sg_portal_private.activity(warehouse_id,lead_id,actor,kind,detail) values(p_warehouse,p_lead,u,'handoff_plan_updated',jsonb_build_object('requested_onboarding',onboard,'expected_first_inbound',inbound,'planned_closing',closing));
 elsif p_action<>'handoff_get' then raise exception 'Unknown handoff action'; end if;
 select jsonb_build_object('requested_onboarding',requested_onboarding,'expected_first_inbound',expected_first_inbound,'planned_closing',planned_closing,'operational_notes',operational_notes,'updated_at',updated_at) into j from sg_portal_private.handoff_plans where warehouse_id=p_warehouse and lead_id=p_lead;
 return coalesce(j,'{}'::jsonb)||jsonb_build_object('signed_contract_verified',false,'sandbox',d);
end $$;
revoke all on function sg_portal_private.handoff_workspace(text,uuid,text,jsonb) from public,anon,authenticated;
create or replace function sg_portal_private.production_overview(p_warehouse uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare j jsonb;
begin
 j:=sg_portal_private.dispatch('overview',p_warehouse,null,'{}');
 return jsonb_set(j,'{leads}',coalesce((select jsonb_agg(case when l->>'stage' in ('New','Ready to quote') and not exists(select 1 from sg_portal_private.crm c where c.warehouse_id=p_warehouse and c.lead_id=l->>'id') and exists(select 1 from public.sg_opportunity_rate_quotes q join public.sg_opportunity_rate_quote_deliveries d using(quote_id) where q.warehouse_id=p_warehouse and q.hwk_id=l->>'id' and d.channel='customer' and d.status='sent' and d.sent_at is not null) then l||jsonb_build_object('stage','Quoted','stage_source','Customer quote sent') else l end) from jsonb_array_elements(j->'leads') l),'[]'::jsonb));
end $$;
revoke all on function sg_portal_private.production_overview(uuid) from public,anon,authenticated;
do $patch$ declare def text; needle text:=' if p_action=''claim'' then'; replacement text:=' if p_action in (''handoff_get'',''handoff_save'') then return sg_portal_private.handoff_workspace(p_action,p_warehouse,p_lead,p_data); end if;'||chr(10)||needle; needle2 text:=' if p_action in (''stage'',''note'') and r=''viewer'' then'; replacement2 text:=' if p_action=''overview'' then return sg_portal_private.production_overview(p_warehouse); end if;'||chr(10)||needle2;
begin select pg_get_functiondef('sg_portal_private.dispatch_v2(text,uuid,text,jsonb)'::regprocedure) into def;
if position('sg_portal_private.handoff_workspace' in def)=0 then if position(needle in def)=0 or position(needle2 in def)=0 then raise exception 'Missing handoff hook'; end if; execute replace(replace(def,needle,replacement),needle2,replacement2); end if; end $patch$;