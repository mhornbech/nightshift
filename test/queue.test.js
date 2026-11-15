import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {Nightshift,progressSignature} from '../src/engine.js';
import {runtimeFixture} from '../fixtures/opencode-runtime.js';

const developerPrompts=h=>h.calls.filter(call=>call.type==='prompt'&&call.id!=='sup').map(call=>call.id);

test('a missing project parks only that task and the remaining queue completes',async t=>{
 const h=await runtimeFixture(t);
 await fs.rmdir(h.config.tasks[0].directory);
 const original=structuredClone(h.config.tasks);
 await h.ns.run();
 assert.deepEqual(developerPrompts(h),['b','c']);
 assert.equal(h.ns.state.tasks.a.status,'needs_human_review');
 assert.match(h.ns.state.tasks.a.lastReason,/ENOENT/);
 assert.equal(h.ns.state.tasks.b.status,'accepted');
 assert.equal(h.ns.state.tasks.c.status,'accepted');
 assert.deepEqual(h.config.tasks,original);
 assert.equal(h.ns.state.tasks.a.iterations,0);
});

test('developer session preparation failure does not prevent other tasks from running',async t=>{
 const h=await runtimeFixture(t);
 const session=h.api.session;
 h.api.session=async id=>{if(id==='a')throw Object.assign(Error('Task session unavailable'),{status:503});return session(id);};
 await h.ns.run();
 assert.deepEqual(developerPrompts(h),['b','c']);
 assert.equal(h.ns.state.tasks.a.status,'needs_human_review');
 assert.match(h.ns.state.tasks.a.lastReason,/Task session unavailable/);
 assert.equal(h.ns.state.tasks.c.status,'accepted');
});

test('a native session in the wrong project is refused without replacing it or blocking other tasks',async t=>{
 const h=await runtimeFixture(t);
 const session=h.api.session;
 h.api.session=async id=>id==='a'?{id,location:{directory:h.config.tasks[1].directory}}:session(id);
 await h.ns.run();
 assert.deepEqual(developerPrompts(h),['b','c']);
 assert.equal(h.ns.state.tasks.a.status,'needs_human_review');
 assert.match(h.ns.state.tasks.a.lastReason,/different project directory/);
 assert.equal(h.config.tasks[0].session,'a');
 assert.equal(h.ns.state.tasks.c.status,'accepted');
});

test('an unavailable supervisor remains a run-wide preparation failure',async t=>{
 const h=await runtimeFixture(t);
 h.api.session=async()=>{throw Error('Supervisor unavailable');};
 await assert.rejects(h.ns.run(),/Supervisor unavailable/);
 assert.deepEqual(developerPrompts(h),[]);
 assert.ok(h.ns.state.events.some(event=>event.type==='run_failed'));
});

test('an elapsed run deadline is an expected stop without dispatch or an infrastructure failure',async t=>{
 const h=await runtimeFixture(t);
 h.config.stopAt=new Date(0).toISOString();
 await h.ns.run();
 assert.deepEqual(developerPrompts(h),[]);
 assert.ok(h.ns.state.events.some(event=>event.type==='run_budget_exhausted'));
 assert.ok(!h.ns.state.events.some(event=>event.type==='run_failed'));
 assert.equal(h.ns.state.blocked,undefined);
});


test('streaming within one message counts as progress and the remaining queue completes',async t=>{
 const h=await runtimeFixture(t,{watchdog:{busyNoProgressMs:1500},onPrompt:async({id,active,reply})=>{
  if(id!=='a')return false;
  active.a={type:'busy'};reply('a','Starting');return true;
 }});
 const messages=h.api.messages;let chunks=0;
 h.api.messages=async id=>{
  if(id==='a'&&h.active.a){
   h.messages.a[0].content[0].text+=' more verified progress';
   if(++chunks===6)delete h.active.a;
  }
  return messages(id);
 };
 await h.ns.run();
 assert.equal(chunks,6);
 assert.deepEqual(developerPrompts(h),['a','b','c']);
 assert.equal(h.ns.state.tasks.a.status,'accepted');
 assert.equal(h.calls.filter(call=>call.type==='abort').length,0);
});

test('old transcript changes do not mask a stalled current request',()=>{
 const old={id:'old',type:'assistant',content:[{type:'text',text:'Earlier result'}]};
 const current={id:'new',type:'assistant',content:[{type:'text',text:'Partial result'}]};
 const known=new Set(['old']);
 const before=progressSignature([old,current],known);
 old.content[0].text+=' unrelated update';
 assert.equal(progressSignature([old,current],known),before);
 current.content[0].text+=' current progress';
 assert.notEqual(progressSignature([old,current],known),before);
});

