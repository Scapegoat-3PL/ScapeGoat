-- Rollback-only staging acceptance tests.
begin;
insert into sg_wms.members values
 ('inbound-a','00000000-0000-4000-8000-000000000001','admin'),
 ('inbound-a','00000000-0000-4000-8000-000000000002','operator'),
 ('inbound-a','00000000-0000-4000-8000-000000000003','viewer'),
 ('inbound-b','00000000-0000-4000-8000-000000000004','admin');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $$
declare c uuid;c2 uuid;f uuid;f2 uuid;l uuid;l2 uuid;i uuid;i2 uuid;rec uuid;ln uuid;lp uuid;p jsonb;s jsonb; rejected boolean;
begin
 c:=(public.sg_wms_api('inbound-a','customer','{"code":"C1","name":"Customer 1"}')->>'id')::uuid;
 c2:=(public.sg_wms_api('inbound-a','customer','{"code":"C2","name":"Customer 2"}')->>'id')::uuid;
 f:=(public.sg_wms_api('inbound-a','facility','{"code":"F1","name":"Facility 1"}')->>'id')::uuid;
 f2:=(public.sg_wms_api('inbound-a','facility','{"code":"F2","name":"Facility 2"}')->>'id')::uuid;
 l:=(public.sg_wms_api('inbound-a','location',jsonb_build_object('facility_id',f,'code','A01'))->>'id')::uuid;
 l2:=(public.sg_wms_api('inbound-a','location',jsonb_build_object('facility_id',f2,'code','B01'))->>'id')::uuid;
 i:=(public.sg_wms_api('inbound-a','item',jsonb_build_object('customer_id',c,'sku','SKU1','name','Test item'))->>'id')::uuid;
 i2:=(public.sg_wms_api('inbound-a','item',jsonb_build_object('customer_id',c2,'sku','SKU2','name','Other item'))->>'id')::uuid;
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
 p:=jsonb_build_object('request_id',gen_random_uuid(),'customer_id',c,'facility_id',f,'reference','ASN-001','appointment_at','2027-01-02T10:00:00Z');
 rec:=(public.sg_wms_inbound('inbound-a','create_receipt',p)->>'id')::uuid;
 if not (public.sg_wms_inbound('inbound-a','create_receipt',p)->>'replayed')::boolean then raise exception 'receipt retry failed';end if;
 rejected:=false;begin perform public.sg_wms_inbound('inbound-a','add_line',jsonb_build_object('request_id',gen_random_uuid(),'receipt_id',rec,'item_id',i2,'expected',100));exception when raise_exception then rejected:=true;end;
 if not rejected then raise exception 'foreign customer SKU accepted';end if;
 ln:=(public.sg_wms_inbound('inbound-a','add_line',jsonb_build_object('request_id',gen_random_uuid(),'receipt_id',rec,'item_id',i,'expected',100))->>'id')::uuid;
 p:=jsonb_build_object('request_id',gen_random_uuid(),'line_id',ln,'quantity',80,'hold',true,'reason','QC inspection','lot','LOT1','expiry','2028-01-01');
 lp:=(public.sg_wms_inbound('inbound-a','receive',p)->>'id')::uuid;
 if not (public.sg_wms_inbound('inbound-a','receive',p)->>'replayed')::boolean then raise exception 'receive retry failed';end if;
 rejected:=false;begin perform public.sg_wms_inbound('inbound-a','receive',p||jsonb_build_object('request_id',gen_random_uuid(),'quantity',21));exception when raise_exception then rejected:=true;end;
 if not rejected then raise exception 'over receipt accepted';end if;
 rejected:=false;begin perform public.sg_wms_inbound('inbound-a','putaway',jsonb_build_object('request_id',gen_random_uuid(),'lpn_id',lp,'location_id',l));exception when raise_exception then rejected:=true;end;
 if not rejected then raise exception 'held pallet put away';end if;
 rejected:=false;begin perform public.sg_wms_inbound('inbound-a','release',jsonb_build_object('request_id',gen_random_uuid(),'lpn_id',lp,'reason','QC pass'));exception when insufficient_privilege then rejected:=true;end;
 if not rejected then raise exception 'operator released hold';end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
 perform public.sg_wms_inbound('inbound-a','release',jsonb_build_object('request_id',gen_random_uuid(),'lpn_id',lp,'reason','QC pass'));
 rejected:=false;begin perform public.sg_wms_inbound('inbound-a','putaway',jsonb_build_object('request_id',gen_random_uuid(),'lpn_id',lp,'location_id',l2));exception when raise_exception then rejected:=true;end;
 if not rejected then raise exception 'wrong facility accepted';end if;
 perform public.sg_wms_inbound('inbound-a','putaway',jsonb_build_object('request_id',gen_random_uuid(),'lpn_id',lp,'location_id',l));
 rejected:=false;begin perform public.sg_wms_inbound('inbound-a','close',jsonb_build_object('request_id',gen_random_uuid(),'receipt_id',rec));exception when raise_exception then rejected:=true;end;
 if not rejected then raise exception 'shortage close without reason';end if;
 perform public.sg_wms_inbound('inbound-a','close',jsonb_build_object('request_id',gen_random_uuid(),'receipt_id',rec,'reason','20 units short on arrival'));
 rejected:=false;begin perform public.sg_wms_inbound('inbound-a','receive',p||jsonb_build_object('request_id',gen_random_uuid(),'quantity',20));exception when raise_exception then rejected:=true;end;
 if not rejected then raise exception 'closed receipt accepted stock';end if;
 s:=public.sg_wms_inbound('inbound-a','snapshot');
 if jsonb_array_length(s->'lpns')<>1 or (s->'lines'->0->>'received')::bigint<>80 or s->'lpns'->0->>'state'<>'available' or (s->'lpns'->0->>'location_id')::uuid<>l or s->'receipts'->0->>'status'<>'closed' or jsonb_array_length(s->'events')<>6 then raise exception 'reconciliation failed: %',s;end if;
 if jsonb_array_length(public.sg_wms_api('inbound-a','snapshot')->'balances')<>0 then raise exception 'LPN stock double counted';end if;
 rejected:=false;begin perform public.sg_wms_inbound('inbound-b','snapshot');exception when insufficient_privilege then rejected:=true;end;
 if not rejected then raise exception 'cross tenant read';end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
 rejected:=false;begin perform public.sg_wms_inbound('inbound-a','create_receipt',p);exception when insufficient_privilege then rejected:=true;end;
 if not rejected then raise exception 'viewer write allowed';end if;
end $$;
rollback;
