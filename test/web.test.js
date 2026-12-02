import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createDashboardServer,startOpenCodeServer} from '../src/web.js';
import {loadState,saveState} from '../src/core.js';
import {Nightshift} from '../src/engine.js';

async function dispatchSessions(config,configPath,oc){
 const runtime=new Nightshift(config,{config:configPath},oc);
 for(const task of config.tasks)await runtime.ensureSession(task);
}

const cliPath=fileURLToPath(new URL('../src/cli.js',import.meta.url));

async function setup(t,{spawnRun,apiPassword,managerPassword}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-web-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const project=path.join(root,'project'),supervisor=path.join(root,'supervisor');
 await fs.mkdir(project);await fs.mkdir(supervisor);
 const sessionStore=new Map([[project,[{id:'dev',title:'Existing developer session'},{id:'dev-2',title:'Second developer session'}]]]);
 let createdSessions=0;
 const api=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const send=(status,value)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));};
  if(apiPassword){
   if(req.headers.authorization!==`Basic ${Buffer.from(`opencode:${apiPassword}`).toString('base64')}`)return send(401,{error:'Authentication required'});
  }
  if(url.pathname.startsWith('/api/session/')&&req.method==='GET'){
   const id=url.pathname.split('/').pop();
   const session=(sessionStore.get(url.searchParams.get('directory'))??[]).find(item=>item.id===id);
   return session?send(200,{data:session}):send(404,{error:'not found'});
  }
  if(url.pathname==='/api/model')return send(200,{data:[{id:'chosen',providerID:'local',name:'Chosen model',enabled:true},{id:'disabled',providerID:'local',enabled:false}]});
  if(url.pathname==='/api/info')return send(200,{version:'test'});
  if(url.pathname==='/api/session'&&req.method==='GET'){
   return send(200,{data:sessionStore.get(url.searchParams.get('directory'))??[]});
  }
  if(url.pathname==='/api/session'&&req.method==='POST'){
   let raw='';for await(const chunk of req)raw+=chunk;
   const data=JSON.parse(raw);
   const directory=url.searchParams.get('directory');
   createdSessions++;
   const session={id:data.id,title:data.title,model:data.model};
   sessionStore.set(directory,[...(sessionStore.get(directory)??[]),session]);
   return send(200,{data:session});
  }
  return send(404,{error:'not found'});
 });
 await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>api.close(resolve)));
 const config={
  server:{url:`http://127.0.0.1:${api.address().port}`},
  supervisor:{session:'super',directory:supervisor},
  tasks:[{id:'one',session:'dev',directory:project,goal:'Fix project',maxMinutes:5}]
 };
 const configPath=path.join(root,'.nightshift','config.json');
 const paths={state:path.join(root,'.nightshift','state.json'),report:path.join(root,'.nightshift','handover.md')};
 await fs.mkdir(path.dirname(configPath),{recursive:true});
 await fs.writeFile(configPath,JSON.stringify(config));
 const openCodeServer={password:managerPassword??null,status:async()=>({connected:true,managed:false,source:'fake'})};
 const dashboard=createDashboardServer({config,configPath,paths,cliPath,openCodeServer,port:0,...(spawnRun?{spawnRun}:{})});
 const address=await dashboard.listen();
 t.after(()=>new Promise(resolve=>dashboard.server.close(resolve)));
 return {root,project,config,configPath,paths,dashboard,openCodeServer,sessionStore,getCreatedSessions:()=>createdSessions,origin:`http://127.0.0.1:${address.port}`};
}

async function post(origin,route,body={},headers={}){
 return fetch(origin+route,{method:'POST',headers:{origin,'content-type':'application/json',...headers},body:JSON.stringify(body)});
}

