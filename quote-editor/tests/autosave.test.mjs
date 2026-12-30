import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../site/quote-editor.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('async function savePendingEdits'),source.indexOf('function lineView'));
function fixture(api){
 const calls=[],messages=[],handlers={};
 const c=vm.createContext({mode:'live',busy:false,changes:[],quote:null,rev:4,quoteId:'anchor',render(){},notice(t){messages.push(t)},encodeURIComponent,api:async(...a)=>{calls.push(a);return api(...a)},el:()=>({addEventListener(name,fn){handlers[name]=fn}}),$:()=>({append(){}}),window:{addEventListener(name,fn){handlers[name]=fn}}});
 vm.runInContext(code,c);return {c,calls,messages,handlers};
}
test('committed field edits save immediately with expected revision and update saved state',async()=>{
 const {c,calls,messages}=fixture(async()=>({draft:{status:'draft',rate:2},revision:5}));
 c.staged({type:'edit_rate',rate:2},{status:'draft',rate:2},'');
 await new Promise(r=>setImmediate(r));
 assert.equal(calls.length,1);assert.equal(calls[0][1],'PATCH');assert.equal(calls[0][2].expected_revision,4);assert.equal(c.rev,5);assert.equal(c.changes.length,0);assert.match(messages.at(-1),/saved/);
});
test('failed save stays staged and unload warns; retry uses same checked revision',async()=>{
 let times=0;const {c,handlers,messages}=fixture(async()=>{if(++times===1)throw Error('Network unavailable');return {draft:{status:'draft'},revision:5}});
 c.staged({type:'edit_quantity',quantity:2000},{status:'draft'},'');await new Promise(r=>setImmediate(r));
 assert.equal(c.changes.length,1);assert.match(messages.at(-1),/not saved/);let prevented=false;handlers.beforeunload({preventDefault(){prevented=true}});assert(prevented);
 await handlers.click();assert.equal(c.changes.length,0);assert.equal(c.rev,5);
});
test('demo editor never calls production save',async()=>{const {c,calls}=fixture(async()=>{throw Error('unexpected')});c.mode='demo';c.staged({type:'edit_quantity',quantity:20},{status:'draft'},'');assert.equal(calls.length,0)});
