-- STAGING ONLY. Apply to a separate test project after review. No production grants or seed users.
begin;
create schema if not exists sg_wms;
revoke all on schema sg_wms from public, anon, authenticated;
create table sg_wms.members (
 warehouse_id text not null, user_id uuid not null, role text not null check(role in ('admin','operator','viewer')),
 primary key(warehouse_id,user_id)
);
create table sg_wms.customers (
 warehouse_id text not null, id uuid not null default gen_random_uuid(), code text not null, name text not null,
 primary key(warehouse_id,id), unique(warehouse_id,code)
);
create table sg_wms.facilities (
 warehouse_id text not null, id uuid not null default gen_random_uuid(), code text not null, name text not null,
 primary key(warehouse_id,id), unique(warehouse_id,code)
);
create table sg_wms.locations (
 warehouse_id text not null, id uuid not null default gen_random_uuid(), facility_id uuid not null, code text not null,
 primary key(warehouse_id,id), unique(warehouse_id,facility_id,code),
 foreign key(warehouse_id,facility_id) references sg_wms.facilities(warehouse_id,id)
);
create table sg_wms.items (
 warehouse_id text not null, id uuid not null default gen_random_uuid(), customer_id uuid not null, sku text not null,
 name text not null, uom text not null default 'EA', barcode text,
 primary key(warehouse_id,id), unique(warehouse_id,customer_id,sku),
 foreign key(warehouse_id,customer_id) references sg_wms.customers(warehouse_id,id)
);
create table sg_wms.balances (
 warehouse_id text not null, item_id uuid not null, location_id uuid not null, qty bigint not null check(qty>=0),
 primary key(warehouse_id,item_id,location_id),
 foreign key(warehouse_id,item_id) references sg_wms.items(warehouse_id,id),
 foreign key(warehouse_id,location_id) references sg_wms.locations(warehouse_id,id)
);
create table sg_wms.ledger (
 warehouse_id text not null, id uuid not null default gen_random_uuid(), request_id uuid not null, item_id uuid not null,
 location_id uuid not null, delta bigint not null check(delta<>0), reason text not null, actor uuid not null,
 created_at timestamptz not null default now(), primary key(warehouse_id,id), unique(warehouse_id,request_id),
 foreign key(warehouse_id,item_id) references sg_wms.items(warehouse_id,id),
 foreign key(warehouse_id,location_id) references sg_wms.locations(warehouse_id,id)
);
-- No direct client access. The sole API explicitly checks user membership on every call.
do $$ declare t text; begin
 foreach t in array array['members','customers','facilities','locations','items','balances','ledger'] loop
 execute format('alter table sg_wms.%I enable row level security',t);
 execute format('revoke all on sg_wms.%I from public,anon,authenticated',t);
 end loop;
