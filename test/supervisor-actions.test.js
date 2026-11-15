import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {runtimeFixture} from '../fixtures/opencode-runtime.js';
import {parseSupervisor} from '../src/engine.js';
import {taskVersion} from '../src/supervisor-actions.js';

const contextFrom=text=>JSON.parse(text.split('CONTEXT:\n')[1]);

test('an internal plan persists without changing task approval or spending another review',async t=>{
 let reviews=0;
 const h=await runtimeFixture(t,{tasks:['a'],onPrompt:async({id,text,reply})=>{
  if(id!=='sup')return false;
  const context=contextFrom(text);
  if(++reviews===1){
   reply(id,JSON.stringify({action:'UPDATE_PLAN',taskVersion:context.taskVersion,reason:'Record the verified approach',plan:'Verified parser input; next check the empty-input case.'}));
  }else{
   assert.match(context.internalPlan.text,/empty-input/);
   assert.equal(context.lastAction.outcome,'applied');
   reply(id,JSON.stringify({action:'ACCEPT',reason:'Verified'}));
  }
  return true;
 }});
 h.config.tasks[0].maxIterations=1;
 const original=structuredClone(h.config);
 await h.ns.run();
 assert.deepEqual(h.config,original);
 assert.equal(h.ns.state.tasks.a.iterations,1);
 assert.equal(h.ns.state.tasks.a.status,'accepted');
 const saved=JSON.parse(await fs.readFile(h.ns.paths.state,'utf8'));
 assert.match(saved.tasks.a.internalPlan.text,/empty-input/);
 assert.equal(saved.events.find(event=>event.type==='supervisor_action').outcome,'applied');
});

test('plan actions reject hidden task edits and old task versions, logging the rejection',async t=>{
 const h=await runtimeFixture(t,{tasks:['a']});
 h.ns.state={tasks:{a:{status:'running',iterations:3,elapsedMs:12000}},events:[]};
 const task=h.config.tasks[0],version=taskVersion(task);
 const action={action:'UPDATE_PLAN',taskVersion:version,reason:'Continue investigation',plan:'Inspect the existing tests.'};
 const original=structuredClone(h.config),originalState=structuredClone(h.ns.state.tasks);
 for(const field of ['goal','priority','maxMinutes','maxIterations','dependsOn']){
  await assert.rejects(h.ns.applySupervisorAction(task,{...action,[field]:'unauthorized'}),/unsupported fields/);
 }
 await assert.rejects(h.ns.applySupervisorAction(task,{...action,taskVersion:'0'.repeat(64)}),/stale/);
 assert.deepEqual(h.config,original);
 assert.deepEqual(h.ns.state.tasks,originalState);
 assert.equal(h.ns.state.events.length,6);
 assert.ok(h.ns.state.events.every(event=>event.outcome==='rejected'));
 assert.throws(()=>parseSupervisor(JSON.stringify({...action,plan:''})),/requires plan/);
});

test('a task edit during review discards the stale answer and exposes only the current plan',async t=>{
 let reviews=0;
 const h=await runtimeFixture(t,{tasks:['a'],onPrompt:async({id,text,reply})=>{
  if(id!=='sup')return false;
  const context=contextFrom(text);
  if(++reviews===1){
   await h.ns.applyTaskEdit('a',{...h.config.tasks[0],goal:'Updated task approved by the user'});
   reply(id,JSON.stringify({action:'ACCEPT',reason:'Stale acceptance'}));
  }else{
   assert.equal(context.task.description,'Updated task approved by the user');
   assert.equal(context.internalPlan,null);
   reply(id,JSON.stringify({action:'BLOCKED',reason:'Current requirements need investigation'}));
  }
  return true;
 }});
 const old=taskVersion(h.config.tasks[0]);
 await fs.writeFile(h.ns.paths.state,JSON.stringify({runId:'existing',tasks:{a:{status:'pending',iterations:0,elapsedMs:0,internalPlan:{text:'Old approach',taskVersion:old}}},events:[]}));
 await h.ns.run();
 assert.equal(reviews,2);
 assert.equal(h.ns.state.tasks.a.status,'blocked');
 assert.equal(h.ns.state.tasks.a.iterations,1);
 assert.ok(h.ns.state.events.some(event=>event.outcome==='rejected'&&event.taskVersion===old));
});

test('parking A preserves progress and approval while B and C finish in order',async t=>{
 const h=await runtimeFixture(t,{onPrompt:async({id,text,reply})=>{
  if(id!=='sup')return false;
  const context=contextFrom(text);
  if(context.task.id!=='a')return false;
  reply(id,JSON.stringify({action:'PARK_TASK',taskVersion:context.taskVersion,reason:'The required fixture is unavailable; preserved the investigation.'}));
  return true;
 }});
 const original=structuredClone(h.config);
 await fs.writeFile(h.ns.paths.state,JSON.stringify({runId:'existing',tasks:{a:{status:'pending',iterations:2,elapsedMs:12000,projectInstructions:[]}},events:[]}));
 await h.ns.run();
 assert.deepEqual(h.calls.filter(call=>call.type==='prompt'&&call.id!=='sup').map(call=>call.id),['a','b','c']);
 assert.equal(h.ns.state.tasks.a.status,'blocked');
 assert.equal(h.ns.state.tasks.a.iterations,3);
 assert.ok(h.ns.state.tasks.a.elapsedMs>12000);
 assert.deepEqual(h.ns.state.tasks.a.projectInstructions,[]);
 assert.match(h.ns.state.tasks.a.parked.reason,/fixture/);
 assert.equal(h.ns.state.tasks.c.status,'accepted');
 assert.deepEqual(h.config,original);
 assert.equal(h.ns.state.events.find(event=>event.action==='PARK_TASK').outcome,'applied');
});

test('parking rejects stale, foreign and unresolved task actions without changing progress',async t=>{
 const h=await runtimeFixture(t);
 const task=h.config.tasks[0];
 h.ns.state={tasks:{a:{status:'running',iterations:4,elapsedMs:12000}},events:[]};
 h.ns.activeTaskId='b';
 const action={action:'PARK_TASK',taskVersion:taskVersion(task),reason:'Blocked by unavailable input'};
 const original=structuredClone(h.ns.state.tasks);
 await assert.rejects(h.ns.applySupervisorAction(task,action),/currently running task/);
 h.ns.activeTaskId='a';
 h.ns.submittedCalls.set('a',{session:'a'});
 await assert.rejects(h.ns.applySupervisorAction(task,action),/unresolved/);
 h.ns.submittedCalls.clear();
 await assert.rejects(h.ns.applySupervisorAction(task,{...action,taskVersion:'0'.repeat(64)}),/stale/);
 await assert.rejects(h.ns.applySupervisorAction(task,{...action,taskId:'b'}),/unsupported fields/);
 assert.deepEqual(h.ns.state.tasks,original);
 assert.ok(h.ns.state.events.every(event=>event.outcome==='rejected'));
});
