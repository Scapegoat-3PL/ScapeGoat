-- STAGING ONLY: billing foundation, apply after 009_smartscan.sql.
begin;
create table sg_wms.rate_versions(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),customer_id uuid not null,
 activity text not null check(activity in ('order_shipped','units_shipped','carton_shipped','lpn_received','units_received','pallet_day','manual_vas','manual_packaging','manual_freight','manual_returns','manual_accessorial')),
 description text not null,rate numeric(14,6) not null check(rate>=0 and rate<100000000),
 effective_from date not null,contract_reference text not null,approved_by uuid not null,created_at timestamptz not null default now(),
 primary key(warehouse_id,id),unique(warehouse_id,customer_id,activity,effective_from),
 foreign key(warehouse_id,customer_id) references sg_wms.customers(warehouse_id,id));
create table sg_wms.extra_billing_activity(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),customer_id uuid not null,
 activity text not null check(activity in ('pallet_day','manual_vas','manual_packaging','manual_freight','manual_returns','manual_accessorial')),
 source_key text not null,service_date date not null,quantity numeric(14,4) not null check(quantity>0),
 description text not null,actor uuid not null,created_at timestamptz not null default now(),
 primary key(warehouse_id,id),unique(warehouse_id,source_key),
 foreign key(warehouse_id,customer_id) references sg_wms.customers(warehouse_id,id));
create table sg_wms.invoices(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),customer_id uuid not null,
 period_start date not null,period_end date not null check(period_end>=period_start),
 status text not null default 'draft' check(status in ('draft','approved','void')),
 total numeric(18,2) not null default 0,currency text not null default 'USD' check(currency='USD'),
 created_by uuid not null,created_at timestamptz not null default now(),approved_by uuid,approved_at timestamptz,
 primary key(warehouse_id,id),foreign key(warehouse_id,customer_id) references sg_wms.customers(warehouse_id,id));
create table sg_wms.invoice_lines(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),invoice_id uuid not null,
 source_key text not null,service_date date not null,activity text not null,description text not null,quantity numeric(14,4) not null,
 rate_id uuid not null,rate numeric(14,6) not null,amount numeric(18,2) not null,
 primary key(warehouse_id,id),unique(warehouse_id,source_key),
 foreign key(warehouse_id,invoice_id) references sg_wms.invoices(warehouse_id,id),
 foreign key(warehouse_id,rate_id) references sg_wms.rate_versions(warehouse_id,id));
create table sg_wms.billing_audit(
 warehouse_id text not null,request_id uuid not null,action text not null,actor uuid not null,payload jsonb not null,result jsonb not null,
 created_at timestamptz not null default now(),primary key(warehouse_id,request_id));
do $$ declare t text;begin foreach t in array array['rate_versions','extra_billing_activity','invoices','invoice_lines','billing_audit'] loop
 execute format('alter table sg_wms.%I enable row level security',t);
 execute format('revoke all on sg_wms.%I from public,anon,authenticated',t);
end loop;end $$;
-- Private view: operational facts, independent of pricing. Receive events are immutable, so splits do not inflate receipts.
create view sg_wms.billable_sources with (security_invoker=true) as
 select b.warehouse_id,o.customer_id,'ship:'||b.id::text source_key,(b.created_at at time zone 'UTC')::date service_date,b.activity,b.quantity::numeric quantity,o.reference description
 from sg_wms.billing_events b join sg_wms.orders o on o.warehouse_id=b.warehouse_id and o.id=b.order_id
 union all
 select e.warehouse_id,r.customer_id,'receive:'||e.request_id::text||':'||v.activity,(e.created_at at time zone 'UTC')::date,v.activity,v.quantity,r.reference
 from sg_wms.inbound_events e join sg_wms.receipt_lines l on l.warehouse_id=e.warehouse_id and l.id=(case when e.action='receive' then e.payload->>'line_id' end)::uuid
 join sg_wms.receipts r on r.warehouse_id=l.warehouse_id and r.id=l.receipt_id
 cross join lateral (values ('lpn_received',1::numeric),('units_received',(case when e.action='receive' then e.payload->>'quantity' end)::numeric)) v(activity,quantity)
 where e.action='receive'
 union all
 select warehouse_id,customer_id,source_key,service_date,activity,quantity,description from sg_wms.extra_billing_activity;
