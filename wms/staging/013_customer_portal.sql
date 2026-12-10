-- STAGING ONLY: apply after 011_billing.sql. Customer accounts are separate from warehouse members.
begin;
create table sg_wms.customer_members(
 warehouse_id text not null,customer_id uuid not null,user_id uuid not null,role text not null check(role in ('viewer','submitter')),
 primary key(warehouse_id,customer_id,user_id),
 foreign key(warehouse_id,customer_id) references sg_wms.customers(warehouse_id,id));
create table sg_wms.customer_requests(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),customer_id uuid not null,facility_id uuid not null,
 request_id uuid not null,kind text not null check(kind in ('inbound','outbound')),reference text not null,payload jsonb not null,
 status text not null default 'pending' check(status in ('pending','accepted','rejected')),created_by uuid not null,created_at timestamptz not null default now(),
 reviewed_by uuid,reviewed_at timestamptz,review_reason text,operational_id uuid,
 primary key(warehouse_id,id),unique(warehouse_id,customer_id,request_id),unique(warehouse_id,customer_id,kind,reference),
 foreign key(warehouse_id,customer_id) references sg_wms.customers(warehouse_id,id),
 foreign key(warehouse_id,facility_id) references sg_wms.facilities(warehouse_id,id));
-- Explicit facility authorization for portal customers; never expose another customer's locations.
create table sg_wms.customer_facilities(
 warehouse_id text not null,customer_id uuid not null,facility_id uuid not null,
 primary key(warehouse_id,customer_id,facility_id),
 foreign key(warehouse_id,customer_id) references sg_wms.customers(warehouse_id,id),
 foreign key(warehouse_id,facility_id) references sg_wms.facilities(warehouse_id,id));
do $$ declare t text;begin foreach t in array array['customer_members','customer_requests','customer_facilities'] loop
 execute format('alter table sg_wms.%I enable row level security',t);
 execute format('revoke all on sg_wms.%I from public,anon,authenticated',t);