test('dashboard serves the simplified UI and current task state',async t=>{
 const h=await setup(t);
 await saveState(h.paths.state,{runId:'run-current',startedAt:'2026-01-01T00:00:00.000Z',tasks:{one:{status:'accepted',iterations:1,elapsedMs:1000,lastReason:'Verified'}},events:[]});
 const page=await fetch(h.origin);
 assert.equal(page.status,200);
 assert.match(page.headers.get('content-security-policy'),/default-src 'self'/);
 const html=await page.text();
 assert.match(html,/Nulstil/);
 assert.match(html,/class="task-browser"/);
 assert.match(html,/id="task-details"/);
 assert.match(html,/class="task-list"/);
 assert.doesNotMatch(html,/id="run-meta"/);
 assert.match(html,/Aktivitetslog/);
 assert.match(html,/id="activity-list"/);
 assert.doesNotMatch(html,/Dan rapport|report-now/);
 assert.doesNotMatch(html,/Acceptkriterier|iterationer/);
 assert.doesNotMatch(html,/Tør kørsel/);
 assert.doesNotMatch(html,/id="opencode-status"|id="supervisor-session"/);
 assert.doesNotMatch(html,/Arbejdsrunder|report-deadline|Kopiér TUI/);
 assert.doesNotMatch(html,/<dialog|task-dialog|task-form/);
 const dashboard=await fetch(h.origin+'/api/dashboard');
 const data=await dashboard.json();
 assert.equal(data.state.tasks.one.status,'accepted');
 assert.equal(data.workspaceRoot,h.root);
 assert.equal(data.config.tasks[0].id,'one');
 assert.equal(data.config.tasks[0].projectPath,'project');
 assert.equal(data.projects[0].relativePath,'project');
 assert.equal(Object.hasOwn(data,'history'),false);
 const app=await (await fetch(h.origin+'/app.js')).text();
 assert.match(app,/details-form/);
 assert.match(app,/saveTask\(task,form\)/);
 assert.match(app,/titleInput\.name='title'/);
 assert.match(app,/goal\.name='goal'/);
 assert.match(app,/Min tid \(valgfri\)/);
 assert.match(app,/Max tid \(valgfri\)/);
 assert.match(app,/taskIdForTitle/);
 assert.match(app,/Min tid/);
 assert.match(app,/Max tid/);
 assert.match(app,/Min tid \(valgfri\)/);
 assert.match(app,/Max tid \(valgfri\)/);
 assert.doesNotMatch(app,/acceptanceLabel|Iterationer udført/);
 assert.doesNotMatch(app,/Prioritet/);
 assert.doesNotMatch(html,/name="id"/);
 assert.doesNotMatch(html,/Internt ID/);
 assert.doesNotMatch(app,/ID ·/);
 assert.doesNotMatch(app,/Redigér/);
 assert.match(app,/addTaskDraft/);
 assert.match(app,/isNew\?'POST':'PUT'/);
 assert.match(app,/existingForm\?\.dataset\.taskForm===task\?\.id&&\(!refreshDetails\|\|taskDrafts\.has\(task\?\.id\)\)/);
 assert.match(app,/pending:'Afventer'/);
 assert.match(app,/taskStatusLabels\[status\]\?\?'Ukendt status'/);
 assert.match(app,/function renderActivity\(data\)/);
 assert.match(app,/function activityDescription\(item,taskTitle\)/);
 assert.match(app,/state\.status&&state\.status!=='pending'/);
 assert.match(app,/syncTaskRestartButton\(existingForm,task,data\)/);
 assert.match(app,/button button-secondary','Genstart'/);
 assert.match(app,/function restartTask\(id,button\)/);
 assert.match(app,/function updateOpenSessionLabels\(\)/);
 assert.match(app,/updateOpenSessionLabels\(\);\s*}/);
 assert.match(app,/label\.textContent=data\.runtime\.running\|\|data\.runtime\.starting\|\|data\.runtime\.stopping\?'Startet':'Stoppet'/);
 assert.doesNotMatch(app,/Nightshift kører|Arbejder på opgaver i prioritetsrækkefølge|Fejlede/);
 assert.doesNotMatch(app,/Start Nightshift på de ventende opgaver/);
 assert.doesNotMatch(app,/Stop Nightshift\?/);
 assert.match(app,/Opgave gemt\. Supervisoren vurderer resultatet op mod den opdaterede beskrivelse\./);
 assert.match(app,/post\('\/api\/run',\{mode:'live',confirm:true\}\)/);
 assert.match(app,/post\('\/api\/stop'\)/);
 assert.doesNotMatch(app,/report-now|\/api\/report/);
});

test('dashboard exposes top-level workspace projects and their existing OpenCode sessions',async t=>{
 const h=await setup(t);
 const alternateRoot=path.join(h.root,'alternate-project-root');
 await fs.mkdir(path.join(alternateRoot,'nested-project'),{recursive:true});
 await fs.mkdir(path.join(h.root,'.hidden-project'));
 h.config.projectsRoot=alternateRoot;
 const persistedConfig=JSON.parse(await fs.readFile(h.configPath,'utf8'));
 persistedConfig.projectsRoot=alternateRoot;
 await fs.writeFile(h.configPath,JSON.stringify(persistedConfig));
 const response=await fetch(h.origin+'/api/dashboard');
 const data=await response.json();
 assert.deepEqual(data.projects.map(project=>project.directory),[alternateRoot,h.project].sort());
 assert.equal(data.config.projectsRoot,undefined);
 const update=await fetch(`${h.origin}/api/tasks/one`,{
  method:'PUT',headers:{origin:h.origin,'content-type':'application/json'},
  body:JSON.stringify({id:'one',title:'Updated title',directory:h.project,goal:'Fix project',session:'dev',priority:100,minMinutes:null,maxMinutes:5})
 });
 assert.equal(update.status,200,await update.clone().text());
 assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(h.configPath,'utf8')),'projectsRoot'),false);
 const sessions=await fetch(`${h.origin}/api/sessions?directory=${encodeURIComponent(h.project)}`);
 const sessionData=await sessions.json();
 assert.deepEqual(sessionData.sessions.map(session=>session.id),['dev','dev-2']);
 assert.deepEqual(sessionData.sessions.map(session=>session.title),['Existing developer session','Second developer session']);
 const forbidden=await fetch(`${h.origin}/api/sessions?directory=${encodeURIComponent(h.root)}`);
 assert.equal(forbidden.status,400);
});

test('dashboard session listing uses the OpenCode server manager password',async t=>{
 const password='manager-resolved-password';
 const h=await setup(t,{apiPassword:password,managerPassword:password});
 assert.equal(h.openCodeServer.password,password);
 const response=await fetch(`${h.origin}/api/sessions?directory=${encodeURIComponent(h.project)}`);
 assert.equal(response.status,200,await response.clone().text());
 assert.deepEqual((await response.json()).sessions.map(session=>session.title),['Existing developer session','Second developer session']);
});

