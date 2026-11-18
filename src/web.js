import fs from 'node:fs/promises';
import {resetTaskProgress} from './task-state.js';
import {updateConfig,mergeDashboardConfig} from './config-store.js';
import path from 'node:path';
import {execFile,spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {OpenCode,event,loadState,saveState,startNewRun,resolveConfigPaths,parseStopAt,validateConfig,workspaceRootForConfig} from './core.js';
import {ensureSupervisorSession} from './bootstrap.js';
import {acquireLock} from './safety.js';

const WEB_ROOT=path.join(path.dirname(fileURLToPath(import.meta.url)),'web');
const MAX_BODY=16384;
const execFileAsync=promisify(execFile);
const requestError=(status,message)=>Object.assign(new Error(message),{status});
const taskEditDirectory=paths=>paths.taskEdits??`${paths.state}.task-edits`;

async function queueTaskEdit(paths,taskId,action='edit'){
 const directory=taskEditDirectory(paths);
 await fs.mkdir(directory,{recursive:true,mode:0o700});
 const temporary=path.join(directory,`${randomBytes(12).toString('hex')}.tmp`);
 const command=path.join(directory,`${randomBytes(12).toString('hex')}.json`);
 await fs.writeFile(temporary,JSON.stringify({taskId,action}),{mode:0o600});
 await fs.rename(temporary,command);
 return command;
}

// The config file is user-editable outside the dashboard, so every request reads it fresh from
// disk instead of reusing a startup snapshot: manual edits (limits, tasks) appear immediately
// and are never silently clobbered by unrelated saves.
async function loadCurrentConfig(configPath){
 const data=JSON.parse(await fs.readFile(configPath,'utf8'));
 return validateConfig(resolveConfigPaths(data,workspaceRootForConfig(configPath)));
}

async function listProjects(root,config){
 let entries;
 try{entries=await fs.readdir(root,{withFileTypes:true});}
 catch(error){if(error.code==='ENOENT')return [];throw error;}
 const excluded=new Set([path.resolve(config.supervisor.directory)]);
 const projects=entries
  .filter(entry=>entry.isDirectory()&&!entry.isSymbolicLink()&&!entry.name.startsWith('.'))
  .map(entry=>({name:entry.name,directory:path.resolve(root,entry.name)}))
  .filter(project=>!excluded.has(project.directory))
  .sort((a,b)=>a.name.localeCompare(b.name));
 for(const task of config.tasks){
  if(!task.createDirectory&&!excluded.has(task.directory)&&!projects.some(project=>project.directory===task.directory))projects.push({name:task.directory,directory:task.directory});
 }
 return projects;
}

async function validateProjectRoot(root){
 if(typeof root!=='string'||!path.isAbsolute(root))throw requestError(400,'Projektroden skal være en absolut sti');
 let info;try{info=await fs.stat(root);}catch(error){if(['ENOENT','ENOTDIR'].includes(error.code))throw requestError(400,'Projektroden findes ikke');throw error;}
 if(!info.isDirectory())throw requestError(400,'Projektroden skal være en mappe');
 return path.resolve(root);
}

async function persistConfig(configPath,config,base){
 const root=workspaceRootForConfig(configPath);
 const saved=await updateConfig(configPath,current=>mergeDashboardConfig(current,base,config,root));
 return resolveConfigPaths(saved,root);
}

function folderName(title){
 return title.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,64).replace(/-+$/,'')||'task';
}

async function reserveTaskDirectory(title,root,tasks){
 const base=folderName(title);
 for(let suffix=1;;suffix++){
  const directory=path.join(root,base+(suffix===1?'':`-${suffix}`));
  if(tasks.some(task=>task.directory===directory))continue;
  try{await fs.lstat(directory);}catch(error){if(error.code==='ENOENT')return directory;throw error;}
 }
}


