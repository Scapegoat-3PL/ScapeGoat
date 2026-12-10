-- Staging only. Apply after 001_foundation.sql. LPN stock is separate from legacy untracked balances.
begin;
create table sg_wms.receipts(
 warehouse_id text not null,id uuid not null default gen_random_uuid(), customer_id uuid not null,facility_id uuid not null,
 reference text not null, appointment_at timestamptz,status text not null default 'open' check(status in ('open','closed')),
 closed_reason text, created_at timestamptz not null default now(), closed_at timestamptz,
 primary key(warehouse_id,id),unique(warehouse_id,customer_id,reference),
 foreign key(warehouse_id,customer_id) references sg_wms.customers(warehouse_id,id),
 foreign key(warehouse_id,facility_id) references sg_wms.facilities(warehouse_id,id));
create table sg_wms.receipt_lines(
 warehouse_id text not null,id uuid not null default gen_random_uuid(), receipt_id uuid not null,item_id uuid not null,
 expected bigint not null check(expected>0),received bigint not null default 0 check(received>=0 and received<=expected),
 primary key(warehouse_id,id),unique(warehouse_id,receipt_id,item_id),
 foreign key(warehouse_id,receipt_id) references sg_wms.receipts(warehouse_id,id),
 foreign key(warehouse_id,item_id) references sg_wms.items(warehouse_id,id));
create table sg_wms.lpns(
 warehouse_id text not null,id uuid not null default gen_random_uuid(), line_id uuid not null,code text not null,
 quantity bigint not null check(quantity>0),lot text,expiry date,
 state text not null check(state in ('dock','hold','available')),location_id uuid,
 created_at timestamptz not null default now(),primary key(warehouse_id,id),unique(warehouse_id,code),
 foreign key(warehouse_id,line_id) references sg_wms.receipt_lines(warehouse_id,id),
 foreign key(warehouse_id,location_id) references sg_wms.locations(warehouse_id,id),
 check((state='available' and location_id is not null) or (state in ('dock','hold') and location_id is null)));
create table sg_wms.inbound_events(
 warehouse_id text not null,request_id uuid not null,action text not null,actor uuid not null,
 payload jsonb not null,result jsonb not null,created_at timestamptz not null default now(),
 primary key(warehouse_id,request_id));
do $$ declare t text;begin foreach t in array array['receipts','receipt_lines','lpns','inbound_events'] loop
 execute format('alter table sg_wms.%I enable row level security',t);
 execute format('revoke all on sg_wms.%I from public,anon,authenticated',t);