test('dashboard creates, updates and deletes project-bound tasks',async t=>{
 const h=await setup(t);
 const created=await post(h.origin,'/api/tasks',{
  id:'second-task',title:'Second task title',directory:h.project,goal:'Add focused coverage',acceptance:['Test boundary cases'],
  priority:2,minMinutes:3,maxMinutes:12,  maxIterations:3,session:'dev-2'
 });
 assert.equal(created.status,201,await created.text());
 assert.equal(h.config.tasks.at(-1).directory,h.project);
 assert.equal(h.config.tasks.at(-1).title,'Second task title');
 assert.equal(h.config.tasks.at(-1).session,'dev-2');
 assert.equal(h.config.tasks.at(-1).minMinutes,3);
 const persisted=JSON.parse(await fs.readFile(h.configPath,'utf8'));
 assert.equal(persisted.tasks.at(-1).id,'second-task');
 assert.equal(persisted.tasks.at(-1).directory,'project');
 const sharedSession=await post(h.origin,'/api/tasks',{
  id:'third-task',directory:h.project,goal:'Reuse an already assigned session',maxMinutes:5,session:'dev'
 });
 assert.equal(sharedSession.status,201);
 assert.equal(h.config.tasks.find(task=>task.id==='third-task').session,'dev');
 const updated=await fetch(`${h.origin}/api/tasks/second-task`,{
  method:'PUT',headers:{origin:h.origin,'content-type':'application/json'},
  body:JSON.stringify({id:'second-task',title:'Improved task title',directory:h.project,goal:'Improve focused coverage',acceptance:[],priority:1,minMinutes:0,maxMinutes:8,maxIterations:2,session:null})
 });
 assert.equal(updated.status,200);
 const improved=h.config.tasks.find(task=>task.id==='second-task');
 assert.equal(improved.title,'Improved task title');
 assert.equal(improved.session,null);
 const dashboard=await (await fetch(h.origin+'/api/dashboard')).json();
 assert.equal(dashboard.config.tasks.find(task=>task.title==='Improved task title').id,'second-task');
 const wrongProject=await post(h.origin,'/api/tasks',{
  id:'outside',directory:path.join(h.root,'missing'),goal:'Outside project',maxMinutes:5
 });
 assert.equal(wrongProject.status,400);
 const deleted=await fetch(`${h.origin}/api/tasks/second-task`,{
  method:'DELETE',headers:{origin:h.origin,'content-type':'application/json'},body:'{}'
 });
 assert.equal(deleted.status,200);
 assert.equal(h.config.tasks.some(task=>task.id==='second-task'),false);
});

test('saving a completed task preserves its non-pending state',async t=>{
 const h=await setup(t);
 await saveState(h.paths.state,{runId:'existing',startedAt:'2026-01-01T00:00:00.000Z',tasks:{one:{status:'accepted',iterations:2,elapsedMs:12000,recoveries:0,lastReason:'Verified'}},events:[]});
 const response=await fetch(`${h.origin}/api/tasks/one`,{
  method:'PUT',headers:{origin:h.origin,'content-type':'application/json'},
  body:JSON.stringify({id:'one',title:'Updated',directory:h.project,goal:'New description',session:'dev',minMinutes:null,maxMinutes:5})
 });
 assert.equal(response.status,200,await response.clone().text());
 assert.equal((await loadState(h.paths.state)).tasks.one.status,'accepted');
 assert.equal((await loadState(h.paths.state)).tasks.one.iterations,2);
});

test('dashboard saves task edits during a live run without scheduling a restart',async t=>{
 let signal;
 let child;
 const h=await setup(t,{spawnRun:()=>{
  child=new EventEmitter();
  child.stdout=new PassThrough();child.stderr=new PassThrough();
  child.kill=value=>{signal=value;return true;};
  return child;
 }});
 const started=await post(h.origin,'/api/run',{mode:'live',confirm:true});
 assert.equal(started.status,202);
 const response=await fetch(`${h.origin}/api/tasks/one`,{
  method:'PUT',headers:{origin:h.origin,'content-type':'application/json'},
  body:JSON.stringify({id:'one',title:'Updated while running',directory:h.project,goal:'Change during run',session:'dev',priority:100,minMinutes:null,maxMinutes:5})
 });
 assert.equal(response.status,200,await response.clone().text());
 assert.equal(signal,'SIGUSR1');
 assert.equal((await response.json()).restarting,false);
 const persisted=JSON.parse(await fs.readFile(h.configPath,'utf8'));
 assert.equal(persisted.tasks[0].goal,'Change during run');
 const commands=await fs.readdir(`${h.paths.state}.task-edits`);
 assert.equal(commands.length,1);
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(`${h.paths.state}.task-edits`,commands[0]),'utf8')),{taskId:'one',action:'edit'});
 const rejected=await fetch(`${h.origin}/api/tasks/one`,{
  method:'DELETE',headers:{origin:h.origin,'content-type':'application/json'},body:'{}'
 });
 assert.equal(rejected.status,200);
 child.emit('close',0);
});

test('restarting an active task requires an explicit endpoint and signals the engine',async t=>{
 let signal;
 let child;
 const h=await setup(t,{spawnRun:()=>{
  child=new EventEmitter();
  child.stdout=new PassThrough();child.stderr=new PassThrough();
  child.kill=value=>{signal=value;return true;};
  return child;
 }});
 const started=await post(h.origin,'/api/run',{mode:'live',confirm:true});
 assert.equal(started.status,202);
 const response=await post(h.origin,'/api/tasks/one/restart');
 assert.equal(response.status,202,await response.clone().text());
 assert.equal((await response.json()).restarting,true);
 assert.equal(signal,'SIGUSR1');
 const commands=await fs.readdir(`${h.paths.state}.task-edits`);
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(`${h.paths.state}.task-edits`,commands[0]),'utf8')),{taskId:'one',action:'restart'});
 child.emit('close',0);
});

test('restarting a non-pending task while idle resets its progress explicitly',async t=>{
 const h=await setup(t);
 await saveState(h.paths.state,{runId:'existing',startedAt:'2026-01-01T00:00:00.000Z',tasks:{one:{status:'accepted',iterations:3,elapsedMs:90000,recoveries:2,resumeAttempts:2,nextInstruction:'old',lastReason:'Done',checkpoint:{stage:'review'},projectInstructions:[],internalPlan:{text:'old'},parked:{reason:'old'}}},events:[]});
 const response=await post(h.origin,'/api/tasks/one/restart');
 assert.equal(response.status,200,await response.clone().text());
 const state=(await response.json()).state;
 assert.deepEqual(state.tasks.one,{status:'pending',iterations:0,elapsedMs:0,recoveries:0,resumeAttempts:0,nextInstruction:null,lastReason:'Restart requested by the user.'});
 assert.equal(state.events.at(-1).type,'task_restarted');
 const duplicate=await post(h.origin,'/api/tasks/one/restart');
 assert.equal(duplicate.status,409);
});

