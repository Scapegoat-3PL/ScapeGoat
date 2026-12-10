-- STAGING ONLY. Labor cost and contribution are management estimates, not payroll or GAAP.
begin;
create table sg_wms.labor_rates(
 warehouse_id text not null,user_id uuid not null,effective_from date not null,loaded_hourly numeric(12,4) not null check(loaded_hourly>=0 and loaded_hourly<10000),approved_by uuid not null,
 primary key(warehouse_id,user_id,effective_from),foreign key(warehouse_id,user_id) references sg_wms.members(warehouse_id,user_id));
create table sg_wms.labor_sessions(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),user_id uuid not null,customer_id uuid,facility_id uuid not null,
 activity text not null check(activity in ('receive','putaway','pick','pack','ship','move','count','vas','indirect')),
 started_at timestamptz not null,ended_at timestamptz,status text not null default 'open' check(status in ('open','pending','approved','rejected')),
 loaded_hourly numeric(12,4),reviewed_by uuid,review_reason text,reviewed_at timestamptz,
 primary key(warehouse_id,id),foreign key(warehouse_id,user_id) references sg_wms.members(warehouse_id,user_id),
 foreign key(warehouse_id,customer_id) references sg_wms.customers(warehouse_id,id),
 foreign key(warehouse_id,facility_id) references sg_wms.facilities(warehouse_id,id),
 check((activity='indirect' and customer_id is null) or (activity<>'indirect' and customer_id is not null)),
 check((status='open' and ended_at is null) or (status<>'open' and ended_at>started_at)),
 check(status<>'approved' or loaded_hourly is not null));
create unique index labor_one_open on sg_wms.labor_sessions(user_id) where status='open';
create table sg_wms.direct_costs(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),customer_id uuid not null,service_date date not null,
 category text not null check(category in ('freight','packaging','supplies','equipment','other_direct')),
 reference text not null,amount numeric(14,2) not null check(amount>0),description text not null,recorded_by uuid not null,
 primary key(warehouse_id,id),unique(warehouse_id,customer_id,category,reference),
 foreign key(warehouse_id,customer_id) references sg_wms.customers(warehouse_id,id));
create table sg_wms.rpp_targets(
 warehouse_id text not null,customer_id uuid not null,effective_from date not null,quoted_rpp numeric(12,2) not null check(quoted_rpp>=0),
 target_rpp numeric(12,2) not null check(target_rpp>=0),reference text not null,approved_by uuid not null,
 primary key(warehouse_id,customer_id,effective_from),foreign key(warehouse_id,customer_id) references sg_wms.customers(warehouse_id,id));
create table sg_wms.labor_audit(
 warehouse_id text not null,request_id uuid not null,action text not null,actor uuid not null,payload jsonb not null,result jsonb not null,created_at timestamptz not null default now(),
 primary key(warehouse_id,request_id));
do $$ declare t text;begin foreach t in array array['labor_rates','labor_sessions','direct_costs','rpp_targets','labor_audit'] loop
 execute format('alter table sg_wms.%I enable row level security',t);
 execute format('revoke all on sg_wms.%I from public,anon,authenticated',t);
