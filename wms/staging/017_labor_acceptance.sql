-- Rollback-only SmartScan acceptance tests.
begin;
insert into sg_wms.members values ('labor-a','00000000-0000-4000-8000-000000000001','admin'),('labor-a','00000000-0000-4000-8000-000000000002','operator'),('labor-a','00000000-0000-4000-8000-000000000003','viewer'),('labor-b','00000000-0000-4000-8000-000000000004','admin');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $$
declare c uuid;f uuid;l uuid;l2 uuid;i uuid;rec uuid;ln uuid;lp uuid;o uuid;code text;session_id uuid;inv uuid;inv2 uuid;day date:=(now() at time zone 'UTC')::date; rate_row record;p jsonb;s jsonb;t jsonb;rejected boolean;
begin
 c:=(public.sg_wms_api('labor-a','customer','{"code":"C1","name":"Customer"}')->>'id')::uuid;
 f:=(public.sg_wms_api('labor-a','facility','{"code":"F1","name":"Facility"}')->>'id')::uuid;
 l:=(public.sg_wms_api('labor-a','location',jsonb_build_object('facility_id',f,'code','A01'))->>'id')::uuid;
 l2:=(public.sg_wms_api('labor-a','location',jsonb_build_object('facility_id',f,'code','A02'))->>'id')::uuid;
 i:=(public.sg_wms_api('labor-a','item',jsonb_build_object('customer_id',c,'sku','SKU1','name','Item','barcode','12345'))->>'id')::uuid;
 rec:=(public.sg_wms_inbound('labor-a','create_receipt',jsonb_build_object('request_id',gen_random_uuid(),'customer_id',c,'facility_id',f,'reference','ASN1'))->>'id')::uuid;
 ln:=(public.sg_wms_inbound('labor-a','add_line',jsonb_build_object('request_id',gen_random_uuid(),'receipt_id',rec,'item_id',i,'expected',100))->>'id')::uuid;
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
 s:=public.sg_wms_smartscan('labor-a','queue');if jsonb_array_length(s->'receiving')<>1 then raise exception 'receive queue missing';end if;
 p:=jsonb_build_object('request_id',gen_random_uuid(),'line_id',ln,'reference_scan','WRONG','item_scan','12345','quantity',100,'hold',false);
 rejected:=false;begin perform public.sg_wms_smartscan('labor-a','receive',p);exception when raise_exception then rejected:=true;end;if not rejected then raise exception 'wrong receipt scan';end if;
 p:=p||jsonb_build_object('reference_scan','ASN1','item_scan','WRONG');
 rejected:=false;begin perform public.sg_wms_smartscan('labor-a','receive',p);exception when raise_exception then rejected:=true;end;if not rejected then raise exception 'wrong SKU scan';end if;
 p:=p||jsonb_build_object('item_scan','12345');
 s:=public.sg_wms_smartscan('labor-a','receive',p);lp:=(s->>'id')::uuid;code:=s->>'lpn';
 if not (public.sg_wms_smartscan('labor-a','receive',p)->>'replayed')::boolean then raise exception 'receive retry';end if;
 p:=jsonb_build_object('request_id',gen_random_uuid(),'lpn_id',lp,'lpn_scan','WRONG','destination_scan','A01');
 rejected:=false;begin perform public.sg_wms_smartscan('labor-a','putaway',p);exception when raise_exception then rejected:=true;end;if not rejected then raise exception 'wrong LPN scan';end if;
 p:=p||jsonb_build_object('lpn_scan',code,'destination_scan','WRONG');
 rejected:=false;begin perform public.sg_wms_smartscan('labor-a','putaway',p);exception when raise_exception then rejected:=true;end;if not rejected then raise exception 'wrong destination';end if;
 p:=p||jsonb_build_object('destination_scan','A01');perform public.sg_wms_smartscan('labor-a','putaway',p);
 if not (public.sg_wms_smartscan('labor-a','putaway',p)->>'replayed')::boolean then raise exception 'putaway retry';end if;
 p:=jsonb_build_object('request_id',gen_random_uuid(),'lpn_id',lp,'lpn_scan',code,'source_scan','WRONG','destination_scan','A02','version',0);
 rejected:=false;begin perform public.sg_wms_smartscan('labor-a','move',p);exception when raise_exception then rejected:=true;end;if not rejected then raise exception 'wrong source';end if;
 p:=p||jsonb_build_object('source_scan','A01');perform public.sg_wms_smartscan('labor-a','move',p);
 if not (public.sg_wms_smartscan('labor-a','move',p)->>'replayed')::boolean then raise exception 'move retry after location changed';end if;
 rejected:=false;begin perform public.sg_wms_smartscan('labor-a','move',p||jsonb_build_object('destination_scan','A01'));exception when raise_exception then rejected:=true;end;if not rejected then raise exception 'mutated replay';end if;
 p:=jsonb_build_object('request_id',gen_random_uuid(),'lpn_id',lp,'lpn_scan',code,'source_scan','A02','version',1,'actual',100);
 perform public.sg_wms_smartscan('labor-a','count',p);
 s:=public.sg_wms_smartscan('labor-a','queue');if (s->'stock'->0->>'pending_count')::boolean is not true then raise exception 'count not marked pending';end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
 t:=public.sg_wms_inventory('labor-a','snapshot');
 perform public.sg_wms_inventory('labor-a','approve_count',jsonb_build_object('request_id',gen_random_uuid(),'count_id',t->'counts'->0->>'id','reason','Verified'));
 o:=(public.sg_wms_outbound('labor-a','create_order',jsonb_build_object('request_id',gen_random_uuid(),'customer_id',c,'facility_id',f,'reference','O1','ship_to','PRIVATE-SYNTHETIC-ADDRESS'))->>'id')::uuid;
 perform public.sg_wms_outbound('labor-a','add_line',jsonb_build_object('request_id',gen_random_uuid(),'order_id',o,'item_id',i,'quantity',20));
 perform public.sg_wms_outbound('labor-a','allocate',jsonb_build_object('request_id',gen_random_uuid(),'order_id',o));
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
 s:=public.sg_wms_smartscan('labor-a','queue');if s::text like '%PRIVATE-SYNTHETIC-ADDRESS%' or jsonb_array_length(s->'tasks')<>1 then raise exception 'task queue privacy or count';end if;
 t:=s->'tasks'->0;
 perform public.sg_wms_smartscan('labor-a','pick',jsonb_build_object('request_id',gen_random_uuid(),'allocation_id',t->>'id','location_code','A02','lpn_code',code,'item_scan','12345','quantity',20));
 s:=public.sg_wms_smartscan('labor-a','queue');if s->'tasks'->0->>'status'<>'picked' then raise exception 'pack task missing';end if;
 perform public.sg_wms_smartscan('labor-a','pack',jsonb_build_object('request_id',gen_random_uuid(),'allocation_id',t->>'id','carton_code','BOX1','item_scan','SKU1','quantity',20));
 s:=public.sg_wms_smartscan('labor-a','queue');if jsonb_array_length(s->'shipments')<>1 then raise exception 'ship task missing';end if;
 perform public.sg_wms_smartscan('labor-a','ship',jsonb_build_object('request_id',gen_random_uuid(),'order_id',o,'carton_code','BOX1','carrier','Demo','tracking','TEST'));
 s:=public.sg_wms_smartscan('labor-a','queue');if jsonb_array_length(s->'shipments')<>0 or (s->'stock'->0->>'quantity')::bigint<>80 then raise exception 'shipment reconciliation';end if;

 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
 s:=public.sg_wms_billing('labor-a','snapshot');
 if jsonb_array_length(s->'unbilled')<>5 then raise exception 'Expected five receipt/shipment sources';end if;
 p:=jsonb_build_object('request_id',gen_random_uuid(),'customer_id',c,'period_start',day,'period_end',day);
 rejected:=false;begin perform public.sg_wms_billing('labor-a','draft_invoice',p);exception when raise_exception then rejected:=true;end;if not rejected then raise exception 'Missing rates allowed';end if;
 s:=public.sg_wms_billing('labor-a','snapshot');if jsonb_array_length(s->'invoices')<>0 then raise exception 'Failed draft not rolled back';end if;
 for rate_row in select * from (values ('lpn_received',5::numeric),('units_received',0.1),('order_shipped',2),('units_shipped',0.35),('carton_shipped',0),('pallet_day',1.5),('manual_vas',12.25)) x(activity,rate) loop
 perform public.sg_wms_billing('labor-a','set_rate',jsonb_build_object('request_id',gen_random_uuid(),'customer_id',c,'activity',rate_row.activity,'rate',rate_row.rate,'description',rate_row.activity,'effective_from',day-1,'contract_reference','SIGNED-DEMO-V1'));
 end loop;
 perform public.sg_wms_billing('labor-a','set_rate',jsonb_build_object('request_id',gen_random_uuid(),'customer_id',c,'activity','units_shipped','rate',0.5,'description','New rate','effective_from',day,'contract_reference','SIGNED-DEMO-V2'));
 perform public.sg_wms_billing('labor-a','set_rate',jsonb_build_object('request_id',gen_random_uuid(),'customer_id',c,'activity','units_shipped','rate',99,'description','Future rate','effective_from',day+1,'contract_reference','SIGNED-DEMO-V3'));
 p:=jsonb_build_object('request_id',gen_random_uuid());
 perform public.sg_wms_billing('labor-a','capture_storage',p);
 if not (public.sg_wms_billing('labor-a','capture_storage',p)->>'replayed')::boolean then raise exception 'Storage replay failed';end if;
 rejected:=false;begin perform public.sg_wms_billing('labor-a','capture_storage',jsonb_build_object('request_id',gen_random_uuid()));exception when raise_exception then rejected:=true;end;if not rejected then raise exception 'Duplicate daily storage';end if;
 p:=jsonb_build_object('request_id',gen_random_uuid(),'customer_id',c,'activity','manual_vas','quantity',2.5,'service_date',day,'description','Manual labor');
 perform public.sg_wms_billing('labor-a','manual',p);
 if not (public.sg_wms_billing('labor-a','manual',p)->>'replayed')::boolean then raise exception 'Manual replay failed';end if;
 p:=jsonb_build_object('request_id',gen_random_uuid(),'customer_id',c,'period_start',day,'period_end',day);
 s:=public.sg_wms_billing('labor-a','draft_invoice',p);inv:=(s->>'id')::uuid;
 -- 5 + 10 + 2 + 10 + 0 + 1.50 + round(2.5*12.25,2) = 59.13
 if (s->>'total')::numeric<>59.13 or (s->>'count')::int<>7 then raise exception 'Invoice calculation incorrect: %',s;end if;
 if not (public.sg_wms_billing('labor-a','draft_invoice',p)->>'replayed')::boolean then raise exception 'Draft retry failed';end if;
 rejected:=false;begin perform public.sg_wms_billing('labor-a','draft_invoice',p||jsonb_build_object('request_id',gen_random_uuid()));exception when raise_exception then rejected:=true;end;if not rejected then raise exception 'Duplicate billing';end if;
 perform public.sg_wms_billing('labor-a','void_draft',jsonb_build_object('request_id',gen_random_uuid(),'invoice_id',inv,'reason','Recreate draft'));
 s:=public.sg_wms_billing('labor-a','snapshot');if jsonb_array_length(s->'unbilled')<>7 or jsonb_array_length(s->'lines')<>0 then raise exception 'Void did not release sources';end if;
 s:=public.sg_wms_billing('labor-a','draft_invoice',p||jsonb_build_object('request_id',gen_random_uuid()));inv2:=(s->>'id')::uuid;
 if (s->>'total')::numeric<>59.13 then raise exception 'Recreated total mismatch';end if;
 perform public.sg_wms_billing('labor-a','approve_invoice',jsonb_build_object('request_id',gen_random_uuid(),'invoice_id',inv2));
 rejected:=false;begin perform public.sg_wms_billing('labor-a','void_draft',jsonb_build_object('request_id',gen_random_uuid(),'invoice_id',inv2,'reason','Forbidden'));exception when raise_exception then rejected:=true;end;if not rejected then raise exception 'Approved invoice voided';end if;
 s:=public.sg_wms_billing('labor-a','snapshot');if jsonb_array_length(s->'unbilled')<>0 or jsonb_array_length(s->'lines')<>7 then raise exception 'Invoice reconciliation';end if;
 rejected:=false;begin perform public.sg_wms_billing('labor-b','snapshot');exception when insufficient_privilege then rejected:=true;end;if not rejected then raise exception 'Cross tenant billing access';end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
 rejected:=false;begin perform public.sg_wms_billing('labor-a','snapshot');exception when insufficient_privilege then rejected:=true;end;if not rejected then raise exception 'Operator billing access';end if;


 -- Operator starts own work, cannot create overlapping session or view management reports.
 p:=jsonb_build_object('request_id',gen_random_uuid(),'customer_id',c,'facility_id',f,'activity','pick');
 s:=public.sg_wms_labor('labor-a','start',p);session_id:=(s->>'id')::uuid;
 if not (public.sg_wms_labor('labor-a','start',p)->>'replayed')::boolean then raise exception 'Clock replay';end if;
 rejected:=false;begin perform public.sg_wms_labor('labor-a','start',p||jsonb_build_object('request_id',gen_random_uuid()));exception when unique_violation then rejected:=true;end;if not rejected then raise exception 'Overlapping clock';end if;
 perform pg_sleep(0.02);
 perform public.sg_wms_labor('labor-a','stop',jsonb_build_object('request_id',gen_random_uuid(),'session_id',session_id));
 s:=public.sg_wms_labor('labor-a','my_time');if s::text like '%loaded_hourly%' or s->'sessions'->0->>'status'<>'pending' then raise exception 'Own clock scope';end if;
 rejected:=false;begin perform public.sg_wms_labor('labor-a','report',jsonb_build_object('from',day,'to',day));exception when insufficient_privilege then rejected:=true;end;if not rejected then raise exception 'Operator reporting access';end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
 p:=jsonb_build_object('request_id',gen_random_uuid(),'session_id',session_id,'reason','Reviewed');
 rejected:=false;begin perform public.sg_wms_labor('labor-a','approve',p);exception when raise_exception then rejected:=true;end;if not rejected then raise exception 'Missing labor rate accepted';end if;
 perform public.sg_wms_labor('labor-a','set_rate',jsonb_build_object('request_id',gen_random_uuid(),'user_id','00000000-0000-4000-8000-000000000002','effective_from',day-1,'loaded_hourly',20));
 perform public.sg_wms_labor('labor-a','approve',p);
 perform public.sg_wms_labor('labor-a','record_cost',jsonb_build_object('request_id',gen_random_uuid(),'customer_id',c,'category','packaging','service_date',day,'reference','COST1','description','Boxes','amount',10));
 perform public.sg_wms_labor('labor-a','set_target',jsonb_build_object('request_id',gen_random_uuid(),'customer_id',c,'effective_from',day-1,'quoted_rpp',80,'target_rpp',90,'reference','QUOTE1'));
 s:=public.sg_wms_labor('labor-a','report',jsonb_build_object('from',day,'to',day));
 if (s->'accounts'->0->>'approved_revenue')::numeric<>59.13 or (s->'accounts'->0->>'recorded_other_cost')::numeric<>10 or (s->'accounts'->0->>'quoted_rpp')::numeric<>80 or s->'accounts'->0->>'monthly_revenue_per_lpn' is not null then raise exception 'Report reconciliation: %',s;end if;
 if not exists(select 1 from jsonb_array_elements(s->'productivity') x where x->>'activity'='pick' and (x->>'units')::numeric=20 and (x->>'tasks')::numeric=1 and (x->>'hours')::numeric>0) then raise exception 'Pick productivity absent';end if;
 if (s->'shipping'->>'shipped')::int<>1 or (s->'dock_to_stock'->>'sample')::int<>1 then raise exception 'Operational report mismatch';end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000004',true);
 rejected:=false;begin perform public.sg_wms_labor('labor-a','report',jsonb_build_object('from',day,'to',day));exception when insufficient_privilege then rejected:=true;end;if not rejected then raise exception 'Cross tenant labor access';end if;
end $$;
-- Deterministic two-hour historical fixture for exact cost and margin validation.
reset role;
insert into sg_wms.labor_sessions(warehouse_id,user_id,customer_id,facility_id,activity,started_at,ended_at,status,loaded_hourly)
select 'labor-a','00000000-0000-4000-8000-000000000002',c.id,f.id,'pack',(current_date-1)::timestamp at time zone 'UTC',((current_date-1)::timestamp+interval '2 hours') at time zone 'UTC','approved',20 from sg_wms.customers c join sg_wms.facilities f on f.warehouse_id=c.warehouse_id where c.warehouse_id='labor-a';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $$ declare s jsonb;day date:=(now() at time zone 'UTC')::date;begin
 s:=public.sg_wms_labor('labor-a','report',jsonb_build_object('from',day-1,'to',day));
 if abs((s->'accounts'->0->>'recorded_labor_cost')::numeric-40)>0.02 or abs((s->'accounts'->0->>'recorded_contribution')::numeric-9.13)>0.02 then raise exception 'Direct cost and contribution mismatch %',s;end if;
end $$;
rollback;