async function validateTaskInput(input,existing,projects){
 if(!input||typeof input!=='object')throw requestError(400,'Task body must be an object');
 const id=String(input.id??'').trim();
 if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id))throw requestError(400,'Task ID must be 1-64 letters, numbers, dots, underscores or hyphens');
 if(existing.some(task=>task.id===id&&task.id!==input.originalId))throw requestError(409,`Task "${id}" already exists`);
 const title=String(input.title??id).trim();
 if(!title||title.length>120)throw requestError(400,'Task title must be between 1 and 120 characters');
 const directory=String(input.directory??'');
 if(!input.createDirectory){
  if(!path.isAbsolute(directory))throw requestError(400,'Projektstien skal være absolut');
  let info;try{info=await fs.stat(directory);}catch(error){if(['ENOENT','ENOTDIR'].includes(error.code))throw requestError(400,'Projektmappen findes ikke');throw error;}
  if(!info.isDirectory())throw requestError(400,'Projektstien skal være en mappe');
  if(path.resolve(directory)===path.resolve(input.supervisorDirectory))throw requestError(400,'Supervisorens mappe kan ikke bruges som projekt');
 }
 const goal=String(input.goal??'').trim();
 if(!goal)throw requestError(400,'Task goal is required');
 const priority=Number(input.priority??100);
 const maxIterations=input.maxIterations==null||typeof input.maxIterations==='string'&&!input.maxIterations.trim()?null:Number(input.maxIterations);
 if(maxIterations!==null&&(!['number','string'].includes(typeof input.maxIterations)||!Number.isSafeInteger(maxIterations)||maxIterations<1))throw requestError(400,'Maximum review iterations must be a positive integer or blank');
 const minMinutes=input.minMinutes===''||input.minMinutes==null?null:Number(input.minMinutes);
 const maxMinutes=input.maxMinutes===''||input.maxMinutes==null?null:Number(input.maxMinutes);
 if(!Number.isFinite(priority))throw requestError(400,'Priority must be a number');
 if(minMinutes!==null&&(!Number.isFinite(minMinutes)||minMinutes<0))throw requestError(400,'Minimum minutes must be zero or more');
 if(maxMinutes!==null&&(!Number.isFinite(maxMinutes)||maxMinutes<=0))throw requestError(400,'Maximum minutes must be positive');
 if(minMinutes!==null&&maxMinutes!==null&&minMinutes>maxMinutes)throw requestError(400,'Maximum minutes must be at least the minimum');
 const session=input.session===''||input.session==null?null:String(input.session);
 if(session&&existing.some(task=>task.id!==input.originalId&&task.session===session))throw requestError(409,`OpenCode session "${session}" is already assigned to another task`);
 const model=input.model??null;
 if(model!==null&&(!model||typeof model!=='object'||typeof model.id!=='string'||!model.id||typeof model.providerID!=='string'||!model.providerID||Object.keys(model).some(key=>!['id','providerID'].includes(key))))throw requestError(400,'Invalid model selection');
 if(input.createDirectory&&session)throw requestError(400,'New folders cannot reuse a session');
 if(session&&model)throw requestError(400,'Model is locked to the existing session');
 return {id,title,directory,projectRoot:input.projectRoot,goal,priority,minMinutes,maxMinutes,maxIterations,session,...(input.createDirectory?{createDirectory:true}:{}),...(model?{model}:{})};
}

function authHeaders(password){
 return password?{authorization:'Basic '+Buffer.from(`opencode:${password}`).toString('base64')}:{};
}

async function probeOpenCode(url,password){
 let response;
 try{
  response=await fetch(new URL('/api/info',url),{headers:authHeaders(password),signal:AbortSignal.timeout(1500)});
 }catch(error){
  const code=error.cause?.code;
  if(['ECONNREFUSED','ECONNRESET','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT'].includes(code)||error.name==='TimeoutError')return false;
  throw error;
 }
 if(response.status===401||response.status===403){
  if(!password)return false;
  throw Error('OpenCode server authentication failed; check the configured server password');
 }
 if(!response.ok)throw Error(`OpenCode API info check returned HTTP ${response.status}`);
 const info=await response.json();
 if(!info||typeof info!=='object'||Array.isArray(info))throw Error('OpenCode info endpoint returned an unexpected response');
 return true;
}