end loop;end $$;
create function sg_wms.customer_portal(p_warehouse text,p_customer uuid,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid();r text;v_id uuid;v_fac uuid;v_req uuid;v_ref text;v_kind text;v_lines jsonb;v_line jsonb;v_qty bigint;v_item uuid;v_role text;
 existing sg_wms.customer_requests%rowtype;review sg_wms.customer_requests%rowtype;v_result jsonb;v_reason text;
begin
 if a is null then raise exception 'Authentication required' using errcode='42501';end if;
 if p_action='accounts' then
 return (select coalesce(jsonb_agg(jsonb_build_object('warehouse_id',m.warehouse_id,'customer_id',m.customer_id,'customer',c.name,'role',m.role)),'[]') from sg_wms.customer_members m join sg_wms.customers c on c.warehouse_id=m.warehouse_id and c.id=m.customer_id where m.user_id=a);
 end if;
 if p_action in ('admin_queue','grant_member','revoke_member','allow_facility','review') then
 if not exists(select 1 from sg_wms.members where warehouse_id=p_warehouse and user_id=a and role='admin') then raise exception 'Warehouse admin required' using errcode='42501';end if;
 if p_action='admin_queue' then return jsonb_build_object(
 'requests',(select coalesce(jsonb_agg(to_jsonb(t) order by created_at desc),'[]') from sg_wms.customer_requests t where warehouse_id=p_warehouse),
 'members',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from sg_wms.customer_members t where warehouse_id=p_warehouse),
 'facilities',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from sg_wms.customer_facilities t where warehouse_id=p_warehouse));end if;
 if p_action='grant_member' then
 v_id:=(p_data->>'user_id')::uuid;v_role:=p_data->>'role';
 if v_id is null or v_role not in ('viewer','submitter') then raise exception 'Valid user ID and role required';end if;
 -- Auth provisioning is external; refuse any identity that already has warehouse membership.
 if exists(select 1 from sg_wms.members where user_id=v_id) then raise exception 'Use a separate customer identity';end if;
 insert into sg_wms.customer_members(warehouse_id,customer_id,user_id,role) values(p_warehouse,p_customer,v_id,v_role)
 on conflict(warehouse_id,customer_id,user_id) do update set role=excluded.role;return jsonb_build_object('ok',true);
 elsif p_action='revoke_member' then
 delete from sg_wms.customer_members where warehouse_id=p_warehouse and customer_id=p_customer and user_id=(p_data->>'user_id')::uuid;return jsonb_build_object('ok',true);
 elsif p_action='allow_facility' then
 insert into sg_wms.customer_facilities values(p_warehouse,p_customer,(p_data->>'facility_id')::uuid) on conflict do nothing;return jsonb_build_object('ok',true);
 else
 select * into review from sg_wms.customer_requests where warehouse_id=p_warehouse and id=(p_data->>'id')::uuid for update;
 if not found then raise exception 'Request not found';end if;
 if review.status<>'pending' then return jsonb_build_object('status',review.status,'operational_id',review.operational_id,'replayed',true);end if;
 v_reason:=nullif(btrim(p_data->>'reason'),'');
 if p_data->>'decision'='reject' then
 if v_reason is null then raise exception 'Rejection reason required';end if;
 update sg_wms.customer_requests set status='rejected',reviewed_by=a,reviewed_at=now(),review_reason=v_reason where warehouse_id=p_warehouse and id=review.id;
 return jsonb_build_object('status','rejected');
 elsif p_data->>'decision'='accept' then
 if not exists(select 1 from sg_wms.customer_facilities where warehouse_id=p_warehouse and customer_id=review.customer_id and facility_id=review.facility_id) then raise exception 'Facility not authorized';end if;
 if review.kind='inbound' then
 v_result:=sg_wms.inbound(p_warehouse,'create_receipt',jsonb_build_object('request_id',gen_random_uuid(),'customer_id',review.customer_id,'facility_id',review.facility_id,'reference',review.reference,'appointment_at',review.payload->>'appointment_at'));
 else
 v_result:=sg_wms.outbound(p_warehouse,'create_order',jsonb_build_object('request_id',gen_random_uuid(),'customer_id',review.customer_id,'facility_id',review.facility_id,'reference',review.reference,'ship_to',review.payload->>'ship_to','ship_by',review.payload->>'ship_by','policy',review.payload->>'policy'));
 end if;
 v_id:=(v_result->>'id')::uuid;
 for v_line in select value from jsonb_array_elements(review.payload->'lines') loop
 if review.kind='inbound' then perform sg_wms.inbound(p_warehouse,'add_line',jsonb_build_object('request_id',gen_random_uuid(),'receipt_id',v_id,'item_id',v_line->>'item_id','expected',v_line->>'quantity'));
 else perform sg_wms.outbound(p_warehouse,'add_line',jsonb_build_object('request_id',gen_random_uuid(),'order_id',v_id,'item_id',v_line->>'item_id','quantity',v_line->>'quantity'));end if;
 end loop;
 update sg_wms.customer_requests set status='accepted',reviewed_by=a,reviewed_at=now(),operational_id=v_id where warehouse_id=p_warehouse and id=review.id;
 return jsonb_build_object('status','accepted','operational_id',v_id);
 else raise exception 'Accept or reject required';end if;
 end if;
 end if;
 select role into r from sg_wms.customer_members where warehouse_id=p_warehouse and customer_id=p_customer and user_id=a;
 if r is null then raise exception 'Customer access denied' using errcode='42501';end if;
 if p_action='snapshot' then return jsonb_build_object('role',r,
 'customer',(select name from sg_wms.customers where warehouse_id=p_warehouse and id=p_customer),
 'items',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'sku',sku,'name',name,'uom',uom) order by sku),'[]') from sg_wms.items where warehouse_id=p_warehouse and customer_id=p_customer),
 'facilities',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'code',f.code,'name',f.name)),'[]') from sg_wms.customer_facilities cf join sg_wms.facilities f on f.warehouse_id=cf.warehouse_id and f.id=cf.facility_id where cf.warehouse_id=p_warehouse and cf.customer_id=p_customer),
 'inventory',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (
 select i.sku,i.uom,rec.facility_id,p.lot,p.expiry,p.state,sum(p.quantity) quantity,sum(p.reserved) reserved
 from sg_wms.lpns p join sg_wms.receipt_lines x on x.warehouse_id=p.warehouse_id and x.id=p.line_id
 join sg_wms.receipts rec on rec.warehouse_id=x.warehouse_id and rec.id=x.receipt_id join sg_wms.items i on i.warehouse_id=x.warehouse_id and i.id=x.item_id
 where p.warehouse_id=p_warehouse and rec.customer_id=p_customer and p.retired_at is null group by i.sku,i.uom,rec.facility_id,p.lot,p.expiry,p.state)t),
 'untracked',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (select i.sku,i.uom,l.facility_id,sum(b.qty) quantity from sg_wms.balances b join sg_wms.items i on i.warehouse_id=b.warehouse_id and i.id=b.item_id join sg_wms.locations l on l.warehouse_id=b.warehouse_id and l.id=b.location_id where b.warehouse_id=p_warehouse and i.customer_id=p_customer and b.qty>0 group by i.sku,i.uom,l.facility_id)t),
 'receipts',(select coalesce(jsonb_agg(jsonb_build_object('reference',x.reference,'status',x.status,'appointment_at',x.appointment_at,'expected',(select coalesce(sum(l.expected),0) from sg_wms.receipt_lines l where l.warehouse_id=x.warehouse_id and l.receipt_id=x.id),'received',(select coalesce(sum(l.received),0) from sg_wms.receipt_lines l where l.warehouse_id=x.warehouse_id and l.receipt_id=x.id))),'[]') from sg_wms.receipts x where x.warehouse_id=p_warehouse and x.customer_id=p_customer),
 'orders',(select coalesce(jsonb_agg(jsonb_build_object('reference',o.reference,'status',o.status,'ship_by',o.ship_by,'carrier',o.carrier,'tracking',o.tracking,'shipped_at',o.shipped_at)),'[]') from sg_wms.orders o where o.warehouse_id=p_warehouse and o.customer_id=p_customer),
 'invoices',(select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'period_start',v.period_start,'period_end',v.period_end,'total',v.total,'currency',v.currency,'lines',(select coalesce(jsonb_agg(jsonb_build_object('description',l.description,'service_date',l.service_date,'quantity',l.quantity,'rate',l.rate,'amount',l.amount)),'[]') from sg_wms.invoice_lines l where l.warehouse_id=v.warehouse_id and l.invoice_id=v.id))),'[]') from sg_wms.invoices v where v.warehouse_id=p_warehouse and v.customer_id=p_customer and v.status='approved'),
 'requests',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'kind',t.kind,'reference',t.reference,'status',t.status,'review_reason',t.review_reason,'created_at',t.created_at)),'[]') from sg_wms.customer_requests t where t.warehouse_id=p_warehouse and t.customer_id=p_customer));end if;
 if p_action<>'submit' or r<>'submitter' then raise exception 'Submitter permission required' using errcode='42501';end if;
 v_req:=(p_data->>'request_id')::uuid;v_fac:=(p_data->>'facility_id')::uuid;v_ref:=nullif(btrim(p_data->>'reference'),'');v_kind:=p_data->>'kind';v_lines:=p_data->'lines';
 if v_req is null or v_ref is null or length(v_ref)>100 or v_kind is null or v_kind not in ('inbound','outbound') or jsonb_typeof(v_lines) is distinct from 'array' then raise exception 'Valid request required';end if;
 if jsonb_array_length(v_lines) not between 1 and 100 then raise exception 'Request requires 1–100 lines';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_warehouse||':'||p_customer::text||':'||v_req::text,0));
 select * into existing from sg_wms.customer_requests where warehouse_id=p_warehouse and customer_id=p_customer and request_id=v_req;
 if found then if existing.created_by<>a or existing.payload<>p_data then raise exception 'Request ID already used';end if;return jsonb_build_object('id',existing.id,'status',existing.status,'replayed',true);end if;
 if not exists(select 1 from sg_wms.customer_facilities where warehouse_id=p_warehouse and customer_id=p_customer and facility_id=v_fac) then raise exception 'Facility not authorized';end if;
 if v_kind='outbound' and (nullif(btrim(p_data->>'ship_to'),'') is null or coalesce(p_data->>'policy','') not in ('FIFO','FEFO')) then raise exception 'Ship-to and allocation policy required';end if;
 for v_line in select value from jsonb_array_elements(v_lines) loop
 v_item:=(v_line->>'item_id')::uuid;v_qty:=(v_line->>'quantity')::bigint;
 if v_qty is null or v_qty not between 1 and 1000000000 or not exists(select 1 from sg_wms.items where warehouse_id=p_warehouse and customer_id=p_customer and id=v_item) then raise exception 'Invalid SKU or quantity';end if;
 end loop;
 if (select count(distinct x->>'item_id') from jsonb_array_elements(v_lines) x)<>jsonb_array_length(v_lines) then raise exception 'Duplicate SKU lines';end if;
 insert into sg_wms.customer_requests(warehouse_id,customer_id,facility_id,request_id,kind,reference,payload,created_by)
 values(p_warehouse,p_customer,v_fac,v_req,v_kind,v_ref,p_data,a) returning id into v_id;
 return jsonb_build_object('id',v_id,'status','pending','replayed',false);
end $$;
revoke all on function sg_wms.customer_portal(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function sg_wms.customer_portal(text,uuid,text,jsonb) to authenticated;
create function public.sg_wms_customer_portal(p_warehouse text,p_customer uuid,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select sg_wms.customer_portal(p_warehouse,p_customer,p_action,p_data);
$$;
revoke all on function public.sg_wms_customer_portal(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.sg_wms_customer_portal(text,uuid,text,jsonb) to authenticated;
commit;
