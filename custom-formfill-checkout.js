(() => {
  'use strict';
  const api='https://dtmeaqjtreawxnlzkenq.supabase.co/functions/v1/custom-formfill-checkout';
  const expectedMode=location.pathname.includes('custom-formfill-checkout-test')?'test':'live';
  const expectedAmount=200000;
  const form=document.querySelector('#sg-custom-checkout'), legacy=document.querySelector('#sg-checkout-legacy');
  const next=document.querySelector('#sg-continue'),pay=document.querySelector('#sg-pay');
  const status=document.querySelector('#sg-status'),mode=document.querySelector('#sg-mode');
  const fields=[...form.querySelectorAll('input')], section=document.querySelector('#sg-payment-section');
  const pendingKey='sg-custom-formfill-pending-'+expectedMode;
  let stripe,elements,attempt,intent,token,busy=false,storageAvailable=false;
  function savePending(value){
    try{if(value)sessionStorage.setItem(pendingKey,JSON.stringify(value));else sessionStorage.removeItem(pendingKey);return true;}catch{return false;}
  }
  function getPending(){try{return JSON.parse(sessionStorage.getItem(pendingKey)||'null');}catch{return null;}}
  async function request(path,data){
    const r=await fetch(api+path,{method:data?'POST':'GET',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined,cache:'no-store'});
    const result=await r.json();if(!r.ok)throw Error(result.error||'Checkout is unavailable. Please try again.');return result;
  }
  function setLocked(){next.disabled=true;pay.disabled=true;fields.forEach(f=>f.readOnly=true);}
  function showVerified(){
    setLocked();section.hidden=true;next.hidden=true;
    status.textContent='Payment verified. Your confirmation and next steps will be emailed.';
    const button=document.createElement('button');button.type='button';button.textContent='Start a new purchase';
    button.addEventListener('click',()=>{savePending(null);location.reload();});status.after(button);
  }
  async function verifyOrder(ref,tries=8){
    setLocked();status.textContent='Payment received or submitted. Verifying your order…';
    for(let i=0;i<tries;i++){
      try{
        const r=await request('/status',{id:ref.id,token:ref.token,mode:expectedMode});
        if(r.verified){showVerified();return 'verified';}
        if(['requires_payment_method','canceled'].includes(r.stripeStatus)){
          savePending(null);status.textContent='Payment was not completed. You may try again.';
          if(elements){pay.disabled=false;}else{fields.forEach(f=>f.readOnly=false);next.disabled=false;}
          return 'retry';
        }
      }catch{}
      if(i<tries-1)await new Promise(r=>setTimeout(r,1500));
    }
    status.textContent='Verification is pending. Do not pay again. Refresh this page to check your payment or contact Scapegoat for help.';
    return 'pending';
  }
  async function init(){
    try{
      const prior=getPending();
      if(prior?.id&&prior?.token){
        if(legacy)legacy.hidden=true;form.hidden=false;mode.textContent=expectedMode==='test'?'TEST MODE — no real payment will be collected.':'Secure card checkout';
        const url=new URL(location.href);
        for(const key of ['payment_intent','payment_intent_client_secret','redirect_status'])url.searchParams.delete(key);
        history.replaceState(null,'',url.pathname+url.search+url.hash);
        const result=await verifyOrder(prior);
        if(result!=='retry')return;
      }
      const cfg=await request('/config');
      if(!cfg.enabled||cfg.mode!==expectedMode||cfg.amountCents!==expectedAmount||!window.Stripe)throw Error('Checkout is temporarily unavailable.');
      stripe=Stripe(cfg.publishableKey);
      if(legacy)legacy.hidden=true;form.hidden=false;
      mode.textContent=expectedMode==='test'?'TEST MODE — no real payment will be collected.':'Secure card checkout';
      storageAvailable=savePending(getPending());
      const pending=getPending();
      // Stripe may append a client secret on authentication return. Do not retain it in the visible URL.
      const url=new URL(location.href);
      if(url.searchParams.has('payment_intent_client_secret')||url.searchParams.has('payment_intent')){
        for(const key of ['payment_intent','payment_intent_client_secret','redirect_status'])url.searchParams.delete(key);
        history.replaceState(null,'',url.pathname+url.search+url.hash);
      }
      if(pending?.id&&pending?.token){await verifyOrder(pending);return;}
      next.disabled=false;
    }catch(e){if(!legacy)mode.textContent=e.message;else{form.hidden=true;legacy.hidden=false;}}
  }
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(busy||elements||!form.reportValidity())return;
    busy=true;next.disabled=true;status.textContent='Preparing secure payment…';
    try{
      const customer=Object.fromEntries(new FormData(form)), fingerprint=JSON.stringify(customer);
      if(!attempt||attempt.fingerprint!==fingerprint)attempt={key:crypto.randomUUID(),fingerprint};
      const result=await request('/intent',{...customer,attempt:attempt.key,mode:expectedMode,amountCents:expectedAmount});
      intent=result.id;token=result.token;
      elements=stripe.elements({clientSecret:result.clientSecret,appearance:{theme:'stripe'}});
      section.hidden=false;
      const el=elements.create('payment',{wallets:{applePay:'never',googlePay:'never',link:'never'},defaultValues:{billingDetails:{name:customer.name,email:customer.email,phone:customer.phone}}});
      el.on('ready',()=>{pay.disabled=false;status.textContent='';});
      el.on('loaderror',()=>{status.textContent='Card form could not load. Refresh to retry.';pay.disabled=true;});
      el.mount('#sg-payment');fields.forEach(f=>f.readOnly=true);next.hidden=true;
    }catch(e){status.textContent=e.message;next.disabled=false;}finally{busy=false;}
  });
  pay.addEventListener('click',async()=>{
    if(busy||!elements)return;busy=true;pay.disabled=true;status.textContent='Processing payment…';
    const ref={id:intent,token};
    try{
      const submitted=await elements.submit();
      if(submitted.error){status.textContent=submitted.error.message;pay.disabled=false;return;}
      if(!storageAvailable||!savePending(ref)){status.textContent='Please enable browser session storage and reload before paying.';return;}
      const confirmed=await stripe.confirmPayment({elements,redirect:'if_required',confirmParams:{return_url:location.origin+location.pathname+'#custom-formfill'}});
      if(confirmed.error&&confirmed.error.payment_intent?.status==='requires_payment_method'){
        savePending(null);status.textContent=confirmed.error.message;pay.disabled=false;return;
      }
      await verifyOrder(ref);
    }catch(e){
      if(getPending())await verifyOrder(ref);else{status.textContent=e.message||'Payment could not be confirmed.';pay.disabled=false;}
    }finally{busy=false;}
  });
  init();
})();