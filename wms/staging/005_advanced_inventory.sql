-- Staging only. Apply after 003_inbound.sql.
begin;
alter table sg_wms.lpns drop constraint lpns_quantity_check;
alter table sg_wms.lpns add column retired_at timestamptz, add column version bigint not null default 0;
alter table sg_wms.lpns add constraint lpns_active_quantity_check check((quantity>0 and retired_at is null) or (quantity=0 and retired_at is not null and state='available'));
create table sg_wms.inventory_events(
 warehouse_id text not null,request_id uuid not null,action text not null,actor uuid not null,
 payload jsonb not null,result jsonb not null,created_at timestamptz not null default now(),
 primary key(warehouse_id,request_id));
create table sg_wms.cycle_counts(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),lpn_id uuid not null,
 observed_version bigint not null,expected bigint not null,actual bigint not null check(actual>=0),
 location_id uuid not null, status text not null default 'pending' check(status in ('pending','approved','rejected')),
 counted_by uuid not null, counted_at timestamptz not null default now(),reviewed_by uuid,reviewed_at timestamptz,review_reason text,
 primary key(warehouse_id,id),foreign key(warehouse_id,lpn_id) references sg_wms.lpns(warehouse_id,id),
 foreign key(warehouse_id,location_id) references sg_wms.locations(warehouse_id,id));
create unique index cycle_counts_pending_lpn on sg_wms.cycle_counts(warehouse_id,lpn_id) where status='pending';
create table sg_wms.location_profiles(
 warehouse_id text not null,location_id uuid not null,width_in numeric not null check(width_in>0),depth_in numeric not null check(depth_in>0),
 height_in numeric not null check(height_in>0),pallet_capacity integer not null check(pallet_capacity>0),
 primary key(warehouse_id,location_id),foreign key(warehouse_id,location_id) references sg_wms.locations(warehouse_id,id));
do $$ declare t text;begin foreach t in array array['inventory_events','cycle_counts','location_profiles'] loop
 execute format('alter table sg_wms.%I enable row level security',t);
 execute format('revoke all on sg_wms.%I from public,anon,authenticated',t);
