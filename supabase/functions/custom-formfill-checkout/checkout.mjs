const AMOUNT=200000, PRODUCT='custom_formfill_v1';
const LIVE_QA_ENABLED=false, QA_AMOUNT=50, QA_PRODUCT='custom_formfill_live_qa_v1';
const currentAmount=mode=>mode==='live'&&LIVE_QA_ENABLED?QA_AMOUNT:AMOUNT;
const productAmount=(pi,mode)=>pi?.metadata?.product===PRODUCT?AMOUNT:mode==='live'&&pi?.metadata?.product===QA_PRODUCT?QA_AMOUNT:null;
const ORIGINS=new Set(['https://scapegoat3plwarehouserates.com','https://www.scapegoat3plwarehouserates.com']);
const encoder=new TextEncoder();
export const equal=(a,b)=>{if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;};
export async function hmac(key,value){const k=await crypto.subtle.importKey('raw',encoder.encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',k,encoder.encode(value))),x=>x.toString(16).padStart(2,'0')).join('');}
export async function validSignature(raw,header,secret,now=Date.now()){
  if(!header||!secret)return false;const parts=header.split(',').map(x=>x.split('='));const t=parts.find(x=>x[0]==='t')?.[1];if(!/^\d+$/.test(t||'')||Math.abs(now/1000-Number(t))>300)return false;
  const expected=await hmac(secret,t+'.'+raw);return parts.some(([k,v])=>k==='v1'&&equal(expected,v));
}
export function customer(data){
  const out={};for(const [k,max] of Object.entries({name:150,company:150,email:254,phone:40,website:250})){
    const v=typeof data[k]==='string'?data[k].trim():'';if(!v||v.length>max||/[\r\n\x00-\x1f]/.test(v))throw Error('Please enter a valid '+k+'.');out[k]=v;
  }
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email))throw Error('Please enter a valid email.');
  if(!/^[+\d().\s-]{7,40}$/.test(out.phone)||out.phone.replace(/\D/g,'').length<7)throw Error('Please enter a valid phone.');
  let url;try{url=new URL(/^https?:\/\//i.test(out.website)?out.website:'https://'+out.website);}catch{throw Error('Please enter a valid website.');}
  if(!['http:','https:'].includes(url.protocol)||!url.hostname.includes('.')||url.username||url.password)throw Error('Please enter a valid website.');
  out.website=url.href;if(out.website.length>250)throw Error('Website is too long.');return out;
}
function stripeEnv(env,mode){
  const clean=value=>typeof value==='string'?value.trim():value;
  const live=mode==='live';
  return {...env,
    STRIPE_SECRET_KEY:clean(live?env.CUSTOM_FORMFILL_STRIPE_LIVE_SECRET_KEY:env.STRIPE_SECRET_KEY),
    STRIPE_PUBLISHABLE_KEY:clean(live?env.CUSTOM_FORMFILL_STRIPE_LIVE_PUBLISHABLE_KEY:env.STRIPE_PUBLISHABLE_KEY),
    STRIPE_WEBHOOK_SECRET:clean(live?env.CUSTOM_FORMFILL_STRIPE_LIVE_WEBHOOK_SECRET:env.STRIPE_WEBHOOK_SECRET)};
}
function ready(env,mode){
  const e=stripeEnv(env,mode);
  return (mode==='test'||mode==='live')&&
  (mode==='test'?e.STRIPE_SECRET_KEY?.startsWith('sk_test_'):/^(sk|rk)_live_/.test(e.STRIPE_SECRET_KEY||''))&&e.STRIPE_PUBLISHABLE_KEY?.startsWith(mode==='test'?'pk_test_':'pk_live_')&&
  e.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_')&&env.CUSTOM_FORMFILL_STATUS_SECRET?.length>=32&&env.SUPABASE_URL&&env.SUPABASE_SERVICE_ROLE_KEY&&
  env.CUSTOM_FORMFILL_QUESTIONNAIRE_URL?.startsWith('https://')&&env.CUSTOM_FORMFILL_INTERNAL_EMAIL&&
  (mode==='live'||env.CUSTOM_FORMFILL_TEST_EMAIL);
}
export function configured(env){
  const mode=env.CUSTOM_FORMFILL_MODE;
  return (mode==='test'||(mode==='live'&&env.CUSTOM_FORMFILL_LIVE_ENABLED==='true'))&&ready(env,mode);
}
export function verified(intent,mode){
  const amount=productAmount(intent,mode);
  return amount!==null&&intent?.object==='payment_intent'&&intent.status==='succeeded'&&intent.amount===amount&&intent.amount_received===amount&&intent.currency==='usd'&&intent.livemode===(mode==='live');
}
function response(body,status=200,origin){return new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin',...(ORIGINS.has(origin)?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'content-type'}:{})}});}
async function stripe(env,path,params,key,fetcher){
  const r=await fetcher('https://api.stripe.com/v1/'+path,{method:params?'POST':'GET',headers:{Authorization:'Bearer '+env.STRIPE_SECRET_KEY,...(params?{'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':key}: {})},body:params?new URLSearchParams(params):undefined});
  if(!r.ok)throw Error('Stripe request failed');return r.json();
}
async function db(env,path,body,fetcher){
  const r=await fetcher(env.SUPABASE_URL+'/rest/v1/'+path,{method:body?'POST':'GET',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'Content-Type':'application/json',Prefer:'return=minimal'},body:body?JSON.stringify(body):undefined});
  if(!r.ok)throw Error('Database request failed');return body?null:r.json();
}
export async function handle(req,env,fetcher=fetch){
  const path=new URL(req.url).pathname.split('/').filter(Boolean).at(-1),origin=req.headers.get('origin');
  const reply=(b,s)=>response(b,s,origin);
  if(req.method==='OPTIONS')return ORIGINS.has(origin)?new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'content-type','Vary':'Origin'}}):reply({error:'Forbidden'},403);
  if(path!=='webhook'&&!ORIGINS.has(origin))return reply({error:'Forbidden'},403);
  if(path!=='webhook'&&path!=='status'&&!configured(env))return reply(path==='config'?{enabled:false}:{error:'Checkout is unavailable.'},path==='config'?200:503);
  const mode=env.CUSTOM_FORMFILL_MODE;
  if(path==='config'&&req.method==='GET')return reply({enabled:true,mode,publishableKey:stripeEnv(env,mode).STRIPE_PUBLISHABLE_KEY,amountCents:currentAmount(mode)});
  if(req.method!=='POST')return reply({error:'Not found'},404);
  try{
    const raw=await req.text();if(raw.length>65536)return reply({error:'Request too large'},413);
    if(path==='webhook'){
      const event=JSON.parse(raw);
      const eventMode=(event.livemode??event.data?.object?.livemode)===true?'live':'test';
      const eventEnv=stripeEnv(env,eventMode);
      if(!await validSignature(raw,req.headers.get('stripe-signature'),eventEnv.STRIPE_WEBHOOK_SECRET))return reply({error:'Invalid signature'},400);
      if(event.type!=='payment_intent.succeeded')return reply({received:true});
      if(!ready(env,eventMode))return reply({error:'Webhook mode unavailable'},503);
      const id=event.data?.object?.id;if(!/^pi_[A-Za-z0-9]+$/.test(id||''))return reply({error:'Invalid intent'},400);
      if(productAmount(event.data.object,eventMode)===null)return reply({received:true});
      const pi=await stripe(eventEnv,'payment_intents/'+id,null,null,fetcher);
      if(!verified(pi,eventMode))return reply({error:'Unexpected payment attributes'},400);
      const c=customer(pi.metadata);
      const isQA=pi.metadata.product===QA_PRODUCT;
      await db(env,isQA?'rpc/sg_record_custom_formfill_purchase_at_amount':'rpc/sg_record_custom_formfill_purchase',{p_intent:id,p_event:event.id,p_mode:eventMode,p_customer:c,p_questionnaire:env.CUSTOM_FORMFILL_QUESTIONNAIRE_URL,p_internal:env.CUSTOM_FORMFILL_INTERNAL_EMAIL,p_test:env.CUSTOM_FORMFILL_TEST_EMAIL||null,...(isQA?{p_amount:QA_AMOUNT}:{})},fetcher);
      return reply({received:true});
    }
    const data=JSON.parse(raw);
    if(path==='intent'){
      if(data.mode!==mode)return reply({error:'Checkout mode changed. Reload before continuing.'},409);
      let c;try{c=customer(data);}catch(e){return reply({error:e.message},400);}
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.attempt||''))return reply({error:'Invalid checkout attempt'},400);
      const amount=currentAmount(mode),isQA=mode==='live'&&LIVE_QA_ENABLED;
      if((isQA||data.amountCents!==undefined)&&data.amountCents!==amount)return reply({error:'Checkout price changed. Please refresh before continuing.'},409);
      if(isQA){
        const completed=await db(env,'custom_formfill_purchases?mode=eq.live&amount_cents=eq.50&select=stripe_payment_intent&limit=1',null,fetcher);
        if(completed.length)return reply({error:'The temporary live payment test is complete. Please check back shortly.'},409);
      }
      const product=isQA?QA_PRODUCT:PRODUCT;
      const params={amount:String(amount),currency:'usd','payment_method_types[0]':'card',description:isQA?'Scapegoat Custom Formfill — live QA payment':'Scapegoat Custom Formfill — one-time','metadata[product]':product};
      for(const [k,v] of Object.entries(c))params['metadata['+k+']']=v;
      const pi=await stripe(stripeEnv(env,mode),'payment_intents',params,product+'-'+data.attempt,fetcher);
      return reply({id:pi.id,clientSecret:pi.client_secret,token:await hmac(env.CUSTOM_FORMFILL_STATUS_SECRET,pi.id)});
    }
    if(path==='status'){
      if(!/^pi_[A-Za-z0-9]+$/.test(data.id||'')||!equal(await hmac(env.CUSTOM_FORMFILL_STATUS_SECRET,data.id),data.token))return reply({error:'Invalid reference'},403);
      const statusMode=data.mode==='test'||data.mode==='live'?data.mode:mode;
      const rows=await db(env,'custom_formfill_purchases?stripe_payment_intent=eq.'+encodeURIComponent(data.id)+'&mode=eq.'+statusMode+'&select=stripe_payment_intent',null,fetcher);
      if(rows.length===1)return reply({verified:true,stripeStatus:'succeeded'});
      const pi=await stripe(stripeEnv(env,statusMode),'payment_intents/'+data.id,null,null,fetcher);
      if(pi?.object!=='payment_intent'||productAmount(pi,statusMode)===null||pi.amount!==productAmount(pi,statusMode)||pi.currency!=='usd'||pi.livemode!==(statusMode==='live'))return reply({error:'Invalid payment reference'},400);
      return reply({verified:false,stripeStatus:pi.status});
    }
    return reply({error:'Not found'},404);
  }catch(e){console.error('Custom formfill checkout error',e.name);return reply({error:'Checkout request could not be completed.'},502);}
}