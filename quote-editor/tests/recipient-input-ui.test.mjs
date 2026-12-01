import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("../site/index.html",import.meta.url),"utf8"),browser=readFileSync(new URL("../site/quote-editor.js",import.meta.url),"utf8");
test("four predefined delivery options, client default, no email entry or finalization modal",()=>{
 assert.match(html,/<select id="deliveryMethod"[^>]*>\s*<option value="customer">Email Rate Card to Client/);
 for(const x of ["Email to Sales","Email to Manager","Download .PDF","Send this to who?"])assert.ok(html.includes(x));
 assert.doesNotMatch(html,/type="email"|id="finalizeDialog"|id="save"|Development gate/);
 assert.match(browser,/channel:method/);
 assert.doesNotMatch(browser,/recipient_email:|downloadDemoEmailDraft/);
});
test("save pending changes before locking revision",()=>{assert.ok(browser.indexOf('operations:changes}',browser.indexOf('$("confirmFinalize").addEventListener'))<browser.indexOf('delivery_method:method'))});

test("original palette and no summary metric tiles",()=>{
 assert.match(html,/--ink:#1a202c;--orange:#ff4b01;--cream:#ebe5d9/);
 assert.match(html,/body\{background:var\(--cream\);background-image:none\}/);
 assert.doesNotMatch(html,/id="(?:achieved|monthly|oneTime)"|class="metrics"/);
 assert.doesNotMatch(browser,/\$\("(?:achieved|monthly|oneTime)"\)/);
 assert.match(html,/id="rppForm"/);
});

test("branded panel shadows, orange add button and restored safe bottom preview",()=>{
 assert.match(html,/\.panel\{border:2px solid var\(--ink\);box-shadow:7px 7px var\(--ink\)/);
 assert.match(html,/<button id="add" class="orange">/);
 assert.match(html,/<button id="preview"[^>]*>Preview<\/button><button id="confirmFinalize"/);
 assert.match(html,/<iframe id="previewFrame"[^>]*sandbox=""/);
 const handler=browser.slice(browser.indexOf("function openRateCardPreview()"),browser.indexOf("function finalizedPresentationHtml()"));
 assert.ok(handler.includes("renderQuoteDocument(quote,rev)"));
 assert.ok(handler.includes('node.removeAttribute("href")'));
 assert.ok(handler.includes('$("previewDialog").showModal()'));
 assert.ok(handler.includes('$("preview").addEventListener("click",openRateCardPreview)'));
 assert.doesNotMatch(handler,/await api\(|\/deliver|\/finalize/);
});

test("finalized cards display an explicit edit action; draft controls are unlocked",()=>{assert.match(html,/id="finalizedBanner"[^>]*hidden/);assert.match(html,/id="revise"[^>]*>Edit Rate Card/);assert.ok(browser.includes('quote.status==="draft"'));assert.ok(browser.includes('"/revise","POST",{expected_revision:rev}'));assert.ok(browser.includes('$("target").disabled=!editable'));assert.ok(browser.includes('input.disabled=busy||quote.status!=="draft"'));});