test('a stalled developer is interrupted and the rest of the queue completes',async t=>{
 const h=await runtimeFixture(t,{watchdog:{busyNoProgressMs:1500,interruptGraceMs:1500},onPrompt:async({id,active,reply})=>{
  if(id!=='a')return false;
  active.a={type:'busy'};reply('a','Partial work');return true;
 }});
 const original=structuredClone(h.config.tasks);
 await h.ns.run();
 assert.deepEqual(developerPrompts(h),['a','b','c']);
 assert.deepEqual(h.calls.filter(call=>call.type==='abort').map(call=>call.id),['a']);
 assert.equal(h.ns.state.tasks.a.status,'needs_human_review');
 assert.equal(h.ns.state.tasks.c.status,'accepted');
 assert.deepEqual(h.config.tasks,original);
 assert.equal(h.ns.submittedCalls.size,0);
});

test('a stalled supervisor is interrupted before the next developer is dispatched',async t=>{
 let supervisorCalls=0;
 const h=await runtimeFixture(t,{watchdog:{busyNoProgressMs:1500,interruptGraceMs:1500},onPrompt:async({id,active,reply})=>{
  if(id!=='sup'||++supervisorCalls!==1)return false;
  active.sup={type:'busy'};reply('sup','Reviewing');return true;
 }});
 await h.ns.run();
 assert.deepEqual(developerPrompts(h),['a','b','c']);
 assert.deepEqual(h.calls.filter(call=>call.type==='abort').map(call=>call.id),['sup']);
 assert.equal(h.ns.state.tasks.a.iterations,1);
 assert.equal(h.ns.state.tasks.a.status,'needs_human_review');
 assert.equal(h.ns.state.tasks.b.status,'accepted');
});

test('an unconfirmed interruption blocks the run without another prompt or handover',async t=>{
 const h=await runtimeFixture(t,{watchdog:{busyNoProgressMs:1500,interruptGraceMs:1500},onAbort:async()=>{},onPrompt:async({id,active,reply})=>{
  if(id!=='a')return false;
  active.a={type:'busy'};reply('a','Partial work');return true;
 }});
 await assert.rejects(h.ns.run({handover:true}),/remains active after interruption/);
 assert.deepEqual(developerPrompts(h),['a']);
 assert.deepEqual(h.calls.filter(call=>call.type==='abort').map(call=>call.id),['a']);
 assert.ok(h.ns.state.blocked.sessions.includes('a'));
 assert.equal(h.ns.state.tasks.a.status,'needs_human_review');
 assert.equal(h.calls.filter(call=>call.type==='prompt'&&call.id==='sup').length,0);
});

test('a lost prompt acknowledgement is never resubmitted and its generation is reconciled',async t=>{
 const h=await runtimeFixture(t,{onPrompt:async({id,active})=>{
  if(id!=='a')return false;
  active.a={type:'busy'};throw Error('Lost prompt acknowledgement');
 }});
 await h.ns.run();
 assert.deepEqual(developerPrompts(h),['a','b','c']);
 assert.deepEqual(h.calls.filter(call=>call.type==='abort').map(call=>call.id),['a']);
 assert.equal(h.ns.state.tasks.a.status,'needs_human_review');
 assert.match(h.ns.state.tasks.a.lastReason,/Lost prompt acknowledgement/);
 assert.equal(h.ns.state.tasks.c.status,'accepted');
});

test('lost interrupt acknowledgement is reconciled without sending the interrupt twice',async t=>{
 const h=await runtimeFixture(t,{watchdog:{busyNoProgressMs:1500},onAbort:async({id,active})=>{delete active[id];throw Error('Interrupt response lost');},onPrompt:async({id,active,reply})=>{
  if(id!=='a')return false;
  active.a={type:'busy'};reply('a','Partial work');return true;
 }});
 await h.ns.run();
 assert.deepEqual(h.calls.filter(call=>call.type==='abort').map(call=>call.id),['a']);
 assert.equal(h.ns.state.tasks.c.status,'accepted');
 assert.ok(h.ns.state.events.some(event=>event.type==='session_interrupt_uncertain'));
});

