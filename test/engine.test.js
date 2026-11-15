import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {safeRead,safeList,validateReadRequest,acquireLock} from '../src/safety.js';
import {parseSupervisor,activeSessions,extractAssistant,Nightshift} from '../src/engine.js';
import {OpenCode,resolveConfigPaths,validateConfig,workspaceRootForConfig} from '../src/core.js';
const config={server:{url:'http://127.0.0.1:4096'},supervisor:{session:'super',directory:'/tmp/super'},tasks:[{id:'one',session:'dev',directory:'/tmp/dev',goal:'fix',maxMinutes:2}]};
test('supervisor can read beyond the former round limit but stops at its deadline',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-review-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 let now=0,calls=0;
 const n=new Nightshift(config,{}, {},()=>now);
 n.readForSupervisor=async()=>({text:'evidence'});
 n.call=async()=>JSON.stringify(++calls<=6?{action:'READ_FILE',path:'example.txt'}:{action:'ACCEPT',reason:'Verified'});
 const task={...config.tasks[0],directory};
 assert.equal((await n.review(task,'done',100,1)).action,'ACCEPT');
 assert.equal(calls,7);
 calls=0;
 n.call=async()=>{calls++;now=100;return JSON.stringify({action:'READ_FILE',path:'example.txt'});};
 const expired=await n.review(task,'done',100,1);
 assert.equal(expired.action,'BLOCKED');
 assert.match(expired.reason,/time budget/);
 assert.equal(calls,1);
});
test('OpenCode client accepts the documented OPENCODE_PASSWORD variable',async t=>{
 const priorPassword=process.env.OPENCODE_PASSWORD,priorServerPassword=process.env.OPENCODE_SERVER_PASSWORD;
 process.env.OPENCODE_PASSWORD='local-test-password';delete process.env.OPENCODE_SERVER_PASSWORD;
 const server=http.createServer((request,response)=>{response.writeHead(200,{'content-type':'application/json'});response.end('{}');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{
  if(priorPassword===undefined)delete process.env.OPENCODE_PASSWORD;else process.env.OPENCODE_PASSWORD=priorPassword;
  if(priorServerPassword===undefined)delete process.env.OPENCODE_SERVER_PASSWORD;else process.env.OPENCODE_SERVER_PASSWORD=priorServerPassword;
  await new Promise(resolve=>server.close(resolve));
 });
 const client=new OpenCode({url:`http://127.0.0.1:${server.address().port}`});
 await client.req('GET','/api/info','/tmp');
 assert.equal(client.password,'local-test-password');
});
test('configuration validates',()=>assert.equal(validateConfig(config),config));
test('configuration accepts omitted task time limits',()=>{
 const task={...config.tasks[0],minMinutes:null,maxMinutes:null};
 assert.equal(validateConfig({...config,tasks:[task]}).tasks[0].maxMinutes,null);
});
test('runStopAt is unset by default and reflects live stopAt changes',()=>{
 const n=new Nightshift({...config,stopAt:null},{},{});
 // No stopAt (null or absent) means "no limit".
 assert.equal(n.runStopAt(),Infinity);
 n.config.stopAt='2030-01-02T03:04';
 assert.equal(n.runStopAt(),Date.parse('2030-01-02T03:04'));
 // A change made while a run is active takes effect immediately: the deadline is read live.
 n.config.stopAt='2032-06-07T08:09';
 assert.equal(n.runStopAt(),Date.parse('2032-06-07T08:09'));
 n.config.stopAt=null;
 assert.equal(n.runStopAt(),Infinity);
 // An unparseable value falls back to no limit rather than crashing the run.
 n.config.stopAt='not-a-date';
 assert.equal(n.runStopAt(),Infinity);
});
test('editing a started task never aborts or schedules a restart',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-edit-active-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 let interrupted=0;
 const oc={
  status:async()=>({dev:{type:'busy'}}),
  abort:async(session,directory)=>{assert.equal(session,'dev');assert.equal(directory,'/tmp/dev');interrupted++;}
 };
 const ns=new Nightshift({...config,tasks:config.tasks.map(task=>({...task}))},{state:path.join(root,'state.json'),report:path.join(root,'report.md')},oc);
 ns.state={tasks:{one:{status:'running'}},events:[]};
 ns.activeTaskId='one';ns.activeCallTaskId='one';ns.activeEntry=config.tasks[0];
 await ns.applyTaskEdit('one',{...config.tasks[0],goal:'updated'});
 assert.equal(interrupted,0);
 assert.equal(ns.config.tasks[0].goal,'updated');
 assert.equal(ns.restartRequests.has('one'),false);
});
test('explicitly restarting a started task aborts only its active session',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-restart-active-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 let interrupted=0;
 const oc={
  status:async()=>({dev:{type:'busy'}}),
  abort:async(session,directory)=>{assert.equal(session,'dev');assert.equal(directory,'/tmp/dev');interrupted++;}
 };
 const ns=new Nightshift({...config,tasks:config.tasks.map(task=>({...task}))},{state:path.join(root,'state.json'),report:path.join(root,'report.md')},oc);
 ns.state={tasks:{one:{status:'running'}},events:[]};
 ns.activeTaskId='one';ns.activeEntry=config.tasks[0];
 await ns.requestTaskRestart('one');
 assert.equal(interrupted,1);
 assert.equal(ns.restartRequests.has('one'),true);
 assert.equal(ns.state.events.at(-1).type,'task_restart_requested');
});
test('editing a queued pending task updates it without interrupting or restarting',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-edit-pending-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 let interrupted=0;
 const oc={status:async()=>({dev:{type:'busy'}}),abort:async()=>{interrupted++;}};
 const ns=new Nightshift({...config,tasks:config.tasks.map(task=>({...task}))},{state:path.join(root,'state.json'),report:path.join(root,'report.md')},oc);
 ns.state={tasks:{one:{status:'pending'}},events:[]};
 await ns.applyTaskEdit('one',{...config.tasks[0],goal:'updated'});
 assert.equal(interrupted,0);
 assert.equal(ns.restartRequests.has('one'),false);
 assert.equal(ns.config.tasks[0].goal,'updated');
});
test('relative configuration directories resolve from the workspace root',()=>{
 const root='/workspace/nightshift-test';
 const relative={...config,supervisor:{...config.supervisor,directory:'.nightshift/supervisor'},projectsRoot:'projects',tasks:[{...config.tasks[0],directory:'example'}]};
 const resolved=resolveConfigPaths(relative,root);
 assert.equal(resolved.supervisor.directory,path.join(root,'.nightshift/supervisor'));
 assert.equal(Object.hasOwn(resolved,'projectsRoot'),false);
 assert.equal(resolved.tasks[0].directory,path.join(root,'example'));
 assert.equal(relative.tasks[0].directory,'example');
 assert.equal(workspaceRootForConfig(path.join(root,'.nightshift','config.json')),root);
 assert.equal(workspaceRootForConfig(path.join(root,'custom-config.json')),root);
});
test('reject duplicate sessions',()=>assert.throws(()=>validateConfig({...config,tasks:[{...config.tasks[0],session:'super'}]})));
test('supervisor structured decisions',()=>{
 assert.equal(parseSupervisor('```json\n{"action":"REVISE","reason":"test missing","instruction":"add test"}\n```').action,'REVISE');
 assert.equal(parseSupervisor('{"action":"READ_FILE","path":"src/a.js"}').action,'READ_FILE');
 assert.throws(()=>parseSupervisor('{"action":"DELETE_FILE","path":"src/a.js"}'));
});
test('supervisor decision survives prose trailing the JSON object',()=>{
 // Regression: a valid object followed by explanation used to throw
 // "Unexpected non-whitespace character after JSON" and end the run.
 assert.equal(parseSupervisor('```json\n{"action":"GIT_DIFF"}\n\nJeg laeser diffen foerst.\n```').action,'GIT_DIFF');
 assert.equal(parseSupervisor('{"action":"READ_FILE","path":"solve.py"}\n\nHerefter vurderer jeg beviset.').action,'READ_FILE');
 const d=parseSupervisor('Beslutning:\n```json\n{"action":"ACCEPT","reason":"bevis ok"}\n```\nFerdig.');
 assert.equal(d.action,'ACCEPT');assert.equal(d.reason,'bevis ok');
 // A brace inside a string value must not end the object early.
 assert.equal(parseSupervisor('{"action":"REVISE","reason":"mangler } i output","instruction":"ret det"}\n\nslut').action,'REVISE');
});
test('global active session detection',()=>assert.deepEqual(activeSessions([{a:{type:'busy'},b:{type:'idle'}},{c:{type:'retry'}}]),['a','c']));
test('extract only newly generated assistant output',()=>assert.equal(extractAssistant([{info:{id:'a',role:'assistant'},parts:[{type:'text',text:'old'}]},{info:{id:'b',role:'assistant'},parts:[{type:'text',text:'new'}]}],new Set(['a'])),'new'));
test('extract OpenCode v2 assistant content and message IDs',()=>assert.equal(extractAssistant([{id:'a',type:'assistant',content:[{type:'text',text:'old'}]},{id:'b',type:'assistant',content:[{type:'text',text:'new'}]}],new Set(['a'])),'new'));
test('surface OpenCode assistant errors instead of treating them as empty responses',()=>assert.throws(()=>extractAssistant([{id:'failed',type:'assistant',finish:'error',error:{message:'model not supported'},content:[]}],new Set()),/OpenCode assistant request failed: model not supported/));
test('read access prevents path escape and symlink escape',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-test-'));
 try{
  await fs.writeFile(path.join(root,'ok.txt'),'safe');await fs.symlink('/etc/passwd',path.join(root,'escape'));
  assert.equal(await safeRead(root,'ok.txt'),'safe');
  await assert.rejects(safeRead(root,'../passwd'));
  await assert.rejects(safeRead(root,'escape'));
  assert.ok((await safeList(root,'.')).some(e=>e.name==='ok.txt'));
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('lock blocks competing processes',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-lock-'));
 try{const unlock=await acquireLock(path.join(root,'lock'));await assert.rejects(acquireLock(path.join(root,'lock')));await unlock();const second=await acquireLock(path.join(root,'lock'));await second();}
 finally{await fs.rm(root,{recursive:true,force:true});}
});
test('preflight refuses any busy session, including unrelated',async()=>{
 const fake={session:async()=>({id:'ok'}),status:async()=>({other:{type:'busy'}})};
 const n=new Nightshift(config,{state:'/tmp/a',report:'/tmp/b'},fake);
 await assert.rejects(n.assertGloballyIdle(),/other/);
});

test('supervisor validation refuses additional tool grants alongside a wildcard deny',async()=>{
 const model={id:'model',providerID:'provider'};
 const ns=new Nightshift({...config,defaultModel:model},{},{
  setModel:async()=>{},setPermissions:async()=>{},
  session:async()=>({model,permissions:[{action:'*',resource:'*',effect:'deny'},{action:'shell',resource:'*',effect:'allow'}]})
 });
 await assert.rejects(ns.ensureSupervisorReadOnly(),/deny-all tool permissions exclusively/);
});
test('read requests are constrained to task directory',async()=>assert.throws(()=>validateReadRequest({action:'RUN_SHELL'})));

test('missing sessions are replaced, but ambiguous failures are never retried',async()=>{
 const entry={id:'one',directory:'/tmp/dev',session:'deleted'};
 let creates=0;
 const ns=new Nightshift({...config,tasks:[entry]}, {},{
  session:async()=>{throw Object.assign(Error('missing'),{status:404});},
  createSession:async()=>{creates++;return {id:'replacement'};}
 });
 await ns.ensureSession(entry);
 assert.equal(entry.session,'replacement');
 assert.equal(creates,1);
 ns.oc.session=async()=>{throw Object.assign(Error('offline'),{status:503});};
 await assert.rejects(ns.ensureSession(entry),/offline/);
 assert.equal(creates,1);
});

test('new tasks can join an existing engine without interrupting the active session',async()=>{
 const ns=new Nightshift({...config,tasks:[]},{},{});
 await ns.applyTaskEdit('added',{id:'added',directory:'/tmp/dev',goal:'New work'});
 assert.equal(ns.config.tasks[0].id,'added');
});

test('missing pending-interaction endpoints do not block session replacement',async()=>{
 const ns=new Nightshift(config,{},{
  status:async()=>({}),
  pendingInteractions:async()=>{throw Object.assign(Error('missing session'),{status:404});}
 });
 await ns.assertGloballyIdle();
 ns.oc.pendingInteractions=async()=>{throw Object.assign(Error('connection failed'),{status:503});};
 await assert.rejects(ns.assertGloballyIdle(),/connection failed/);
});

test('a task added during work runs next and gets a session at dispatch',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-live-add-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const first={id:'first',directory,session:'existing',goal:'First'};
 const ns=new Nightshift({...config,tasks:[first]},{state:path.join(directory,'state.json')},{
  session:async()=>({}),
  createSession:async()=>({id:'new-session'})
 });
 ns.waitForGlobalIdle=async()=>{};
 ns.preflight=async()=>{};
 const dispatched=[];
 ns.call=async task=>{
  dispatched.push(task.id);
  if(task.id==='first')await ns.applyTaskEdit('added',{id:'added',directory,session:null,goal:'Added live'});
  return 'Done';
 };
 ns.review=async()=>({action:'ACCEPT',reason:'Verified'});
 await ns.run();
 assert.deepEqual(dispatched,['first','added']);
 assert.equal(ns.config.tasks[1].session,'new-session');
 assert.equal(ns.state.tasks.added.status,'accepted');
});