test('dashboard defaults to unlimited time and review iterations without separate acceptance settings',async t=>{
 const h=await setup(t);
 const response=await post(h.origin,'/api/tasks',{
  id:'open-ended',title:'Open ended task',directory:h.project,goal:'Describe all relevant expectations here'
 });
 assert.equal(response.status,201,await response.text());
 const task=h.config.tasks.at(-1);
 assert.equal(task.minMinutes,null);
 assert.equal(task.maxMinutes,null);
 assert.equal(task.maxIterations,null);
 assert.equal(Object.hasOwn(task,'acceptance'),false);
 const invalid=await post(h.origin,'/api/tasks',{
  id:'invalid-budget',title:'Invalid budget',directory:h.project,goal:'Invalid budget',minMinutes:10,maxMinutes:5
 });
 assert.equal(invalid.status,400);
});

test('dashboard reorders tasks and persists matching priorities',async t=>{
 const h=await setup(t);
 const second=await post(h.origin,'/api/tasks',{
  id:'second-task',directory:h.project,goal:'Second task',priority:2,maxMinutes:5,session:'dev-2'
 });
 assert.equal(second.status,201);
 const reordered=await post(h.origin,'/api/tasks/reorder',{order:['second-task','one']});
 assert.equal(reordered.status,200,await reordered.text());
 assert.deepEqual(h.config.tasks.map(task=>[task.id,task.priority]),[['second-task',1],['one',2]]);
 const persisted=JSON.parse(await fs.readFile(h.configPath,'utf8'));
 assert.deepEqual(persisted.tasks.map(task=>[task.id,task.priority]),[['second-task',1],['one',2]]);
 const invalid=await post(h.origin,'/api/tasks/reorder',{order:['one','one']});
 assert.equal(invalid.status,400);
});

test('missing developer sessions are created on work start and persisted once',async t=>{
 const h=await setup(t);
 h.config.tasks[0].session=null;
 const saved=JSON.parse(await fs.readFile(h.configPath,'utf8'));saved.tasks[0].session=null;await fs.writeFile(h.configPath,JSON.stringify(saved));
 let calls=0;
 const oc={session:async id=>{if(id.startsWith('ses_')&&calls===0)throw Object.assign(Error('missing'),{status:404});return {id};},createSession:async(directory,title,model,options)=>{
  calls++;assert.equal(directory,h.project);assert.equal(title,'Nightshift: one');
  return {id:options.id};
 }};
 await dispatchSessions(h.config,h.configPath,oc);
 await dispatchSessions(h.config,h.configPath,oc);
 assert.equal(calls,1);
 assert.match(h.config.tasks[0].session,/^ses_/);
 assert.equal(JSON.parse(await fs.readFile(h.configPath,'utf8')).tasks[0].session,h.config.tasks[0].session);
});

test('live queue rejects dry-run and creates no sessions when no tasks are pending',async t=>{
 const h=await setup(t);
 const dryRun=await post(h.origin,'/api/run',{mode:'dry-run'});
 assert.equal(dryRun.status,400);
 h.config.tasks[0].session=null;
 await saveState(h.paths.state,{runId:'finished-run',startedAt:new Date().toISOString(),tasks:{one:{status:'accepted'}},events:[]});
 const finished=await post(h.origin,'/api/run',{mode:'live',confirm:true});
 assert.equal(finished.status,409);
 assert.equal(h.getCreatedSessions(),0);
});

test('resetting starts fresh state without archiving and resets configured tasks only',async t=>{
 const h=await setup(t);
 await fs.writeFile(h.paths.report,'outdated report');
 await saveState(h.paths.state,{
  runId:'previous-run',startedAt:'2026-01-01T00:00:00.000Z',
  tasks:{one:{status:'accepted',iterations:3,elapsedMs:9000,lastReason:'Done'},removed:{status:'blocked',iterations:1,elapsedMs:2}},
  events:[{at:'2026-01-01T01:00:00.000Z',type:'review',task:'one',message:'ACCEPT'}]
 });
 const response=await post(h.origin,'/api/new-run');
 assert.equal(response.status,201);
 const current=await loadState(h.paths.state);
 assert.notEqual(current.runId,'previous-run');
 assert.equal(current.tasks.one.status,'pending');
 assert.equal(current.tasks.one.iterations,0);
 assert.equal(current.tasks.one.elapsedMs,0);
 assert.equal(current.tasks.removed,undefined);
 assert.equal(current.events.at(-1).type,'run_started');
 await assert.rejects(fs.access(h.paths.report),error=>error.code==='ENOENT');
 const data=await (await fetch(h.origin+'/api/dashboard')).json();
 assert.equal(Object.hasOwn(data,'history'),false);
 await assert.rejects(fs.access(path.join(path.dirname(h.paths.state),'history')),error=>error.code==='ENOENT');
});

test('reset refuses to mutate state while another process owns the lock',async t=>{
 const h=await setup(t);
 await fs.writeFile(h.paths.state+'.lock','active');
 const response=await post(h.origin,'/api/new-run');
 assert.equal(response.status,500);
 assert.match((await response.json()).error,/Lock exists/);
 assert.equal((await loadState(h.paths.state)).runId,null);
});

test('dashboard requires same-origin POSTs and explicit live confirmation',async t=>{
 const h=await setup(t);
 const forbidden=await post(h.origin,'/api/new-run',{}, {origin:'http://evil.example'});
 assert.equal(forbidden.status,403);
 const unconfirmed=await post(h.origin,'/api/run',{mode:'live'});
 assert.equal(unconfirmed.status,400);
 assert.match((await unconfirmed.json()).error,/explicit confirmation/);
});

