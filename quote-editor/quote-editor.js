import {SECTIONS,newDraft,changeRate,resetRate,addLine,removeLine,targetRpp,preview,changeQuantity,pricingIssues,getForecastQuantity} from "./quote-editor-core.mjs";
import {renderExistingN5Proposal} from "./n5-proposal-renderer.mjs";
import {renderQuoteDocument,addCustomerQuoteDates} from "./quote-release.mjs";
import {repriceQuote} from "./n3-reprice.mjs";
import {createRateCardPdf,pdfFilename,acceptanceUrl} from "./site/pdf-rate-card.mjs";
const $=id=>document.getElementById(id),sectionLabels={section_2_inbound_rows:"Inbound",section_3_storage_rows:"Storage",section_4_outbound_rows:"Outbound",section_5_misc_rows:"Miscellaneous / VAS"};
const fmt=v=>v===null||v===undefined?"Not projected":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(v);
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const apiOrigin=location.origin; // Cloudflare Worker routes /api/* on this same preview origin
let quote=null,rev=null,changes=[],busy=false,mode="locked",quoteId="",token="",savedFinalHtml=null,deliveryEnabled=false,verifiedRecipients=null,deliveryReasons=null;
const stamp=when=>when?new Intl.DateTimeFormat("en-US",{year:"numeric",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/Los_Angeles",timeZoneName:"short"}).format(new Date(when)):"Not recorded";
function notice(t,good=false){$("notice").textContent=t;$("notice").className="notice"+(good?" good":"")}
// Save each committed field adjustment immediately through the existing version-checked API.
// A failed save remains staged and must never be reported as saved.
async function savePendingEdits(){
 if(mode!=="live"||busy||!changes.length)return;
 busy=true;render();notice("Saving rate card changes...");
 try{
  const saved=await api("/api/quotes/"+encodeURIComponent(quoteId),"PATCH",{expected_revision:rev,operations:changes.slice()});
  quote=saved.draft;rev=saved.revision;changes=[];
  notice("Changes saved — revision "+rev+".",true);
 }catch(e){
  notice("Changes not saved: "+e.message+". Retry or reload to review the latest revision.");
  const retry=el("button","alt","Retry save");retry.type="button";retry.addEventListener("click",savePendingEdits);$("notice").append(" ",retry);
 }finally{busy=false;render()}
}
function staged(op,next,msg){
 quote=next;changes.push(op);
 if(mode==="live"){void savePendingEdits()}else{notice("");render()}
}
window.addEventListener("beforeunload",e=>{if(mode==="live"&&changes.length){e.preventDefault();e.returnValue=""}});
function lineView(r){
 const wrapper=el("div","line");const desc=el("div","desc");
 desc.append(el("strong","",r.display_label||r.field_name.replaceAll("_"," ")));
 if(r.assumption)desc.append(el("small","",r.assumption));
 if(quote.manual_overrides[r.section+":"+r.field_name])desc.append(el("span","tag","NEGOTIATED RATE"));
 if(r.custom)desc.append(el("span","tag","CUSTOM ITEM"));
 wrapper.append(desc,el("span","sub",r.billing_unit||"Per service"));
 const input=el("input");input.type="number";input.min="0";input.step=/^storage_cuft_(base|longterm)$/.test(r.field_name)?".0001":".01";input.value=(quote.baseline_payload?.pricing_review_required_lines||[]).some(x=>x.section===r.section&&x.field_name===r.field_name)&&!quote.manual_overrides[r.section+":"+r.field_name]?"":r.cost;input.placeholder="Enter rate";input.disabled=busy||quote.status!=="draft";
 input.setAttribute("aria-label","Rate for "+(r.display_label||r.field_name));
 input.addEventListener("change",()=>{try{staged({type:"edit_rate",section:r.section,field_name:r.field_name,rate:input.value},changeRate(quote,r.section,r.field_name,input.value),"Only this rate changed; no RPP redistribution.");}catch(e){notice(e.message);render()}});
 const q=el("input");q.type="number";q.min="0";q.step=".01";q.placeholder="As needed";q.value=r.forecast_quantity??"";
 q.disabled=busy||quote.status!=="draft";q.setAttribute("aria-label","Monthly forecast quantity for "+(r.display_label||r.field_name));
 q.title=r.quantity_source==="opportunity"?"Forecast supplied by this opportunity. Editing it may affect related quantities.":"Forecast is optional: leave blank for As needed. No estimated revenue is added without a quantity.";
 q.addEventListener("change",()=>{if(q.value===""){notice("Forecast quantity is optional. Leave missing volumes As needed; no forecast is invented. Previously supplied source volumes are preserved.");return}
 try{staged({type:"edit_quantity",section:r.section,field_name:r.field_name,quantity:q.value},changeQuantity(quote,r.section,r.field_name,q.value),"Forecast quantity updated for this opportunity. Related service volumes may also change.");}catch(e){notice(e.message);render()}}); 
 wrapper.append(input,q,el("strong","money",r.value===null?"—":fmt(r.value)));
 const buttons=el("div");const custom=Boolean(r.custom),overridden=Boolean(quote.manual_overrides[r.section+":"+r.field_name]);
 if(custom||overridden){const b=el("button","alt",custom?"Remove":"Reset");b.type="button";b.disabled=busy||quote.status!=="draft";b.style.padding="5px 8px";b.style.fontSize="12px";b.addEventListener("click",()=>{try{if(custom)staged({type:"remove_line",id:r.field_name},removeLine(quote,r.field_name),"Custom charge removed.");else staged({type:"reset_rate",section:r.section,field_name:r.field_name},resetRate(quote,r.section,r.field_name),"Generated rate restored.");}catch(e){notice(e.message)}});buttons.append(b)}
 wrapper.append(buttons);return wrapper;
}
function render(){
 $("title").textContent=quote?.hwk_id||"SECURE RATE CARD";
 $("target").value=quote?.requested_target_rpp??"";
 const editable=!!quote&&!busy&&quote.status==="draft";
 $("target").disabled=!editable;$("add").disabled=!editable;$("recalculate").disabled=!editable;
 $("finalizedBanner").hidden=quote?.status!=="finalized";
 $("revise").disabled=busy||!quote||quote.status!=="finalized";
 $("reload").disabled=busy||mode==="locked";
 $("preview").disabled=!quote||busy;
 updateRecipientDelivery();
 const wrap=$("sections");wrap.replaceChildren();
 if(!quote){wrap.append(el("p","sub","No rate card loaded. Open an authorized link or add ?demo=1 to the URL for a synthetic demonstration."));return}
 const p=preview(quote);
 const issues=pricingIssues(quote);
 $("forecast").textContent=issues.join(" · ");
 for(const section of SECTIONS){
 const box=el("section","rates"),heading=el("h2","",sectionLabels[section]);box.append(heading);
 const head=el("div","line line-head");
 for(const title of ["Service","Billing unit","Rate","Forecast qty","Est. line value",""])head.append(el("span","",title));box.append(head);
 for(const r of p.rows.filter(r=>r.section===section))box.append(lineView(r));
 wrap.append(box);
 }
}
async function api(path,method="GET",body=null){
 const response=await fetch(apiOrigin+path,{method,mode:"cors",cache:"no-store",headers:{"Authorization":"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const data=await response.json().catch(()=>({error:"API returned an invalid response"}));
 if(!response.ok)throw Error(data.error||"HTTP "+response.status);return data;
}
async function load(){
 if(mode!=="live")return;busy=true;render();notice("Loading secure quote...");
 try{const result=await api("/api/quotes/"+encodeURIComponent(quoteId));quote=result.draft;rev=result.revision;savedFinalHtml=result.final_html||null;deliveryEnabled=result.delivery_enabled===true;verifiedRecipients=result.delivery_recipients||null;deliveryReasons=result.delivery_reasons||null;changes=[];notice("")}
 catch(e){quote=null;notice("Unable to load: "+e.message)}
 busy=false;render();
 if(query.get("intent")==="finalize"&&quote?.status==="draft")$("deliveryMethod").scrollIntoView({block:"center"});
}
$("rppForm").addEventListener("submit",async e=>{
 e.preventDefault();
 if(!quote||busy||quote.status!=="draft")return;
 const amount=$("target").value;
 if(!amount||!Number.isFinite(Number(amount))||Number(amount)<=0){notice("Enter a Target RPP greater than zero.");return}
 if(mode==="demo"){
  try{
   quote=repriceQuote(quote,amount);
   const r=quote.reprice_result;
   notice("N3 recalculated this demonstration. Target "+fmt(r.target_rpp)+
    ", achieved "+fmt(r.achieved_rpp)+
    (r.status!=="achieved"?" — outside the possible range; adjust the target.":"."),r.status==="achieved");
   render();
  }catch(err){notice("Unable to reprice: "+err.message);render()}
  return;
 }
 if(mode!=="live")return;
 busy=true;render();notice("Recalculating Target RPP through N3...");
 try{
  if(changes.length){
   const saved=await api("/api/quotes/"+encodeURIComponent(quoteId),"PATCH",{expected_revision:rev,operations:changes});
   quote=saved.draft;rev=saved.revision;changes=[];
  }
  const result=await api("/api/quotes/"+encodeURIComponent(quoteId)+"/reprice","POST",
   {expected_revision:rev,target_rpp:Number(amount)});
  quote=result.draft;rev=result.revision;changes=[];
  const r=result.reprice_result;
  notice("N3 repricing saved to revision "+rev+". Target "+fmt(r.target_rpp)+
   ", achieved "+fmt(r.achieved_rpp)+
   (r.status!=="achieved"?". The target cannot be reached with negotiated rate locks or the 30% downside cap; finalization is blocked until changed.":"."),r.status==="achieved");
 }catch(err){notice("RPP recalculation failed: "+err.message+". Existing negotiated rates were not lost.")}
 busy=false;render();
});
$("add").addEventListener("click",()=>{if(quote?.status==="draft"&&!busy)$("addDialog").showModal()});
$("cancel").addEventListener("click",()=>$("addDialog").close());
$("addForm").addEventListener("submit",e=>{
 e.preventDefault();if(!quote||busy)return;
 const section={inbound:SECTIONS[0],storage:SECTIONS[1],outbound:SECTIONS[2],misc:SECTIONS[3]}[$("category").value];
 const op={type:"add_line",id:"custom_"+crypto.randomUUID().replaceAll("-",""),section,description:$("name").value,unit:$("unit").value,rate:$("rate").value,quantity:$("quantity").value===""?null:Number($("quantity").value),frequency:$("frequency").value,assumption:$("assumption").value};
 try{staged(op,addLine(quote,op),"Custom charge added only to this opportunity.");e.currentTarget.reset();$("addDialog").close()}catch(err){notice(err.message)}
});
$("revise").addEventListener("click",async()=>{
 if(!quote||busy||quote.status!=="finalized")return;
 if(mode==="demo"){quote={...quote,status:"draft",revision:rev+1,finalized_at:null};delete quote.issued_revision;rev++;savedFinalHtml=null;notice("");render();return;}
 if(mode!=="live")return;
 busy=true;render();
 try{
  const result=await api("/api/quotes/"+encodeURIComponent(quoteId)+"/revise","POST",{expected_revision:rev});
  const next=new URL(result.edit_url,location.origin);
  if(next.origin!==location.origin||!uuid.test(next.searchParams.get("quote_id")||""))throw Error("Invalid draft link");
  location.replace(next.href);return;
 }catch(e){notice("Could not open draft: "+e.message)}
 busy=false;render();
});
$("reload").addEventListener("click",()=>{if(changes.length&&!confirm("Discard unsaved changes?"))return;if(mode==="demo")location.reload();else load()});

function openRateCardPreview(){
 if(!quote||busy)return;
 try{
  const output=quote.status==="finalized"&&savedFinalHtml?{html_body:addCustomerQuoteDates(savedFinalHtml,quote.finalized_at)}:renderQuoteDocument(quote,rev);
  if(!output||typeof output.html_body!=="string")throw Error("N5 returned no proposal");
  // The ORIGINAL N5 template includes a live 'Let's Move Forward' webhook.
  // Remove all actions in the preview ONLY; do not change N5's layout.
  const doc=new DOMParser().parseFromString(output.html_body,"text/html");
  doc.querySelectorAll("script,form").forEach(node=>node.remove());
  doc.querySelectorAll("a").forEach(node=>{
   node.removeAttribute("href");node.style.pointerEvents="none";
   node.setAttribute("title","Disabled in quote preview");
  });
  doc.querySelectorAll("*").forEach(node=>{
   for(const attr of [...node.attributes]){
    if(/^on/i.test(attr.name))node.removeAttribute(attr.name);
   }
  });
  $("previewFrame").srcdoc="<!doctype html>\n"+doc.documentElement.outerHTML;
  $("previewDetails").textContent="Preview only — no email is sent.";
  $("previewDialog").showModal();
 }catch(err){notice("Unable to render the N5 preview: "+err.message);}
}
$("preview").addEventListener("click",openRateCardPreview);
$("closePreview").addEventListener("click",()=>$("previewDialog").close());


function finalizedPresentationHtml(){
 const n5=savedFinalHtml||renderQuoteDocument(quote,rev,{
   issuedAt:quote.finalized_at||new Date().toISOString(),disableActions:mode!=="live"
 }).html_body;
 const doc=new DOMParser().parseFromString(n5,"text/html");
 doc.querySelectorAll("script,form").forEach(n=>n.remove());
 const allowed=mode==="live"&&quote.status==="finalized"?acceptanceUrl(quote.hwk_id):null;
 let actionExists=false;
 doc.querySelectorAll("a").forEach(node=>{
  if(allowed&&node.getAttribute("href")===allowed){
   node.setAttribute("target","_blank");node.setAttribute("rel","noopener noreferrer");
   actionExists=true;
  }else{node.removeAttribute("href");node.style.pointerEvents="none"}
 });
 // Finalized quotes issued under the older HTML-only release lost the CTA
 // because their anchors were transformed into spans; restore ONLY the
 // known Hawkish acceptance link, never arbitrary links.
 if(allowed&&!actionExists){
  const span=[...doc.querySelectorAll("span")].find(n=>n.textContent?.trim()==="Let's Move Forward");
  if(span){
   const a=doc.createElement("a");
   for(const attr of [...span.attributes])a.setAttribute(attr.name,attr.value);
   a.textContent="Let's Move Forward";a.setAttribute("href",allowed);
   a.setAttribute("target","_blank");a.setAttribute("rel","noopener noreferrer");
   span.replaceWith(a);
  }
 }
 doc.querySelectorAll("*").forEach(node=>{
  for(const attr of [...node.attributes])if(/^on/i.test(attr.name))node.removeAttribute(attr.name);
 });
 return "<!doctype html>\n"+doc.documentElement.outerHTML;
}
function exportPresentation(download=true){
 if(download){
  try{
   const doc=createRateCardPdf(quote,rev,{enableAcceptance:mode==="live"});
   doc.save(pdfFilename(quote,rev));
   notice("Finalized PDF downloaded. Open it to view the customer-ready rate card.",true);
  }catch(e){notice("PDF download failed: "+e.message)}
  return;
 }
 const blob=new Blob([finalizedPresentationHtml()],{type:"text/html;charset=utf-8"});
 const href=URL.createObjectURL(blob);
 const a=document.createElement("a");a.href=href;a.target="_blank";a.rel="noopener noreferrer";a.click();
 setTimeout(()=>URL.revokeObjectURL(href),30000);
}
const emailIsValid=value=>/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(String(value||"").trim())&&String(value||"").trim().length<=254;
function deliveryProblem(method){
 if(method==="presentation")return "";
 if(mode==="demo")return "Email requires a secure rate card link.";
 if(!deliveryEnabled)return "Email delivery unavailable.";
 if(verifiedRecipients?.verified!==true)return "No verified opportunity contacts.";
 if(method==="customer"&&!emailIsValid(verifiedRecipients.customer))return "Client email missing or conflicting.";
 if((method==="customer"||method==="sales")&&!emailIsValid(verifiedRecipients.sales))return "Warehouse sales email missing.";
 if(method==="manager"&&!emailIsValid(verifiedRecipients.manager))return "Warehouse manager email missing.";
 return "";
}
function updateRecipientDelivery(){
 const method=$("deliveryMethod").value;
 const problem=quote?deliveryProblem(method):"";
 $("deliveryWarning").textContent=problem;
 $("deliveryWarning").hidden=!problem;
 $("deliveryMethod").disabled=busy||!quote;
 $("confirmFinalize").textContent=method==="presentation"?(quote?.status==="finalized"?"Download PDF":"Finalize & Download PDF"):(quote?.status==="finalized"?"Send Rate Card":"Finalize & Send Rate Card");
 $("confirmFinalize").disabled=!quote||busy||!["draft","finalized"].includes(quote.status)||pricingIssues(quote).length>0||!!problem;
}
$("deliveryMethod").addEventListener("change",updateRecipientDelivery);
$("confirmFinalize").addEventListener("click",async()=>{
 if(!quote||busy)return;
 const method=$("deliveryMethod").value;
 const problem=deliveryProblem(method);
 if(problem){notice(problem);return}
 if(pricingIssues(quote).length){notice(pricingIssues(quote).join(" · "));return}
 if(mode==="demo"){
  if(method!=="presentation")return;
  quote.status="finalized";quote.finalized_at=new Date().toISOString();
  render();exportPresentation(true);return;
 }
 if(mode!=="live")return;
 busy=true;render();
 try{
  if(quote.status==="draft"&&changes.length){
   const saved=await api("/api/quotes/"+encodeURIComponent(quoteId),"PATCH",{expected_revision:rev,operations:changes});
   quote=saved.draft;rev=saved.revision;changes=[];
  }
  if(quote.status==="draft"){
   const result=await api("/api/quotes/"+encodeURIComponent(quoteId)+"/finalize","POST",{expected_revision:rev,delivery_method:method});
   quote=result.draft;rev=result.revision;savedFinalHtml=result.final_html||null;
   verifiedRecipients=result.delivery_recipients||null;deliveryEnabled=result.delivery_enabled===true;
  }
  if(method==="presentation"){exportPresentation(true)}
  else{
   const sent=await api("/api/quotes/"+encodeURIComponent(quoteId)+"/deliver","POST",{expected_revision:rev,channel:method});
   notice("Queued for Aria. Email not yet confirmed sent.",true);
  }
 }catch(e){notice("Unable to complete: "+e.message+(quote?.status==="finalized"?" Rate card remains finalized.":""))}
 busy=false;render();
});

const query=new URLSearchParams(location.search);quoteId=query.get("quote_id")||"";
const fragment=new URLSearchParams(location.hash.slice(1));const supplied=fragment.get("access_token");
if(supplied&&uuid.test(quoteId)){sessionStorage.setItem("scapegoat_quote_token:"+quoteId,supplied);history.replaceState(null,"",location.pathname+location.search)}
if(uuid.test(quoteId))token=sessionStorage.getItem("scapegoat_quote_token:"+quoteId)||"";
if(token&&uuid.test(quoteId)){mode="live";load()}
else if(query.get("demo")==="1"){
 mode="demo";const baseline_payload={section_1_static:{Warehouse_rpp:50,storage_pallet_equivalent:100},section_2_inbound_rows:[{field_name:"inbound_container_min",display_label:"Container Unload",cost:850,billing_unit:"container",forecast_quantity:2,billing_frequency:"per_event",assumption:"Per floor-loaded container"}],section_3_storage_rows:[{field_name:"storage_pallet_base",display_label:"Pallet Storage",cost:20,billing_unit:"pallet/month",forecast_quantity:100,billing_frequency:"recurring"}],section_4_outbound_rows:[{field_name:"b2b_pallet_out",display_label:"Outbound Pallet",cost:13,billing_unit:"pallet",forecast_quantity:100,billing_frequency:"per_event"}],section_5_misc_rows:[]};
 baseline_payload.section_1_static={...baseline_payload.section_1_static,Hwk_Id:"HWK-DEMO",selected_warehouse_name:"Sample Warehouse Partner",city:"Los Angeles",state:"CA"};
 baseline_payload.section_2_inbound={inbound_type:"Floor-loaded",has_pallet_in:false,has_container_unload:true,container_avg_inbound_qty_per_month:2,container_avg_qty_per_inbound:500,Master_Carton_In:0.68,inbound_container_min:850};
 baseline_payload.section_2_inbound_rows.unshift({field_name:"master_carton_in",cost:0.68,assumption:"Carton handling"});
 baseline_payload.section_3_storage={storage_type:"Pallet",Storage_Qty:100,storage_pallet_equivalent:100,storage_pallet_base:20};
 baseline_payload.section_4_outbound={DTC:{dtc_vol:0},B2B:{retail_vol:0},PalletOut:{pallet_vol:10,pallets_per_order:10,b2b_pallet_out:13,bol_fee:8}};
 baseline_payload.section_4_outbound_rows.push({field_name:"bol_fee",cost:8,assumption:"Per outbound shipment"});
 baseline_payload.section_5_misc={monthly_minimum:1000};
 quote=newDraft({quote_id:"DEMO",hwk_id:"HWK-DEMO",warehouse_id:"DEMO",baseline_payload});quote.generated_at=new Date().toISOString();rev=1;
 notice("");render();
}else render();
