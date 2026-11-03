import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawnSync} from 'node:child_process';
import {Nightshift} from '../src/engine.js';
import {evidence,safeRead} from '../src/safety.js';

const git=(cwd,...args)=>{const r=spawnSync('git',args,{cwd,encoding:'utf8'});if(r.status!==0)throw Error(r.stderr)};
async function setup(t,behavior){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-e2e-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const project=path.join(root,'project'),supervisor=path.join(root,'supervisor');
 await fs.mkdir(project);await fs.mkdir(supervisor);
 await fs.writeFile(path.join(project,'calculator.js'),'export function add(a,b) { return a-b; }\n');
 await fs.writeFile(path.join(project,'SECRET.env'),'private-token');
 git(project,'init','-q');git(project,'add','.');git(project,'-c','user.name=Test','-c','user.email=test@example.org','commit','-qm','initial');
 const calls=[],messages={dev:[],sup:[]};let seq=0,devTurns=0,supTurns=0,supPermissions=[],active={},supModel=null;
 const server=http.createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  const url=new URL(req.url,'http://localhost');const parts=url.pathname.split('/').filter(Boolean);
  const send=(obj,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(obj))};
  const id=parts[2];
  if(url.pathname==='/api/model/default')return send({data:{id:'default',providerID:'test'}});
  if(parts[3]==='model'&&req.method==='POST'){
   assert.equal(id,'sup');supModel=JSON.parse(body).model;return send({},204);
  }
  if(parts[0]!=='api'||parts[1]!=='session')return send({error:'missing'},404);
  if(parts[2]==='active'&&req.method==='GET')return send({data:active});
  if(parts.length===3&&req.method==='GET')return send({data:{id,model:id==='sup'?supModel:null,permissions:id==='sup'?supPermissions:[]}});
  if(parts.length===3&&req.method==='PATCH'){
   if(id==='sup')supPermissions=JSON.parse(body).permissions;
   return send({data:{}});
  }
  if(['permission','form'].includes(parts[3])&&req.method==='GET')return send({data:[]});
  if(parts[3]==='message'&&req.method==='GET')return send({data:messages[id]??[],cursor:{previous:null,next:null}});
  if(parts[3]==='prompt'&&req.method==='POST'){
   const data=JSON.parse(body);calls.push({id,text:data.text,tools:data.tools,path:url.pathname,method:req.method});
   if(id==='dev'){
    devTurns++;
    const reply=await behavior.developer({turn:devTurns,project,text:data.text});
    if(reply!==null)messages.dev.push(reply&&typeof reply==='object'&&'error' in reply
     ?{id:'m'+(++seq),type:'assistant',finish:'error',error:{message:reply.error},content:[]}
     :{id:'m'+(++seq),type:'assistant',content:[{type:'text',text:reply}]});
   }else if(id==='sup'){
    supTurns++;
    const reply=await behavior.supervisor({turn:supTurns,text:data.text,project});
    messages.sup.push({id:'m'+(++seq),type:'assistant',content:[{type:'text',text:reply}]});
   }else return send({error:'unknown'},404);
   return send({data:{id:'u'+(++seq)}});
  }
  send({error:'not found'},404);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const config={server:{url:`http://127.0.0.1:${server.address().port}`},supervisor:{session:'sup',directory:supervisor},pollMs:20,maxRunMinutes:1,watchdog:{idleGraceMs:1,emptyResponseGraceMs:40,maxRecoveries:1},tasks:[{id:'fix-calculator',session:'dev',directory:project,goal:'Fix addition',acceptance:['add(2,3) returns 5'],priority:1,maxMinutes:1,maxIterations:3}]};
 const paths={state:path.join(root,'state.json'),report:path.join(root,'report.md')};
 return {root,project,config,paths,calls,getSupPermissions:()=>supPermissions,getSupModel:()=>supModel,getSupMessages:()=>messages.sup,setActive:value=>active=value,run:(clock,options={})=>new Nightshift(config,paths,undefined,clock).run({once:true,...options})};
}

