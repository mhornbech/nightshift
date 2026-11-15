import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {progressSignature} from '../src/engine.js';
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

test('an unavailable supervisor remains a run-wide preparation failure',async t=>{
 const h=await runtimeFixture(t);
 h.api.session=async()=>{throw Error('Supervisor unavailable');};
 await assert.rejects(h.ns.run(),/Supervisor unavailable/);
 assert.deepEqual(developerPrompts(h),[]);
 assert.ok(h.ns.state.events.some(event=>event.type==='run_failed'));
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
