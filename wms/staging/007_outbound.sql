-- Staging only. Apply after 005_advanced_inventory.sql.
begin;
alter table sg_wms.lpns add column reserved bigint not null default 0 check(reserved>=0 and reserved<=quantity);
-- Existing inventory RPCs cannot move, split, merge, or adjust a reserved LPN.
create function sg_wms.guard_reserved_lpn() returns trigger language plpgsql set search_path='' as $$
begin
 if old.reserved>0 and (new.location_id is distinct from old.location_id or new.state is distinct from old.state or new.line_id is distinct from old.line_id or new.lot is distinct from old.lot or new.expiry is distinct from old.expiry) then raise exception 'Reserved LPN cannot be relocated or reclassified';end if;
 if old.reserved>0 and new.quantity<>old.quantity and not (new.reserved<old.reserved and old.quantity-new.quantity=old.reserved-new.reserved) then raise exception 'Reserved LPN cannot be adjusted, split or merged';end if;
 if old.reserved>0 and new.reserved=old.reserved and new.version<>old.version then raise exception 'Reserved LPN cannot be modified';end if;
 return new;
end $$;
create trigger guard_reserved_lpn before update on sg_wms.lpns for each row execute function sg_wms.guard_reserved_lpn();
create function sg_wms.guard_reserved_count() returns trigger language plpgsql set search_path='' as $$
begin
 if exists(select 1 from sg_wms.lpns where warehouse_id=new.warehouse_id and id=new.lpn_id and reserved>0) then raise exception 'Reserved LPN cannot be cycle counted';end if;
 return new;
end $$;
create trigger guard_reserved_count before insert on sg_wms.cycle_counts for each row execute function sg_wms.guard_reserved_count();
create table sg_wms.waves(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),facility_id uuid not null,reference text not null,
 created_at timestamptz not null default now(),primary key(warehouse_id,id),unique(warehouse_id,facility_id,reference),
 foreign key(warehouse_id,facility_id) references sg_wms.facilities(warehouse_id,id));
create table sg_wms.orders(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),customer_id uuid not null,facility_id uuid not null,
 reference text not null, ship_to text not null, ship_by timestamptz, policy text not null check(policy in ('FIFO','FEFO')),
 status text not null default 'draft' check(status in ('draft','allocated','picking','picked','packing','packed','shipped','cancelled')),
 wave_id uuid,carton_code text,carrier text,tracking text,created_at timestamptz not null default now(),shipped_at timestamptz,
 primary key(warehouse_id,id),unique(warehouse_id,customer_id,reference),unique(warehouse_id,carton_code),
 foreign key(warehouse_id,customer_id) references sg_wms.customers(warehouse_id,id),
 foreign key(warehouse_id,facility_id) references sg_wms.facilities(warehouse_id,id),
 foreign key(warehouse_id,wave_id) references sg_wms.waves(warehouse_id,id));
create table sg_wms.order_lines(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),order_id uuid not null,item_id uuid not null,
 quantity bigint not null check(quantity>0 and quantity<=1000000000),primary key(warehouse_id,id),unique(warehouse_id,order_id,item_id),
 foreign key(warehouse_id,order_id) references sg_wms.orders(warehouse_id,id),
 foreign key(warehouse_id,item_id) references sg_wms.items(warehouse_id,id));
create table sg_wms.allocations(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),line_id uuid not null,lpn_id uuid not null,location_id uuid not null,
 quantity bigint not null check(quantity>0),status text not null default 'reserved' check(status in ('reserved','picked','packed','shipped','cancelled')),
 picked_by uuid,picked_at timestamptz,packed_by uuid,packed_at timestamptz,
 primary key(warehouse_id,id),unique(warehouse_id,line_id,lpn_id),
 foreign key(warehouse_id,line_id) references sg_wms.order_lines(warehouse_id,id),
 foreign key(warehouse_id,lpn_id) references sg_wms.lpns(warehouse_id,id),
 foreign key(warehouse_id,location_id) references sg_wms.locations(warehouse_id,id));
