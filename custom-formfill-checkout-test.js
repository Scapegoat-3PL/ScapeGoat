(() => {
  'use strict';
  const api = 'https://dtmeaqjtreawxnlzkenq.supabase.co/functions/v1/custom-formfill-checkout';
  const form = document.querySelector('#sg-custom-checkout');
  const next = document.querySelector('#sg-continue'), pay = document.querySelector('#sg-pay');
  const status = document.querySelector('#sg-status'), mode = document.querySelector('#sg-mode');
  const fields = [...form.querySelectorAll('input')];
  let stripe, elements, attempt, intent, token, busy = false;
  async function request(path, data) {
    const res = await fetch(api + path, {method:data ? 'POST':'GET',headers:data ? {'Content-Type':'application/json'}:{},body:data ? JSON.stringify(data):undefined,cache:'no-store'});
    const result = await res.json();
    if (!res.ok) throw Error(result.error || 'Checkout is unavailable. Please try again.');
    return result;
  }
  async function init() {
    try {
      const cfg = await request('/config');
      if (!cfg.enabled || cfg.mode !== 'test' || !window.Stripe) throw Error('Checkout is temporarily unavailable.');
      stripe = Stripe(cfg.publishableKey);
      mode.textContent = cfg.mode === 'test' ? 'TEST MODE — no real payment will be collected.' : 'Secure card checkout';
      next.disabled = false;
    } catch (e) {mode.textContent = e.message;}
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (busy || elements || !form.reportValidity()) return;
    busy = true; next.disabled = true; status.textContent = 'Preparing secure payment…';
    try {
      const customer = Object.fromEntries(new FormData(form));
      const fingerprint = JSON.stringify(customer);
      if (!attempt || attempt.fingerprint !== fingerprint) attempt = {key:crypto.randomUUID(),fingerprint};
      const result = await request('/intent',{...customer,attempt:attempt.key});
      intent = result.id; token = result.token;
      elements = stripe.elements({clientSecret:result.clientSecret,appearance:{theme:'stripe'}});
      const section=document.querySelector('#sg-payment-section');
      section.hidden=false;
      const el=elements.create('payment',{wallets:{applePay:'never',googlePay:'never',link:'never'},defaultValues:{billingDetails:{name:customer.name,email:customer.email,phone:customer.phone}}});
      el.on('ready',()=>{pay.disabled=false;status.textContent='';});
      el.on('loaderror',()=>{status.textContent='Card form could not load. Refresh to retry.';pay.disabled=true;});
      el.mount('#sg-payment');
      fields.forEach(x=>x.readOnly=true);
      next.hidden=true;
    } catch(e) {status.textContent=e.message;next.disabled=false;} finally {busy=false;}
  });
  pay.addEventListener('click',async()=>{
    if (busy || !elements) return;
    busy=true;pay.disabled=true;status.textContent='Processing payment…';
    try {
      const submitted=await elements.submit();
      if(submitted.error) throw Error(submitted.error.message);
      const confirmed=await stripe.confirmPayment({elements,redirect:'if_required',confirmParams:{return_url:location.origin+location.pathname+'#custom-formfill'}});
      if(confirmed.error) throw Error(confirmed.error.message);
      if(confirmed.paymentIntent?.status==='succeeded'){
        // The webhook, not this browser, authorizes fulfillment.
        status.textContent='Payment received. Verifying your order…';
        for(let i=0;i<8;i++){
          try{const r=await request('/status',{id:intent,token});if(r.verified){status.textContent='Payment verified. Your confirmation and next steps will be emailed.';return;}}catch{}
          await new Promise(r=>setTimeout(r,1500));
        }
        status.textContent='Payment received; verification is pending. Do not pay again. Your confirmation will follow.';
        return;
      }
      status.textContent='Payment processing. Do not pay again until verification is complete.';
    } catch(e){status.textContent=e.message || 'Payment could not be confirmed.';pay.disabled=false;} finally{busy=false;}
  });
  init();
})();