test('critical review rejects incomplete implementation, requests revision, accepts verified fix',async t=>{
 const h=await setup(t,{
  developer:async({turn,project})=>{
   if(turn===2)await fs.writeFile(path.join(project,'calculator.js'),'export function add(a,b) { return a+b; }\n');
   return turn===1?'Done, looks good.':'Fixed and checked add(2,3) == 5.';
  },
  supervisor:async({turn,text})=>{
   if(turn===1)return JSON.stringify({action:'READ_FILE',path:'calculator.js'});
   if(turn===2){assert.match(text,/a-b/);return JSON.stringify({action:'REVISE',reason:'Subtraction instead of addition',instruction:'Fix add to use + and verify result'});}
   assert.match(text,/a\+b/);return JSON.stringify({action:'ACCEPT',reason:'Implementation and evidence match'});
  }
 });
 await h.run();const state=JSON.parse(await fs.readFile(h.paths.state,'utf8'));
 assert.equal(state.tasks['fix-calculator'].status,'accepted');
 assert.equal(state.tasks['fix-calculator'].iterations,2);
 assert.equal(h.calls.filter(c=>c.id==='dev').length,2);
 assert.ok(h.calls.every(c=>c.tools===undefined));
 assert.deepEqual(h.getSupPermissions(),[{action:'*',resource:'*',effect:'deny'}]);
 assert.ok(h.calls.every(c=>c.method==='POST'&&c.path.startsWith('/api/session/')&&c.path.endsWith('/prompt')));
 await assert.rejects(fs.access(h.paths.report),error=>error.code==='ENOENT');
});

test('Nightshift asks the supervisor for a handover in its native session at run end',async t=>{
 const h=await setup(t,{
  developer:async()=> 'Implementation and tests are complete.',
  supervisor:async({turn,text})=>{
   if(turn===1)return JSON.stringify({action:'ACCEPT',reason:'The implementation is verified.'});
   assert.match(text,/Create a concise, useful handover report in Danish/);
   assert.match(text,/Fix addition/);
   assert.match(text,/Status: \*\*accepted\*\*/);
   assert.match(text,/run_finished/);
   return '# Overlevering\\n- Opgaven er accepteret efter gennemgang.';
  }
 });
 await h.run(undefined,{handover:true});
 const handoverCalls=h.calls.filter(call=>call.id==='sup');
 assert.equal(handoverCalls.length,2);
 assert.ok(handoverCalls[1].text.startsWith("You are Nightshift's engineering supervisor."));
 assert.match(h.getSupMessages().at(-1).content[0].text,/Overlevering/);
 const state=JSON.parse(await fs.readFile(h.paths.state,'utf8'));
 assert.ok(state.events.some(item=>item.type==='handover_requested'));
 assert.ok(state.events.some(item=>item.type==='handover_created'));
 assert.ok(h.getSupPermissions().some(permission=>permission.action==='*'&&permission.effect==='deny'));
});

test('Nightshift releases its lock and preserves the original error when persistence fails',async t=>{
 const h=await setup(t,{developer:async()=>null,supervisor:async()=>''});
 const ns=new Nightshift(h.config,h.paths);
 const failure=Error('state persistence failed');
 ns.persist=async()=>{throw failure;};
 await assert.rejects(ns.run({once:true,handover:true}),error=>error===failure);
 await assert.rejects(fs.access(h.paths.state+'.lock'),error=>error.code==='ENOENT');
});

