const url=Deno.env.get("SUPABASE_URL")!, secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const origin="https://app.scapegoat3plwarehouserates.com";
const headers={"Content-Type":"application/json","Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Vary":"Origin"};
const reply=(obj:unknown,status=200)=>new Response(JSON.stringify(obj),{status,headers});
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply({error:"Method not allowed"},405);
 if(req.headers.get("origin")&&req.headers.get("origin")!==origin)return reply({error:"Invalid origin"},403);
 const token=req.headers.get("authorization");if(!token?.startsWith("Bearer "))return reply({error:"Authentication required"},401);
 const apiKey=req.headers.get("apikey");if(!apiKey)return reply({error:"Authentication required"},401);
 try{
  const body=await req.json();
  const caller=await fetch(url+"/auth/v1/user",{headers:{apikey:apiKey,Authorization:token}});
  if(!caller.ok)return reply({error:"Authentication required"},401);
  const access=await fetch(url+"/rest/v1/rpc/sg_portal",{method:"POST",headers:{apikey:apiKey,Authorization:token,"Content-Type":"application/json"},body:JSON.stringify({p_action:"invite",p_warehouse:body.warehouse_id,p_data:{email:body.email,role:body.role}})});
  const reservation=await access.json();if(!access.ok)return reply({error:reservation.message||"Invitation denied"},access.status===403?403:400);
  const invite=await fetch(url+"/auth/v1/invite?redirect_to="+encodeURIComponent(origin+"/"),{method:"POST",headers:{apikey:secret,Authorization:"Bearer "+secret,"Content-Type":"application/json"},body:JSON.stringify({email:reservation.email})});
  if(!invite.ok){return reply({saved:true,email_sent:false,message:"Access invitation recorded. Email delivery was not confirmed. Existing Scapegoat users can sign in to accept; new users require administrator-assisted delivery."},202)}
  return reply({saved:true,email_sent:true,message:"Invitation email accepted by Auth for delivery."});
 }catch{return reply({error:"Invitation request failed"},500)}
});