test('work still active after its budget settling window is stopped before the next task',async t=>{
 const h=await runtimeFixture(t,{watchdog:{settleAfterDeadlineMs:0},onPrompt:async({id,active,reply})=>{
  if(id!=='a')return false;
  active.a={type:'busy'};reply('a','Partial work');return true;
 }});
 h.config.tasks[0].maxMinutes=0.1;
 await h.ns.run();
 assert.deepEqual(developerPrompts(h),['a','b','c']);
 assert.deepEqual(h.calls.filter(call=>call.type==='abort').map(call=>call.id),['a']);
 assert.equal(h.ns.state.tasks.a.status,'budget_exhausted');
 assert.ok(h.ns.state.tasks.a.elapsedMs>=6000);
 assert.equal(h.ns.state.tasks.c.status,'accepted');
});


test('failure cleanup interrupts only submissions owned by the current runtime',async t=>{
 const h=await runtimeFixture(t,{onPrompt:async({id,active})=>{active[id]={type:'busy'};return true;}});
 h.ns.state={tasks:{},events:[]};
 await h.ns.submitPrompt(h.config.tasks[0],'Approved work');
 h.active.external={type:'busy'};
 await h.ns.reconcileSubmittedCalls();
 assert.deepEqual(h.calls.filter(call=>call.type==='abort').map(call=>call.id),['a']);
 assert.deepEqual(Object.keys(h.active),['external']);
});

test('unavailable status after a lost prompt acknowledgement blocks further dispatch',async t=>{
 const h=await runtimeFixture(t,{onPrompt:async({id})=>{
  if(id!=='a')return false;
  h.api.status=async()=>{throw Error('Status server unavailable');};
  throw Error('Prompt response lost');
 }});
 await assert.rejects(h.ns.run(),/Cannot reconcile submitted OpenCode work/);
 assert.deepEqual(developerPrompts(h),['a']);
 assert.deepEqual(h.ns.state.blocked.sessions,['a']);
 assert.equal(h.calls.filter(call=>call.type==='abort').length,0);
});

test('a blocked run can continue its untouched queue after external interruption is confirmed',async t=>{
 const h=await runtimeFixture(t,{watchdog:{busyNoProgressMs:1500,interruptGraceMs:1500},onAbort:async()=>{},onPrompt:async({id,active,reply})=>{
  if(id!=='a')return false;
  active.a={type:'busy'};reply('a','Partial work');return true;
 }});
 await assert.rejects(h.ns.run(),/remains active/);
 const used=h.ns.state.tasks.a.elapsedMs;
 delete h.active.a;
 const resumed=new Nightshift(h.config,h.ns.paths,h.api,h.ns.clock);
 await resumed.run();
 assert.deepEqual(developerPrompts(h),['a','b','c']);
 assert.equal(resumed.state.blocked,undefined);
 assert.equal(resumed.state.tasks.a.elapsedMs,used);
 assert.ok(resumed.state.events.some(event=>event.type==='run_unblocked'));
 assert.equal(resumed.state.tasks.c.status,'accepted');
});

test('pending requests on a failed idle task do not block unrelated work',async t=>{
 let failed=false;
 const h=await runtimeFixture(t,{onPrompt:async({id})=>{if(id!=='a')return false;failed=true;throw Error('Task failed before settling its form');}});
 h.api.pendingInteractions=async id=>id==='a'&&failed?{permissions:0,forms:1,permissionRequests:[],formRequests:[{id:'frm_a',sessionID:'a',fields:[]}]}:{permissions:0,forms:0,permissionRequests:[],formRequests:[]};
 await h.ns.run();
 assert.deepEqual(developerPrompts(h),['a','b','c']);
 assert.equal(h.ns.state.tasks.a.status,'needs_human_review');
 assert.equal(h.ns.state.tasks.c.status,'accepted');
});

test('external activity blocks within a finite window without interrupting external sessions',async t=>{
 const h=await runtimeFixture(t,{watchdog:{sessionIdleMs:1500}});
 h.active.external={type:'busy'};
 await assert.rejects(h.ns.run(),/did not become idle/);
 assert.deepEqual(developerPrompts(h),[]);
 assert.equal(h.calls.filter(call=>call.type==='abort').length,0);
 assert.deepEqual(h.ns.state.blocked.sessions,['external']);
});