end loop;end $$;
create function sg_wms.inventory(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid();r text;req uuid;prior sg_wms.inventory_events%rowtype;lp sg_wms.lpns%rowtype;dst sg_wms.lpns%rowtype;
 cnt sg_wms.cycle_counts%rowtype;v_id uuid;v_target uuid;v_loc uuid;v_qty bigint;v_result jsonb;v_reason text;v_version bigint;
begin
 select role into r from sg_wms.members where warehouse_id=p_warehouse and user_id=a;
 if a is null or r is null then raise exception 'WMS access not enabled' using errcode='42501';end if;
 if p_action='snapshot' then return jsonb_build_object('role',r,
 'stock',(select coalesce(jsonb_agg(to_jsonb(t) order by received_at, id),'[]') from (
 select p.id,p.code,p.quantity,p.state,p.lot,p.expiry,p.location_id,p.version,p.created_at received_at,
 x.item_id,rec.customer_id,rec.facility_id,rec.reference, 'lpn'::text stock_type
 from sg_wms.lpns p join sg_wms.receipt_lines x on x.warehouse_id=p.warehouse_id and x.id=p.line_id
 join sg_wms.receipts rec on rec.warehouse_id=x.warehouse_id and rec.id=x.receipt_id
 where p.warehouse_id=p_warehouse and p.retired_at is null
 union all
 select b.item_id,null,b.qty,'untracked',null,null,b.location_id,null,null,b.item_id,i.customer_id,l.facility_id,null,'untracked'
 from sg_wms.balances b join sg_wms.items i on i.warehouse_id=b.warehouse_id and i.id=b.item_id
 join sg_wms.locations l on l.warehouse_id=b.warehouse_id and l.id=b.location_id
 where b.warehouse_id=p_warehouse and b.qty>0)t),
 'counts',(select coalesce(jsonb_agg(to_jsonb(t) order by counted_at desc),'[]') from sg_wms.cycle_counts t where warehouse_id=p_warehouse),
 'profiles',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from sg_wms.location_profiles t where warehouse_id=p_warehouse),
 'events',(select coalesce(jsonb_agg(to_jsonb(t) order by created_at desc),'[]') from (select * from sg_wms.inventory_events where warehouse_id=p_warehouse order by created_at desc limit 100)t));end if;
 if r='viewer' then raise exception 'Read-only role' using errcode='42501';end if;
 req:=(p_data->>'request_id')::uuid;if req is null then raise exception 'Request ID required';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_warehouse||':inventory:'||req::text,0));
 select * into prior from sg_wms.inventory_events where warehouse_id=p_warehouse and request_id=req;
 if found then
 if prior.actor<>a or prior.action<>p_action or prior.payload<>p_data then raise exception 'Request ID already used';end if;
 return prior.result||jsonb_build_object('replayed',true);end if;
 v_reason:=nullif(btrim(p_data->>'reason'),'');
 if p_action='profile' then
 if r<>'admin' then raise exception 'Admin required' using errcode='42501';end if;
 v_id:=(p_data->>'location_id')::uuid;
 insert into sg_wms.location_profiles(warehouse_id,location_id,width_in,depth_in,height_in,pallet_capacity)
 values(p_warehouse,v_id,(p_data->>'width_in')::numeric,(p_data->>'depth_in')::numeric,(p_data->>'height_in')::numeric,(p_data->>'pallet_capacity')::integer)
 on conflict(warehouse_id,location_id) do update set width_in=excluded.width_in,depth_in=excluded.depth_in,height_in=excluded.height_in,pallet_capacity=excluded.pallet_capacity;
 elsif p_action in ('approve_count','reject_count') then
 if r<>'admin' then raise exception 'Admin required' using errcode='42501';end if;
 if v_reason is null then raise exception 'Review reason required';end if;
 select * into cnt from sg_wms.cycle_counts where warehouse_id=p_warehouse and id=(p_data->>'count_id')::uuid for update;
 if not found or cnt.status<>'pending' then raise exception 'Pending count required';end if;
 if p_action='approve_count' then
 select * into lp from sg_wms.lpns where warehouse_id=p_warehouse and id=cnt.lpn_id for update;
 if not found or lp.retired_at is not null or lp.state<>'available' or lp.version<>cnt.observed_version or lp.quantity<>cnt.expected or lp.location_id<>cnt.location_id then raise exception 'Count is stale; reject and recount';end if;
 update sg_wms.lpns set quantity=cnt.actual,version=version+1,retired_at=case when cnt.actual=0 then now() else null end where warehouse_id=p_warehouse and id=lp.id;
 end if;
 update sg_wms.cycle_counts set status=case when p_action='approve_count' then 'approved' else 'rejected' end,reviewed_by=a,reviewed_at=now(),review_reason=v_reason where warehouse_id=p_warehouse and id=cnt.id;
 v_id:=cnt.id;
 elsif p_action in ('move','split','merge','submit_count') then
 v_id:=(p_data->>'lpn_id')::uuid;v_target:=(p_data->>'target_lpn_id')::uuid;
 if p_action='merge' then
 if v_target is null or v_target=v_id then raise exception 'Distinct target LPN required';end if;
 -- All merges lock their two pallets in UUID order to avoid opposing-lock deadlocks.
 perform 1 from sg_wms.lpns where warehouse_id=p_warehouse and id in (v_id,v_target) order by id for update;
 end if;
 select * into lp from sg_wms.lpns where warehouse_id=p_warehouse and id=v_id for update;
 if not found or lp.state<>'available' or lp.retired_at is not null then raise exception 'Active put-away LPN required';end if;
 v_version:=(p_data->>'version')::bigint;
 if v_version is null or v_version<>lp.version then raise exception 'Stale LPN; refresh inventory';end if;
 if p_action='move' then
 v_loc:=(p_data->>'location_id')::uuid;
 if v_loc is null or v_loc=lp.location_id or not exists(select 1 from sg_wms.locations l join sg_wms.locations src on src.warehouse_id=l.warehouse_id and src.facility_id=l.facility_id where l.warehouse_id=p_warehouse and l.id=v_loc and src.id=lp.location_id) then raise exception 'Different location in same facility required';end if;
 update sg_wms.lpns set location_id=v_loc,version=version+1 where warehouse_id=p_warehouse and id=v_id;
 elsif p_action='split' then
 v_qty:=(p_data->>'quantity')::bigint;if v_qty is null or v_qty<=0 or v_qty>=lp.quantity then raise exception 'Split quantity must be positive and below source quantity';end if;
 v_target:=gen_random_uuid();
 update sg_wms.lpns set quantity=quantity-v_qty,version=version+1 where warehouse_id=p_warehouse and id=v_id;
 insert into sg_wms.lpns(warehouse_id,id,line_id,code,quantity,lot,expiry,state,location_id,created_at)
 values(p_warehouse,v_target,lp.line_id,'LPN-'||upper(replace(v_target::text,'-','')),v_qty,lp.lot,lp.expiry,'available',lp.location_id,lp.created_at);
 elsif p_action='merge' then
 select * into dst from sg_wms.lpns where warehouse_id=p_warehouse and id=v_target;
 if not found or dst.retired_at is not null or dst.state<>'available' or dst.line_id<>lp.line_id or dst.location_id<>lp.location_id or dst.lot is distinct from lp.lot or dst.expiry is distinct from lp.expiry or (p_data->>'target_version')::bigint is distinct from dst.version then raise exception 'Target must be current, active, same receipt line, lot, expiry and location';end if;
 update sg_wms.lpns set quantity=quantity+lp.quantity,created_at=least(created_at,lp.created_at),version=version+1 where warehouse_id=p_warehouse and id=v_target;
 update sg_wms.lpns set quantity=0,retired_at=now(),version=version+1 where warehouse_id=p_warehouse and id=v_id;
 else
 v_qty:=(p_data->>'actual')::bigint;if v_qty is null or v_qty not between 0 and 1000000000 then raise exception 'Valid count required';end if;
 insert into sg_wms.cycle_counts(warehouse_id,lpn_id,observed_version,expected,actual,location_id,counted_by)
 values(p_warehouse,lp.id,lp.version,lp.quantity,v_qty,lp.location_id,a) returning id into v_target;
 end if;
 else raise exception 'Unsupported inventory action';end if;
 v_result:=jsonb_build_object('id',v_id,'related_id',v_target,'replayed',false);
 insert into sg_wms.inventory_events(warehouse_id,request_id,action,actor,payload,result) values(p_warehouse,req,p_action,a,p_data,v_result);
 return v_result;
end $$;
revoke all on function sg_wms.inventory(text,text,jsonb) from public,anon,authenticated;
grant execute on function sg_wms.inventory(text,text,jsonb) to authenticated;
create function public.sg_wms_inventory(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select sg_wms.inventory(p_warehouse,p_action,p_data);
$$;
revoke all on function public.sg_wms_inventory(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.sg_wms_inventory(text,text,jsonb) to authenticated;
commit;