end loop;end $$;
create function sg_wms.inbound(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=auth.uid();r text;rid uuid;req uuid;ln sg_wms.receipt_lines%rowtype;rec sg_wms.receipts%rowtype;
 lp sg_wms.lpns%rowtype;old sg_wms.inbound_events%rowtype;v_id uuid;v_qty bigint;v_code text;v_result jsonb;v_loc uuid;v_state text;v_reason text;
begin
 select role into r from sg_wms.members where warehouse_id=p_warehouse and user_id=actor_id;
 if actor_id is null or r is null then raise exception 'WMS access not enabled' using errcode='42501';end if;
 if p_action='snapshot' then return jsonb_build_object('role',r,
 'receipts',(select coalesce(jsonb_agg(to_jsonb(t) order by created_at desc),'[]') from sg_wms.receipts t where warehouse_id=p_warehouse),
 'lines',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from sg_wms.receipt_lines t where warehouse_id=p_warehouse),
 'lpns',(select coalesce(jsonb_agg(to_jsonb(t) order by created_at desc),'[]') from sg_wms.lpns t where warehouse_id=p_warehouse),
 'events',(select coalesce(jsonb_agg(to_jsonb(t) order by created_at desc),'[]') from (select * from sg_wms.inbound_events where warehouse_id=p_warehouse order by created_at desc limit 100)t));end if;
 if r='viewer' then raise exception 'Read-only role' using errcode='42501';end if;
 req:=(p_data->>'request_id')::uuid;if req is null then raise exception 'Request ID required';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_warehouse||':inbound:'||req::text,0));
 select * into old from sg_wms.inbound_events where warehouse_id=p_warehouse and request_id=req;
 if found then
 if old.actor<>actor_id or old.action<>p_action or old.payload<>p_data then raise exception 'Request ID already used';end if;
 return old.result||jsonb_build_object('replayed',true);end if;
 if p_action='create_receipt' then
 v_code:=nullif(btrim(p_data->>'reference'),'');if v_code is null then raise exception 'Reference required';end if;
 insert into sg_wms.receipts(warehouse_id,customer_id,facility_id,reference,appointment_at)
 values(p_warehouse,(p_data->>'customer_id')::uuid,(p_data->>'facility_id')::uuid,v_code,nullif(p_data->>'appointment_at','')::timestamptz) returning id into v_id;
 elsif p_action in ('add_line','receive','close') then
 if p_action='receive' then
 select * into ln from sg_wms.receipt_lines where warehouse_id=p_warehouse and id=(p_data->>'line_id')::uuid;
 if not found then raise exception 'Receipt line not found';end if;rid:=ln.receipt_id;
 else rid:=(p_data->>'receipt_id')::uuid;end if;
 select * into rec from sg_wms.receipts where warehouse_id=p_warehouse and id=rid for update;
 if not found or rec.status<>'open' then raise exception 'Open receipt required';end if;
 if p_action='add_line' then
 v_qty:=(p_data->>'expected')::bigint;
 if v_qty is null or v_qty not between 1 and 1000000000 then raise exception 'Positive expected quantity required';end if;
 if not exists(select 1 from sg_wms.items where warehouse_id=p_warehouse and id=(p_data->>'item_id')::uuid and customer_id=rec.customer_id) then raise exception 'Item does not belong to receipt customer';end if;
 insert into sg_wms.receipt_lines(warehouse_id,receipt_id,item_id,expected) values(p_warehouse,rid,(p_data->>'item_id')::uuid,v_qty) returning id into v_id;
 elsif p_action='receive' then
 v_qty:=(p_data->>'quantity')::bigint;
 if v_qty is null or v_qty not between 1 and 1000000000 then raise exception 'Positive received quantity required';end if;
 update sg_wms.receipt_lines set received=received+v_qty where warehouse_id=p_warehouse and id=ln.id and received+v_qty<=expected;
 if not found then raise exception 'Over-receipt is not allowed';end if;
 v_state:=case when coalesce((p_data->>'hold')::boolean,false) then 'hold' else 'dock' end;
 if v_state='hold' and nullif(btrim(p_data->>'reason'),'') is null then raise exception 'Hold reason required';end if;
 v_id:=gen_random_uuid();v_code:='LPN-'||upper(replace(v_id::text,'-',''));
 insert into sg_wms.lpns(warehouse_id,id,line_id,code,quantity,lot,expiry,state)
 values(p_warehouse,v_id,ln.id,v_code,v_qty,nullif(btrim(p_data->>'lot'),''),nullif(p_data->>'expiry','')::date,v_state);
 else
 if r<>'admin' then raise exception 'Admin required to close receipt' using errcode='42501';end if;
 if not exists(select 1 from sg_wms.receipt_lines where warehouse_id=p_warehouse and receipt_id=rid) then raise exception 'Receipt has no lines';end if;
 v_reason:=nullif(btrim(p_data->>'reason'),'');
 if exists(select 1 from sg_wms.receipt_lines where warehouse_id=p_warehouse and receipt_id=rid and received<expected) and v_reason is null then raise exception 'Short receipt requires discrepancy reason';end if;
 update sg_wms.receipts set status='closed',closed_at=now(),closed_reason=v_reason where warehouse_id=p_warehouse and id=rid;v_id:=rid;
 end if;
 elsif p_action in ('release','hold','putaway') then
 select * into lp from sg_wms.lpns where warehouse_id=p_warehouse and id=(p_data->>'lpn_id')::uuid for update;
 if not found then raise exception 'LPN not found';end if;
 v_id:=lp.id;v_reason:=nullif(btrim(p_data->>'reason'),'');
 if p_action='release' then
 if r<>'admin' then raise exception 'Admin required to release hold' using errcode='42501';end if;
 if lp.state<>'hold' or v_reason is null then raise exception 'Held LPN and release reason required';end if;
 update sg_wms.lpns set state='dock' where warehouse_id=p_warehouse and id=lp.id;
 elsif p_action='hold' then
 if lp.state<>'dock' or v_reason is null then raise exception 'Dock LPN and hold reason required';end if;
 update sg_wms.lpns set state='hold' where warehouse_id=p_warehouse and id=lp.id;
 else
 if lp.state<>'dock' then raise exception 'Only released dock inventory can be put away';end if;
 v_loc:=(p_data->>'location_id')::uuid;
 if not exists(select 1 from sg_wms.locations l join sg_wms.receipt_lines x on x.warehouse_id=l.warehouse_id and x.id=lp.line_id join sg_wms.receipts a on a.warehouse_id=x.warehouse_id and a.id=x.receipt_id and a.facility_id=l.facility_id where l.warehouse_id=p_warehouse and l.id=v_loc) then raise exception 'Location must belong to receipt facility';end if;
 update sg_wms.lpns set state='available',location_id=v_loc where warehouse_id=p_warehouse and id=lp.id;
 end if;
 else raise exception 'Unsupported inbound action';end if;
 v_result:=jsonb_build_object('id',v_id,'replayed',false);
 if p_action='receive' then v_result:=v_result||jsonb_build_object('lpn',v_code);end if;
 insert into sg_wms.inbound_events(warehouse_id,request_id,action,actor,payload,result) values(p_warehouse,req,p_action,actor_id,p_data,v_result);
 return v_result;
end $$;
revoke all on function sg_wms.inbound(text,text,jsonb) from public,anon,authenticated;
grant execute on function sg_wms.inbound(text,text,jsonb) to authenticated;
create function public.sg_wms_inbound(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select sg_wms.inbound(p_warehouse,p_action,p_data);
$$;
revoke all on function public.sg_wms_inbound(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.sg_wms_inbound(text,text,jsonb) to authenticated;
commit;