revoke all on sg_wms.billable_sources from public,anon,authenticated;
create function sg_wms.billing(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid();r text;req uuid;prior sg_wms.billing_audit%rowtype;v_customer uuid;v_id uuid;v_from date;v_to date;
 v_activity text;v_desc text;v_rate numeric;v_qty numeric;v_contract text;v_day date:=(now() at time zone 'UTC')::date;v_result jsonb;
 inv sg_wms.invoices%rowtype;src record;rv sg_wms.rate_versions%rowtype;v_total numeric:=0;v_count bigint:=0;
begin
 select role into r from sg_wms.members where warehouse_id=p_warehouse and user_id=a;
 if a is null or r is distinct from 'admin' then raise exception 'Billing requires WMS administrator' using errcode='42501';end if;
 if p_action='snapshot' then return jsonb_build_object(
 'rates',(select coalesce(jsonb_agg(to_jsonb(t) order by effective_from desc),'[]') from sg_wms.rate_versions t where warehouse_id=p_warehouse),
 'invoices',(select coalesce(jsonb_agg(to_jsonb(t) order by created_at desc),'[]') from sg_wms.invoices t where warehouse_id=p_warehouse),
 'lines',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from sg_wms.invoice_lines t where warehouse_id=p_warehouse),
 'unbilled',(select coalesce(jsonb_agg(to_jsonb(t) order by service_date,source_key),'[]') from (
 select s.*,rate_match.id rate_id,rate_match.rate,round(s.quantity*rate_match.rate,2) amount from sg_wms.billable_sources s
 left join lateral(select x.id,x.rate from sg_wms.rate_versions x where x.warehouse_id=s.warehouse_id and x.customer_id=s.customer_id and x.activity=s.activity and x.effective_from<=s.service_date order by x.effective_from desc limit 1)rate_match on true
 where s.warehouse_id=p_warehouse and not exists(select 1 from sg_wms.invoice_lines il where il.warehouse_id=s.warehouse_id and il.source_key=s.source_key))t),
 'audit',(select coalesce(jsonb_agg(to_jsonb(t) order by created_at desc),'[]') from (select * from sg_wms.billing_audit where warehouse_id=p_warehouse order by created_at desc limit 100)t));end if;
 req:=(p_data->>'request_id')::uuid;if req is null then raise exception 'Request ID required';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_warehouse||':billing',0));
 select * into prior from sg_wms.billing_audit where warehouse_id=p_warehouse and request_id=req;
 if found then if prior.actor<>a or prior.action<>p_action or prior.payload<>p_data then raise exception 'Request ID already used';end if;return prior.result||jsonb_build_object('replayed',true);end if;
 v_customer:=(p_data->>'customer_id')::uuid;v_activity:=p_data->>'activity';v_desc:=nullif(btrim(p_data->>'description'),'');
 if p_action in ('set_rate','manual','draft_invoice') then
 if not exists(select 1 from sg_wms.customers where warehouse_id=p_warehouse and id=v_customer) then raise exception 'Customer not found';end if;end if;
 if p_action='set_rate' then
 v_rate:=(p_data->>'rate')::numeric;v_from:=(p_data->>'effective_from')::date;v_contract:=nullif(btrim(p_data->>'contract_reference'),'');
 if v_rate is null or v_rate<0 or v_rate>=100000000 or v_rate<>round(v_rate,6) or v_desc is null or v_contract is null or v_from is null then raise exception 'Valid rate, description, contract reference and effective date required';end if;
 -- Rates are immutable; new dates create new versions. Never rewrite invoiced charges.
 insert into sg_wms.rate_versions(warehouse_id,customer_id,activity,description,rate,effective_from,contract_reference,approved_by)
 values(p_warehouse,v_customer,v_activity,v_desc,v_rate,v_from,v_contract,a) returning id into v_id;
 elsif p_action='manual' then
 v_qty:=(p_data->>'quantity')::numeric;v_from:=(p_data->>'service_date')::date;
 if v_activity not in ('manual_vas','manual_packaging','manual_freight','manual_returns','manual_accessorial') or v_qty is null or v_qty<=0 or v_qty>=1000000000 or v_qty<>round(v_qty,4) or v_desc is null or v_from is null or v_from>v_day then raise exception 'Valid manual activity, quantity, date and description required';end if;
 insert into sg_wms.extra_billing_activity(warehouse_id,customer_id,activity,source_key,service_date,quantity,description,actor)
 values(p_warehouse,v_customer,v_activity,'manual:'||req::text,v_from,v_qty,v_desc,a) returning id into v_id;
 elsif p_action='capture_storage' then
 -- One warehouse-wide current UTC-day observation; never fabricate historical occupancy.
 -- A separate capture log prevents late receipts changing the same day's observation.
 if exists(select 1 from sg_wms.billing_audit where warehouse_id=p_warehouse and action='capture_storage' and (created_at at time zone 'UTC')::date=v_day) then raise exception 'Storage already captured today';end if;
 insert into sg_wms.extra_billing_activity(warehouse_id,customer_id,activity,source_key,service_date,quantity,description,actor)
 select p_warehouse,r.customer_id,'pallet_day','storage:'||r.customer_id::text||':'||v_day::text,v_day,count(*),'Active put-away LPNs at daily observation',a
 from sg_wms.lpns p join sg_wms.receipt_lines x on x.warehouse_id=p.warehouse_id and x.id=p.line_id
 join sg_wms.receipts r on r.warehouse_id=x.warehouse_id and r.id=x.receipt_id
 where p.warehouse_id=p_warehouse and p.retired_at is null and p.state='available' group by r.customer_id;
 get diagnostics v_count=row_count;
 elsif p_action='draft_invoice' then
 v_from:=(p_data->>'period_start')::date;v_to:=(p_data->>'period_end')::date;
 if v_from is null or v_to is null or v_to<v_from or v_to>v_day then raise exception 'Valid inclusive billing period required';end if;
 insert into sg_wms.invoices(warehouse_id,customer_id,period_start,period_end,created_by)
 values(p_warehouse,v_customer,v_from,v_to,a) returning id into v_id;
 for src in select s.* from sg_wms.billable_sources s where s.warehouse_id=p_warehouse and s.customer_id=v_customer and s.service_date between v_from and v_to and not exists(select 1 from sg_wms.invoice_lines il where il.warehouse_id=s.warehouse_id and il.source_key=s.source_key) order by s.service_date,s.source_key loop
 select * into rv from sg_wms.rate_versions where warehouse_id=p_warehouse and customer_id=v_customer and activity=src.activity and effective_from<=src.service_date order by effective_from desc limit 1;
 if not found then raise exception 'Missing approved rate for % on %; invoice not created',src.activity,src.service_date;end if;
 v_rate:=round(src.quantity*rv.rate,2);
 insert into sg_wms.invoice_lines(warehouse_id,invoice_id,source_key,service_date,activity,description,quantity,rate_id,rate,amount)
 values(p_warehouse,v_id,src.source_key,src.service_date,src.activity,rv.description||' · '||src.description,src.quantity,rv.id,rv.rate,v_rate);
 v_total:=v_total+v_rate;v_count:=v_count+1;
 end loop;
 if v_count=0 then raise exception 'No unbilled activity in period';end if;
 update sg_wms.invoices set total=v_total where warehouse_id=p_warehouse and id=v_id;
 elsif p_action='void_draft' then
 v_id:=(p_data->>'invoice_id')::uuid;
 select * into inv from sg_wms.invoices where warehouse_id=p_warehouse and id=v_id for update;
 if not found or inv.status<>'draft' or nullif(btrim(p_data->>'reason'),'') is null then raise exception 'Draft invoice and void reason required';end if;
 -- Preserve the original line details in the audit result before releasing their source keys.
 select coalesce(jsonb_agg(to_jsonb(t)),'[]') into v_result from sg_wms.invoice_lines t where warehouse_id=p_warehouse and invoice_id=v_id;
 delete from sg_wms.invoice_lines where warehouse_id=p_warehouse and invoice_id=v_id;
 update sg_wms.invoices set status='void' where warehouse_id=p_warehouse and id=v_id;
 elsif p_action='approve_invoice' then
 v_id:=(p_data->>'invoice_id')::uuid;
 select * into inv from sg_wms.invoices where warehouse_id=p_warehouse and id=v_id for update;
 if not found or inv.status<>'draft' then raise exception 'Draft invoice required';end if;
 update sg_wms.invoices set status='approved',approved_at=now(),approved_by=a where warehouse_id=p_warehouse and id=v_id;v_total:=inv.total;
 else raise exception 'Unsupported billing action';end if;
 v_result:=jsonb_build_object('id',v_id,'count',v_count,'total',v_total,'replayed',false)||case when p_action='void_draft' then jsonb_build_object('voided_lines',v_result) else '{}'::jsonb end;
 insert into sg_wms.billing_audit(warehouse_id,request_id,action,actor,payload,result) values(p_warehouse,req,p_action,a,p_data,v_result);
 return v_result;
end $$;
revoke all on function sg_wms.billing(text,text,jsonb) from public,anon,authenticated;
grant execute on function sg_wms.billing(text,text,jsonb) to authenticated;
create function public.sg_wms_billing(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select sg_wms.billing(p_warehouse,p_action,p_data);
$$;
revoke all on function public.sg_wms_billing(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.sg_wms_billing(text,text,jsonb) to authenticated;
commit;