test('saving a running task does not restart it and supervisor uses the updated goal',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-edit-restart-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const project=path.join(root,'project'),supervisor=path.join(root,'supervisor');
 await fs.mkdir(project);await fs.mkdir(supervisor);
 const config={
  server:{url:'http://127.0.0.1:4096'},supervisor:{session:'sup',directory:supervisor},
  pollMs:1,maxRunMinutes:1,watchdog:{idleGraceMs:1,emptyResponseGraceMs:5,maxRecoveries:0},
  tasks:[{id:'one',session:'dev',directory:project,goal:'Original task',maxMinutes:1}]
 };
 const paths={state:path.join(root,'state.json'),report:path.join(root,'report.md')};
 const messages={dev:[],sup:[]},prompts=[];
 let active=false,releaseFirstPrompt,started;
 const firstPromptStarted=new Promise(resolve=>{started=resolve;});
 const firstPromptGate=new Promise(resolve=>{releaseFirstPrompt=resolve;});
 let firstPrompt=true,permissions=[],supervisorModel=null;
 const oc={
  defaultModel:async()=>({id:'default',providerID:'test'}),
  setModel:async(_id,_dir,model)=>{supervisorModel=model;},
  session:async id=>({id,model:supervisorModel,permissions:id==='sup'?permissions:[]}),
  status:async()=>active?{dev:{type:'busy'}}:{},
  pendingInteractions:async()=>({permissions:0,forms:0}),
  messages:async id=>messages[id],
  setPermissions:async(_id,_directory,value)=>{permissions=value;},
  abort:async()=>{assert.fail('Task edits must not abort an active OpenCode generation');},
  prompt:async(id,_directory,text)=>{
   prompts.push({id,text});
   if(id==='dev'&&firstPrompt){
    firstPrompt=false;active=true;started();await firstPromptGate;active=false;
    messages.dev.push({id:`m-${messages.dev.length+1}`,type:'assistant',content:[{type:'text',text:'Finished using the saved task details'}]});
    return;
   }
   messages[id].push({id:`m-${messages[id].length+1}`,type:'assistant',content:[{type:'text',text:id==='dev'?'Completed using the updated task':'{\"action\":\"ACCEPT\",\"reason\":\"Verified\"}'}]});
  }
 };
 const ns=new Nightshift(config,paths,oc);
 const run=ns.run();
 await firstPromptStarted;
 await ns.applyTaskEdit('one',{...config.tasks[0],goal:'Updated task'});
 assert.equal(active,true);
 releaseFirstPrompt();
 await run;
 assert.match(prompts[0].text,/Original task/);
 assert.equal(prompts.filter(prompt=>prompt.id==='dev').length,1);
 assert.ok(prompts.some(prompt=>prompt.id==='sup'&&prompt.text.includes('Updated task')),JSON.stringify(prompts.map(prompt=>({id:prompt.id,text:prompt.text.slice(-300)}))));
 const state=JSON.parse(await fs.readFile(paths.state,'utf8'));
 assert.equal(state.tasks.one.status,'accepted');
 assert.equal(state.tasks.one.iterations,1);
 assert.ok(!state.events.some(item=>item.type==='task_restarted'&&item.task==='one'));
 assert.ok(state.events.some(item=>item.type==='task_edited'&&item.task==='one'));
 assert.ok(state.events.some(item=>item.type==='task_started'&&item.task==='one'));
});

test('explicit restart aborts active generation and uses saved task details',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-explicit-restart-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const project=path.join(root,'project'),supervisor=path.join(root,'supervisor');
 await fs.mkdir(project);await fs.mkdir(supervisor);
 const config={
  server:{url:'http://127.0.0.1:4096'},supervisor:{session:'sup',directory:supervisor},
  pollMs:1,maxRunMinutes:1,watchdog:{idleGraceMs:1,emptyResponseGraceMs:5,maxRecoveries:0},
  tasks:[{id:'one',session:'dev',directory:project,goal:'Original task',maxMinutes:1}]
 };
 const paths={state:path.join(root,'state.json'),report:path.join(root,'report.md')};
 const messages={dev:[],sup:[]},prompts=[];
 let active=false,releaseFirstPrompt,started;
 const firstPromptStarted=new Promise(resolve=>{started=resolve;});
 const firstPromptGate=new Promise(resolve=>{releaseFirstPrompt=resolve;});
 let firstPrompt=true,permissions=[],supervisorModel=null;
 const oc={
  defaultModel:async()=>({id:'default',providerID:'test'}),
  setModel:async(_id,_dir,model)=>{supervisorModel=model;},
  session:async id=>({id,model:supervisorModel,permissions:id==='sup'?permissions:[]}),
  status:async()=>active?{dev:{type:'busy'}}:{},
  pendingInteractions:async()=>({permissions:0,forms:0}),
  messages:async id=>messages[id],
  setPermissions:async(_id,_directory,value)=>{permissions=value;},
  abort:async id=>{assert.equal(id,'dev');active=false;releaseFirstPrompt();},
  prompt:async(id,_directory,text)=>{
   prompts.push({id,text});
   if(id==='dev'&&firstPrompt){
    firstPrompt=false;active=true;started();await firstPromptGate;active=false;return;
   }
   messages[id].push({id:`m-${messages[id].length+1}`,type:'assistant',content:[{type:'text',text:id==='dev'?'Completed using the updated task':'{\"action\":\"ACCEPT\",\"reason\":\"Verified\"}'}]});
  }
 };
 const ns=new Nightshift(config,paths,oc);
 const run=ns.run();
 await firstPromptStarted;
 await ns.applyTaskEdit('one',{...config.tasks[0],goal:'Updated task'});
 await ns.requestTaskRestart('one');
 await run;
 assert.match(prompts[0].text,/Original task/);
 assert.equal(prompts.filter(prompt=>prompt.id==='dev').length,2);
 assert.match(prompts.filter(prompt=>prompt.id==='dev')[1].text,/Updated task/);
 const state=JSON.parse(await fs.readFile(paths.state,'utf8'));
 assert.equal(state.tasks.one.status,'accepted');
 assert.ok(state.events.some(item=>item.type==='task_restart_requested'&&item.task==='one'));
 assert.ok(state.events.some(item=>item.type==='task_restarted'&&item.task==='one'));
});