test('dashboard start requires live confirmation and never launches a dry-run',async t=>{
 const h=await setup(t);
 const response=await post(h.origin,'/api/run',{mode:'live'});
 assert.equal(response.status,400);
 const dryRun=await post(h.origin,'/api/run',{mode:'dry-run'});
 assert.equal(dryRun.status,400);
 const data=await (await fetch(h.origin+'/api/dashboard')).json();
 assert.equal(data.runtime.running,false);
});

test('dashboard stop sends a graceful stop signal to the active Nightshift process',async t=>{
 let signal;
 let child;
 const h=await setup(t,{spawnRun:()=>{
  child=new EventEmitter();
  child.stdout=new PassThrough();child.stderr=new PassThrough();
  child.kill=value=>{
   signal=value;
   setImmediate(()=>child.emit('close',0));
   return true;
  };
  return child;
 }});
 const started=await post(h.origin,'/api/run',{mode:'live',confirm:true});
 assert.equal(started.status,202);
 const stopped=await post(h.origin,'/api/stop');
 assert.equal(stopped.status,202);
 assert.equal(signal,'SIGTERM');
 const deadline=Date.now()+1000;
 let data;
 do{
  data=await (await fetch(h.origin+'/api/dashboard')).json();
  if(!data.runtime.running)break;
  await new Promise(resolve=>setTimeout(resolve,10));
 }while(Date.now()<deadline);
 assert.equal(data.runtime.running,false);
 assert.equal(data.runtime.stopping,false);
 assert.equal(data.runtime.exitCode,0);
});

test('UI rejects non-local Host headers',async t=>{
 const h=await setup(t);
 const port=Number(new URL(h.origin).port);
 const status=await new Promise((resolve,reject)=>{
  const request=http.request({hostname:'127.0.0.1',port,path:'/api/dashboard',headers:{host:'evil.example'}},response=>{
   response.resume();response.on('end',()=>resolve(response.statusCode));
  });
  request.on('error',reject);request.end();
 });
 assert.equal(status,403);
});

test('dashboard starts and stops a local OpenCode server when none is available',async t=>{
 const h=await setup(t);
 const portProbe=net.createServer();
 await new Promise(resolve=>portProbe.listen(0,'127.0.0.1',resolve));
 const port=portProbe.address().port;
 await new Promise(resolve=>portProbe.close(resolve));
 const command=path.join(h.root,'fake-opencode.mjs');
 await fs.writeFile(command,`#!/usr/bin/env node
import http from 'node:http';
const args=process.argv;
if(args[2]==='service'){process.exit(1);}
const port=Number(args[args.indexOf('--port')+1]);
const server=http.createServer((request,response)=>{
 if(request.url==='/api/info'){response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify({version:'test'}));return;}
 response.writeHead(404);response.end();
});
server.listen(port,'127.0.0.1');
`);
 await fs.chmod(command,0o700);
 const manager=await startOpenCodeServer({url:`http://127.0.0.1:${port}`},{command,startTimeoutMs:3000});
 t.after(()=>manager.stop());
 assert.equal(manager.managed,true);
 assert.equal((await manager.status()).connected,true);
 const config={...h.config,server:{url:manager.url,password:manager.password}};
 const dashboard=createDashboardServer({config,configPath:h.configPath,paths:h.paths,cliPath,openCodeServer:manager,port:0});
 const address=await dashboard.listen();
 t.after(()=>new Promise(resolve=>dashboard.server.close(resolve)));
 const data=await (await fetch(`http://127.0.0.1:${address.port}/api/dashboard`)).json();
 assert.equal(data.openCode.connected,true);
 assert.equal(JSON.stringify(data).includes(manager.password),false);
 await manager.stop();
 assert.equal((await manager.status()).connected,false);
});

test('dashboard reuses an authenticated local server without exposing its password',async t=>{
 const h=await setup(t);
 const password='local-test-password';
 const service=http.createServer((request,response)=>{
  if(request.headers.authorization!==`Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`){
   response.writeHead(401);response.end();return;
  }
  response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify({healthy:true}));
 });
 await new Promise(resolve=>service.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>service.close(resolve)));
 const url=`http://127.0.0.1:${service.address().port}`;
 const command=path.join(h.root,'fake-service-cli.mjs');
 await fs.writeFile(command,`#!/usr/bin/env node
if(process.argv[2]==='service'&&process.argv[3]==='status')console.log(process.env.NIGHTSHIFT_TEST_SERVICE_URL);
if(process.argv[2]==='service'&&process.argv[3]==='get')console.log(process.env.NIGHTSHIFT_TEST_SERVICE_PASSWORD);
`);
 await fs.chmod(command,0o700);
 const manager=await startOpenCodeServer({url:'http://127.0.0.1:4096'},{command,env:{...process.env,NIGHTSHIFT_TEST_SERVICE_URL:url,NIGHTSHIFT_TEST_SERVICE_PASSWORD:password}});
 assert.equal(manager.managed,false);
 assert.equal(manager.source,'OpenCode background service');
 const config={...h.config,server:{url,password}};
 const dashboard=createDashboardServer({config,configPath:h.configPath,paths:h.paths,cliPath,openCodeServer:manager,port:0});
 const address=await dashboard.listen();
 t.after(()=>new Promise(resolve=>dashboard.server.close(resolve)));
 const data=await (await fetch(`http://127.0.0.1:${address.port}/api/dashboard`)).json();
 assert.equal(data.openCode.connected,true);
 assert.equal(JSON.stringify(data).includes(password),false);
});