end $$;
create function sg_wms.dispatch(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r text; v_actor uuid:=auth.uid(); v_id uuid; v_item uuid; v_location uuid; v_request uuid; v_delta bigint; v_reason text; v_old sg_wms.ledger%rowtype;
begin
 if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select role into r from sg_wms.members where warehouse_id=p_warehouse and user_id=v_actor;
 if p_action='access' then return jsonb_build_object('enabled',r is not null,'role',r); end if;
 if r is null then raise exception 'WMS access not enabled' using errcode='42501'; end if;
 if p_action='snapshot' then
 return jsonb_build_object('role',r,
 'customers',(select coalesce(jsonb_agg(to_jsonb(t) order by code),'[]') from sg_wms.customers t where warehouse_id=p_warehouse),
 'facilities',(select coalesce(jsonb_agg(to_jsonb(t) order by code),'[]') from sg_wms.facilities t where warehouse_id=p_warehouse),
 'locations',(select coalesce(jsonb_agg(to_jsonb(t) order by code),'[]') from sg_wms.locations t where warehouse_id=p_warehouse),
 'items',(select coalesce(jsonb_agg(to_jsonb(t) order by sku),'[]') from sg_wms.items t where warehouse_id=p_warehouse),
 'balances',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from sg_wms.balances t where warehouse_id=p_warehouse),
 'ledger',(select coalesce(jsonb_agg(to_jsonb(t) order by created_at desc),'[]') from (select * from sg_wms.ledger where warehouse_id=p_warehouse order by created_at desc limit 100)t));
 end if;
 if r='viewer' then raise exception 'Read-only role' using errcode='42501'; end if;
 if p_action in ('customer','facility','location','item') then
 if r<>'admin' then raise exception 'Administrator required' using errcode='42501'; end if;
 if p_action in ('customer','facility','location') and nullif(btrim(p_data->>'code'),'') is null then raise exception 'Code required'; end if;
 if p_action in ('customer','facility','item') and nullif(btrim(p_data->>'name'),'') is null then raise exception 'Name required'; end if;
 case p_action
 when 'customer' then insert into sg_wms.customers(warehouse_id,code,name) values(p_warehouse,upper(btrim(p_data->>'code')),btrim(p_data->>'name')) returning id into v_id;
 when 'facility' then insert into sg_wms.facilities(warehouse_id,code,name) values(p_warehouse,upper(btrim(p_data->>'code')),btrim(p_data->>'name')) returning id into v_id;
 when 'location' then insert into sg_wms.locations(warehouse_id,facility_id,code) values(p_warehouse,(p_data->>'facility_id')::uuid,upper(btrim(p_data->>'code'))) returning id into v_id;
 when 'item' then
 if nullif(btrim(p_data->>'sku'),'') is null then raise exception 'SKU required'; end if;
 insert into sg_wms.items(warehouse_id,customer_id,sku,name,uom,barcode) values(p_warehouse,(p_data->>'customer_id')::uuid,btrim(p_data->>'sku'),btrim(p_data->>'name'),coalesce(nullif(btrim(p_data->>'uom'),''),'EA'),nullif(btrim(p_data->>'barcode'),'')) returning id into v_id;
 end case;
 return jsonb_build_object('id',v_id);
 end if;
 if p_action='adjust' then
 v_item:=(p_data->>'item_id')::uuid; v_location:=(p_data->>'location_id')::uuid; v_request:=(p_data->>'request_id')::uuid; v_delta:=(p_data->>'delta')::bigint; v_reason:=btrim(p_data->>'reason');
 if v_item is null or v_location is null or v_request is null or v_delta is null or v_delta=0 or v_delta not between -1000000000 and 1000000000 or nullif(v_reason,'') is null or length(v_reason)>500 then raise exception 'Valid item, location, nonzero quantity, request ID and reason required'; end if;
 if r<>'admin' then raise exception 'Adjustments require administrator approval' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_warehouse||':'||v_request::text,0));
 select * into v_old from sg_wms.ledger where warehouse_id=p_warehouse and request_id=v_request;
 if found then
 if v_old.item_id<>v_item or v_old.location_id<>v_location or v_old.delta<>v_delta or v_old.reason<>v_reason or v_old.actor<>v_actor then raise exception 'Request ID already used for a different transaction'; end if;
 return jsonb_build_object('id',v_old.id,'replayed',true);
 end if;
 insert into sg_wms.balances(warehouse_id,item_id,location_id,qty) values(p_warehouse,v_item,v_location,0) on conflict do nothing;
 update sg_wms.balances set qty=qty+v_delta where warehouse_id=p_warehouse and item_id=v_item and location_id=v_location and qty+v_delta>=0;
 if not found then raise exception 'Insufficient inventory'; end if;
 insert into sg_wms.ledger(warehouse_id,request_id,item_id,location_id,delta,reason,actor) values(p_warehouse,v_request,v_item,v_location,v_delta,v_reason,v_actor) returning id into v_id;
 return jsonb_build_object('id',v_id,'replayed',false);
 end if;
 raise exception 'Unsupported WMS action';
end $$;
revoke all on function sg_wms.dispatch(text,text,jsonb) from public,anon,authenticated;
grant usage on schema sg_wms to authenticated;
grant execute on function sg_wms.dispatch(text,text,jsonb) to authenticated;
-- Exposed wrapper is invoker-only. Keep sg_wms out of Data API exposed schemas.
create function public.sg_wms_api(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
 select sg_wms.dispatch(p_warehouse,p_action,p_data);
$$;
revoke all on function public.sg_wms_api(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.sg_wms_api(text,text,jsonb) to authenticated;
commit;
