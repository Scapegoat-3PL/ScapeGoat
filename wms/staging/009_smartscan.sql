-- STAGING ONLY. Apply after 007_outbound.sql.
begin;
create function sg_wms.smartscan(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid();r text;lp sg_wms.lpns%rowtype;ln sg_wms.receipt_lines%rowtype;rec sg_wms.receipts%rowtype;
 loc sg_wms.locations%rowtype;v_id uuid;v_data jsonb;v_action text;v_scan text; prior record; req uuid;
begin
 select role into r from sg_wms.members where warehouse_id=p_warehouse and user_id=a;
 if a is null or r is null then raise exception 'WMS access not enabled' using errcode='42501';end if;
 if p_action='queue' then return jsonb_build_object('role',r,
 'receiving',(select coalesce(jsonb_agg(to_jsonb(t) order by reference,sku),'[]') from (
 select x.id,x.expected,x.received,rec.reference,rec.customer_id,rec.facility_id,c.code customer,f.code facility,i.sku,i.barcode,i.uom
 from sg_wms.receipt_lines x join sg_wms.receipts rec on rec.warehouse_id=x.warehouse_id and rec.id=x.receipt_id
 join sg_wms.items i on i.warehouse_id=x.warehouse_id and i.id=x.item_id
 join sg_wms.customers c on c.warehouse_id=rec.warehouse_id and c.id=rec.customer_id
 join sg_wms.facilities f on f.warehouse_id=rec.warehouse_id and f.id=rec.facility_id
 where x.warehouse_id=p_warehouse and rec.status='open' and x.received<x.expected)t),
 'stock',(select coalesce(jsonb_agg(to_jsonb(t) order by code),'[]') from (
 select p.id,p.code,p.quantity,p.reserved,p.version,p.state,p.lot,p.expiry,p.location_id,l.code location_code,
 rec.facility_id,f.code facility,rec.reference,c.code customer,i.sku,i.barcode,i.uom,
 exists(select 1 from sg_wms.cycle_counts cc where cc.warehouse_id=p.warehouse_id and cc.lpn_id=p.id and cc.status='pending') pending_count
 from sg_wms.lpns p join sg_wms.receipt_lines x on x.warehouse_id=p.warehouse_id and x.id=p.line_id
 join sg_wms.receipts rec on rec.warehouse_id=x.warehouse_id and rec.id=x.receipt_id
 join sg_wms.items i on i.warehouse_id=x.warehouse_id and i.id=x.item_id
 join sg_wms.customers c on c.warehouse_id=rec.warehouse_id and c.id=rec.customer_id
 join sg_wms.facilities f on f.warehouse_id=rec.warehouse_id and f.id=rec.facility_id
 left join sg_wms.locations l on l.warehouse_id=p.warehouse_id and l.id=p.location_id
 where p.warehouse_id=p_warehouse and p.retired_at is null)t),
 'tasks',(select coalesce(jsonb_agg(to_jsonb(t) order by ship_by nulls last,reference,location_code),'[]') from (
 select t.id,t.status,t.quantity,o.reference,o.ship_by,o.status order_status,o.carton_code,o.facility_id,f.code facility,c.code customer,
 i.sku,i.barcode,l.code location_code,p.code lpn_code,w.reference wave
 from sg_wms.allocations t join sg_wms.order_lines x on x.warehouse_id=t.warehouse_id and x.id=t.line_id
 join sg_wms.orders o on o.warehouse_id=x.warehouse_id and o.id=x.order_id
 join sg_wms.items i on i.warehouse_id=x.warehouse_id and i.id=x.item_id
 join sg_wms.lpns p on p.warehouse_id=t.warehouse_id and p.id=t.lpn_id
 join sg_wms.locations l on l.warehouse_id=t.warehouse_id and l.id=t.location_id
 join sg_wms.customers c on c.warehouse_id=o.warehouse_id and c.id=o.customer_id
 join sg_wms.facilities f on f.warehouse_id=o.warehouse_id and f.id=o.facility_id
 left join sg_wms.waves w on w.warehouse_id=o.warehouse_id and w.id=o.wave_id
 where t.warehouse_id=p_warehouse and ((t.status='reserved' and o.status in ('allocated','picking')) or (t.status='picked' and o.status in ('picked','packing'))))t),
 'shipments',(select coalesce(jsonb_agg(to_jsonb(t) order by ship_by nulls last,reference),'[]') from (
 select o.id,o.reference,o.carton_code,o.ship_by,o.facility_id,f.code facility,c.code customer
 from sg_wms.orders o join sg_wms.customers c on c.warehouse_id=o.warehouse_id and c.id=o.customer_id
 join sg_wms.facilities f on f.warehouse_id=o.warehouse_id and f.id=o.facility_id
 where o.warehouse_id=p_warehouse and o.status='packed')t));end if;
 if r='viewer' then raise exception 'Read-only role' using errcode='42501';end if;
 if p_action in ('pick','pack','ship') then return sg_wms.outbound(p_warehouse,p_action,p_data);end if;
 req:=(p_data->>'request_id')::uuid;if req is null then raise exception 'Request ID required';end if;
 if p_action in ('receive','putaway','move','count') then
 if p_data ? 'location_id' then raise exception 'Scan destination instead of submitting location ID';end if;
 -- Serialize identical retries before validating source scans that may have changed after a successful move.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_warehouse||':smartscan:'||req::text,0));
 if p_action in ('receive','putaway') then
 select action,actor,payload,result into prior from sg_wms.inbound_events where warehouse_id=p_warehouse and request_id=req;
 else
 select action,actor,payload,result into prior from sg_wms.inventory_events where warehouse_id=p_warehouse and request_id=req;
 end if;
 if found then
 if prior.actor<>a or prior.action<>(case when p_action='count' then 'submit_count' else p_action end) or
 (case when p_action in ('putaway','move') then prior.payload-'location_id' else prior.payload end)<>p_data then raise exception 'Request ID already used';end if;
 return prior.result||jsonb_build_object('replayed',true);
 end if;
 end if;
 if p_action='receive' then
 select * into ln from sg_wms.receipt_lines where warehouse_id=p_warehouse and id=(p_data->>'line_id')::uuid;
 if not found then raise exception 'Receipt line not found';end if;
 select * into rec from sg_wms.receipts where warehouse_id=p_warehouse and id=ln.receipt_id;
 if btrim(p_data->>'reference_scan') is distinct from rec.reference or not exists(select 1 from sg_wms.items where warehouse_id=p_warehouse and id=ln.item_id and (sku=btrim(p_data->>'item_scan') or barcode=btrim(p_data->>'item_scan'))) then raise exception 'Receipt reference and SKU/barcode must match';end if;
 return sg_wms.inbound(p_warehouse,'receive',p_data);
 end if;
 if p_action in ('putaway','move','count') then
 select * into lp from sg_wms.lpns where warehouse_id=p_warehouse and id=(p_data->>'lpn_id')::uuid;
 if not found or btrim(p_data->>'lpn_scan') is distinct from lp.code then raise exception 'LPN scan does not match';end if;
 select * into ln from sg_wms.receipt_lines where warehouse_id=p_warehouse and id=lp.line_id;
 select * into rec from sg_wms.receipts where warehouse_id=p_warehouse and id=ln.receipt_id;
 if p_action in ('move','count') then
 if btrim(p_data->>'source_scan') is distinct from (select code from sg_wms.locations where warehouse_id=p_warehouse and id=lp.location_id) or nullif(btrim(p_data->>'source_scan'),'') is null then raise exception 'Source location scan does not match';end if;
 end if;
 v_data:=p_data;
 if p_action in ('putaway','move') then
 select * into loc from sg_wms.locations where warehouse_id=p_warehouse and facility_id=rec.facility_id and code=btrim(p_data->>'destination_scan');
 if not found then raise exception 'Destination location not found in this facility';end if;
 v_data:=p_data||jsonb_build_object('location_id',loc.id);
 end if;
 if p_action='putaway' then return sg_wms.inbound(p_warehouse,'putaway',v_data);end if;
 v_action:=case when p_action='count' then 'submit_count' else p_action end;
 return sg_wms.inventory(p_warehouse,v_action,v_data);
 end if;
 raise exception 'Unsupported SmartScan action';
end $$;
revoke all on function sg_wms.smartscan(text,text,jsonb) from public,anon,authenticated;
grant execute on function sg_wms.smartscan(text,text,jsonb) to authenticated;
create function public.sg_wms_smartscan(p_warehouse text,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select sg_wms.smartscan(p_warehouse,p_action,p_data);
$$;
revoke all on function public.sg_wms_smartscan(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.sg_wms_smartscan(text,text,jsonb) to authenticated;
commit;