test('a task waiting for external activity keeps its effort budget and stays pending',async t=>{
 const h=await runtimeFixture(t,{watchdog:{busyNoProgressMs:1500,interruptGraceMs:1500,sessionIdleMs:1500},onAbort:async({id,active})=>{delete active[id];active.external={type:'busy'};},onPrompt:async({id,active,reply})=>{
  if(id!=='a')return false;
  active.a={type:'busy'};reply('a','Partial work');return true;
 }});
 await assert.rejects(h.ns.run(),/did not become idle/);
 assert.deepEqual(developerPrompts(h),['a']);
 assert.equal(h.ns.state.tasks.b.status,'pending');
 assert.equal(h.ns.state.tasks.b.elapsedMs,0);
 assert.ok(h.ns.state.tasks.b.queueWaitMs>=1500);
 assert.equal(h.calls.filter(call=>call.type==='abort'&&call.id==='external').length,0);
});

test('zero idle grace checks actual status but never waits on busy sessions',async t=>{
 const idle=await runtimeFixture(t,{watchdog:{sessionIdleMs:0}});
 await idle.ns.run();
 assert.equal(idle.ns.state.tasks.c.status,'accepted');
 const busy=await runtimeFixture(t,{watchdog:{sessionIdleMs:0}});
 busy.active.external={type:'busy'};
 await assert.rejects(busy.ns.run(),/did not become idle/);
 assert.deepEqual(developerPrompts(busy),[]);
});

test('a failed startup question parks its task without stopping the queue',async t=>{
 let first=true;
 const h=await runtimeFixture(t,{onPrompt:async({id,reply})=>{
  if(id!=='sup'||!first)return false;
  first=false;reply('sup','Invalid answer format');return true;
 }});
 const original=structuredClone(h.config.tasks);
 h.api.pendingInteractions=async id=>id==='a'?{permissions:0,forms:1,permissionRequests:[],formRequests:[{id:'frm_a',sessionID:'a',title:'Which approach?',fields:[{key:'choice',type:'string'}]}]}:{permissions:0,forms:0,permissionRequests:[],formRequests:[]};
 await h.ns.run();
 assert.deepEqual(developerPrompts(h),['b','c']);
 assert.equal(h.ns.state.tasks.a.status,'needs_human_review');
 assert.equal(h.ns.state.tasks.c.status,'accepted');
 assert.deepEqual(h.config.tasks,original);
 assert.ok(h.ns.state.events.some(event=>event.task==='a'&&event.phase==='pending_interaction'));
});

test('a stalled supervisor answering a startup question is reconciled before advancing',async t=>{
 let first=true;
 const h=await runtimeFixture(t,{watchdog:{busyNoProgressMs:1500},onPrompt:async({id,active,reply})=>{
  if(id!=='sup'||!first)return false;
  first=false;active.sup={type:'busy'};reply('sup','Thinking');return true;
 }});
 h.api.pendingInteractions=async id=>id==='a'?{permissions:0,forms:1,permissionRequests:[],formRequests:[{id:'frm_a',sessionID:'a',title:'Which approach?',fields:[{key:'choice',type:'string'}]}]}:{permissions:0,forms:0,permissionRequests:[],formRequests:[]};
 await h.ns.run();
 assert.deepEqual(h.calls.filter(call=>call.type==='abort').map(call=>call.id),['sup']);
 assert.deepEqual(developerPrompts(h),['b','c']);
 assert.equal(h.ns.state.tasks.c.status,'accepted');
});

for(const hours of [16,64]){
 test(`scripted progress over ${hours} virtual hours preserves queue continuation`,async t=>{
  let finishAt;
  const h=await runtimeFixture(t,{tickMs:30000,onPrompt:async({id,active,reply})=>{
   if(id!=='a')return false;
   finishAt=h.ns.clock()+hours*3600000;
   active.a={type:'busy'};reply('a','Starting');return true;
  }});
  const messages=h.api.messages;let chunks=0;
  h.api.messages=async id=>{
   if(id==='a'&&h.active.a){
    h.messages.a[0].content[0].text=`Observed progress ${++chunks}`;
    if(h.ns.clock()>=finishAt)delete h.active.a;
   }
   return messages(id);
  };
  await h.ns.run();
  assert.deepEqual(developerPrompts(h),['a','b','c']);
  assert.equal(h.ns.state.tasks.a.status,'accepted');
  assert.equal(h.ns.state.tasks.c.status,'accepted');
  assert.ok(h.ns.state.tasks.a.elapsedMs>=hours*3600000);
  assert.equal(h.calls.filter(call=>call.type==='abort').length,0);
 });
}
