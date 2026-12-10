-- Run ONLY in disposable staging database after 001_foundation.sql. All fixtures rolled back.
begin;
insert into sg_wms.members values
 ('wms-test-a','00000000-0000-4000-8000-000000000001','admin'),
 ('wms-test-a','00000000-0000-4000-8000-000000000002','viewer'),
 ('wms-test-b','00000000-0000-4000-8000-000000000003','admin');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $$
declare c uuid; f uuid; l uuid; i uuid; rid uuid:=gen_random_uuid(); p jsonb; snap jsonb; rejected boolean;
begin
 if not (public.sg_wms_api('wms-test-a','access')->>'enabled')::boolean then raise exception 'admin access failed'; end if;
 if (public.sg_wms_api('wms-test-b','access')->>'enabled')::boolean then raise exception 'cross-tenant access'; end if;
 rejected:=false; begin perform public.sg_wms_api('wms-test-b','snapshot'); exception when insufficient_privilege then rejected:=true; end;
 if not rejected then raise exception 'cross-tenant snapshot leaked'; end if;
 c:=(public.sg_wms_api('wms-test-a','customer','{"code":"C1","name":"Test Customer"}')->>'id')::uuid;
 f:=(public.sg_wms_api('wms-test-a','facility','{"code":"F1","name":"Test Facility"}')->>'id')::uuid;
 l:=(public.sg_wms_api('wms-test-a','location',jsonb_build_object('facility_id',f,'code','A01'))->>'id')::uuid;
 i:=(public.sg_wms_api('wms-test-a','item',jsonb_build_object('customer_id',c,'sku','SKU1','name','Test item','uom','EA'))->>'id')::uuid;
 p:=jsonb_build_object('item_id',i,'location_id',l,'request_id',rid,'delta',10,'reason','Opening count');
 perform public.sg_wms_api('wms-test-a','adjust',p);
 if not (public.sg_wms_api('wms-test-a','adjust',p)->>'replayed')::boolean then raise exception 'retry failed'; end if;
 snap:=public.sg_wms_api('wms-test-a','snapshot');
 if (snap->'balances'->0->>'qty')::bigint<>10 or jsonb_array_length(snap->'ledger')<>1 then raise exception 'duplicate posting'; end if;
 rejected:=false; begin perform public.sg_wms_api('wms-test-a','adjust',p||jsonb_build_object('request_id',gen_random_uuid(),'delta',-11)); exception when raise_exception then rejected:=true; end;
 if not rejected then raise exception 'negative inventory allowed'; end if;
 snap:=public.sg_wms_api('wms-test-a','snapshot');
 if (snap->'balances'->0->>'qty')::bigint<>10 or jsonb_array_length(snap->'ledger')<>1 then raise exception 'failed adjustment altered inventory'; end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
 if public.sg_wms_api('wms-test-a','snapshot')->>'role'<>'viewer' then raise exception 'viewer read failed'; end if;
 rejected:=false; begin perform public.sg_wms_api('wms-test-a','adjust',p); exception when insufficient_privilege then rejected:=true; end;
 if not rejected then raise exception 'viewer write allowed'; end if;
 rejected:=false; begin perform 1 from sg_wms.balances; exception when insufficient_privilege then rejected:=true; end;
 if not rejected then raise exception 'direct table access allowed'; end if;
end $$;
rollback;