create index allocations_lpn_status on sg_wms.allocations(warehouse_id,lpn_id,status);
create table sg_wms.fulfillment_events(
 warehouse_id text not null,request_id uuid not null,action text not null,actor uuid not null,payload jsonb not null,result jsonb not null,
 created_at timestamptz not null default now(),primary key(warehouse_id,request_id));
create table sg_wms.billing_events(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),order_id uuid not null,activity text not null,quantity bigint not null check(quantity>0),
 created_at timestamptz not null default now(),primary key(warehouse_id,id),unique(warehouse_id,order_id,activity),
 foreign key(warehouse_id,order_id) references sg_wms.orders(warehouse_id,id));
do $$ declare t text;begin foreach t in array array['waves','orders','order_lines','allocations','fulfillment_events','billing_events'] loop
 execute format('alter table sg_wms.%I enable row level security',t);
 execute format('revoke all on sg_wms.%I from public,anon,authenticated',t);
end loop;end $$;
create function sg_wms.outbound(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid();r text;req uuid;prior sg_wms.fulfillment_events%rowtype;o sg_wms.orders%rowtype;
 ln sg_wms.order_lines%rowtype;al sg_wms.allocations%rowtype;lp sg_wms.lpns%rowtype;candidate record;
 v_id uuid;oid uuid;v_item uuid;v_qty bigint;v_need bigint;v_take bigint;v_ref text;v_result jsonb;v_wave uuid;v_code text;v_tracking text;v_carrier text;v_units bigint;
begin
 select role into r from sg_wms.members where warehouse_id=p_warehouse and user_id=a;
 if a is null or r is null then raise exception 'WMS access not enabled' using errcode='42501';end if;
 if p_action='snapshot' then return jsonb_build_object('role',r,
 'orders',(select coalesce(jsonb_agg(to_jsonb(t) order by created_at desc),'[]') from sg_wms.orders t where warehouse_id=p_warehouse),
 'lines',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from sg_wms.order_lines t where warehouse_id=p_warehouse),
 'allocations',(select coalesce(jsonb_agg(to_jsonb(t)||jsonb_build_object('lpn_code',p.code,'location_code',l.code,'sku',i.sku,'barcode',i.barcode)),'[]') from sg_wms.allocations t join sg_wms.lpns p on p.warehouse_id=t.warehouse_id and p.id=t.lpn_id join sg_wms.locations l on l.warehouse_id=t.warehouse_id and l.id=t.location_id join sg_wms.order_lines x on x.warehouse_id=t.warehouse_id and x.id=t.line_id join sg_wms.items i on i.warehouse_id=x.warehouse_id and i.id=x.item_id where t.warehouse_id=p_warehouse),
 'waves',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from sg_wms.waves t where warehouse_id=p_warehouse),
 'billing',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from sg_wms.billing_events t where warehouse_id=p_warehouse),
 'reserved',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'reserved',reserved)),'[]') from sg_wms.lpns where warehouse_id=p_warehouse and reserved>0),
 'events',(select coalesce(jsonb_agg(to_jsonb(t) order by created_at desc),'[]') from (select * from sg_wms.fulfillment_events where warehouse_id=p_warehouse order by created_at desc limit 100)t));end if;
 if r='viewer' then raise exception 'Read-only role' using errcode='42501';end if;
 req:=(p_data->>'request_id')::uuid;if req is null then raise exception 'Request ID required';end if;
 -- Serialize outbound writes per warehouse for the initial staging engine.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_warehouse||':outbound',0));
 select * into prior from sg_wms.fulfillment_events where warehouse_id=p_warehouse and request_id=req;
 if found then
 if prior.actor<>a or prior.action<>p_action or prior.payload<>p_data then raise exception 'Request ID already used';end if;
 return prior.result||jsonb_build_object('replayed',true);end if;
 if p_action='create_order' then
 v_ref:=nullif(btrim(p_data->>'reference'),'');v_code:=nullif(btrim(p_data->>'ship_to'),'');
 if v_ref is null or v_code is null then raise exception 'Order reference and ship-to required';end if;
 insert into sg_wms.orders(warehouse_id,customer_id,facility_id,reference,ship_to,ship_by,policy)
 values(p_warehouse,(p_data->>'customer_id')::uuid,(p_data->>'facility_id')::uuid,v_ref,v_code,nullif(p_data->>'ship_by','')::timestamptz,coalesce(p_data->>'policy','FIFO')) returning id into v_id;
 elsif p_action='create_wave' then
 v_ref:=nullif(btrim(p_data->>'reference'),'');if v_ref is null then raise exception 'Wave reference required';end if;
 insert into sg_wms.waves(warehouse_id,facility_id,reference) values(p_warehouse,(p_data->>'facility_id')::uuid,v_ref) returning id into v_id;
 else
 if p_action in ('pick','pack') then
 select * into al from sg_wms.allocations where warehouse_id=p_warehouse and id=(p_data->>'allocation_id')::uuid;
 if not found then raise exception 'Allocation not found';end if;
 select * into ln from sg_wms.order_lines where warehouse_id=p_warehouse and id=al.line_id;oid:=ln.order_id;
 else oid:=(p_data->>'order_id')::uuid;end if;
 select * into o from sg_wms.orders where warehouse_id=p_warehouse and id=oid for update;
 if not found then raise exception 'Order not found';end if;
 v_id:=oid;
 case p_action
 when 'add_line' then
 if o.status<>'draft' then raise exception 'Draft order required';end if;
 v_item:=(p_data->>'item_id')::uuid;v_qty:=(p_data->>'quantity')::bigint;
 if v_qty is null or v_qty not between 1 and 1000000000 then raise exception 'Positive whole-unit quantity required';end if;
 if not exists(select 1 from sg_wms.items where warehouse_id=p_warehouse and id=v_item and customer_id=o.customer_id) then raise exception 'Item does not belong to order customer';end if;
 insert into sg_wms.order_lines(warehouse_id,order_id,item_id,quantity) values(p_warehouse,oid,v_item,v_qty) returning id into v_id;
 when 'allocate' then
 if o.status<>'draft' then raise exception 'Draft order required';end if;
 if not exists(select 1 from sg_wms.order_lines where warehouse_id=p_warehouse and order_id=oid) then raise exception 'Order has no lines';end if;
 for ln in select * from sg_wms.order_lines where warehouse_id=p_warehouse and order_id=oid order by item_id loop
 v_need:=ln.quantity;
 for candidate in select p.id from sg_wms.lpns p join sg_wms.receipt_lines x on x.warehouse_id=p.warehouse_id and x.id=p.line_id
 join sg_wms.receipts rec on rec.warehouse_id=x.warehouse_id and rec.id=x.receipt_id
 where p.warehouse_id=p_warehouse and x.item_id=ln.item_id and rec.customer_id=o.customer_id and rec.facility_id=o.facility_id
 and p.state='available' and p.retired_at is null and p.quantity>p.reserved and (p.expiry is null or p.expiry>current_date)
 and not exists(select 1 from sg_wms.cycle_counts cc where cc.warehouse_id=p.warehouse_id and cc.lpn_id=p.id and cc.status='pending')
 order by case when o.policy='FEFO' then p.expiry end asc nulls last,p.created_at,p.id loop
 exit when v_need=0;
 select * into lp from sg_wms.lpns where warehouse_id=p_warehouse and id=candidate.id for update;
 -- Recheck after obtaining the lock; concurrent inventory actions may have changed this pallet.
 if not found or lp.state<>'available' or lp.retired_at is not null or lp.quantity<=lp.reserved or (lp.expiry is not null and lp.expiry<=current_date) or exists(select 1 from sg_wms.cycle_counts cc where cc.warehouse_id=p_warehouse and cc.lpn_id=lp.id and cc.status='pending') then continue;end if;
 v_take:=least(v_need,lp.quantity-lp.reserved);
 update sg_wms.lpns set reserved=reserved+v_take,version=version+1 where warehouse_id=p_warehouse and id=lp.id;
 insert into sg_wms.allocations(warehouse_id,line_id,lpn_id,location_id,quantity) values(p_warehouse,ln.id,lp.id,lp.location_id,v_take);
 v_need:=v_need-v_take;
 end loop;
 if v_need>0 then raise exception 'Insufficient eligible stock for item %: % units short',ln.item_id,v_need;end if;
 end loop;
 update sg_wms.orders set status='allocated' where warehouse_id=p_warehouse and id=oid;
 when 'assign_wave' then
 if o.status<>'allocated' then raise exception 'Allocated order required';end if;
 v_wave:=(p_data->>'wave_id')::uuid;
 if not exists(select 1 from sg_wms.waves where warehouse_id=p_warehouse and id=v_wave and facility_id=o.facility_id) then raise exception 'Wave must belong to order facility';end if;
 update sg_wms.orders set wave_id=v_wave where warehouse_id=p_warehouse and id=oid;
 when 'pick' then
 if o.status not in ('allocated','picking') or al.status<>'reserved' then raise exception 'Open pick task required';end if;
 select * into lp from sg_wms.lpns where warehouse_id=p_warehouse and id=al.lpn_id for update;
 if lp.state<>'available' or lp.location_id<>al.location_id or lp.reserved<al.quantity or (lp.expiry is not null and lp.expiry<=current_date) then raise exception 'Reserved stock no longer valid';end if;
 if btrim(p_data->>'lpn_code') is distinct from lp.code or btrim(p_data->>'location_code') is distinct from (select code from sg_wms.locations where warehouse_id=p_warehouse and id=al.location_id)
 or not exists(select 1 from sg_wms.items where warehouse_id=p_warehouse and id=ln.item_id and (sku=btrim(p_data->>'item_scan') or barcode=btrim(p_data->>'item_scan'))) or (p_data->>'quantity')::bigint is distinct from al.quantity then raise exception 'Pick location, LPN, SKU/barcode and exact quantity must match';end if;
 update sg_wms.allocations set status='picked',picked_by=a,picked_at=now() where warehouse_id=p_warehouse and id=al.id;
 update sg_wms.orders set status=case when exists(select 1 from sg_wms.allocations t join sg_wms.order_lines x on x.warehouse_id=t.warehouse_id and x.id=t.line_id where t.warehouse_id=p_warehouse and x.order_id=oid and t.status='reserved') then 'picking' else 'picked' end where warehouse_id=p_warehouse and id=oid;
 v_id:=al.id;
 when 'pack' then
 if o.status not in ('picked','packing') or al.status<>'picked' then raise exception 'Picked order/task required';end if;
 v_code:=nullif(btrim(p_data->>'carton_code'),'');if v_code is null or (o.carton_code is not null and o.carton_code<>v_code) then raise exception 'One consistent carton code required';end if;
 if not exists(select 1 from sg_wms.items where warehouse_id=p_warehouse and id=ln.item_id and (sku=btrim(p_data->>'item_scan') or barcode=btrim(p_data->>'item_scan'))) or (p_data->>'quantity')::bigint is distinct from al.quantity then raise exception 'Pack SKU/barcode and exact quantity must match';end if;
 update sg_wms.allocations set status='packed',packed_by=a,packed_at=now() where warehouse_id=p_warehouse and id=al.id;
 update sg_wms.orders set carton_code=v_code,status=case when exists(select 1 from sg_wms.allocations t join sg_wms.order_lines x on x.warehouse_id=t.warehouse_id and x.id=t.line_id where t.warehouse_id=p_warehouse and x.order_id=oid and t.status='picked') then 'packing' else 'packed' end where warehouse_id=p_warehouse and id=oid;
 v_id:=al.id;
 when 'ship' then
 if o.status<>'packed' then raise exception 'Fully packed order required';end if;
 v_tracking:=nullif(btrim(p_data->>'tracking'),'');v_carrier:=nullif(btrim(p_data->>'carrier'),'');
 if v_tracking is null or v_carrier is null or btrim(p_data->>'carton_code') is distinct from o.carton_code then raise exception 'Carrier, tracking and matching carton scan required';end if;
 v_units:=0;
 for al in select t.* from sg_wms.allocations t join sg_wms.order_lines x on x.warehouse_id=t.warehouse_id and x.id=t.line_id where t.warehouse_id=p_warehouse and x.order_id=oid order by t.lpn_id loop
 if al.status<>'packed' then raise exception 'Unpacked allocation';end if;
 select * into lp from sg_wms.lpns where warehouse_id=p_warehouse and id=al.lpn_id for update;
 if lp.state<>'available' or lp.reserved<al.quantity or lp.quantity<al.quantity or (lp.expiry is not null and lp.expiry<=current_date) then raise exception 'Reserved inventory unavailable for shipment';end if;
 update sg_wms.lpns set quantity=quantity-al.quantity,reserved=reserved-al.quantity,version=version+1,retired_at=case when quantity=al.quantity then now() else null end where warehouse_id=p_warehouse and id=lp.id;
 update sg_wms.allocations set status='shipped' where warehouse_id=p_warehouse and id=al.id;v_units:=v_units+al.quantity;
 end loop;
 if v_units=0 then raise exception 'No shipment units';end if;
 update sg_wms.orders set status='shipped',carrier=v_carrier,tracking=v_tracking,shipped_at=now() where warehouse_id=p_warehouse and id=oid;
 insert into sg_wms.billing_events(warehouse_id,order_id,activity,quantity) values(p_warehouse,oid,'order_shipped',1),(p_warehouse,oid,'units_shipped',v_units),(p_warehouse,oid,'carton_shipped',1);
 when 'cancel' then
 if r<>'admin' then raise exception 'Admin required to cancel' using errcode='42501';end if;
 if o.status not in ('draft','allocated') then raise exception 'Cannot cancel after picking starts';end if;
 if nullif(btrim(p_data->>'reason'),'') is null then raise exception 'Cancellation reason required';end if;
 for al in select t.* from sg_wms.allocations t join sg_wms.order_lines x on x.warehouse_id=t.warehouse_id and x.id=t.line_id where t.warehouse_id=p_warehouse and x.order_id=oid order by t.lpn_id loop
 if al.status<>'reserved' then raise exception 'Allocation already processed';end if;
 update sg_wms.lpns set reserved=reserved-al.quantity,version=version+1 where warehouse_id=p_warehouse and id=al.lpn_id and reserved>=al.quantity;
 if not found then raise exception 'Reservation discrepancy';end if;
 update sg_wms.allocations set status='cancelled' where warehouse_id=p_warehouse and id=al.id;
 end loop;
 update sg_wms.orders set status='cancelled' where warehouse_id=p_warehouse and id=oid;
 else raise exception 'Unsupported outbound action';
 end case;
 end if;
 v_result:=jsonb_build_object('id',v_id,'replayed',false);
 insert into sg_wms.fulfillment_events(warehouse_id,request_id,action,actor,payload,result) values(p_warehouse,req,p_action,a,p_data,v_result);
 return v_result;
end $$;
revoke all on function sg_wms.outbound(text,text,jsonb) from public,anon,authenticated;
grant execute on function sg_wms.outbound(text,text,jsonb) to authenticated;
create function public.sg_wms_outbound(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select sg_wms.outbound(p_warehouse,p_action,p_data);
$$;
revoke all on function public.sg_wms_outbound(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.sg_wms_outbound(text,text,jsonb) to authenticated;
commit;