test('new-session model selection is validated, persisted and passed only on creation',async t=>{
 const h=await setup(t);
 const model={id:'chosen',providerID:'local'};
 const models=await (await fetch(`${h.origin}/api/models?directory=${encodeURIComponent(h.project)}`)).json();
 assert.deepEqual(models.models,[{...model,name:'Chosen model'}]);
 const values={id:'new-model',directory:h.project,goal:'Use selected model',model};
 const created=await post(h.origin,'/api/tasks',values);
 assert.equal(created.status,201,await created.clone().text());
 assert.equal(h.getCreatedSessions(),0);
 assert.deepEqual(JSON.parse(await fs.readFile(h.configPath,'utf8')).tasks.at(-1).model,model);
 const dashboard=await (await fetch(h.origin+'/api/dashboard')).json();
 assert.deepEqual(dashboard.config.tasks.at(-1).model,model);
 const {OpenCode}=await import('../src/core.js');
 await dispatchSessions(h.config,h.configPath,new OpenCode(h.config.server));
 assert.deepEqual(h.sessionStore.get(h.project).at(-1).model,model);
 await dispatchSessions(h.config,h.configPath,new OpenCode(h.config.server));
 assert.equal(h.getCreatedSessions(),1);
 const locked=await post(h.origin,'/api/tasks',{...values,id:'locked',session:'dev-2'});
 assert.equal(locked.status,400);
 const unavailable=await post(h.origin,'/api/tasks',{...values,id:'unavailable',model:{id:'missing',providerID:'local'}});
 assert.equal(unavailable.status,400);
 const sessions=await (await fetch(`${h.origin}/api/sessions?directory=${encodeURIComponent(h.project)}`)).json();
 assert.deepEqual(sessions.sessions.at(-1).model,model);
});

test('workspace default model is persisted, validated and used only for new sessions',async t=>{
 const h=await setup(t);
 const model={id:'chosen',providerID:'local'};
 const response=await post(h.origin,'/api/settings',{defaultModel:model});
 assert.equal(response.status,200,await response.clone().text());
 assert.deepEqual(JSON.parse(await fs.readFile(h.configPath,'utf8')).defaultModel,model);
 assert.deepEqual((await (await fetch(h.origin+'/api/dashboard')).json()).config.defaultModel,model);
 const catalog=await fetch(h.origin+'/api/models');
 assert.equal(catalog.status,200);
 const invalid=await post(h.origin,'/api/settings',{defaultModel:{id:'missing',providerID:'local'}});
 assert.equal(invalid.status,400);
 assert.deepEqual(h.config.defaultModel,model);
 const calls=[];
 const override={id:'override',providerID:'other'};
 h.config.tasks.push({id:'default',directory:h.project,goal:'Default model',session:null},{id:'override',directory:h.project,goal:'Explicit model',model:override,session:null});
 const saved=JSON.parse(await fs.readFile(h.configPath,'utf8'));saved.tasks=h.config.tasks;await fs.writeFile(h.configPath,JSON.stringify(saved));
 await dispatchSessions(h.config,h.configPath,{
  session:async id=>{if(id.startsWith('ses_'))throw Object.assign(Error('missing'),{status:404});return {id};},
  models:async()=>[model,override],
  createSession:async(directory,title,selected,options)=>{calls.push(selected);return {id:options.id};}
 });
 assert.deepEqual(calls,[model,override]);
 assert.equal(h.config.tasks[0].session,'dev');
 h.dashboard.runtime.running=true;
 assert.equal((await post(h.origin,'/api/settings',{defaultModel:null})).status,200);
 h.dashboard.runtime.running=false;
 assert.equal((await post(h.origin,'/api/settings',{defaultModel:null})).status,200);
 assert.equal(JSON.parse(await fs.readFile(h.configPath,'utf8')).defaultModel,null);
});

test('stopAt datetime persists, is exposed in the dashboard config, and coexists with the model',async t=>{
 const h=await setup(t);
 const when='2026-11-09T23:30';
 const setResponse=await post(h.origin,'/api/settings',{stopAt:when});
 assert.equal(setResponse.status,200,await setResponse.clone().text());
 assert.equal(JSON.parse(await fs.readFile(h.configPath,'utf8')).stopAt,when);
 assert.deepEqual(JSON.parse(await fs.readFile(h.configPath,'utf8')).defaultModel,null);
 const dashboard=await (await fetch(h.origin+'/api/dashboard')).json();
 assert.equal(dashboard.config.stopAt,when);
 assert.equal((await post(h.origin,'/api/settings',{stopAt:'not-a-date'})).status,400);
 assert.equal(JSON.parse(await fs.readFile(h.configPath,'utf8')).stopAt,when);
 const reset=await post(h.origin,'/api/settings',{stopAt:null});
 assert.equal(reset.status,200);
 assert.equal(JSON.parse(await fs.readFile(h.configPath,'utf8')).stopAt,null);
});
test('stopAt format is validated: valid datetimes accepted, malformed rejected',async t=>{
 const h=await setup(t);
 const accepted=['2026-11-10','2026-11-10T23:30','2026-11-10 23:30','2026-11-10T23:30:45.123Z'];
 for(const value of accepted){
  const response=await post(h.origin,'/api/settings',{stopAt:value});
  assert.equal(response.status,200,`expected to accept ${value}: ${await response.clone().text()}`);
  assert.equal(JSON.parse(await fs.readFile(h.configPath,'utf8')).stopAt,value);
 }
 const rejected=['0130','2026','01:30','11/10/2026','2026-13-45','hello'];
 const baseline=JSON.parse(await fs.readFile(h.configPath,'utf8')).stopAt;
 for(const value of rejected){
  const response=await post(h.origin,'/api/settings',{stopAt:value});
  assert.equal(response.status,400,`expected to reject ${value}`);
  assert.equal(JSON.parse(await fs.readFile(h.configPath,'utf8')).stopAt,baseline,'a rejected value must leave the saved limit untouched');
 }
 const reset=await post(h.origin,'/api/settings',{stopAt:null});
 assert.equal(reset.status,200);
});
test('a manually edited config limit is shown in the dashboard and survives unrelated saves',async t=>{
 const h=await setup(t);
 const when='2026-11-10T01:30';
 const cfg=JSON.parse(await fs.readFile(h.configPath,'utf8'));
 cfg.stopAt=when;
 await fs.writeFile(h.configPath,JSON.stringify(cfg,null,2));
 const dashboard=await (await fetch(h.origin+'/api/dashboard')).json();
 assert.equal(dashboard.config.stopAt,when,'dashboard must reflect manual config edits');
 const noOp=await post(h.origin,'/api/settings',{});
 assert.equal(noOp.status,200,await noOp.clone().text());
 assert.equal(JSON.parse(await fs.readFile(h.configPath,'utf8')).stopAt,when,'an unrelated save must not clobber a manual limit');
 const model=await post(h.origin,'/api/settings',{defaultModel:null});
 assert.equal(model.status,200,await model.clone().text());
 assert.equal(JSON.parse(await fs.readFile(h.configPath,'utf8')).stopAt,when,'a model save must not clobber a manual limit');
});


