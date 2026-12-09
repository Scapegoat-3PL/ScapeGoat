create or replace function sg_portal_private.workspace_extension(p_action text,p_warehouse uuid,p_lead text,p_data jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare u uuid:=auth.uid(); r text; isadmin boolean; demo boolean; d sg_portal_private.demo_opportunities%rowtype; q jsonb; v jsonb; item jsonb; sec text; lines jsonb; sections jsonb:='{}'; total numeric:=0; qty numeric; rate numeric; pallets numeric; rev integer; current_status text; one_time numeric:=0; updated jsonb;
begin
 if u is null or not exists(select 1 from auth.users a where a.id=u and a.email_confirmed_at is not null) then raise exception 'Verified account required' using errcode='42501'; end if;
 select exists(select 1 from sg_portal_private.platform_admins a where a.user_id=u) into isadmin;
 if p_action='network_metrics' then
   if not isadmin then raise exception 'Platform administrator required' using errcode='42501'; end if;
   return jsonb_build_object('warehouses',(select count(*) from public.warehouses where not is_onboarding_validation),'active',(select count(*) from public.warehouses where "Active" and not is_onboarding_validation),'members',(select count(distinct m.user_id) from sg_portal_private.members m join public.warehouses w using(warehouse_id) where not w.is_onboarding_validation),'pending_invites',(select count(*) from sg_portal_private.invites i join public.warehouses w using(warehouse_id) where i.state='pending' and i.expires_at>now() and not w.is_onboarding_validation),'verified_agreements',(select count(distinct a.warehouse_id) from public.warehouse_representation_agreements a join public.warehouses w using(warehouse_id) where a.verified_at is not null and not w.is_onboarding_validation),'live_quotes',(select count(*) from public.sg_opportunity_rate_quotes q join public.warehouses w using(warehouse_id) where not w.is_onboarding_validation),'sent_deliveries',(select count(*) from public.sg_opportunity_rate_quote_deliveries x join public.sg_opportunity_rate_quotes q using(quote_id) join public.warehouses w using(warehouse_id) where x.status='sent' and not w.is_onboarding_validation));
 end if;
 select m.role,w.is_onboarding_validation and w."Active" is not true into r,demo from sg_portal_private.members m join public.warehouses w using(warehouse_id) where m.user_id=u and m.warehouse_id=p_warehouse;
 if r is null then raise exception 'Organization membership required' using errcode='42501'; end if;
 if p_action='organization_status' then
 return jsonb_build_object('sandbox',demo,'active',(select "Active" from public.warehouses where warehouse_id=p_warehouse),'contract_template',(select exists(select 1 from public.warehouse_contract_templates where warehouse_id=p_warehouse and is_current)),'verified_representation',(select max(verified_at) from public.warehouse_representation_agreements where warehouse_id=p_warehouse),'pending_invites',case when r='owner' then (select count(*) from sg_portal_private.invites where warehouse_id=p_warehouse and state='pending' and expires_at>now()) else null end);
 end if;
 if exists(select 1 from sg_portal_private.entitlements where warehouse_id=p_warehouse and app_key='quotes' and not enabled) then raise exception 'Quotes application disabled' using errcode='42501'; end if;
 if p_action='journey' and not demo then
 if not exists(select 1 from public."VacancyChain" where warehouse_id=p_warehouse and lead_id=p_lead) then raise exception 'Opportunity access denied' using errcode='42501'; end if;
 return jsonb_build_object('sandbox',false,'deliveries',coalesce((select jsonb_agg(jsonb_build_object('revision',x.revision,'channel',x.channel,'status',x.status,'requested_at',x.requested_at,'sent_at',x.sent_at,'recipient',x.recipient_email) order by x.requested_at desc) from public.sg_opportunity_rate_quote_deliveries x join public.sg_opportunity_rate_quotes q using(quote_id) where q.warehouse_id=p_warehouse and q.hwk_id=p_lead),'[]'::jsonb),'calls',coalesce((select jsonb_agg(jsonb_build_object('revision',x.revision,'status',x.status,'requested_at',x.requested_at,'updated_at',x.updated_at) order by x.requested_at desc) from public.sg_rate_card_call_requests x join public.sg_opportunity_rate_quotes q using(quote_id) where q.warehouse_id=p_warehouse and q.hwk_id=p_lead),'[]'::jsonb),'contract_integration','staging_only');
 end if;
 if not demo then raise exception 'This action is available only in the isolated sandbox' using errcode='42501'; end if;
 select * into d from sg_portal_private.demo_opportunities where warehouse_id=p_warehouse and lead_id=p_lead for update;
 if not found then raise exception 'Sandbox opportunity not found' using errcode='42501'; end if;
 if p_action='journey' then
 return jsonb_build_object('sandbox',true,'deliveries',coalesce((select jsonb_agg(a.detail||jsonb_build_object('status','simulated','requested_at',a.created_at) order by a.created_at desc) from sg_portal_private.activity a where a.warehouse_id=p_warehouse and a.lead_id=p_lead and a.kind='demo_delivery'),'[]'::jsonb),'calls','[]'::jsonb,'contract_integration','simulation_only');
 end if;
 if r='viewer' then raise exception 'Read-only role' using errcode='42501'; end if;
 q:=d.quotes->0; rev:=coalesce((q->>'revision')::integer,0); current_status:=coalesce(q->>'status','none');
 if jsonb_typeof(p_data->'revision') is distinct from 'number' or (p_data->>'revision')::numeric<>rev then raise exception 'Quote changed; reopen to refresh'; end if;
 if p_action='demo_save_quote' then
 if current_status='finalized' then raise exception 'Finalized revision is locked; reopen a new revision'; end if;
 if jsonb_typeof(p_data->'sections') is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data->'sections') k where k not in ('Inbound','Storage','Outbound','Miscellaneous')) then raise exception 'Invalid rate sections'; end if;
 for sec in select unnest(array['Inbound','Storage','Outbound','Miscellaneous']) loop
 lines:='[]';
 if jsonb_typeof(p_data->'sections'->sec) is distinct from 'array' or jsonb_array_length(p_data->'sections'->sec)>50 then raise exception 'Invalid rate rows'; end if;
 for item in select * from jsonb_array_elements(p_data->'sections'->sec) loop
 if jsonb_typeof(item->'cost') is distinct from 'number' or jsonb_typeof(item->'quantity') is distinct from 'number' or length(trim(coalesce(item->>'field_name',''))) not between 1 and 160 or length(coalesce(item->>'unit',''))>80 then raise exception 'Invalid rate row'; end if;
 rate:=(item->>'cost')::numeric;qty:=(item->>'quantity')::numeric;
 if rate not between 0 and 1000000 or qty not between 0 and 10000000 then raise exception 'Rate or volume outside allowed range'; end if;
 total:=total+round(rate*qty,2);
 lines:=lines||jsonb_build_array(jsonb_build_object('field_name',trim(item->>'field_name'),'cost',rate,'quantity',qty,'unit',coalesce(item->>'unit',''),'monthly_revenue',round(rate*qty,2)));
 end loop;
 sections:=sections||jsonb_build_object(sec,lines);
 end loop;
 if (select sum(jsonb_array_length(value)) from jsonb_each(sections))=0 then raise exception 'Add at least one rate'; end if;
 pallets:=nullif((d.overview->>'pallets')::numeric,0);
 updated:=jsonb_build_object('quote_id','demo-'||p_lead,'revision',rev+1,'status','draft','updated_at',now(),'sections',sections,'custom_items','[]'::jsonb,'totals',jsonb_build_object('projected_monthly',total,'rpp',round(total/pallets,2),'one_time',0));
 update sg_portal_private.demo_opportunities set quotes=jsonb_build_array(updated)||quotes,overview=overview||jsonb_build_object('monthly',total,'rpp',round(total/pallets,2),'quote_status','draft','quote_revision',rev+1,'estimate_source','Quote estimate') where warehouse_id=p_warehouse and lead_id=p_lead;
 elsif p_action='demo_finalize_quote' then
 if current_status<>'draft' then raise exception 'A draft is required'; end if;
 updated:=q||jsonb_build_object('revision',rev+1,'status','finalized','updated_at',now());
 update sg_portal_private.demo_opportunities set quotes=jsonb_build_array(updated)||quotes,overview=overview||jsonb_build_object('quote_status','finalized','quote_revision',rev+1) where warehouse_id=p_warehouse and lead_id=p_lead;
 elsif p_action='demo_reopen_quote' then
 if current_status<>'finalized' then raise exception 'A finalized quote is required'; end if;
 updated:=q||jsonb_build_object('revision',rev+1,'status','draft','updated_at',now());
 update sg_portal_private.demo_opportunities set quotes=jsonb_build_array(updated)||quotes,overview=overview||jsonb_build_object('quote_status','draft','quote_revision',rev+1) where warehouse_id=p_warehouse and lead_id=p_lead;
 elsif p_action='demo_send_quote' then
 if current_status<>'finalized' then raise exception 'Finalize the quote first'; end if;
 insert into sg_portal_private.activity(warehouse_id,lead_id,actor,kind,detail)
 select p_warehouse,p_lead,u,'demo_delivery',jsonb_build_object('revision',rev,'channel','sandbox','recipient',d.brief->>'email','note','Simulated only; no email sent')
 where not exists(select 1 from sg_portal_private.activity a where a.warehouse_id=p_warehouse and a.lead_id=p_lead and a.kind='demo_delivery' and a.detail->>'revision'=rev::text);
 insert into sg_portal_private.crm(warehouse_id,lead_id,stage,next_followup) values(p_warehouse,p_lead,'Quoted',current_date+2) on conflict(warehouse_id,lead_id) do update set stage=case when sg_portal_private.crm.stage in ('New','Ready to quote','Quoted') then 'Quoted' else sg_portal_private.crm.stage end,updated_at=now();
 return jsonb_build_object('saved',true,'simulated',true);
 else raise exception 'Unknown workspace action';
 end if;
 insert into sg_portal_private.activity(warehouse_id,lead_id,actor,kind,detail) values(p_warehouse,p_lead,u,p_action,jsonb_build_object('revision',rev+1,'sandbox',true));
 return jsonb_build_object('saved',true,'quote',updated);
end $$;
revoke all on function sg_portal_private.workspace_extension(text,uuid,text,jsonb) from public,anon,authenticated;
do $patch$ declare def text; needle text:=' if p_action=''claim'' then'; replacement text:=' if p_action in (''network_metrics'',''organization_status'',''journey'',''demo_save_quote'',''demo_finalize_quote'',''demo_reopen_quote'',''demo_send_quote'') then return sg_portal_private.workspace_extension(p_action,p_warehouse,p_lead,p_data); end if;'||chr(10)||needle;
begin select pg_get_functiondef('sg_portal_private.dispatch_v2(text,uuid,text,jsonb)'::regprocedure) into def;
if position('sg_portal_private.workspace_extension' in def)=0 then if position(needle in def)=0 then raise exception 'Missing workspace extension hook'; end if; execute replace(def,needle,replacement); end if; end $patch$;