import test from "node:test";
import assert from "node:assert/strict";
import {newDraft,changeRate,changeQuantity,addLine} from "../quote-editor-core.mjs";
import {renderQuoteDocument,cleanCustomerRateCardHtml,addCustomerQuoteDates} from "../quote-release.mjs";
const baseline=()=>({
 section_1_static:{Hwk_Id:"HWK-TEST",selected_warehouse_name:"Example Warehouse",Warehouse_rpp:50,storage_pallet_equivalent:100},
 section_2_inbound:{inbound_type:"Floor-loaded",has_pallet_in:false,has_container_unload:true,container_avg_inbound_qty_per_month:2,container_avg_qty_per_inbound:500,Master_Carton_In:0.68,inbound_container_min:850},
 section_3_storage:{storage_type:"Pallet",Storage_Qty:100,storage_pallet_equivalent:100,storage_pallet_base:20},
 section_4_outbound:{DTC:{dtc_vol:0},B2B:{retail_vol:0},PalletOut:{pallet_vol:10,pallets_per_order:10,b2b_pallet_out:13,bol_fee:8}},
 section_5_misc:{monthly_minimum:1000},
 section_2_inbound_rows:[{field_name:"master_carton_in",cost:0.68},{field_name:"inbound_container_min",cost:850}],
 section_3_storage_rows:[{field_name:"storage_pallet_base",cost:20}],
 section_4_outbound_rows:[{field_name:"b2b_pallet_out",cost:13},{field_name:"bol_fee",cost:8}],
 section_5_misc_rows:[]
});
const draft=()=>newDraft({quote_id:"TEST",hwk_id:"HWK-TEST",warehouse_id:"TEST",baseline_payload:baseline()});
test("final proposal omits internal summary and metadata while retaining the issue timestamp internally",()=>{
 const issuedAt="2026-11-18T20:20:00.000Z";
 const doc=renderQuoteDocument(draft(),2,{issuedAt,disableActions:true});
 assert.doesNotMatch(doc.html_body,/FINALIZED RATE CARD|Finalized:|Projected Charges|Projected monthly subtotal/);
 assert.equal(doc.issuedAt,issuedAt);
 assert.match(doc.html_body,/Inbound Operations/);
 assert.match(doc.html_body,/Validity: Official Quote valid for 30 days/);
 assert.doesNotMatch(doc.html_body,/<a\s+href=/);
 assert.equal(doc.monthlyOperational,5080);
 assert.equal(doc.projectedRpp,50.8);
});
test("BOL forecast change updates N5 operational volume and subtotal",()=>{
 const q=changeQuantity(draft(),"section_4_outbound_rows","bol_fee",8);
 const doc=renderQuoteDocument(q,2);
 assert.equal(doc.monthlyOperational,4804);
 assert.equal(doc.projectedRpp,48.04);
 assert.match(doc.html_body,/8 shipments/);
});
test("new monthly custom charge appears in N5 table but projection stays internal",()=>{
 let q=addLine(draft(),{id:"custom_inspection",section:"section_5_misc_rows",description:"Inspection",rate:25,unit:"pallet",frequency:"recurring",quantity:50});
 const doc=renderQuoteDocument(q,2);
 assert.equal(doc.monthlyOperational,5080);
 assert.equal(doc.monthlyOther,1250);
 assert.equal(doc.monthlyTotal,6330);
 assert.match(doc.html_body,/INSPECTION/);
 assert.doesNotMatch(doc.html_body,/Projected Charges|Projected monthly subtotal/);
});
test("negotiated rate cut changes N5 figures without redistributing other sections",()=>{
 const q=changeRate(draft(),"section_2_inbound_rows","inbound_container_min",750);
 const doc=renderQuoteDocument(q,2);
 assert.equal(doc.monthlyOperational,4880);
 assert.match(doc.html_body,/\$750\.00 minimum applies/);
 assert.match(doc.html_body,/Storage &amp; Inventory/);
});

test("legacy finalized HTML removes only the two generated blocks including nested custom forecasts",()=>{
 const raw="<div>REF ID: HWK-TEST</div><div style=\"margin-top:10px;font:700 11px Arial,sans-serif;color:#475569;line-height:1.7\">FINALIZED RATE CARD · Revision 2<br>Generated: Nov 30<br>Finalized: Dec 1<br>Valid through: Dec 31</div><div style=\"margin-bottom:45px;border-left:6px solid #FF4B01;padding:14px;background:#ffffff;border-top:2px solid #1A202C;border-right:2px solid #1A202C;border-bottom:2px solid #1A202C\"><h2 style=\"margin:0 0 12px;font-size:14px;text-transform:uppercase;letter-spacing:1.5px;color:#1A202C\">Projected Charges &amp; Quote Summary</h2><p>Subtotal</p><div><div>Nested custom projection</div></div></div><div>Validity: Official Quote valid for 30 days</div>";
 assert.equal(cleanCustomerRateCardHtml(raw),"<div>REF ID: HWK-TEST</div><div>Validity: Official Quote valid for 30 days</div>");
 assert.equal(cleanCustomerRateCardHtml(cleanCustomerRateCardHtml(raw)),cleanCustomerRateCardHtml(raw));
});

test("customer dates immediately follow reference and use immutable issue time plus 30 days",()=>{
 const issuedAt="2026-12-01T18:09:23.492Z";
 const doc=renderQuoteDocument(draft(),2,{issuedAt});
 assert.match(doc.html_body,/REF ID: HWK-TEST\s*<\/div><div data-sg-quote-dates="1"[^>]*>Generated: Dec 1, 2026, 10:09 AM PST<br>Valid through: Dec 31, 2026, 10:09 AM PST<\/div>/);
 assert.equal(addCustomerQuoteDates(doc.html_body,issuedAt),doc.html_body);
 assert.doesNotMatch(doc.html_body,/FINALIZED RATE CARD|Projected Charges/);
});
