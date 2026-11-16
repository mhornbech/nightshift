import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {nativeTurnOutcome} from '../src/engine.js';
import {runtimeFixture} from '../fixtures/opencode-runtime.js';

test('an old successful idle marker does not complete a later unfinished native generation',()=>{
 const idle={id:'old-idle',type:'idle',outcome:'succeeded'};
 const partial={id:'partial',type:'assistant',content:[{type:'text',text:'Done'}]};
 assert.equal(nativeTurnOutcome([idle,partial],new Set()),null);
 assert.equal(nativeTurnOutcome([idle],new Set(['old-idle'])),null);
 assert.equal(nativeTurnOutcome([partial,{id:'end',type:'idle',outcome:'interrupted'}],new Set()),'interrupted');
});

async function fixture(t,{limit=1,complete=true,outcome}={}){
 const h=await runtimeFixture(t,{tasks:['a','b'],watchdog:{emptyResponseGraceMs:1000,maxRecoveries:limit}});
 h.api.requiresTurnOutcome=true;
 const prompt=h.api.prompt;let attempts=0;
 h.api.inbox=async()=>[];
 h.api.prompt=async(id,...args)=>{
  if(id==='a'){
   attempts++;
   h.reply('a',attempts===1?'Partial claim that must never reach review':'Finished and checked');
   if(outcome||attempts>1&&complete)h.messages.a.push({id:'end-'+attempts,type:'idle',outcome:outcome??'succeeded'});
  }else{
   await prompt(id,...args);
   h.messages[id].push({id:'end-'+h.messages[id].length,type:'idle',outcome:'succeeded'});
  }
 };
 return {...h,attempts:()=>attempts};
}

test('idle partial output requires a bounded continuation and only its final answer is reviewed',async t=>{
 const h=await fixture(t);
 await h.ns.run();
 assert.equal(h.attempts(),2);assert.equal(h.ns.state.tasks.a.status,'accepted');assert.equal(h.ns.state.tasks.a.iterations,1);
 const call=Object.values(h.ns.state.calls).find(call=>call.task==='a'&&!call.supervisor);
 assert.equal(call.output,'Finished and checked');assert.equal(call.recoveries,1);
 assert.ok(h.ns.state.events.some(event=>event.type==='recovery'&&event.reason==='incomplete_native_turn'));
});

test('a repeatedly unfinished native turn exhausts recovery and allows the next task to run',async t=>{
 const h=await fixture(t,{complete:false});await h.ns.run();
 assert.equal(h.attempts(),2);assert.equal(h.ns.state.tasks.a.status,'needs_human_review');assert.equal(h.ns.state.tasks.b.status,'accepted');
 assert.equal(h.ns.state.tasks.a.iterations,0);
});

for(const outcome of ['failed','interrupted']){
 test(`a native ${outcome} outcome cannot pass a partial answer to review`,async t=>{
  const h=await fixture(t,{outcome});await h.ns.run();
  assert.equal(h.attempts(),1);assert.equal(h.ns.state.tasks.a.status,'needs_human_review');assert.equal(h.ns.state.tasks.b.status,'accepted');
  assert.match(h.ns.state.tasks.a.lastReason,new RegExp(outcome));
 });
}

test('the continuation allowance and partial-output boundary are durable before admission',async t=>{
 const h=await fixture(t);let inspected=false;
 const submit=h.ns.submitPrompt.bind(h.ns);
 h.ns.submitPrompt=async(entry,prompt,options)=>{
  const record=h.ns.currentCall;
  if(entry.id==='a'&&record.submissions.length){
   const nativePrompt=h.api.prompt;
   h.api.prompt=async(...args)=>{
    const saved=JSON.parse(await fs.readFile(h.ns.paths.state,'utf8')).calls[record.id];
    assert.equal(saved.recoveries,1);assert.ok(saved.known.includes(h.messages.a[0].id));inspected=true;
    return nativePrompt(...args);
   };
  }
  return submit(entry,prompt,options);
 };
 await h.ns.run();assert.equal(inspected,true);
});

test('queued native input prevents an incomplete-turn continuation',async t=>{
 const h=await fixture(t);h.api.inbox=async()=>[{id:'external-input'}];
 await assert.rejects(h.ns.run(),/Queued native input/);
 assert.equal(h.attempts(),1);assert.deepEqual(h.ns.state.blocked.sessions,['a']);
 assert.notEqual(h.ns.state.tasks.b?.status,'accepted');
});

test('deadline settling cannot return partial output as a completed developer answer',async t=>{
 const h=await fixture(t);h.config.watchdog.settleAfterDeadlineMs=2000;h.config.tasks[0].maxMinutes=1;
 const prompt=h.api.prompt;
 h.api.prompt=async(id,...args)=>{await prompt(id,...args);if(id==='a')h.advance(6*60000);};
 await h.ns.run();
 assert.equal(h.attempts(),1);assert.equal(h.ns.state.tasks.a.status,'budget_exhausted');assert.equal(h.ns.state.tasks.a.iterations,0);
 assert.equal(h.ns.state.tasks.b.status,'accepted');
});
