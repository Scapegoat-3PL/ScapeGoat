import test from "node:test";
import assert from "node:assert/strict";
import {runN3} from "../n3-engine.mjs";
import {runN4} from "../n4-engine.mjs";
import {newDraft,changeRate,changeQuantity,preview,resetRate} from "../quote-editor-core.mjs";
import {repriceQuote} from "../n3-reprice.mjs";
import {renderQuoteDocument} from "../quote-release.mjs";
const volume=1000,peq=volume/(115200/1728);
const fixture=()=>({
 section_1_static:{Hwk_Id:"HWK-CUFTTEST",Warehouse_rpp:21.3733333333,storage_pallet_equivalent:peq,storage_type:"CBM"},
 section_2_inbound:{inbound_type:"None",has_pallet_in:false,has_container_unload:false},
 section_3_storage:{storage_type:"CBM",storage_billing_uom:"CUFT",Storage_Qty:volume,storage_volume_cuft:volume,storage_pallet_equivalent:peq,storage_pallet_base:21.37,storage_cuft_base:.3206,storage_cuft_longterm:.4809},
 section_4_outbound:{DTC:{dtc_vol:0},B2B:{retail_vol:0},PalletOut:{pallet_vol:0}},section_5_misc:{monthly_minimum:1000}
});
const make=()=>newDraft({quote_id:"CUFT-TEST",hwk_id:"HWK-CUFTTEST",warehouse_id:"FAKE",baseline_payload:runN4(runN3(fixture()))});
const rate=(d,id)=>d.current_payload.section_3_storage_rows.find(r=>r.field_name===id).cost;
test("volume quote generates cubic foot rates, not pallet rates, and reconciles N3/N5",()=>{
 const d=make(),p=d.current_payload;
 assert.deepEqual(p.section_3_storage_rows.map(r=>r.field_name),["storage_cuft_base","storage_cuft_longterm"]);
 assert.equal(rate(d,"storage_cuft_base"),.3206);
 assert.equal(rate(d,"storage_cuft_longterm"),.4809);
 const rendered=renderQuoteDocument(d,1);
 assert.match(rendered.html_body,/\$0\.3206 \/ CUFT/);
 assert.match(rendered.html_body,/MONTHLY CUBIC FOOT STORAGE/);
 assert.equal(rendered.monthlyOperational,320.6);
 assert.equal(rendered.projectedRpp,21.37);
 assert.equal(preview(d).rows.find(r=>r.field_name==="storage_cuft_base").forecast_quantity,1000);
 assert.equal(preview(d).rows.find(r=>r.field_name==="storage_cuft_longterm").forecast_quantity,null);
});
test("volumetric rate edit, reset, forecast and RPP retain precision and unit",()=>{
 const d=make(),e=changeRate(d,"section_3_storage_rows","storage_cuft_base",.3327);
 assert.equal(rate(e,"storage_cuft_base"),.3327);
 assert.equal(rate(e,"storage_cuft_longterm"),.4991);
 assert.equal(renderQuoteDocument(e,2).monthlyOperational,332.7);
 const q=changeQuantity(e,"section_3_storage_rows","storage_cuft_base",1234);
 assert.equal(q.current_payload.section_1_static.storage_pallet_equivalent,18.509999999999998);
 assert.equal(renderQuoteDocument(q,3).monthlyOperational,410.55);
 assert.equal(rate(resetRate(e,"section_3_storage_rows","storage_cuft_base"),"storage_cuft_longterm"),.4809);
});
test("volumetric target RPP reprices CUFT, not pallet rows",()=>{
 const d=make(),r=repriceQuote(d,25);
 assert.equal(r.calculation_status,"n3_reconciled");
 assert.ok(Math.abs(r.reprice_result.achieved_rpp-25)<=.01);
 assert.deepEqual(r.current_payload.section_3_storage_rows.map(x=>x.field_name),["storage_cuft_base","storage_cuft_longterm"]);
 assert.equal(rate(r,"storage_cuft_base"),.375);
 assert.equal(rate(r,"storage_cuft_longterm"),.5625);
 assert.equal(renderQuoteDocument(r,2).monthlyOperational,375);
});
