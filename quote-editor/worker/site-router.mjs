/**
 * Scapegoat quote-editor Worker. Quote-specific bearer tokens are validated
 * by the existing secure quote API. No database or service-role secret is
 * stored here. Keep the PDF upstream fixed, never user-selectable.
 */
const edgeOrigin = "https://dtmeaqjtreawxnlzkenq.supabase.co/functions/v1/scapegoat-quote-editor";
const pdfOrigin = "https://n8n.hawkishllc.com/webhook/sg-rate-card-download-pdf-v1";
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const pdfPath = new RegExp("^/api/quotes/(" + uuid + ")/pdf$", "i");
const privateHeaders = {"cache-control":"private, no-store","x-content-type-options":"nosniff"};
function problem(status,error,extra={}) {
  return new Response(JSON.stringify({error}), {status,headers:{...privateHeaders,"content-type":"application/json",...extra}});
}
async function issuedPdf(request,quoteId) {
  if(request.method!=="POST")return problem(405,"Method not allowed",{allow:"POST"});
  const authorization=request.headers.get("authorization")||"";
  if(!/^Bearer [A-Za-z0-9_-]{40,200}$/.test(authorization))return problem(401,"Secure quote authorization required");
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type")||""))return problem(400,"JSON revision required");
  let revision;
  try {
    if(Number(request.headers.get("content-length")||0)>512)return problem(400,"Invalid request");
    const raw=await request.text();
    if(raw.length>512)return problem(400,"Invalid request");
    const body=JSON.parse(raw);
    if(!body||Object.keys(body).length!==1||!Number.isSafeInteger(body.revision)||body.revision<1)return problem(400,"Valid finalized revision required");
    revision=body.revision;
  }catch{return problem(400,"Valid finalized revision required")}
  try {
    const upstream=await fetch(pdfOrigin,{method:"POST",redirect:"manual",headers:{authorization,"content-type":"application/json"},body:JSON.stringify({quote_id:quoteId,revision})});
    if(upstream.status!==200){
      const messages={400:"Invalid download request",401:"Quote authorization failed",403:"Quote authorization failed",404:"Quote not found",409:"Reload the current finalized revision before downloading",422:"Original finalized rate card unavailable"};
      return problem(messages[upstream.status]?upstream.status:502,messages[upstream.status]||"PDF rendering service unavailable");
    }
    if(!/^application\/pdf(?:\s*;|$)/i.test(upstream.headers.get("content-type")||""))return problem(502,"PDF rendering service returned an invalid response");
    const filename=upstream.headers.get("content-disposition")||"";
    const safe=/^attachment;\s*filename="Scapegoat-Finalized-Rate-Card-[A-Za-z0-9-]+-Rev[0-9]+\.pdf"$/i.test(filename)?filename:'attachment; filename="Scapegoat-Finalized-Rate-Card.pdf"';
    return new Response(upstream.body,{status:200,headers:{...privateHeaders,"content-type":"application/pdf","content-disposition":safe}});
  }catch{return problem(502,"PDF rendering service unavailable")}
}
export default {
  async fetch(request, env) {
    const requestUrl = new URL(request.url);
    const pdf=pdfPath.exec(requestUrl.pathname);
    if(pdf)return issuedPdf(request,pdf[1]);
    if (requestUrl.pathname === "/health" || requestUrl.pathname.startsWith("/api/")) {
      const destination = new URL(edgeOrigin + requestUrl.pathname + requestUrl.search);
      try {
        const forwarded = new Request(destination, request);
        return await fetch(forwarded, { redirect: "manual" });
      } catch {
        return problem(502,"Secure quote API unavailable");
      }
    }
    return env.ASSETS.fetch(request);
  }
};
