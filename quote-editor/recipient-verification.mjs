/** Server-only contact routing. No user-entered addresses. */
const canonicalEmail=value=>{
 const v=String(value??"").trim().toLowerCase();
 return v.length<=254&&/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(v)?v:null;
};
export function resolveVerifiedRecipients({hwkId,warehouseId,warehouse,sourceRows=[]}){
 const id=String(warehouseId||"").trim().toLowerCase(),lead=String(hwkId||"").trim();
 const matched=sourceRows.filter(r=>String(r.lead_id||"").trim()===lead&&String(r.warehouse_id||"").trim().toLowerCase()===id);
 if(!lead||!warehouse||String(warehouse.warehouse_id||"").trim().toLowerCase()!==id||!matched.length)
  return {verified:false,customer:null,sales:null,manager:null};
 const customers=new Set(matched.flatMap(r=>[canonicalEmail(r.lead_email),canonicalEmail(r.email)]).filter(Boolean));
 return {verified:true,customer:customers.size===1?[...customers][0]:null,sales:canonicalEmail(warehouse.sales_rep_email),manager:canonicalEmail(warehouse.warehouse_email)};
}
export function resolveDeliveryDestination({channel,verifiedRecipients}){
 if(!["customer","sales","manager"].includes(channel))throw Error("Choose a delivery method.");
 if(!verifiedRecipients?.verified)throw Error("No verified opportunity contacts.");
 const email=canonicalEmail(verifiedRecipients[channel]);
 if(!email)throw Error(channel==="customer"?"Client email missing or conflicting.":channel==="sales"?"Warehouse sales email missing.":"Warehouse manager email missing.");
 const cc=channel==="customer"?canonicalEmail(verifiedRecipients.sales):null;
 if(channel==="customer"&&!cc)throw Error("Warehouse sales email missing.");
 return {email,cc:cc===email?null:cc,recipientSource:"source_record"};
}
