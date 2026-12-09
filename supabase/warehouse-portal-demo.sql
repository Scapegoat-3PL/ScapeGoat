create table if not exists sg_portal_private.demo_opportunities (
 warehouse_id uuid not null references public.warehouses(warehouse_id),
 lead_id text not null, overview jsonb not null, brief jsonb not null, quotes jsonb not null default '[]',
 primary key(warehouse_id,lead_id)
);
alter table sg_portal_private.demo_opportunities enable row level security;
revoke all on sg_portal_private.demo_opportunities from public,anon,authenticated;
create or replace function sg_portal_private.demo_dispatch(p_action text,p_warehouse uuid,p_lead text,p_data jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare u uuid:=auth.uid(); r text; d sg_portal_private.demo_opportunities%rowtype; j jsonb; olddata jsonb;
begin
 select m.role into r from sg_portal_private.members m join public.warehouses w using(warehouse_id)
 where m.user_id=u and m.warehouse_id=p_warehouse and w.is_onboarding_validation and w."Active" is not true;
 if u is null or r is null then raise exception 'Sandbox access denied' using errcode='42501'; end if;
 if p_action='overview' then
   j:=sg_portal_private.dispatch('overview',p_warehouse,null,'{}');
   return jsonb_set(j,'{leads}',coalesce((select jsonb_agg(o.overview||jsonb_build_object('stage',coalesce(c.stage,o.overview->>'stage'),'followup',coalesce(to_jsonb(c.next_followup),o.overview->'followup')) order by o.overview->>'created' desc)
     from sg_portal_private.demo_opportunities o left join sg_portal_private.crm c using(warehouse_id,lead_id) where o.warehouse_id=p_warehouse),'[]'::jsonb));
 end if;
 select * into d from sg_portal_private.demo_opportunities where warehouse_id=p_warehouse and lead_id=p_lead;
 if not found then raise exception 'Sandbox opportunity access denied' using errcode='42501'; end if;
 if p_action='detail' then
   return jsonb_build_object('brief',d.brief,'quotes',case when exists(select 1 from sg_portal_private.entitlements e where e.warehouse_id=p_warehouse and e.app_key='quotes' and not e.enabled) then '[]'::jsonb else d.quotes end,
   'activity',coalesce((select jsonb_agg(jsonb_build_object('kind',a.kind,'detail',a.detail,'created_at',a.created_at) order by a.created_at desc) from sg_portal_private.activity a where a.warehouse_id=p_warehouse and a.lead_id=p_lead),'[]'::jsonb));
 end if;
 if r='viewer' then raise exception 'Read-only role' using errcode='42501'; end if;
 if p_action='stage' then
   if p_data->>'stage' is null or p_data->>'stage' not in ('New','Ready to quote','Quoted','Negotiating','Contract sent','Won','Lost','Nurture') then raise exception 'Invalid stage'; end if;
   select to_jsonb(c) into olddata from sg_portal_private.crm c where warehouse_id=p_warehouse and lead_id=p_lead;
   insert into sg_portal_private.crm(warehouse_id,lead_id,stage,next_followup) values(p_warehouse,p_lead,p_data->>'stage',nullif(p_data->>'followup','')::date)
   on conflict(warehouse_id,lead_id) do update set stage=excluded.stage,next_followup=excluded.next_followup,updated_at=now();
   insert into sg_portal_private.activity(warehouse_id,lead_id,actor,kind,detail) values(p_warehouse,p_lead,u,'stage',jsonb_build_object('before',olddata,'after',p_data));
   return jsonb_build_object('saved',true);
 elsif p_action='note' then
   if length(trim(coalesce(p_data->>'note',''))) not between 1 and 4000 then raise exception 'Note must be 1–4000 characters'; end if;
   insert into sg_portal_private.activity(warehouse_id,lead_id,actor,kind,detail) values(p_warehouse,p_lead,u,'note',jsonb_build_object('note',trim(p_data->>'note')));
   return jsonb_build_object('saved',true);
 end if;
 raise exception 'Unknown sandbox action';
end $$;
revoke all on function sg_portal_private.demo_dispatch(text,uuid,text,jsonb) from public,anon,authenticated;
do $patch$
declare def text; needle text:=' if p_action in (''stage'',''note'') and r=''viewer'' then'; replacement text:=' if p_action in (''overview'',''detail'',''stage'',''note'') and exists(select 1 from sg_portal_private.demo_opportunities d where d.warehouse_id=p_warehouse) then return sg_portal_private.demo_dispatch(p_action,p_warehouse,p_lead,p_data); end if;'||chr(10)||needle;
begin
 select pg_get_functiondef('sg_portal_private.dispatch_v2(text,uuid,text,jsonb)'::regprocedure) into def;
 if position('sg_portal_private.demo_dispatch' in def)=0 then
 if position(needle in def)=0 then raise exception 'Expected dispatch hook not found'; end if;
 execute replace(def,needle,replacement);
 end if;
end $patch$;