test('waits for a busy linked session without interrupting it',async t=>{
 const h=await setup(t,{
  developer:async()=> 'Finished after the user session became idle',
  supervisor:async()=>JSON.stringify({action:'ACCEPT',reason:'The change is verified'})
 });
 h.config.pollMs=5;
 h.setActive({dev:{type:'running'}});
 setTimeout(()=>h.setActive({}),30);
 await h.run();
 const state=JSON.parse(await fs.readFile(h.paths.state,'utf8'));
 assert.equal(state.tasks['fix-calculator'].status,'accepted');
 assert.ok(state.events.some(event=>event.type==='session_busy'));
 assert.ok(state.events.some(event=>event.type==='session_idle'));
 assert.equal(h.calls.filter(call=>call.id==='dev').length,1);
});

test('user stop interrupts only the active Nightshift session',async t=>{
 const h=await setup(t,{developer:async()=>null,supervisor:async()=>''});
 let interrupted=0;
 const oc={
  status:async()=>({dev:{type:'busy'}}),
  abort:async(session,directory)=>{assert.equal(session,'dev');assert.equal(directory,h.project);interrupted++;}
 };
 const ns=new Nightshift(h.config,h.paths,oc);
 ns.activeEntry=h.config.tasks[0];
 await ns.requestStop();
 assert.equal(interrupted,1);
 assert.equal(ns.stopRequested,true);
});

test('continues scoped investigation until the minimum effort budget is met',async t=>{
 const h=await setup(t,{
  developer:async()=> 'The approved task is complete',
  supervisor:async()=>JSON.stringify({action:'ACCEPT',reason:'The task currently meets acceptance'})
 });
 h.config.pollMs=1;
 h.config.tasks[0].minMinutes=.05;
 h.config.tasks[0].maxIterations=20;
 let now=0;
 await h.run(()=>now+=10);
 const state=JSON.parse(await fs.readFile(h.paths.state,'utf8'));
 const workerPrompts=h.calls.filter(call=>call.id==='dev');
 assert.equal(state.tasks['fix-calculator'].status,'accepted');
 assert.ok(workerPrompts.length>1);
 assert.ok(workerPrompts.some(call=>call.text.includes('minimum effort budget is not met')));
});

test('idle without assistant reply gets one recovery prompt and completes',async t=>{
 const h=await setup(t,{
  developer:async({turn})=>turn===1?null:'Recovered and finished',
  supervisor:async()=>JSON.stringify({action:'ACCEPT',reason:'Recovered successfully'})
 });
 await h.run();const state=JSON.parse(await fs.readFile(h.paths.state,'utf8'));
 assert.equal(state.tasks['fix-calculator'].status,'accepted');
 assert.equal(h.calls.filter(c=>c.id==='dev').length,2);
 assert.ok(state.events.some(e=>e.type==='recovery'));
});