async function backgroundServiceUrl(command,env){
 try{
  const {stdout}=await execFileAsync(command,['service','status'],{env,encoding:'utf8',timeout:5000,maxBuffer:4096});
  return stdout.match(/https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/)?.[0]??null;
 }catch(error){
  if(error.code==='ENOENT'||typeof error.code==='number')return null;
  throw error;
 }
}

async function backgroundServicePassword(command,env){
 try{
  const {stdout}=await execFileAsync(command,['service','get','password'],{env,encoding:'utf8',timeout:5000,maxBuffer:4096});
  const value=stdout.trim();
  if(!value)return null;
  try{
   const parsed=JSON.parse(value);
   if(typeof parsed==='string')return parsed;
   if(typeof parsed?.password==='string')return parsed.password;
  }catch{}
  return value;
 }catch(error){
  if(error.code==='ENOENT'||typeof error.code==='number')return null;
  throw error;
 }
}

export async function startOpenCodeServer(serverConfig,{command=process.env.OPENCODE_BIN??'opencode',env=process.env,startTimeoutMs=15000}={}){
 let password=serverConfig.password??env.OPENCODE_PASSWORD??env.OPENCODE_SERVER_PASSWORD;
 if(await probeOpenCode(serverConfig.url,password)){
  return {url:serverConfig.url,managed:false,source:'configured',password,child:null,stop:async()=>{},status:async()=>({connected:await probeOpenCode(serverConfig.url,password),managed:false,source:'configured'})};
 }

 const serviceUrl=await backgroundServiceUrl(command,env);
 if(!password&&serviceUrl)password=await backgroundServicePassword(command,env);
 if(password&&await probeOpenCode(serverConfig.url,password)){
  return {url:serverConfig.url,managed:false,source:'configured',password,child:null,stop:async()=>{},status:async()=>({connected:await probeOpenCode(serverConfig.url,password),managed:false,source:'configured'})};
 }
 if(serviceUrl&&serviceUrl!==serverConfig.url&&await probeOpenCode(serviceUrl,password)){
  return {url:serviceUrl,managed:false,source:'OpenCode background service',password,child:null,stop:async()=>{},status:async()=>({connected:await probeOpenCode(serviceUrl,password),managed:false,source:'OpenCode background service'})};
 }

 const target=new URL(serverConfig.url);
 if(target.protocol!=='http:')throw Error('Nightshift can only start a local OpenCode server over HTTP');
 const port=Number(target.port||4096);
 const host=target.hostname==='localhost'?'127.0.0.1':target.hostname;
 const serverPassword=password??randomBytes(32).toString('base64url');
 const child=spawn(command,['serve','--hostname',host,'--port',String(port)],{
  env:{...env,OPENCODE_PASSWORD:serverPassword,OPENCODE_SERVER_PASSWORD:serverPassword},
  stdio:['ignore','pipe','pipe']
 });
 let output='';
 const append=chunk=>{output=safeOutput(output+chunk.toString(),serverPassword).slice(-2000);};
 child.stdout.on('data',append);child.stderr.on('data',append);
 const exited=new Promise(resolve=>{
  child.once('error',error=>resolve({error}));
  child.once('exit',(code,signal)=>resolve({code,signal}));
 });
 const managedUrl=`${target.protocol}//${host}:${port}`;
 const stopChild=async()=>{
  if(child.exitCode!==null||child.signalCode!==null)return;
  const closed=new Promise(resolve=>child.once('exit',resolve));
  child.kill('SIGTERM');
  let timeout;
  await Promise.race([closed,new Promise(resolve=>{timeout=setTimeout(resolve,3000);})]);
  clearTimeout(timeout);
  if(child.exitCode===null&&child.signalCode===null){
   child.kill('SIGKILL');
   await closed;
  }
 };
 const deadline=Date.now()+startTimeoutMs;
 while(Date.now()<deadline){
  const exit=await Promise.race([exited,new Promise(resolve=>setTimeout(()=>resolve(null),200))]);
  if(exit){
   if(exit.error)throw Error(`Could not start OpenCode server using "${command}": ${exit.error.message}`);
   throw Error(`OpenCode server exited before becoming ready (${exit.code??exit.signal})${output?`: ${output}`:''}`);
  }
  if(await probeOpenCode(managedUrl,serverPassword)){
   let stopped=false;
   const stop=async()=>{
    if(stopped)return;
    stopped=true;
    await stopChild();
   };
   return {
    url:managedUrl,managed:true,source:'Nightshift',password:serverPassword,child,stop,
    status:async()=>({connected:child.exitCode===null&&child.signalCode===null&&await probeOpenCode(managedUrl,serverPassword),managed:true,source:'Nightshift'})
   };
  }
 }
 await stopChild();
 throw Error(`OpenCode server did not become ready at ${managedUrl}${output?`: ${output}`:''}`);
}

