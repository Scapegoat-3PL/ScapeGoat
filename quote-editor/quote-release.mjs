/**
 * Shared presentation contract for browser preview and server-side finalized HTML.
 * Customer-facing N5 layout shows issue and validity dates; revision and forecasts remain internal.
 */
import {renderExistingN5Proposal} from "./n5-proposal-renderer.mjs";
import {SECTIONS,pricingIssues} from "./quote-editor-core.mjs";
export function cleanCustomerRateCardHtml(html){
 const metadata=/<div style="margin-top:10px;font:700 11px Arial,sans-serif;color:#475569;line-height:1\.7">(?:FINALIZED RATE CARD|DRAFT PREVIEW — NOT ISSUED) · Revision [\s\S]*?<\/div>/g;
 const summaryStart='<div style="margin-bottom:45px;border-left:6px solid #FF4B01;padding:14px;background:#ffffff;border-top:2px solid #1A202C;border-right:2px solid #1A202C;border-bottom:2px solid #1A202C">';
 const summaryTitle='<h2 style="margin:0 0 12px;font-size:14px;text-transform:uppercase;letter-spacing:1.5px;color:#1A202C">Projected Charges &amp; Quote Summary</h2>';
 let result=String(html).replace(metadata,"");
 const start=result.indexOf(summaryStart+summaryTitle);
 if(start!==-1){
  const divs=/<div\b[^>]*>|<\/div\s*>/gi;
  divs.lastIndex=start;
  let depth=0,m;
  while((m=divs.exec(result))){
   if(/^<\//.test(m[0]))depth--;else depth++;
   if(depth===0){result=result.slice(0,start)+result.slice(divs.lastIndex);break;}
  }
 }
 return result;
}
export function addCustomerQuoteDates(html,issuedAt){
 let result=cleanCustomerRateCardHtml(html).replace(/<div data-sg-quote-dates="1"[^>]*>[\s\S]*?<\/div>/g,"");
 const issued=new Date(issuedAt);
 if(!Number.isFinite(issued.getTime()))return result;
 const format=d=>new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",timeZoneName:"short",year:"numeric",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}).format(d);
 const dates='<div data-sg-quote-dates="1" style="margin-top:10px;font:700 11px Arial,sans-serif;color:#475569;line-height:1.7">Generated: '+format(issued)+'<br>Valid through: '+format(new Date(issued.getTime()+30*86400000))+'</div>';
 return result.replace(/(REF ID:[^<]*<\/div>)/,(_match,ref)=>ref+dates);
}
export function quotePayload(d){
 const payload=structuredClone(d.current_payload);
 payload.section_1_static??={};
 payload.section_1_static.Hwk_Id=payload.section_1_static.Hwk_Id||d.hwk_id;
 for(const section of SECTIONS){
  payload[section]=(payload[section]||[]).map(row=>{
   if(!row.custom)return row;
   const cadence={per_event:"Per monthly forecast event",recurring:"Monthly",one_time:"One-time"};
   const details=[row.billing_unit?"Per "+row.billing_unit:"",cadence[row.billing_frequency]||"",row.assumption||""].filter(Boolean).join(" · ");
   return {...row,field_name:row.display_label||row.field_name,assumption:details};
  });
 }
 return payload;
}
export function renderQuoteDocument(d,revision,{issuedAt=null,disableActions=true}={}){
 const issues=pricingIssues(d);
 const original=renderExistingN5Proposal(quotePayload(d));
 if(!original||!original.rounded_rate_revenue||!original.html_body)throw Error("N5 proposal renderer did not return full output");
 const figures=original.rounded_rate_revenue;
 const monthlyOperational=Number(figures.total_variable_revenue);
 if(!Number.isFinite(monthlyOperational))throw Error("Operational forecast was not calculated");
 const fees=d.custom_items.map(it=>{
  const row=d.current_payload[it.section]?.find(r=>r.field_name===it.id);
  const q=row?.forecast_quantity;
  return {name:it.description,rate:Number(row?.cost),quantity:q==null?null:Number(q),billing_unit:it.unit,frequency:it.frequency};
 });
 const projected=fees.filter(f=>f.quantity!==null);
 const monthlyOther=projected.filter(f=>f.frequency!=="one_time").reduce((n,x)=>n+x.rate*x.quantity,0);
 const oneTime=projected.filter(f=>f.frequency==="one_time").reduce((n,x)=>n+x.rate*x.quantity,0);
 const rppDenom=Number(d.current_payload.section_1_static?.storage_pallet_equivalent);
 const rpp=rppDenom>0?Math.round(monthlyOperational/rppDenom*100)/100:null;
 const generatedAt=d.generated_at||d.baseline_payload?.generated_at||new Date().toISOString();
 const stamp=issuedAt||null;
 let html=addCustomerQuoteDates(original.html_body,stamp||d.finalized_at||new Date().toISOString());
 if(disableActions){
  // N5 includes a LIVE 'Let's Move Forward' webhook. It must be unusable in
  // an unsent preview or staging presentation to avoid accidental CRM writes.
  html=html.replace(/<a(\s)/g,"<span$1").replace(/<\/a>/g,"</span>")
    .replace(/\shref="[^"]*"/g,"");
 }
 return {html_body:html,monthlyOperational,monthlyOther,oneTime,monthlyTotal:Math.round((monthlyOperational+monthlyOther)*100)/100,projectedRpp:rpp,issues,generatedAt,issuedAt:stamp};
}