test('re-saving a task with an unchanged session does not re-validate against the project list',async t=>{
 const h=await setup(t);
 // Simulate the session disappearing from the project list (e.g. a transient API quirk)
 h.sessionStore.set(h.project,[{id:'dev-2',title:'Second developer session'}]); // dev removed
 const update=await fetch(h.origin+'/api/tasks/one',{
  method:'PUT',headers:{origin:h.origin,'content-type':'application/json'},
  body:JSON.stringify({id:'one',title:'Fix project',directory:h.project,goal:'Fix project',session:'dev',priority:100})
});
 assert.equal(update.status,200,await update.clone().text());
 assert.equal(h.config.tasks[0].session,'dev');
 // A changed session that is not in the project list is still rejected
 const changed=await fetch(h.origin+'/api/tasks/one',{
  method:'PUT',headers:{origin:h.origin,'content-type':'application/json'},
  body:JSON.stringify({id:'one',title:'Fix project',directory:h.project,goal:'Fix project',session:'missing-session',priority:100})
});
 assert.equal(changed.status,400);
 // New tasks with a session not in the project list are rejected
 const create=await post(h.origin,'/api/tasks',{id:'new-task',title:'New',directory:h.project,goal:'Goal',session:'missing-session'});
 assert.equal(create.status,400);
});

test('a live start recreates a missing supervisor session before launching the run',async t=>{
 let child;
 const h=await setup(t,{spawnRun:()=>{
  child=new EventEmitter();
  child.stdout=new PassThrough();child.stderr=new PassThrough();
  child.kill=()=>true;
  return child;
 }});
 const started=await post(h.origin,'/api/run',{mode:'live',confirm:true});
 assert.equal(started.status,202,await started.text());
 assert.match(h.config.supervisor.session,/^ses_/);
 assert.equal(JSON.parse(await fs.readFile(h.configPath,'utf8')).supervisor.session,h.config.supervisor.session);
 assert.equal(h.getCreatedSessions(),1);
 child.emit('close',0);
});

test('tasks can be added and reordered during a live run',async t=>{
 let child;
 const h=await setup(t,{spawnRun:()=>{
  child=new EventEmitter();
  child.stdout=new PassThrough();child.stderr=new PassThrough();
  child.kill=()=>true;
  return child;
 }});
 assert.equal((await post(h.origin,'/api/run',{mode:'live',confirm:true})).status,202);
 const added=await post(h.origin,'/api/tasks',{id:'added',title:'New work',directory:h.project,goal:'Work added during run',session:null});
 assert.equal(added.status,200,await added.clone().text());
 assert.equal(h.config.tasks.find(task=>task.id==='added').session,null);
 const reordered=await post(h.origin,'/api/tasks/reorder',{order:['added','one']});
 assert.equal(reordered.status,200,await reordered.clone().text());
 assert.equal(h.config.tasks[0].id,'added');
 child.emit('close',0);
});

test('new task folders are reserved safely and created only at live session assignment',async t=>{
 const h=await setup(t);
 const create=async(id,title)=>{
  const response=await post(h.origin,'/api/tasks',{id,title,goal:'Build it',createDirectory:true});
  assert.equal(response.status,201,await response.text());
  return JSON.parse(await fs.readFile(h.configPath,'utf8')).tasks.find(task=>task.id===id);
 };
 const first=await create('new-one','../ Café / Demo!');
 assert.equal(first.directory,'cafe-demo');
 await assert.rejects(fs.stat(path.join(h.root,first.directory)),{code:'ENOENT'});
 const second=await create('new-two','Café Demo');
 assert.equal(second.directory,'cafe-demo-2');
 await fs.mkdir(path.join(h.root,'task'));
 assert.equal((await create('new-three','???')).directory,'task-2');
 const config=JSON.parse(await fs.readFile(h.configPath,'utf8'));
 config.tasks=config.tasks.filter(task=>task.id==='new-one').map(task=>({...task,directory:path.join(h.root,task.directory)}));
 const calls=[];
 await dispatchSessions(config,h.configPath,{
  createSession:async(directory,title,model,options)=>{assert.equal((await fs.stat(directory)).isDirectory(),true);calls.push(directory);return {id:options.id};}
 });
 assert.deepEqual(calls,[path.join(h.root,'cafe-demo')]);
 assert.equal(config.tasks[0].createDirectory,undefined);
 assert.match(config.tasks[0].session,/^ses_/);
});