function safeOutput(value,password){
 let text=value;
 if(password)text=text.replaceAll(password,'[redacted]');
 return text.replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g,'[redacted]').slice(-4000);
}

export function createDashboardServer({config,configPath,paths,cliPath,openCodeServer,port=4173,spawnRun=spawn}){
 const runtime={running:false,starting:false,stopping:false,mode:null,startedAt:null,finishedAt:null,exitCode:null,output:''};
 const oc=new OpenCode(config.server);
 oc.password=openCodeServer?.password??config.server.password??oc.password;
 let runChild=null;
 const server=createServer(async(req,res)=>{
  const headers={
   'cache-control':'no-store',
   'content-security-policy':"default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
   'x-content-type-options':'nosniff',
   'referrer-policy':'no-referrer'
  };
  const respond=(status,value)=>{res.writeHead(status,{...headers,'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
  try{
   const host=req.headers.host;
   if(!host||!['localhost','127.0.0.1'].includes(new URL(`http://${host}`).hostname)){
    respond(403,{error:'Nightshift UI is available only through localhost'});return;
   }
   const url=new URL(req.url,`http://${host}`);
   if(url.pathname.startsWith('/api/')){
    const saved=JSON.parse(await fs.readFile(configPath,'utf8'));
    config.supervisor.session=saved.supervisor.session;
     config.stopAt=saved.stopAt??null;
     config.defaultModel=saved.defaultModel??null;
    for(const task of config.tasks){
     const persisted=saved.tasks.find(item=>item.id===task.id);
     if(persisted)task.session=persisted.session;
    }
   }
   if(req.method==='GET'&&url.pathname==='/'){
    const body=await fs.readFile(path.join(WEB_ROOT,'index.html'));
    res.writeHead(200,{...headers,'content-type':'text/html; charset=utf-8'});res.end(body);return;
   }
   if(req.method==='GET'&&['/app.js','/styles.css'].includes(url.pathname)){
    const body=await fs.readFile(path.join(WEB_ROOT,url.pathname.slice(1)));
    res.writeHead(200,{...headers,'content-type':url.pathname.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8'});res.end(body);return;
   }
   if(req.method==='GET'&&url.pathname==='/api/dashboard'){
    const workspaceRoot=workspaceRootForConfig(configPath);
     const fresh=await loadCurrentConfig(configPath);
    const [state,openCode,projects]=await Promise.all([
     loadState(paths.state),
     openCodeServer?openCodeServer.status():{connected:false,managed:false,source:'not started'},
     listProjects(workspaceRoot,fresh)
    ]);
    respond(200,{
     workspaceRoot,
     config:{
     stopAt:fresh.stopAt??null,
      defaultModel:fresh.defaultModel??null,
      tasks:fresh.tasks.map(({id,title,goal,directory,projectRoot,session,model,priority,minMinutes,maxMinutes,maxIterations,createDirectory})=>({projectRoot:projectRoot??path.dirname(directory),id,title:title??id,goal,directory,createDirectory:createDirectory===true,projectPath:path.relative(workspaceRoot,directory)||'.',session,model:model??null,priority:priority??100,minMinutes:minMinutes??null,maxMinutes:maxMinutes??null,maxIterations:maxIterations??null})),
      supervisor:{session:fresh.supervisor.session,directory:fresh.supervisor.directory}
     },
     projects:projects.map(project=>({...project,relativePath:path.relative(workspaceRoot,project.directory)||'.'})),
     state,
     openCode,
     runtime:{...runtime}
    });return;
   }
   if(req.method==='GET'&&url.pathname==='/api/projects'){
    const root=await validateProjectRoot(url.searchParams.get('root'));
    const fresh=await loadCurrentConfig(configPath);
    const projects=await listProjects(root,{...fresh,tasks:[]});
    respond(200,{projects:projects.map(project=>({...project,relativePath:path.relative(root,project.directory)}))});return;
   }
   if(req.method==='GET'&&['/api/sessions','/api/models'].includes(url.pathname)){
    const directory=url.searchParams.get('directory')??(url.pathname==='/api/models'?workspaceRootForConfig(configPath):null);
    const workspaceRoot=workspaceRootForConfig(configPath);
       const fresh=await loadCurrentConfig(configPath);
       const queryRoot=url.searchParams.get('root');
       const projects=await listProjects(queryRoot?await validateProjectRoot(queryRoot):workspaceRoot,fresh);
    if(!(url.pathname==='/api/models'&&directory===workspaceRoot)&&!projects.some(project=>project.directory===directory))throw requestError(400,'Choose an approved project directory');
    if(!openCodeServer||!(await openCodeServer.status()).connected)throw requestError(503,'OpenCode server is not available');
    if(url.pathname==='/api/models'){
     const models=await oc.models(directory);
     respond(200,{models:models.map(model=>({id:model.id,providerID:model.providerID,name:model.name}))});return;
    }
    const sessions=await oc.sessions(directory);
    respond(200,{sessions:sessions.map(session=>({id:session.id,title:session.title??'Untitled session',updatedAt:session.time?.updated??null,model:session.model??null}))});return;
   }
   if(['POST','PUT','DELETE'].includes(req.method)&&url.pathname.startsWith('/api/')){
    if(req.headers.origin!==`http://${host}`){respond(403,{error:'Same-origin request required'});return;}
    if(!req.headers['content-type']?.startsWith('application/json')){respond(415,{error:'Content-Type must be application/json'});return;}
    let raw='';
    for await(const chunk of req){
     raw+=chunk;
     if(raw.length>MAX_BODY){respond(413,{error:'Request body too large'});return;}
    }
    const body=raw?JSON.parse(raw):{};
    if(url.pathname==='/api/settings'&&req.method==='POST'){
     if(runtime.starting||runtime.stopping)throw requestError(409,'Nightshift is starting or stopping');
     const unlock=runtime.running?async()=>{}:await acquireLock(paths.state+'.lock');
     try{
       // Each control (model, stop-at) only sends its own field; a missing field keeps its current value.
       if(runtime.starting||runtime.stopping)throw requestError(409,'Nightshift is starting or stopping');
       const fresh=await loadCurrentConfig(configPath);
       const next={...fresh};
       if('defaultModel' in body){
        const model=body.defaultModel??null;
        if(model!==null){
         if(typeof model!=='object'||typeof model.id!=='string'||typeof model.providerID!=='string'||Object.keys(model).some(key=>!['id','providerID'].includes(key)))throw requestError(400,'Invalid default model');
         const models=await oc.models(workspaceRootForConfig(configPath));
         if(!models.some(item=>item.id===model.id&&item.providerID===model.providerID))throw requestError(400,'Selected model is not available');
        }
        next.defaultModel=model;
       }
       if('stopAt' in body){
        let stopAt;
        try{stopAt=parseStopAt(body.stopAt);}catch(error){throw requestError(400,error.message);}
        next.stopAt=stopAt;
       }
       const committed=await persistConfig(configPath,next,fresh);
       config.defaultModel=committed.defaultModel;config.stopAt=committed.stopAt;
       if(runtime.running){await queueTaskEdit(paths,null,'sync');runChild?.kill('SIGUSR1');}
       respond(200,{defaultModel:config.defaultModel,stopAt:config.stopAt});return;
     }finally{await unlock();}
    }
    const taskCollection=url.pathname==='/api/tasks';
    const restartMatch=url.pathname.match(/^\/api\/tasks\/([^/]+)\/restart$/);
    const taskItem=url.pathname.startsWith('/api/tasks/')&&!restartMatch;
    if(restartMatch&&req.method==='POST'){
     const id=decodeURIComponent(restartMatch[1]);
      const task=(await loadCurrentConfig(configPath)).tasks.find(item=>item.id===id);
     if(!task)throw requestError(404,'Task not found');
     const liveRestart=runtime.running&&!runtime.starting&&!runtime.stopping;
     if(runtime.starting||runtime.stopping)throw requestError(409,'Nightshift is starting or stopping');
     const unlock=liveRestart?null:await acquireLock(paths.state+'.lock');
     try{
      if(runtime.starting||runtime.stopping||(runtime.running&&!liveRestart)||(!runtime.running&&liveRestart))throw requestError(409,'Nightshift state changed while requesting restart');
      const state=liveRestart?null:await loadState(paths.state);
      if(state&&(!state.tasks[id]||state.tasks[id].status==='pending'))throw requestError(409,'Only non-pending tasks can be restarted');
      if(liveRestart&&(!runChild||!runtime.running))throw requestError(409,'Nightshift stopped before the restart could be requested');
      if(liveRestart){
       await queueTaskEdit(paths,id,'restart');
       if(!runChild.kill('SIGUSR1'))throw requestError(500,'Restart requested but Nightshift could not be notified');
       respond(202,{restarting:true});return;
      }
      const current=state.tasks[id];
      state.tasks[id]=resetTaskProgress({...current});
      event(state,'task_restarted',{task:id});
      await saveState(paths.state,state);
      respond(200,{restarting:false,state});return;
     }finally{if(unlock)await unlock();}
    }
    if(taskCollection&&req.method==='POST'||taskItem&&['PUT','DELETE'].includes(req.method)){
     const liveEdit=runtime.running&&!runtime.starting&&!runtime.stopping;
     if(runtime.starting||runtime.stopping||(runtime.running&&!liveEdit))throw requestError(409,'Nightshift is starting or stopping');
     const unlock=liveEdit?null:await acquireLock(paths.state+'.lock');
     try{
      if(runtime.starting||runtime.stopping||(runtime.running&&!liveEdit)||(!runtime.running&&liveEdit))throw requestError(409,'Nightshift state changed while saving the task');
      const workspaceRoot=workspaceRootForConfig(configPath);
      const fresh=await loadCurrentConfig(configPath);
      const projects=await listProjects(workspaceRoot,fresh);
      const projectRoot=req.method==='DELETE'?null:await validateProjectRoot(body.projectRoot??workspaceRoot);
      let nextTasks;
      let affectedId;
      if(taskCollection){
       const nextPriority=Math.max(0,...fresh.tasks.map(task=>task.priority??100))+1;
       if(body.createDirectory!==undefined&&typeof body.createDirectory!=='boolean')throw requestError(400,'Invalid folder selection');
       const directory=body.createDirectory?await reserveTaskDirectory(String(body.title??body.id??''),projectRoot,fresh.tasks):body.directory;
       const task=await validateTaskInput({...body,directory,projectRoot,supervisorDirectory:fresh.supervisor.directory,priority:body.priority??nextPriority},fresh.tasks,projects);
       if(task.model){
        const models=await oc.models(task.createDirectory?workspaceRootForConfig(configPath):task.directory);
        if(!models.some(model=>model.id===task.model.id&&model.providerID===task.model.providerID))throw requestError(400,'Selected model is not available');
       }
       if(task.session){
        const sessions=await oc.sessions(task.directory);
        if(!sessions.some(session=>session.id===task.session))throw requestError(400,'Selected OpenCode session does not belong to this project');
       }
       nextTasks=[...fresh.tasks,task];affectedId=task.id;
      }else{
       const id=decodeURIComponent(url.pathname.slice('/api/tasks/'.length));
       const current=fresh.tasks.find(task=>task.id===id);
       if(!current)throw requestError(404,'Task not found');
       affectedId=id;
       if(req.method==='DELETE'){
        const state=await loadState(paths.state);
        if(liveEdit&&['running','waiting_for_session'].includes(state.tasks?.[id]?.status))throw requestError(409,'Stop Nightshift before deleting the active task');
        nextTasks=fresh.tasks.filter(task=>task.id!==id);
       }
       else{
        if(body.createDirectory&&current.createDirectory&&projectRoot!==path.dirname(current.directory))throw requestError(400,'Vælg samme rod for en reserveret mappe');
        if(body.createDirectory&&!current.createDirectory)throw requestError(400,'New folders can only be selected when creating a task');
        const task=await validateTaskInput({...body,projectRoot,supervisorDirectory:fresh.supervisor.directory,...(current.createDirectory&&body.createDirectory?{directory:current.directory,createDirectory:true}:{createDirectory:false}),priority:body.priority??current.priority,originalId:id},fresh.tasks,projects);
        if(task.id!==id)throw requestError(400,'Task ID cannot be changed');
        if(task.model){
         const models=await oc.models(task.createDirectory?workspaceRootForConfig(configPath):task.directory);
         if(!models.some(model=>model.id===task.model.id&&model.providerID===task.model.providerID))throw requestError(400,'Selected model is not available');
        }
        if(task.session){
         if(task.session!==current.session||task.directory!==current.directory){
          const sessions=await oc.sessions(task.directory);
          if(!sessions.some(session=>session.id===task.session))throw requestError(400,'Selected OpenCode session does not belong to this project');
         }
        }
        nextTasks=fresh.tasks.map(item=>item.id===id?task:item);
       }
      }
      const nextConfig=validateConfig({...fresh,tasks:nextTasks});
      if(liveEdit&&(!runChild||!runtime.running||runtime.stopping))throw requestError(409,'Nightshift stopped before the task edit could be applied');
      const committed=await persistConfig(configPath,nextConfig,fresh);
      config.tasks=committed.tasks;
      if(liveEdit){
       await queueTaskEdit(paths,affectedId,req.method==='PUT'?'edit':'sync');
       if(!runChild.kill('SIGUSR1'))throw requestError(500,'Task was saved but Nightshift could not be notified to apply it');
       respond(200,{tasks:config.tasks,restarting:false});return;
      }
      const state=await loadState(paths.state);
      if(req.method==='DELETE')delete state.tasks[affectedId];
      else if(req.method==='POST'&&state.runId)state.tasks[affectedId]={status:'pending',iterations:0,elapsedMs:0,recoveries:0};
      if(state.runId){event(state,req.method==='DELETE'?'task_deleted':'task_saved',{task:affectedId});await saveState(paths.state,state);}
      respond(req.method==='POST'?201:200,{tasks:config.tasks,state});return;
     }finally{if(unlock)await unlock();}
    }
    if(url.pathname==='/api/tasks/reorder'&&req.method==='POST'){
     if(runtime.starting||runtime.stopping)throw requestError(409,'Nightshift is starting or stopping');
     const unlock=runtime.running?async()=>{}:await acquireLock(paths.state+'.lock');
     try{
      if(runtime.starting||runtime.stopping)throw requestError(409,'Nightshift is starting or stopping');
       const fresh=await loadCurrentConfig(configPath);
      if(!Array.isArray(body.order)||body.order.length!==fresh.tasks.length||new Set(body.order).size!==fresh.tasks.length||body.order.some(id=>typeof id!=='string'))throw requestError(400,'Order must contain each task ID exactly once');
      const byId=new Map(fresh.tasks.map(task=>[task.id,task]));
      if(body.order.some(id=>!byId.has(id)))throw requestError(400,'Order must contain each task ID exactly once');
      const tasks=body.order.map((id,index)=>({...byId.get(id),priority:index+1}));
      const nextConfig=validateConfig({...fresh,tasks});
      const committed=await persistConfig(configPath,nextConfig,fresh);
      config.tasks=committed.tasks;
      if(runtime.running){await queueTaskEdit(paths,null,'sync');runChild?.kill('SIGUSR1');}
      respond(200,{tasks:config.tasks});return;
     }finally{await unlock();}
    }
    if(url.pathname==='/api/stop'){
     if(runtime.starting)throw requestError(409,'Nightshift is still starting');
     if(runtime.stopping)throw requestError(409,'Nightshift is already stopping');
     if(!runtime.running||!runChild)throw requestError(409,'Nightshift is not running');
     if(!runChild.kill('SIGTERM'))throw requestError(500,'Could not request a safe Nightshift stop');
     runtime.stopping=true;
     respond(202,{stopping:true});return;
    }
    if(url.pathname==='/api/new-run'){
     if(runtime.running||runtime.starting)throw requestError(409,'Stop the active run before starting a new one');
      const state=await startNewRun(paths.state,await loadCurrentConfig(configPath));
     const unlock=await acquireLock(paths.report+'.lock');
     try{await fs.rm(paths.report,{force:true});}
     finally{await unlock();}
     respond(201,{state});return;
    }
    if(url.pathname==='/api/run'){
     if(runtime.running||runtime.starting)throw requestError(409,'Nightshift is already starting or running');
     if(body.mode!=='live'){respond(400,{error:'mode must be live'});return;}
     if(body.mode==='live'&&body.confirm!==true){respond(400,{error:'Live prompts require explicit confirmation'});return;}
     runtime.starting=true;
     try{
      if(openCodeServer&&!(await openCodeServer.status()).connected)throw requestError(503,'OpenCode server is not available');
      if(body.mode==='live'){
       const unlock=await acquireLock(paths.state+'.lock');
       try{
        const state=await loadState(paths.state);
        const fresh=await loadCurrentConfig(configPath);
        const pending=fresh.tasks.filter(task=>!['accepted','blocked','budget_exhausted','needs_human_review'].includes(state.tasks?.[task.id]?.status));
        if(!pending.length)throw requestError(409,'There are no pending tasks to run');
        await ensureSupervisorSession({config:fresh,configPath,workspaceRoot:workspaceRootForConfig(configPath),oc});
        config.supervisor={...config.supervisor,session:fresh.supervisor.session};
        config.tasks=fresh.tasks;
       }finally{await unlock();}
      }
      runtime.running=true;runtime.stopping=false;runtime.mode=body.mode;runtime.startedAt=new Date().toISOString();runtime.finishedAt=null;runtime.exitCode=null;runtime.output='';
      const child=spawnRun(process.execPath,[cliPath,'run'],{
       cwd:path.dirname(configPath),
       env:{
        ...process.env,
        NIGHTSHIFT_CONFIG:configPath,
        NIGHTSHIFT_SERVER_URL:config.server.url,
        NIGHTSHIFT_STATE:paths.state,
        NIGHTSHIFT_REPORT:paths.report,
        ...(openCodeServer?.password?{OPENCODE_PASSWORD:openCodeServer.password,OPENCODE_SERVER_PASSWORD:openCodeServer.password}:{}),
        NIGHTSHIFT_LIVE:'1'
       },
       stdio:['ignore','pipe','pipe']
      });
      runChild=child;
      const append=chunk=>{runtime.output=safeOutput(runtime.output+chunk.toString(),openCodeServer?.password??config.server.password??process.env.OPENCODE_PASSWORD??process.env.OPENCODE_SERVER_PASSWORD);};
      child.stdout.on('data',append);child.stderr.on('data',append);
      child.on('error',error=>{
       runtime.running=false;runtime.stopping=false;runtime.exitCode=1;runtime.finishedAt=new Date().toISOString();
       runtime.output=safeOutput(`${runtime.output}\n${error.message}`,openCodeServer?.password??config.server.password??process.env.OPENCODE_PASSWORD??process.env.OPENCODE_SERVER_PASSWORD);
      });
      child.on('close',code=>{
       runChild=null;runtime.running=false;runtime.starting=false;runtime.stopping=false;runtime.exitCode=code;runtime.finishedAt=new Date().toISOString();
      });
      respond(202,{runtime});return;
     }catch(error){
      runtime.running=false;
      throw error;
     }finally{runtime.starting=false;}
    }
   }
   respond(404,{error:'Not found'});
  }catch(error){
   if(!res.headersSent)respond(error.status??500,{error:error instanceof Error?error.message:'Unexpected dashboard error'});
   else res.destroy(error);
  }
 });
 return {server,runtime,listen:()=>new Promise((resolve,reject)=>{
  server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.removeListener('error',reject);resolve(server.address());});
 })};
}
