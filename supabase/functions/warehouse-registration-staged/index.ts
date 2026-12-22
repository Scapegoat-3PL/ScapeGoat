// STAGED: do not publish without rate limiting, verified email recovery and Form 2 adapter.
import {createClient} from "npm:@supabase/supabase-js@2.49.10";
const origin="https://scapegoat3plwarehouserates.com";
const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type","Vary":"Origin","Cache-Control":"no-store","Content-Type":"application/json"};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const hash=async (s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
Deno.serve(async req=>{
 if(req.headers.get("origin")!==origin)return reply({error:"origin_not_allowed"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
 try{
  const raw=await req.text();if(raw.length>10000)return reply({error:"request_too_large"},413);
  const body=JSON.parse(raw);
  if(typeof body.token!=="string"||!/^[a-f0-9]{64}$/.test(body.token))return reply({error:"invalid_session"},400);
  const digest=await hash(body.token);
  if(body.action==="register"){
   if(!body.profile||typeof body.profile!=="object"||Array.isArray(body.profile))return reply({error:"invalid_profile"},400);
   const keys=["warehouse_name","street","city","state","contact_email","contact_name","phone","website","zip","objective","opportunities"];
   const profile=Object.fromEntries(keys.map(k=>[k,body.profile[k]]));
   const {data,error}=await admin.rpc("register_warehouse_stage1",{p:profile,h:digest});
   if(error||!data)return reply({error:"registration_unavailable"},409);
   return reply({ok:true,opportunities:data.opportunities});
  }
  if(body.action==="resume"){
   const {data:r,error}=await admin.from("warehouse_registration_sessions").select("warehouse_id,contact_name,contact_email,phone,website,zip,objective,opportunities,completed_at").eq("token_hash",digest).gt("expires_at",new Date().toISOString()).maybeSingle();
   if(error||!r)return reply({error:"invalid_or_expired_session"},404);
   const {data:w,error:we}=await admin.from("warehouses").select("warehouse_name,street,city,state").eq("warehouse_id",r.warehouse_id).single();
   if(we||!w)return reply({error:"registration_unavailable"},409);
   const {warehouse_id,...profile}=r;
   return reply({ok:true,profile:{...profile,...w}});
  }
  return reply({error:"unknown_action"},400);
 }catch{return reply({error:"invalid_request"},400)}
});
