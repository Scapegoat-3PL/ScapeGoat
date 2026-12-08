-- Warehouse Command Center: additive migration; no existing table policies changed.
begin;
create schema sg_portal_private;
revoke all on schema sg_portal_private from public, anon, authenticated;
create table sg_portal_private.members (
 user_id uuid not null references auth.users(id) on delete cascade,
 warehouse_id uuid not null references public.warehouses(warehouse_id) on delete cascade,
 role text not null check(role in ('owner','manager')),
 primary key(user_id,warehouse_id)
);
create table sg_portal_private.crm (
 warehouse_id uuid not null references public.warehouses(warehouse_id),
 lead_id text not null,
 stage text not null check(stage in ('New','Ready to quote','Quoted','Negotiating','Contract sent','Won','Lost','Nurture')),
 next_followup date,
 updated_at timestamptz not null default now(),
 primary key(warehouse_id,lead_id)
);
create table sg_portal_private.activity (
 id bigint generated always as identity primary key,
 warehouse_id uuid not null references public.warehouses(warehouse_id),
 lead_id text,
 actor uuid not null,
 kind text not null,
 detail jsonb not null,
 created_at timestamptz not null default now()
);
alter table sg_portal_private.members enable row level security;
alter table sg_portal_private.crm enable row level security;
alter table sg_portal_private.activity enable row level security;
revoke all on all tables in schema sg_portal_private from public,anon,authenticated;
create function sg_portal_private.dispatch(p_action text,p_warehouse uuid,p_lead text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 u uuid := auth.uid(); r text; result jsonb; olddata jsonb; newdata jsonb;
begin
 if u is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_action='warehouses' then
   return coalesce((select jsonb_agg(jsonb_build_object('warehouse_id',w.warehouse_id,'warehouse_name',w.warehouse_name,'role',m.role) order by w.warehouse_name)
   from sg_portal_private.members m join public.warehouses w using(warehouse_id) where m.user_id=u),'[]'::jsonb);
 end if;
 select role into r from sg_portal_private.members where user_id=u and warehouse_id=p_warehouse;
 if r is null then raise exception 'Warehouse access denied' using errcode='42501'; end if;
 if p_action='overview' then
   return (select jsonb_build_object('warehouse',jsonb_build_object(
    'warehouse_id',w.warehouse_id,'warehouse_name',w.warehouse_name,'rpp',w.rpp,'ideal_rpp',w."Ideal RPP",
    'ideal_positions',w."Ideal Pallet Positions",'height',w.racked_pallet_height,'vas',w."VAS Multiplier",
    'wms',w.wms,'certifications',w.certifications,'sqft',w.sqft,'primary_icp',w.primary_icp,
    'secondary_icps',w.secondary_icps,'storage_capabilities',w."Storage Capabilities",'outbound_type',w.outbound_type,
    'sales_rep_email',w.sales_rep_email,'billing_email',w.billing_email),'role',r,
    'leads',coalesce((select jsonb_agg(jsonb_build_object(
      'id',l.lead_id,'hwk_id',l.lead_id,'company',l.brand_name,'contact',l.lead_name,'email',coalesce(l.lead_email,l.email),
      'phone',l.phone_number,'workflow_status',l.status::text,'stage',coalesce(c.stage,
        case l.status::text when 'Won' then 'Won' when 'Quoted' then 'Quoted' when 'Ready' then 'Ready to quote'
        when 'Drip' then 'Nurture' when 'Recycled' then 'Nurture' else 'New' end),
      'rep',coalesce(l.sales_rep_name,l.rep_name),'pallets',l.storage_pallet_equivalent,'rpp',l.lead_revenue_per_pallet,
      'monthly',case when jsonb_typeof(q.draft_payload->'reconciled_totals'->'projected_monthly')='number'
      then (q.draft_payload->'reconciled_totals'->>'projected_monthly')::numeric
      when l.is_calculation_ready then l."total revenue" else null end,
      'estimate_source',case when jsonb_typeof(q.draft_payload->'reconciled_totals'->'projected_monthly')='number' then 'Quote estimate' when l.is_calculation_ready and l."total revenue" is not null then 'Intake estimate (period unverified)' else 'Unestimated' end,
      'created',l.generation_date,'followup',c.next_followup,'quote_status',q.status,'quote_revision',q.revision
    ) order by l.generation_date desc nulls last)
    from public."VacancyChain" l left join sg_portal_private.crm c on c.warehouse_id=l.warehouse_id and c.lead_id=l.lead_id
    left join lateral (select a.draft_payload,a.status,a.revision from public.sg_opportunity_rate_quotes a
      where a.warehouse_id=l.warehouse_id and a.hwk_id=l.lead_id order by a.updated_at desc nulls last,a.quote_id desc limit 1) q on true
    where l.warehouse_id=p_warehouse),'[]'::jsonb))
    from public.warehouses w where w.warehouse_id=p_warehouse);
 end if;
 if p_action='settings' then
   if r <> 'owner' then raise exception 'Owner access required' using errcode='42501'; end if;
   if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) k where k not in ('rpp','ideal_rpp','ideal_positions','height','vas')) then raise exception 'Invalid settings'; end if;
   if (select count(*) from jsonb_object_keys(p_data))<>5 or exists(select 1 from jsonb_each(p_data) e where jsonb_typeof(e.value)<>'number') then raise exception 'Five numeric settings required'; end if;
   if (p_data->>'rpp')::numeric not between 0 and 100000 or (p_data->>'ideal_rpp')::numeric not between 0.01 and 100000
    or (p_data->>'ideal_positions')::numeric not between 0 and 10000000
    or (p_data->>'ideal_positions')::numeric<>trunc((p_data->>'ideal_positions')::numeric)
    or (p_data->>'height')::numeric not between 10 and 999
    or (p_data->>'height')::numeric<>trunc((p_data->>'height')::numeric)
    or (p_data->>'vas')::numeric not between 0.01 and 100 then raise exception 'Settings outside allowed ranges'; end if;
   select jsonb_build_object('rpp',w.rpp,'ideal_rpp',w."Ideal RPP",'ideal_positions',w."Ideal Pallet Positions",'height',w.racked_pallet_height,'vas',w."VAS Multiplier")
   into olddata from public.warehouses w where w.warehouse_id=p_warehouse for update;
   update public.warehouses set rpp=(p_data->>'rpp')::numeric,"Ideal RPP"=(p_data->>'ideal_rpp')::numeric,
     "Ideal Pallet Positions"=(p_data->>'ideal_positions')::integer,racked_pallet_height=(p_data->>'height')::numeric,
     "VAS Multiplier"=(p_data->>'vas')::numeric where warehouse_id=p_warehouse;
   insert into sg_portal_private.activity(warehouse_id,actor,kind,detail) values(p_warehouse,u,'settings',jsonb_build_object('before',olddata,'after',p_data));
   return jsonb_build_object('saved',true);
 end if;
 if not exists(select 1 from public."VacancyChain" l where l.warehouse_id=p_warehouse and l.lead_id=p_lead) then raise exception 'Opportunity access denied' using errcode='42501'; end if;
 if p_action='detail' then
   select jsonb_build_object('brief',jsonb_build_object('company',l.brand_name,'hwk_id',l.lead_id,'contact',l.lead_name,
    'email',coalesce(l.lead_email,l.email),'phone',l.phone_number,'commodity',l.commodity,'storage',l.storage_requirements,
    'storage_type',l.storage_type,'pallets',l.storage_pallet_equivalent,'pallet_height',l.lead_pallet_height,
    'inbound_type',l.inbound_type,'inbound_volume',l.monthly_inbound_vol,'dtc_orders',l.dtc_vol,'retail_orders',l.retail_vol,
    'reason',l.reason,'outbound_type',l.g3_type,'location',l.location,'storage_revenue',l.rev_storage,'inbound_revenue',l.rev_inbound,'outbound_revenue',l.rev_outbound),
   'quotes',coalesce((select jsonb_agg(jsonb_build_object('quote_id',q.quote_id,'revision',q.revision,'status',q.status,
    'updated_at',q.updated_at,'totals',q.draft_payload->'reconciled_totals',
    'sections',jsonb_build_object('Inbound',q.draft_payload->'current_payload'->'section_2_inbound_rows',
    'Storage',q.draft_payload->'current_payload'->'section_3_storage_rows','Outbound',q.draft_payload->'current_payload'->'section_4_outbound_rows',
    'Miscellaneous',q.draft_payload->'current_payload'->'section_5_misc_rows'),
    'custom_items',q.draft_payload->'custom_items')
    order by q.updated_at desc nulls last,q.quote_id desc) from public.sg_opportunity_rate_quotes q
    where q.warehouse_id=l.warehouse_id and q.hwk_id=l.lead_id),'[]'::jsonb),
   'activity',coalesce((select jsonb_agg(jsonb_build_object('kind',a.kind,'detail',a.detail,'created_at',a.created_at) order by a.created_at desc)
    from sg_portal_private.activity a where a.warehouse_id=p_warehouse and a.lead_id=p_lead),'[]'::jsonb))
   into result from public."VacancyChain" l where l.warehouse_id=p_warehouse and l.lead_id=p_lead;
   return result;
 end if;
 if p_action='stage' then
   if p_data->>'stage' is null or p_data->>'stage' not in ('New','Ready to quote','Quoted','Negotiating','Contract sent','Won','Lost','Nurture') then raise exception 'Invalid stage'; end if;
   select to_jsonb(c) into olddata from sg_portal_private.crm c where warehouse_id=p_warehouse and lead_id=p_lead;
   insert into sg_portal_private.crm(warehouse_id,lead_id,stage,next_followup) values(p_warehouse,p_lead,p_data->>'stage',nullif(p_data->>'followup','')::date)
    on conflict(warehouse_id,lead_id) do update set stage=excluded.stage,next_followup=excluded.next_followup,updated_at=now();
   insert into sg_portal_private.activity(warehouse_id,lead_id,actor,kind,detail) values(p_warehouse,p_lead,u,'stage',jsonb_build_object('before',olddata,'after',jsonb_build_object('stage',p_data->>'stage','followup',p_data->>'followup')));
   return jsonb_build_object('saved',true);
 end if;
 if p_action='note' then
   if length(trim(coalesce(p_data->>'note',''))) not between 1 and 4000 then raise exception 'Note must be 1–4000 characters'; end if;
   insert into sg_portal_private.activity(warehouse_id,lead_id,actor,kind,detail) values(p_warehouse,p_lead,u,'note',jsonb_build_object('note',trim(p_data->>'note')));
   return jsonb_build_object('saved',true);
 end if;
 raise exception 'Unknown action';
end $$;
revoke all on function sg_portal_private.dispatch(text,uuid,text,jsonb) from public,anon,authenticated;
grant usage on schema sg_portal_private to authenticated;
grant execute on function sg_portal_private.dispatch(text,uuid,text,jsonb) to authenticated;
create function public.sg_portal(p_action text,p_warehouse uuid default null,p_lead text default null,p_data jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$ select sg_portal_private.dispatch(p_action,p_warehouse,p_lead,p_data) $$;
revoke all on function public.sg_portal(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.sg_portal(text,uuid,text,jsonb) to authenticated;
commit;