end loop;end $$;
-- Successful operations, never rejected scan attempts. Units are base units, not equivalent work effort.
create view sg_wms.productivity_facts with(security_invoker=true) as
 select e.warehouse_id,e.actor user_id,r.customer_id,r.facility_id,'receive'::text activity,e.created_at happened_at,(e.payload->>'quantity')::numeric units,1::numeric tasks
 from sg_wms.inbound_events e join sg_wms.receipt_lines x on x.warehouse_id=e.warehouse_id and x.id=(case when e.action='receive' then e.payload->>'line_id' end)::uuid join sg_wms.receipts r on r.warehouse_id=x.warehouse_id and r.id=x.receipt_id where e.action='receive'
 union all
 select e.warehouse_id,e.actor,r.customer_id,r.facility_id,'putaway',e.created_at,0,1
 from sg_wms.inbound_events e join sg_wms.lpns p on p.warehouse_id=e.warehouse_id and p.id=(case when e.action='putaway' then e.payload->>'lpn_id' end)::uuid join sg_wms.receipt_lines x on x.warehouse_id=p.warehouse_id and x.id=p.line_id join sg_wms.receipts r on r.warehouse_id=x.warehouse_id and r.id=x.receipt_id where e.action='putaway'
 union all
 select t.warehouse_id,t.picked_by,o.customer_id,o.facility_id,'pick',t.picked_at,t.quantity,1 from sg_wms.allocations t join sg_wms.order_lines x on x.warehouse_id=t.warehouse_id and x.id=t.line_id join sg_wms.orders o on o.warehouse_id=x.warehouse_id and o.id=x.order_id where t.picked_at is not null
 union all
 select t.warehouse_id,t.packed_by,o.customer_id,o.facility_id,'pack',t.packed_at,t.quantity,1 from sg_wms.allocations t join sg_wms.order_lines x on x.warehouse_id=t.warehouse_id and x.id=t.line_id join sg_wms.orders o on o.warehouse_id=x.warehouse_id and o.id=x.order_id where t.packed_at is not null
 union all
 select e.warehouse_id,e.actor,o.customer_id,o.facility_id,'ship',e.created_at,coalesce((select sum(x.quantity) from sg_wms.order_lines x where x.warehouse_id=o.warehouse_id and x.order_id=o.id),0),1 from sg_wms.fulfillment_events e join sg_wms.orders o on o.warehouse_id=e.warehouse_id and o.id=(case when e.action='ship' then e.payload->>'order_id' end)::uuid where e.action='ship'
 union all
 select e.warehouse_id,e.actor,r.customer_id,r.facility_id,case when e.action='submit_count' then 'count' else 'move' end,e.created_at,0,1
 from sg_wms.inventory_events e join sg_wms.lpns p on p.warehouse_id=e.warehouse_id and p.id=(case when e.action in ('move','submit_count') then e.payload->>'lpn_id' end)::uuid join sg_wms.receipt_lines x on x.warehouse_id=p.warehouse_id and x.id=p.line_id join sg_wms.receipts r on r.warehouse_id=x.warehouse_id and r.id=x.receipt_id where e.action in ('move','submit_count');