test('live folder creation refuses a collision or symlink without creating a session',async t=>{
 const h=await setup(t);
 const target=path.join(h.root,'reserved');
 await fs.symlink(h.project,target);
 const saved=JSON.parse(await fs.readFile(h.configPath,'utf8'));saved.tasks.push({id:'new',title:'Reserved',goal:'Work',directory:target,createDirectory:true});await fs.writeFile(h.configPath,JSON.stringify(saved));
 await assert.rejects(dispatchSessions({...h.config,tasks:[{id:'new',title:'Reserved',directory:target,createDirectory:true}]},h.configPath,{
  createSession:async()=>assert.fail('must not create a session')
 }),{code:'EEXIST'});
});

test('task review limits round-trip through save, dashboard, edit and blank clearing',async t=>{
 const h=await setup(t);
 const body={id:'review-limit',title:'Bound reviews',directory:h.project,goal:'Improve implementation',maxIterations:7};
 assert.equal((await post(h.origin,'/api/tasks',body)).status,201);
 let saved=JSON.parse(await fs.readFile(h.configPath,'utf8')).tasks.find(task=>task.id===body.id);
 assert.equal(saved.maxIterations,7);
 const dashboard=await (await fetch(h.origin+'/api/dashboard')).json();
 assert.equal(dashboard.config.tasks.find(task=>task.id===body.id).maxIterations,7);
 for(const value of [2,'',null]){
  const response=await fetch(h.origin+'/api/tasks/review-limit',{method:'PUT',headers:{origin:h.origin,'content-type':'application/json'},body:JSON.stringify({...body,maxIterations:value})});
  assert.equal(response.status,200,await response.text());
  saved=JSON.parse(await fs.readFile(h.configPath,'utf8')).tasks.find(task=>task.id===body.id);
  assert.equal(saved.maxIterations,value===2?2:null);
 }
 for(const value of [0,-1,1.5,true,{},'invalid']){
  const response=await post(h.origin,'/api/tasks',{...body,id:'invalid-limit',maxIterations:value});
  assert.equal(response.status,400,`invalid value: ${JSON.stringify(value)}`);
 }
 const app=await (await fetch(h.origin+'/app.js')).text();
 assert.match(app,/\['maxIterations','Max reviews'/);
 assert.match(app,/input.placeholder='Ingen grænse'/);
});

test('dashboard live start defers developer folders and sessions to engine dispatch',async t=>{
 let spawned=false;
 const h=await setup(t,{spawnRun:()=>{
  spawned=true;
  const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();
  child.kill=()=>true;return child;
 }});
 const response=await post(h.origin,'/api/tasks',{id:'deferred',title:'Deferred folder',goal:'Build the approved feature',createDirectory:true});
 assert.equal(response.status,201);
 const saved=JSON.parse(await fs.readFile(h.configPath,'utf8'));
 const task=saved.tasks.find(item=>item.id==='deferred');
 // A collision after save is a task preparation error for the engine, not a
 // reason for the dashboard to refuse to start the rest of the approved queue.
 const collision=path.join(h.root,task.directory);
 await fs.writeFile(collision,'User file');
 const started=await post(h.origin,'/api/run',{mode:'live',confirm:true});
 assert.equal(started.status,202,await started.text());
 assert.equal(spawned,true);
 // The preview may recreate its missing supervisor; no developer is allocated.
 assert.equal(h.getCreatedSessions(),1);
 assert.equal(h.sessionStore.get(h.project).length,2);
 const current=JSON.parse(await fs.readFile(h.configPath,'utf8')).tasks.find(item=>item.id==='deferred');
 assert.equal(current.session,null);
 assert.equal(current.createDirectory,true);
 assert.equal(await fs.readFile(collision,'utf8'),'User file');
});

test('tasks accept independent existing absolute project paths',async t=>{
 const h=await setup(t);
 const outside=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-project-'));
 t.after(()=>fs.rm(outside,{recursive:true,force:true}));
 const task={id:'external',title:'External',goal:'Work',directory:outside};
 for(const directory of ['relative',path.join(outside,'missing'),h.configPath]){
  assert.equal((await post(h.origin,'/api/tasks',{...task,directory})).status,400);
 }
 assert.equal((await post(h.origin,'/api/tasks',task)).status,201);
 const data=await (await fetch(h.origin+'/api/dashboard')).json();
 assert.equal(data.config.tasks.find(item=>item.id==='external').directory,outside);
 assert.equal(data.config.tasks.find(item=>item.id==='one').directory,h.project);
 assert.ok(data.projects.some(project=>project.directory===outside));
 assert.equal((await fetch(h.origin+'/api/sessions?directory='+encodeURIComponent(outside))).status,200);
 const persisted=JSON.parse(await fs.readFile(h.configPath,'utf8'));
 assert.equal(persisted.tasks.find(item=>item.id==='external').directory,outside);
});

test('each task root controls its project list and new folder location',async t=>{
 const h=await setup(t);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-root-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.mkdir(path.join(root,'repo'));
 let response=await fetch(h.origin+'/api/projects?root='+encodeURIComponent(root));
 let data=await response.json();
 assert.deepEqual(data.projects.map(item=>item.directory),[path.join(root,'repo')]);
 response=await post(h.origin,'/api/tasks',{id:'external-root',title:'New repo',goal:'Work',createDirectory:true,projectRoot:root});
 assert.equal(response.status,201);
 data=await (await fetch(h.origin+'/api/dashboard')).json();
 const task=data.config.tasks.find(item=>item.id==='external-root');
 assert.equal(task.projectRoot,root);
 assert.equal(task.directory,path.join(root,'new-repo'));
 assert.equal((await post(h.origin,'/api/tasks',{id:'invalid-root',goal:'Work',createDirectory:true,projectRoot:path.join(root,'missing')})).status,400);
});
