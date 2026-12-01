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