test('provider errors stop without retrying an ambiguous prompt',async t=>{
 const h=await setup(t,{
  developer:async()=>({error:'model unavailable'}),
  supervisor:async()=>JSON.stringify({action:'ACCEPT',reason:'unused'})
 });
 await h.run();
 const state=JSON.parse(await fs.readFile(h.paths.state,'utf8'));
 assert.equal(state.tasks['fix-calculator'].status,'needs_human_review');
 assert.match(state.tasks['fix-calculator'].lastReason,/model unavailable/);
 assert.equal(h.calls.filter(c=>c.id==='dev').length,1);
 assert.ok(!state.events.some(e=>e.type==='recovery'));
});

test('read boundary rejects symlink escape',async t=>{
 const h=await setup(t,{developer:async()=>'',supervisor:async()=>''});
 await fs.symlink('/etc/passwd',path.join(h.project,'outside'));
 await assert.rejects(()=>safeRead(h.project,'outside'),/escapes authorized project/);
});

test('review evidence clearly supports projects without Git repositories',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-plain-project-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.writeFile(path.join(root,'README.txt'),'plain project');
 assert.deepEqual(await evidence(root),{
  repository:false,
  note:'This project is not a Git repository; status, diff, and commit history are unavailable.'
 });
 await assert.rejects(()=>evidence(path.join(root,'missing')),/cannot change to/);
});

test('Git evidence retains project status and diff for repositories',async t=>{
 const h=await setup(t,{developer:async()=>'',supervisor:async()=>''});
 await fs.writeFile(path.join(h.project,'calculator.js'),'export function add(a,b) { return a+b; }\n');
 const result=await evidence(h.project);
 assert.equal(result.repository,true);
 assert.match(result.status,/calculator\.js/);
 assert.match(result.diff,/\+.*a\+b/);
 assert.match(result.log,/initial/);
});

test('preflight refuses concurrent busy session',async t=>{
 const h=await setup(t,{developer:async()=>'',supervisor:async()=>''});
 const oc={session:async()=>({}),status:async()=>({dev:{type:'busy'}}),pendingInteractions:async()=>({permissions:0,forms:0})};
 const ns=new Nightshift(h.config,h.paths,oc);
 await assert.rejects(()=>ns.preflight(),/Active OpenCode session/);
});

test('preflight refuses unresolved OpenCode permissions and questions',async t=>{
 const h=await setup(t,{developer:async()=>'',supervisor:async()=>''});
 const oc={session:async()=>({}),status:async()=>({}),pendingInteractions:async id=>({permissions:id==='dev'?1:0,forms:id==='dev'?1:0})};
 const ns=new Nightshift(h.config,h.paths,oc);
 await assert.rejects(()=>ns.preflight(),/pending permission request\(s\) and question\/form\(s\)/);
});

test('OpenCode active-session response maps running sessions to busy',async t=>{
 const h=await setup(t,{developer:async()=>'',supervisor:async()=>''});
 h.setActive({'ses_external':{type:'running'}});
 const ns=new Nightshift(h.config,h.paths);
 assert.deepEqual(await ns.oc.status(h.project),{'ses_external':{type:'busy'}});
});


test('supervisor follows the Nightshift default for reviews and handover',async t=>{
 const first={id:'selected',providerID:'custom'};
 const second={id:'next',providerID:'custom'};
 const h=await setup(t,{
  developer:async()=> 'Completed.',
  supervisor:async({turn})=>{
   assert.deepEqual(h.getSupModel(),turn===1?first:second);
   if(turn===1){h.config.defaultModel=second;return JSON.stringify({action:'ACCEPT',reason:'Verified'});}
   return '# Handover';
  }
 });
 h.config.defaultModel=first;
 h.config.supervisor.model={id:'old',providerID:'previous'};
 await h.run(undefined,{handover:true});
 assert.equal(h.calls.filter(call=>call.id==='sup').length,2);
});

test('supervisor uses the OpenCode default when Nightshift has none',async t=>{
 const h=await setup(t,{developer:async()=> 'Completed.',supervisor:async()=>{
  assert.deepEqual(h.getSupModel(),{id:'default',providerID:'test'});
  return JSON.stringify({action:'ACCEPT',reason:'Verified'});
 }});
 await h.run();
 assert.equal(h.calls.filter(call=>call.id==='sup').length,1);
});