test('review iteration config accepts unlimited or positive integers',()=>{
 for(const value of [undefined,null,1,8]){
  assert.doesNotThrow(()=>validateConfig({...config,tasks:[{...config.tasks[0],maxIterations:value}]}));
 }
 for(const value of [0,-1,1.5,'3','',true,Infinity,Number.MAX_SAFE_INTEGER+1]){
  assert.throws(()=>validateConfig({...config,tasks:[{...config.tasks[0],maxIterations:value}]}),/maxIterations/);
 }
});

test('task review limits default to unlimited, stop unfinished work, and preserve acceptance',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-review-limit-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 for(const [name,limit,acceptAt,expected,turns,resumed] of [
  ['omitted',undefined,6,'accepted',6,0],
  ['blank',null,6,'accepted',6,0],
  ['limited',2,6,'needs_human_review',2,0],
  ['accepted-at-limit',2,2,'accepted',2,0],
  ['resumed',2,6,'needs_human_review',0,2]
 ]){
  const task={...config.tasks[0],directory:root,maxMinutes:null,maxIterations:limit};
  const ns=new Nightshift({...config,tasks:[task]},{state:path.join(root,`${name}.json`)},{});
  ns.waitForGlobalIdle=async()=>{};ns.preflight=async()=>{};ns.ensureSession=async()=>{};
  let reviews=0,workerCalls=0;
  ns.call=async()=>{workerCalls++;return 'Work result';};
  ns.review=async()=>++reviews>=acceptAt?{action:'ACCEPT',reason:'Verified'}:{action:'REVISE',reason:'Needs more work',instruction:'Continue within scope'};
  if(resumed)await fs.writeFile(ns.paths.state,JSON.stringify({runId:'existing',tasks:{one:{status:'pending',iterations:resumed,elapsedMs:0}},events:[]}));
  await ns.run();
  assert.equal(ns.state.tasks.one.status,expected,name);
  assert.equal(workerCalls,turns,name);
  if(expected==='needs_human_review')assert.match(ns.state.tasks.one.lastReason,/Maximum of 2 review iterations/);
 }
});
