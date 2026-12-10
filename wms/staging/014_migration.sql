-- STAGING ONLY. Initial WMS cutover into an empty tenant; never import inventory as billable receiving.
begin;
create table sg_wms.migration_batches(
 warehouse_id text not null,id uuid not null default gen_random_uuid(),request_id uuid not null,
 source_system text not null,source_reference text not null,manifest jsonb not null,summary jsonb not null,
 status text not null default 'validated' check(status in ('validated','applied')),created_by uuid not null,created_at timestamptz not null default now(),applied_by uuid,applied_at timestamptz,
 primary key(warehouse_id,id),unique(warehouse_id,request_id),unique(warehouse_id,source_system,source_reference));
create table sg_wms.migration_lpn_map(
 warehouse_id text not null,batch_id uuid not null,external_id text not null,lpn_id uuid not null,
 primary key(warehouse_id,batch_id,external_id),unique(warehouse_id,lpn_id),
 foreign key(warehouse_id,batch_id) references sg_wms.migration_batches(warehouse_id,id),
 foreign key(warehouse_id,lpn_id) references sg_wms.lpns(warehouse_id,id));
alter table sg_wms.migration_batches enable row level security;
alter table sg_wms.migration_lpn_map enable row level security;
revoke all on sg_wms.migration_batches,sg_wms.migration_lpn_map from public,anon,authenticated;
create function sg_wms.load_opening(p_warehouse text,p_batch uuid,m jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare x jsonb;k text;c uuid;f uuid;i uuid;l uuid;receipt uuid;ln uuid;lp uuid;q bigint;total numeric:=0;n int:=0;v_code text;v_key text;v_received timestamptz;v_summary jsonb;
begin
 lock table sg_wms.customers,sg_wms.facilities in share row exclusive mode;
 -- Empty tenant gate prevents duplicate balances, old operational records, and blending of unrelated migrations.
 if exists(select 1 from sg_wms.customers where warehouse_id=p_warehouse) or exists(select 1 from sg_wms.facilities where warehouse_id=p_warehouse) then raise exception 'Opening migration requires an empty WMS warehouse';end if;
 if jsonb_typeof(m) is distinct from 'object' or m->>'schema_version' is distinct from '1' then raise exception 'Manifest schema_version 1 required';end if;
 foreach k in array array['customers','facilities','locations','items','stock'] loop
 if jsonb_typeof(m->k) is distinct from 'array' then raise exception 'Missing array: %',k;end if;
 if jsonb_array_length(m->k)>1000 then raise exception 'Initial migration limit: 1000 rows per dataset';end if;
 end loop;
 if exists(select 1 from jsonb_object_keys(m) v where v not in ('schema_version','customers','facilities','locations','items','stock','expected_units','expected_lpns')) then raise exception 'Unsupported dataset in initial migration';end if;
 for x in select value from jsonb_array_elements(m->'customers') loop
 if nullif(btrim(x->>'code'),'') is null or nullif(btrim(x->>'name'),'') is null then raise exception 'Customer code and name required';end if;
 insert into sg_wms.customers(warehouse_id,code,name) values(p_warehouse,upper(btrim(x->>'code')),btrim(x->>'name'));
 end loop;
 for x in select value from jsonb_array_elements(m->'facilities') loop
 if nullif(btrim(x->>'code'),'') is null or nullif(btrim(x->>'name'),'') is null then raise exception 'Facility code and name required';end if;
 insert into sg_wms.facilities(warehouse_id,code,name) values(p_warehouse,upper(btrim(x->>'code')),btrim(x->>'name'));
 end loop;
 for x in select value from jsonb_array_elements(m->'locations') loop
 select id into f from sg_wms.facilities where warehouse_id=p_warehouse and code=upper(btrim(x->>'facility'));
 if f is null or nullif(btrim(x->>'code'),'') is null then raise exception 'Invalid location facility/code';end if;
 insert into sg_wms.locations(warehouse_id,facility_id,code) values(p_warehouse,f,upper(btrim(x->>'code')));
 end loop;
 for x in select value from jsonb_array_elements(m->'items') loop
 select id into c from sg_wms.customers where warehouse_id=p_warehouse and code=upper(btrim(x->>'customer'));
 if c is null or nullif(btrim(x->>'sku'),'') is null or nullif(btrim(x->>'name'),'') is null or nullif(btrim(x->>'uom'),'') is null then raise exception 'Invalid item customer/SKU/name/UOM';end if;
 insert into sg_wms.items(warehouse_id,customer_id,sku,name,uom,barcode) values(p_warehouse,c,btrim(x->>'sku'),btrim(x->>'name'),btrim(x->>'uom'),nullif(btrim(x->>'barcode'),''));
 end loop;
 for x in select value from jsonb_array_elements(m->'stock') loop
 select id into c from sg_wms.customers where warehouse_id=p_warehouse and code=upper(btrim(x->>'customer'));
 select id into f from sg_wms.facilities where warehouse_id=p_warehouse and code=upper(btrim(x->>'facility'));
 select id into i from sg_wms.items where warehouse_id=p_warehouse and customer_id=c and sku=btrim(x->>'sku');
 select id into l from sg_wms.locations where warehouse_id=p_warehouse and facility_id=f and code=upper(btrim(x->>'location'));
 q:=(x->>'quantity')::bigint;v_key:=nullif(btrim(x->>'external_lpn'),'');v_received:=(x->>'received_at')::timestamptz;
 if c is null or f is null or i is null or l is null or q is null or q not between 1 and 1000000000 or v_key is null or v_received is null or v_received>now() then raise exception 'Invalid opening stock row: %',v_key;end if;
 if coalesce(x->>'state','')<>'available' or coalesce((x->>'reserved')::bigint,0)<>0 then raise exception 'Only reconciled put-away, unreserved stock supported; resolve holds/open orders before cutover';end if;
 -- Synthetic closed receipt per customer/facility; deliberately no inbound event, hence no receiving charge.
 select id into receipt from sg_wms.receipts where warehouse_id=p_warehouse and customer_id=c and facility_id=f and reference='OPENING-'||p_batch::text||'-'||f::text;
 if receipt is null then insert into sg_wms.receipts(warehouse_id,customer_id,facility_id,reference,status,closed_reason,closed_at) values(p_warehouse,c,f,'OPENING-'||p_batch::text||'-'||f::text,'closed','Opening migration, not billable receiving',now()) returning id into receipt;end if;
 insert into sg_wms.receipt_lines(warehouse_id,receipt_id,item_id,expected,received) values(p_warehouse,receipt,i,q,q)
 on conflict(warehouse_id,receipt_id,item_id) do update set expected=sg_wms.receipt_lines.expected+excluded.expected,received=sg_wms.receipt_lines.received+excluded.received returning id into ln;
 lp:=gen_random_uuid();v_code:=case when v_key~'^[A-Z0-9-]{1,48}$' then v_key else 'LPN-'||upper(replace(lp::text,'-','')) end;
 insert into sg_wms.lpns(warehouse_id,id,line_id,code,quantity,lot,expiry,state,location_id,created_at) values(p_warehouse,lp,ln,v_code,q,nullif(btrim(x->>'lot'),''),nullif(x->>'expiry','')::date,'available',l,v_received);
 insert into sg_wms.migration_lpn_map(warehouse_id,batch_id,external_id,lpn_id) values(p_warehouse,p_batch,v_key,lp);
 total:=total+q;n:=n+1;
 end loop;
 if (m->>'expected_units')::numeric is distinct from total or (m->>'expected_lpns')::int is distinct from n then raise exception 'Opening stock reconciliation failed: calculated % units, % LPNs',total,n;end if;
 return jsonb_build_object('customers',jsonb_array_length(m->'customers'),'facilities',jsonb_array_length(m->'facilities'),'locations',jsonb_array_length(m->'locations'),'items',jsonb_array_length(m->'items'),'units',total,'lpns',n);
end $$;
revoke all on function sg_wms.load_opening(text,uuid,jsonb) from public,anon,authenticated;
create function sg_wms.migration(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid();r text;bid uuid;req uuid;m jsonb;v_system text;v_ref text;v_summary jsonb;b sg_wms.migration_batches%rowtype;
begin
 select role into r from sg_wms.members where warehouse_id=p_warehouse and user_id=a;
 if a is null or r is distinct from 'admin' then raise exception 'Migration requires WMS administrator' using errcode='42501';end if;
 if p_action='snapshot' then return jsonb_build_object('batches',(select coalesce(jsonb_agg(to_jsonb(t)-'manifest' order by created_at desc),'[]') from sg_wms.migration_batches t where warehouse_id=p_warehouse),'mapping',(select coalesce(jsonb_agg(jsonb_build_object('batch_id',x.batch_id,'external_lpn',x.external_id,'scapegoat_lpn',p.code)),'[]') from sg_wms.migration_lpn_map x join sg_wms.lpns p on p.warehouse_id=x.warehouse_id and p.id=x.lpn_id where x.warehouse_id=p_warehouse));end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_warehouse||':migration',0));
 if p_action='validate' then
 req:=(p_data->>'request_id')::uuid;m:=p_data->'manifest';v_system:=nullif(btrim(p_data->>'source_system'),'');v_ref:=nullif(btrim(p_data->>'source_reference'),'');
 if req is null or v_system is null or v_ref is null or m is null or octet_length(m::text)>4000000 then raise exception 'Source, reference and manifest required (4 MB maximum)';end if;
 select * into b from sg_wms.migration_batches where warehouse_id=p_warehouse and request_id=req;
 if found then if b.created_by<>a or b.manifest<>m or b.source_system<>v_system or b.source_reference<>v_ref then raise exception 'Request ID already used';end if;return jsonb_build_object('id',b.id,'summary',b.summary,'replayed',true);end if;
 insert into sg_wms.migration_batches(warehouse_id,request_id,source_system,source_reference,manifest,summary,created_by) values(p_warehouse,req,v_system,v_ref,m,'{}',a) returning id into bid;
 -- Run the exact import inside a subtransaction and roll it back; keep only validation summary.
 begin
 v_summary:=sg_wms.load_opening(p_warehouse,bid,m);
 raise exception using errcode='SG001',message='Validation rollback';
 exception when sqlstate 'SG001' then null;end;
 update sg_wms.migration_batches set summary=v_summary where warehouse_id=p_warehouse and id=bid;
 return jsonb_build_object('id',bid,'summary',v_summary,'replayed',false);
 elsif p_action='apply' then
 bid:=(p_data->>'batch_id')::uuid;
 select * into b from sg_wms.migration_batches where warehouse_id=p_warehouse and id=bid for update;
 if not found then raise exception 'Batch not found';end if;
 if b.status='applied' then return jsonb_build_object('id',bid,'summary',b.summary,'replayed',true);end if;
 if p_data->>'confirmation' is distinct from 'APPLY OPENING INVENTORY' then raise exception 'Explicit cutover confirmation required';end if;
 v_summary:=sg_wms.load_opening(p_warehouse,bid,b.manifest);
 if v_summary<>b.summary then raise exception 'Validation summary changed';end if;
 update sg_wms.migration_batches set status='applied',applied_by=a,applied_at=now() where warehouse_id=p_warehouse and id=bid;
 return jsonb_build_object('id',bid,'summary',v_summary,'replayed',false);
 end if;
 raise exception 'Unsupported migration action';
end $$;
revoke all on function sg_wms.migration(text,text,jsonb) from public,anon,authenticated;
grant execute on function sg_wms.migration(text,text,jsonb) to authenticated;
create function public.sg_wms_migration(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select sg_wms.migration(p_warehouse,p_action,p_data);
$$;
revoke all on function public.sg_wms_migration(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.sg_wms_migration(text,text,jsonb) to authenticated;
commit;
