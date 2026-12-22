import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/site-router.mjs";
const id="8865ec28-993d-4cb8-8091-ad88d8ae8beb";
const origin="https://rates.scapegoat3plwarehouserates.com";
const path="/api/quotes/"+id+"/pdf";
const token="Bearer "+"a".repeat(64);
const request=(opts={})=>new Request(origin+path,{method:"POST",headers:{authorization:token,"content-type":"application/json"},body:JSON.stringify({revision:2}),...opts});
const env={ASSETS:{fetch:async()=>new Response("static")}};
test("PDF request forwards only verified quote reference, revision and bearer; no redirects",async()=>{
 const old=globalThis.fetch;
 try{
  globalThis.fetch=async(url,opts)=>{
   assert.equal(url,"https://n8n.hawkishllc.com/webhook/sg-rate-card-download-pdf-v1");
   assert.equal(opts.redirect,"manual");assert.equal(opts.headers.authorization,token);
   assert.deepEqual(JSON.parse(opts.body),{quote_id:id,revision:2});
   return new Response("%PDF-1.7\n"+"x".repeat(110),{headers:{"content-type":"application/pdf","content-disposition":'attachment; filename="Scapegoat-Finalized-Rate-Card-HWK-261216-7124-Rev2.pdf"',"set-cookie":"no"}});
  };
  const r=await worker.fetch(request(),env);
  assert.equal(r.status,200);assert.equal(r.headers.get("content-type"),"application/pdf");assert.match(r.headers.get("content-disposition"),/Rev2\.pdf/);assert.equal(r.headers.get("cache-control"),"private, no-store");assert.equal(r.headers.get("set-cookie"),null);assert.match(await r.text(),/^%PDF-/);
 }finally{globalThis.fetch=old}
});
test("refuses unsupported method, invalid auth, malformed body and injected quote identity before upstream",async()=>{
 const old=globalThis.fetch;
 try{
  globalThis.fetch=async()=>{throw Error("unexpected upstream call")};
  assert.equal((await worker.fetch(new Request(origin+path),env)).status,405);
  assert.equal((await worker.fetch(request({headers:{"content-type":"application/json"}}),env)).status,401);
  assert.equal((await worker.fetch(request({body:'{"revision":0}'}),env)).status,400);
  assert.equal((await worker.fetch(request({body:'{"revision":2,"quote_id":"other"}'}),env)).status,400);
 }finally{globalThis.fetch=old}
});
test("stale revisions and protected upstream redirect fail closed",async()=>{
 const old=globalThis.fetch;
 try{
  globalThis.fetch=async()=>new Response("stale",{status:409});
  assert.equal((await worker.fetch(request(),env)).status,409);
  globalThis.fetch=async()=>new Response("login",{status:302,headers:{location:"https://access.example/login"}});
  const denied=await worker.fetch(request(),env);
  assert.equal(denied.status,502);assert.equal(denied.headers.get("location"),null);
  globalThis.fetch=async()=>new Response("<html>fake</html>",{headers:{"content-type":"text/html"}});
  assert.equal((await worker.fetch(request(),env)).status,502);
 }finally{globalThis.fetch=old}
});
test("existing static site remains served by the asset binding",async()=>{
 assert.equal(await (await worker.fetch(new Request(origin+"/"),env)).text(),"static");
});