revoke all on sg_wms.productivity_facts from public,anon,authenticated;
create function sg_wms.labor(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid();r text;req uuid;prior sg_wms.labor_audit%rowtype;v_id uuid;v_user uuid;v_customer uuid;v_fac uuid;v_activity text;v_reason text;v_rate numeric;v_from date;v_to date;lo timestamptz;hi timestamptz;
 s sg_wms.labor_sessions%rowtype;v_day date:=(now() at time zone 'UTC')::date;v_result jsonb;
begin
 select role into r from sg_wms.members where warehouse_id=p_warehouse and user_id=a;
 if a is null or r is null then raise exception 'WMS access not enabled' using errcode='42501';end if;
 if p_action='my_time' then return jsonb_build_object('role',r,'sessions',(select coalesce(jsonb_agg(to_jsonb(t)-'loaded_hourly' order by started_at desc),'[]') from (select * from sg_wms.labor_sessions where warehouse_id=p_warehouse and user_id=a order by started_at desc limit 100)t));end if;
 if p_action in ('start','stop') then
 if r='viewer' then raise exception 'Operator permission required' using errcode='42501';end if;
 elsif r<>'admin' then raise exception 'Management permission required' using errcode='42501';end if;
 if p_action='admin_snapshot' then return jsonb_build_object(
 'members',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from sg_wms.members t where warehouse_id=p_warehouse),
 'rates',(select coalesce(jsonb_agg(to_jsonb(t) order by effective_from desc),'[]') from sg_wms.labor_rates t where warehouse_id=p_warehouse),
 'sessions',(select coalesce(jsonb_agg(to_jsonb(t) order by started_at desc),'[]') from sg_wms.labor_sessions t where warehouse_id=p_warehouse and t.status in ('open','pending')),
 'targets',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from sg_wms.rpp_targets t where warehouse_id=p_warehouse));end if;
 if p_action='report' then
 v_from:=(p_data->>'from')::date;v_to:=(p_data->>'to')::date;
 if v_from is null or v_to is null or v_to<v_from or v_to>v_day or v_to-v_from>365 then raise exception 'Valid UTC report dates (max 366 days) required';end if;
 lo:=v_from::timestamp at time zone 'UTC';hi:=(v_to+1)::timestamp at time zone 'UTC';
 return (with hours as (
 select t.user_id,t.customer_id,t.facility_id,t.activity,extract(epoch from least(t.ended_at,hi)-greatest(t.started_at,lo))/3600 h,t.loaded_hourly
 from sg_wms.labor_sessions t where t.warehouse_id=p_warehouse and t.status='approved' and t.started_at<hi and t.ended_at>lo),
 hgroup as (select user_id,customer_id,facility_id,activity,sum(h) hours,sum(h*loaded_hourly) labor_cost from hours group by 1,2,3,4),
 facts as (select x.user_id,x.customer_id,x.facility_id,x.activity,sum(x.units) units,sum(x.tasks) tasks from sg_wms.productivity_facts x where x.warehouse_id=p_warehouse and x.happened_at>=lo and x.happened_at<hi group by 1,2,3,4),
 metrics as (select coalesce(h.user_id,f.user_id) user_id,coalesce(h.customer_id,f.customer_id) customer_id,coalesce(h.facility_id,f.facility_id) facility_id,coalesce(h.activity,f.activity) activity,coalesce(h.hours,0) hours,coalesce(f.units,0) units,coalesce(f.tasks,0) tasks,
 case when h.hours>0 and f.tasks is not null then round(f.units/h.hours,2) end units_per_hour,case when h.hours>0 and f.tasks is not null then round(f.tasks/h.hours,2) end tasks_per_hour
 from hgroup h full join facts f on h.user_id=f.user_id and h.customer_id is not distinct from f.customer_id and h.facility_id=f.facility_id and h.activity=f.activity),
 rev as (select i.customer_id,sum(l.amount) revenue from sg_wms.invoice_lines l join sg_wms.invoices i on i.warehouse_id=l.warehouse_id and i.id=l.invoice_id where l.warehouse_id=p_warehouse and i.status='approved' and l.service_date between v_from and v_to group by i.customer_id),
 costs as (select customer_id,sum(amount) amount from sg_wms.direct_costs where warehouse_id=p_warehouse and service_date between v_from and v_to group by customer_id),
 lc as (select customer_id,sum(labor_cost) amount,sum(hours) hours from hgroup group by customer_id),
 storage as (select customer_id,sum(quantity) lpn_days from sg_wms.extra_billing_activity where warehouse_id=p_warehouse and activity='pallet_day' and service_date between v_from and v_to group by customer_id),
 coverage as (select count(distinct (created_at at time zone 'UTC')::date) days from sg_wms.billing_audit where warehouse_id=p_warehouse and action='capture_storage' and (created_at at time zone 'UTC')::date between v_from and v_to),
 unpriced as (select z.customer_id,count(*) missing from sg_wms.billable_sources z where z.warehouse_id=p_warehouse and z.service_date between v_from and v_to and not exists(select 1 from sg_wms.invoice_lines il where il.warehouse_id=z.warehouse_id and il.source_key=z.source_key) group by z.customer_id),
 pending as (select customer_id,count(*) n from sg_wms.labor_sessions where warehouse_id=p_warehouse and status in ('open','pending') and started_at<hi and coalesce(ended_at,clock_timestamp())>lo group by customer_id),
 accounts as (select c.id customer_id,c.code,c.name,coalesce(rv.revenue,0) approved_revenue,round(coalesce(lc.amount,0),2) recorded_labor_cost,coalesce(dc.amount,0) recorded_other_cost,
 round(coalesce(rv.revenue,0)-coalesce(lc.amount,0)-coalesce(dc.amount,0),2) recorded_contribution,
 case when rv.revenue>0 then round(100*(rv.revenue-coalesce(lc.amount,0)-coalesce(dc.amount,0))/rv.revenue,2) end recorded_margin_pct,
 coalesce(lc.hours,0) approved_hours,coalesce(u.missing,0) unbilled_sources,coalesce(p.n,0) pending_sessions,cv.days storage_observed_days,v_to-v_from+1 period_days,
 case when cv.days=v_to-v_from+1 then round(coalesce(st.lpn_days,0)/(v_to-v_from+1),4) end avg_stored_lpns,
 case when cv.days=v_to-v_from+1 and st.lpn_days>0 and v_from=date_trunc('month',v_from)::date and v_to=(date_trunc('month',v_from)+interval '1 month - 1 day')::date and v_to<v_day then round(coalesce(rv.revenue,0)*(v_to-v_from+1)/st.lpn_days,2) end monthly_revenue_per_lpn,
 target.quoted_rpp,target.target_rpp,target.reference target_reference
 from sg_wms.customers c cross join coverage cv left join rev rv on rv.customer_id=c.id left join costs dc on dc.customer_id=c.id left join lc on lc.customer_id=c.id left join storage st on st.customer_id=c.id left join unpriced u on u.customer_id=c.id left join pending p on p.customer_id=c.id
 left join lateral(select x.quoted_rpp,x.target_rpp,x.reference from sg_wms.rpp_targets x where x.warehouse_id=c.warehouse_id and x.customer_id=c.id and x.effective_from<=v_from order by x.effective_from desc limit 1)target on true where c.warehouse_id=p_warehouse)
 select jsonb_build_object('accounts',(select coalesce(jsonb_agg(to_jsonb(t) order by code),'[]') from accounts t),
 'productivity',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from metrics t),
 'indirect_hours',(select coalesce(sum(hours),0) from hgroup where activity='indirect'),
 'indirect_cost',(select round(coalesce(sum(labor_cost),0),2) from hgroup where activity='indirect'),
 'approved_hours',(select coalesce(sum(hours),0) from hgroup),
 'shipping',(select jsonb_build_object('shipped',count(*),'with_deadline',count(*) filter(where ship_by is not null),'on_time',count(*) filter(where ship_by is not null and shipped_at<=ship_by)) from sg_wms.orders where warehouse_id=p_warehouse and shipped_at>=lo and shipped_at<hi),
 'counts',(select jsonb_build_object('approved',count(*),'exact',count(*) filter(where expected=actual),'absolute_unit_variance',coalesce(sum(abs(actual-expected)),0)) from sg_wms.cycle_counts where warehouse_id=p_warehouse and status='approved' and reviewed_at>=lo and reviewed_at<hi),
 'dock_to_stock',(select jsonb_build_object('sample',count(*),'avg_hours',round(avg(extract(epoch from put.created_at-recv.created_at)/3600),2)) from sg_wms.inbound_events put join sg_wms.inbound_events recv on recv.warehouse_id=put.warehouse_id and recv.action='receive' and recv.result->>'id'=put.payload->>'lpn_id' where put.warehouse_id=p_warehouse and put.action='putaway' and put.created_at>=lo and put.created_at<hi and put.created_at>=recv.created_at),
 'storage_days',(select days from coverage)));
 end if;
 req:=(p_data->>'request_id')::uuid;if req is null then raise exception 'Request ID required';end if;
 -- One lock per employee for clocks across tenants; warehouse lock for other management writes.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_warehouse||':labor',0));
 select * into prior from sg_wms.labor_audit where warehouse_id=p_warehouse and request_id=req;
 if found then if prior.actor<>a or prior.action<>p_action or prior.payload<>p_data then raise exception 'Request ID already used';end if;return prior.result||jsonb_build_object('replayed',true);end if;
 v_user:=(p_data->>'user_id')::uuid;v_customer:=nullif(p_data->>'customer_id','')::uuid;v_fac:=(p_data->>'facility_id')::uuid;v_activity:=p_data->>'activity';v_reason:=nullif(btrim(p_data->>'reason'),'');
 if p_action='start' then
 if v_activity is null or v_activity not in ('receive','putaway','pick','pack','ship','move','count','vas','indirect') then raise exception 'Activity required';end if;
 insert into sg_wms.labor_sessions(warehouse_id,user_id,customer_id,facility_id,activity,started_at) values(p_warehouse,a,v_customer,v_fac,v_activity,clock_timestamp()) returning id into v_id;
 elsif p_action='stop' then
 v_id:=(p_data->>'session_id')::uuid;
 update sg_wms.labor_sessions set ended_at=clock_timestamp(),status='pending' where warehouse_id=p_warehouse and id=v_id and user_id=a and status='open';
 if not found then raise exception 'Own open session required';end if;
 elsif p_action='set_rate' then
 v_from:=(p_data->>'effective_from')::date;v_rate:=(p_data->>'loaded_hourly')::numeric;
 if v_from is null or v_rate is null or v_rate<0 or v_rate>=10000 or v_rate<>round(v_rate,4) then raise exception 'Valid loaded hourly rate required';end if;
 insert into sg_wms.labor_rates values(p_warehouse,v_user,v_from,v_rate,a);
 elsif p_action in ('approve','reject') then
 v_id:=(p_data->>'session_id')::uuid;select * into s from sg_wms.labor_sessions where warehouse_id=p_warehouse and id=v_id for update;
 if not found or s.status<>'pending' or v_reason is null then raise exception 'Pending session and review reason required';end if;
 if p_action='approve' then
 if s.ended_at-s.started_at>interval '24 hours' then raise exception 'Session exceeds 24 hours; reject for correction';end if;
 select loaded_hourly into v_rate from sg_wms.labor_rates where warehouse_id=p_warehouse and user_id=s.user_id and effective_from<=(s.started_at at time zone 'UTC')::date order by effective_from desc limit 1;
 if not found then raise exception 'Missing approved labor rate';end if;
 end if;
 update sg_wms.labor_sessions set status=case when p_action='approve' then 'approved' else 'rejected' end,loaded_hourly=v_rate,reviewed_by=a,review_reason=v_reason,reviewed_at=now() where warehouse_id=p_warehouse and id=v_id;
 elsif p_action='record_cost' then
 v_from:=(p_data->>'service_date')::date;v_rate:=(p_data->>'amount')::numeric;
 if v_from is null or v_from>v_day or v_rate is null or v_rate<=0 or v_rate<>round(v_rate,2) or nullif(btrim(p_data->>'reference'),'') is null or nullif(btrim(p_data->>'description'),'') is null then raise exception 'Valid cost, date and reference required';end if;
 insert into sg_wms.direct_costs(warehouse_id,customer_id,service_date,category,reference,amount,description,recorded_by) values(p_warehouse,v_customer,v_from,p_data->>'category',btrim(p_data->>'reference'),v_rate,btrim(p_data->>'description'),a) returning id into v_id;
 elsif p_action='set_target' then
 insert into sg_wms.rpp_targets values(p_warehouse,v_customer,(p_data->>'effective_from')::date,(p_data->>'quoted_rpp')::numeric,(p_data->>'target_rpp')::numeric,nullif(btrim(p_data->>'reference'),''),a);
 else raise exception 'Unsupported labor action';end if;
 v_result:=jsonb_build_object('id',v_id,'replayed',false);
 insert into sg_wms.labor_audit(warehouse_id,request_id,action,actor,payload,result) values(p_warehouse,req,p_action,a,p_data,v_result);return v_result;
end $$;
revoke all on function sg_wms.labor(text,text,jsonb) from public,anon,authenticated;
grant execute on function sg_wms.labor(text,text,jsonb) to authenticated;
create function public.sg_wms_labor(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select sg_wms.labor(p_warehouse,p_action,p_data);
$$;
revoke all on function public.sg_wms_labor(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.sg_wms_labor(text,text,jsonb) to authenticated;
commit;
