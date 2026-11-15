import test from 'node:test';
import assert from 'node:assert/strict';
import {supervisorHistory} from '../src/session-history.js';

test('supervisor sees the native command, output and exit code separately from worker claims',()=>{
 const history=supervisorHistory([
  {id:'tool',type:'assistant',content:[{type:'tool',name:'shell',state:{status:'completed',input:{command:'node test.mjs'},content:[{type:'text',text:'FAIL: expected 6, received 4'}],metadata:{exit:1}}}]},
  {id:'claim',type:'assistant',content:[{type:'text',text:'All tests passed'}]}
 ]);
 assert.equal(history[0].tools[0].exitCode,1);
 assert.match(history[0].tools[0].input,/node test.mjs/);
 assert.match(history[0].tools[0].output,/FAIL/);
 assert.equal(history[1].text,'All tests passed');
});

test('large histories keep recent native evidence within a shared text budget',()=>{
 const messages=Array.from({length:100},(_,i)=>({id:String(i),type:'assistant',content:[{type:'reasoning',text:'private provider payload'},{type:'tool',name:'shell',state:{status:'completed',input:{command:'node test.mjs'},content:[{type:'text',text:'x'.repeat(100000)}],metadata:{exit:0}}},{type:'text',text:'y'.repeat(10000)}]}));
 const history=supervisorHistory(messages),encoded=JSON.stringify(history);
 assert.equal(history.length,12);assert.equal(history.at(-1).id,'99');
 assert.equal(history.at(-1).tools[0].exitCode,0);
 assert.ok(encoded.length<30000);
 assert.doesNotMatch(encoded,/private provider payload/);
 assert.match(encoded,/truncated/);
});
