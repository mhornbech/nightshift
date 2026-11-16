import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {acquireLock} from './safety.js';
import {writeJsonAtomic} from './storage.js';

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const STOP_AT_RE=/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?)?$/;
// A stop deadline is a date or a date+time (local, or with an explicit timezone). Blank/null
// means "no limit". Anything else is rejected, so a stray "0130" or year-only value can't
// silently become a nonsense timestamp the way Date.parse alone would allow.
export function parseStopAt(value){
 if(value==null)return null;
 const s=String(value).trim();
 if(s==='')return null;
 if(!STOP_AT_RE.test(s)||!Number.isFinite(Date.parse(s)))throw Error('Stop skal være en dato eller dato+tid, f.eks. 2026-11-10 eller 2026-11-10T01:30 (blank = ingen grænse)');
 return s;
}
export function workspaceRootForConfig(configPath){
  const directory=path.dirname(configPath);
  return path.basename(directory)==='.nightshift'?path.dirname(directory):directory;
}
export function resolveConfigPaths(config,workspaceRoot){
  const resolveDirectory=directory=>path.resolve(workspaceRoot,directory);
  const resolved={...config};
  delete resolved.projectsRoot;
  return {
    ...resolved,
    supervisor:{...resolved.supervisor,directory:resolveDirectory(resolved.supervisor.directory)},
    tasks:resolved.tasks.map(task=>({...task,directory:resolveDirectory(task.directory)}))
  };
}
export function validateConfig(c) {
  if (!c || !Array.isArray(c.tasks)) throw Error('tasks must be an array');
  if (!c.supervisor?.session || !c.supervisor?.directory) throw Error('supervisor.session and supervisor.directory required');
  if (!c.server?.url || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(c.server.url)) throw Error('server.url must be localhost');
  if(c.defaultModel!=null&&(!c.defaultModel.id||typeof c.defaultModel.id!=='string'||!c.defaultModel.providerID||typeof c.defaultModel.providerID!=='string'))throw Error('invalid default model');
  c.stopAt=parseStopAt(c.stopAt);
  for(const name of ['interruptGraceMs','sessionIdleMs']){
   if(c.watchdog?.[name]!=null&&(!Number.isFinite(c.watchdog[name])||c.watchdog[name]<0))throw Error(`watchdog.${name} must be zero or more`);
  }
  if(c.watchdog?.maxTaskResumes!=null&&(!Number.isSafeInteger(c.watchdog.maxTaskResumes)||c.watchdog.maxTaskResumes<0))throw Error('watchdog.maxTaskResumes must be a non-negative integer');
  const ids = new Set();
  for (const t of c.tasks) {
    if (!t.id || ids.has(t.id) || !t.directory || !t.goal || (t.session!=null&&typeof t.session!=='string')) throw Error('invalid/duplicate task: '+t.id);
    if (t.title != null && (typeof t.title !== 'string' || !t.title.trim() || t.title.length > 120)) throw Error('task title must be a non-empty string of at most 120 characters');
    if(t.model!=null&&(!t.model.id||typeof t.model.id!=='string'||!t.model.providerID||typeof t.model.providerID!=='string'))throw Error('invalid task model');
    ids.add(t.id);
    if (t.session && t.session === c.supervisor.session) throw Error('supervisor and worker sessions must differ');
    if (t.maxMinutes != null && (!Number.isFinite(t.maxMinutes) || t.maxMinutes <= 0)) throw Error('maxMinutes must be positive');
    if (t.minMinutes != null && (!Number.isFinite(t.minMinutes) || t.minMinutes < 0 || (t.maxMinutes != null && t.minMinutes > t.maxMinutes))) throw Error('invalid minMinutes');
    if(t.maxIterations!=null&&(!Number.isSafeInteger(t.maxIterations)||t.maxIterations<1))throw Error('maxIterations must be a positive integer');
    if (t.priority != null && !Number.isFinite(t.priority)) throw Error('priority must be a number');
  }
  const sessions=c.tasks.map(t=>t.session).filter(Boolean);
  if (new Set(sessions).size !== sessions.length) throw Error('developer sessions must be unique');
  if (c.tasks.some(t=>!path.isAbsolute(t.directory)) || !path.isAbsolute(c.supervisor.directory)) throw Error('directories must be absolute');
  return c;
}
// Extract the first balanced JSON object from supervisor output. Models routinely
// wrap a valid decision in a code fence and/or trail it with prose; requiring the
// whole capture to be valid JSON made such a turn throw and end the run. We prefer a
// fenced block when present, then scan from the first `{` to its matching `}` (honoring
// string literals and escapes) and ignore anything after it.
export function extractJsonObject(s) {
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1];
  const src = fenced ?? s;
  const start = src.indexOf('{');
  if (start < 0) throw Error('No JSON object found in supervisor output');
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw Error('Unterminated JSON object in supervisor output');
}
export function parseDecision(s) {
  const candidate = extractJsonObject(s);
  const x = JSON.parse(candidate);
  if (!['ACCEPT','REVISE','BLOCKED'].includes(x.action) || typeof x.reason !== 'string' || !x.reason.trim()) throw Error('Invalid supervisor decision');
  if (x.action === 'REVISE' && (typeof x.instruction !== 'string' || !x.instruction.trim())) throw Error('REVISE requires instruction');
  return {action:x.action,reason:x.reason,instruction:x.instruction??''};
}
export class OpenCode {
  requiresTurnOutcome=true;
  constructor(server) {this.url=server.url.replace(/\/$/,'');this.password=server.password??process.env.OPENCODE_PASSWORD??process.env.OPENCODE_SERVER_PASSWORD??'';}
  async req(method, endpoint, directory, body, timeout=30000) {
    if(!this.password)this.password=process.env.OPENCODE_PASSWORD??'';
    const url=new URL(this.url+endpoint);url.searchParams.set('directory',directory);
    const headers={'accept':'application/json'};
    if(body!==undefined) headers['content-type']='application/json';
    if(this.password) headers.authorization='Basic '+Buffer.from('opencode:'+this.password).toString('base64');
    const r=await fetch(url,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(timeout)});
    if(!r.ok) throw Object.assign(Error(`${method} ${endpoint}: HTTP ${r.status} ${String(await r.text()).slice(0,400)}`),{status:r.status});
    return r.status===204?null:r.json();
  }
  async session(id,dir){
    const response=await this.req('GET',`/api/session/${encodeURIComponent(id)}`,dir);
    if(!response?.data)throw Error('OpenCode returned an invalid session response');
    return response.data;
  }
  async sessions(dir){
    const response=await this.req('GET','/api/session?limit=100&order=desc',dir);
    if(!Array.isArray(response?.data))throw Error('OpenCode returned an invalid session-list response');
    return response.data;
  }
  async defaultModel(dir){
    const response=await this.req('GET','/api/model/default',dir);
    const model=response?.data;
    if(!model?.id||!model?.providerID)throw Error('OpenCode has no available default model');
    return {id:model.id,providerID:model.providerID};
  }
  setModel(id,dir,model){return this.req('POST',`/api/session/${encodeURIComponent(id)}/model`,dir,{model});}
  async models(dir){
    const response=await this.req('GET','/api/model',dir);
    if(!Array.isArray(response?.data))throw Error('OpenCode returned an invalid model-list response');
    return response.data.filter(model=>model.enabled!==false&&(!model.type||model.type==='chat'));
  }
  async createSession(dir,title,model,options={}){
    const response=await this.req('POST','/api/session',dir,{title,location:{directory:dir},...(model?{model}:{}),...(options.id?{id:options.id}:{})});
    if(!response?.data?.id||typeof response.data.id!=='string')throw Error('OpenCode returned an invalid created-session response');
    if(options.id&&response.data.id!==options.id)throw Error('OpenCode acknowledged a different session identity');
    if(response.data.location?.directory&&path.resolve(response.data.location.directory)!==path.resolve(dir))throw Error('OpenCode created the session in a different project directory');
    return response.data;
  }
  async status(dir){
    const response=await this.req('GET','/api/session/active',dir);
    if(!response?.data||typeof response.data!=='object'||Array.isArray(response.data))throw Error('OpenCode returned an invalid active-session response');
    if(Object.values(response.data).some(status=>status?.type!=='running'))throw Error('OpenCode returned an unknown active-session state');
    return Object.fromEntries(Object.keys(response.data).map(id=>[id,{type:'busy'}]));
  }
  async messages(id,dir){
    const response=await this.req('GET',`/api/session/${encodeURIComponent(id)}/message?limit=100&order=desc`,dir);
    if(!Array.isArray(response?.data))throw Error('OpenCode returned an invalid session-message response');
    return response.data.reverse();
  }
  prompt(id,dir,text,options={}){return this.req('POST',`/api/session/${encodeURIComponent(id)}/prompt`,dir,{text,...(options.id?{id:options.id,metadata:options.metadata}:{}),...(options.resume===false?{resume:false}:{})});}
  async message(id,dir,messageID){
    const response=await this.req('GET',`/api/session/${encodeURIComponent(id)}/message/${encodeURIComponent(messageID)}`,dir);
    if(!response?.data?.id)throw Error('OpenCode returned an invalid message response');
    return response.data;
  }
  async inbox(id,dir){
    const response=await this.req('GET',`/api/session/${encodeURIComponent(id)}/inbox`,dir);
    if(!Array.isArray(response?.data))throw Error('OpenCode returned an invalid inbox response');
    return response.data;
  }
  wakeInput(id,dir,messageID){return this.req('PATCH',`/api/session/${encodeURIComponent(id)}/inbox/${encodeURIComponent(messageID)}`,dir,{delivery:'steer'});}
  cancelInput(id,dir,messageID){return this.req('DELETE',`/api/session/${encodeURIComponent(id)}/inbox/${encodeURIComponent(messageID)}`,dir);}
  async messagesAfter(id,dir,messageID){
    let cursor=null;const collected=[],seen=new Set();
    while(true){
      const query=cursor?`cursor=${encodeURIComponent(cursor)}`:'order=desc';
      const response=await this.req('GET',`/api/session/${encodeURIComponent(id)}/message?limit=100&${query}`,dir);
      if(!Array.isArray(response?.data))throw Error('OpenCode returned an invalid message page');
      for(const message of response.data){
        if(message.id===messageID)return collected.reverse();
        collected.push(message);
      }
      cursor=response.cursor?.next;
      if(!cursor)throw Error('Journaled prompt is missing from native session history');
      if(seen.has(cursor))throw Error('OpenCode repeated a message cursor');
      seen.add(cursor);
    }
  }
  setPermissions(id,dir,permissions){return this.req('PATCH',`/api/session/${encodeURIComponent(id)}`,dir,{permissions});}
  async pendingInteractions(id,dir){
    const sessionPath=`/api/session/${encodeURIComponent(id)}`;
    const [permissions,forms]=await Promise.all([
      this.req('GET',`${sessionPath}/permission`,dir),
      this.req('GET',`${sessionPath}/form`,dir)
    ]);
    if(!Array.isArray(permissions?.data)||!Array.isArray(forms?.data))throw Error('OpenCode returned an invalid pending-interaction response');
    return {permissions:permissions.data.length,forms:forms.data.length,permissionRequests:permissions.data,formRequests:forms.data};
  }
  replyPermission(id,dir,requestId){return this.req('POST',`/api/session/${encodeURIComponent(id)}/permission/${encodeURIComponent(requestId)}/reply`,dir,{decision:'once'});}
  replyForm(id,dir,formId,answer){return this.req('POST',`/api/session/${encodeURIComponent(id)}/form/${encodeURIComponent(formId)}/reply`,dir,{answer});}
  async form(id,dir,formId){
    const response=await this.req('GET',`/api/session/${encodeURIComponent(id)}/form/${encodeURIComponent(formId)}`,dir);
    if(!response?.data?.id)throw Error('OpenCode returned an invalid form response');
    return response.data;
  }
  abort(id,dir){return this.req('POST',`/api/session/${encodeURIComponent(id)}/interrupt?resume=false`,dir);}
  async waitIdle(id,dir,deadline,poll=2500) {
    let observedBusy=false;
    while(Date.now()<deadline){
      const s=await this.status(dir);
      const state=s?.[id]?.type ?? s?.[id]?.status ?? 'idle';
      if(state==='busy' || state==='retry'){observedBusy=true;}
      else if(state==='idle' || !s?.[id]) {
        // Server can briefly report idle before async prompt starts; require settling time.
        if(observedBusy) return;
        await sleep(Math.min(poll,1000));
        const again=await this.status(dir);
        if(!again?.[id] || again[id]?.type==='idle') return;
      }
      await sleep(poll);
    }
    throw Error('Session exceeded deadline');
  }
}
export function gitEvidence(dir){
  const run=(args)=>{const r=spawnSync('git',['-C',dir,...args],{encoding:'utf8',timeout:10000,maxBuffer:512*1024});return r.status===0?r.stdout.slice(0,16000):`[git error] ${r.stderr.slice(0,500)}`};
  return {branch:run(['branch','--show-current']).trim(),status:run(['status','--short']),diffstat:run(['diff','--stat']),diff:run(['diff','--no-ext-diff','--','.' ]).slice(0,12000)};
}
export function extractText(messages){return (Array.isArray(messages)?messages:[]).filter(x=>x.info?.role==='assistant').slice(-3).flatMap(x=>(x.parts??[]).filter(p=>p.type==='text').map(p=>p.text)).join('\n').slice(-12000);}
export async function loadState(file){try{return JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return {runId:null,startedAt:null,tasks:{},events:[]};throw e;}}
export async function saveState(file,state){await writeJsonAtomic(file,state);}
export function event(state,type,data={}){state.events.push({at:new Date().toISOString(),type,...data});state.events=state.events.slice(-500);}
export function newRunState(){
  const state={runId:randomUUID(),startedAt:new Date().toISOString(),tasks:{},events:[]};
  event(state,'run_started',{runId:state.runId});
  return state;
}
export async function startNewRun(stateFile,config){
  const unlock=await acquireLock(stateFile+'.lock');
  try{
    const state=newRunState();
    for(const task of config.tasks)state.tasks[task.id]={status:'pending',iterations:0,elapsedMs:0,recoveries:0};
    await saveState(stateFile,state);
    return state;
  }finally{await unlock();}
}
export function reviewPrompt(task,summary,evidence,iteration,elapsed){return `You are a skeptical engineering supervisor. Review ONLY the authorized task. You cannot create sessions or projects. Judge actual evidence, not agent confidence. If uncertain, request a concrete verification step. Do not recommend deployments or destructive commands.\nTASK: ${JSON.stringify({title:task.title??task.id,description:task.goal,type:task.type??'implementation',minMinutes:task.minMinutes??0,maxMinutes:task.maxMinutes,elapsedMinutes:elapsed,iteration})}\nWORKER OUTPUT:\n${summary}\nGIT EVIDENCE:\n${JSON.stringify(evidence)}\nReturn ONLY JSON: {"action":"ACCEPT|REVISE|BLOCKED","reason":"...","instruction":"..."}. REVISE must contain a specific next instruction. BLOCKED if human judgment/permissions are needed. ACCEPT only with adequate evidence.`;}
export function report(config,state){
  const quote=value=>`'${String(value).replaceAll("'","'\\''")}'`;
  const command=`opencode --session ${quote(config.supervisor.session)} ${quote(config.supervisor.directory)}`;
  const taskTitles=new Map(config.tasks.map(task=>[task.id,task.title??task.id]));
  const lines=['# Nightshift handover',`Generated: ${new Date().toISOString()}`,'',`Supervisor session: \`${config.supervisor.session}\``,`Supervisor directory: \`${config.supervisor.directory}\``,`OpenCode terminal command: ${command}`,''];
  if(state.blocked)lines.push(`Run blocked: ${state.blocked.message}`,`Unresolved sessions: ${(state.blocked.sessions??[]).join(', ')}`,'');
  for(const t of config.tasks){
    const x=state.tasks[t.id]??{};
    lines.push(`## ${t.title??t.id}`,`- Project: \`${t.directory}\``,`- OpenCode session: \`${t.session??'created when run starts'}\``,`- Status: **${x.status??'pending'}**`,`- Priority: ${t.priority??100}`,`- Min time: ${t.minMinutes??'—'} min`,`- Max time: ${t.maxMinutes??'run limit'} min`,`- Max review iterations: ${t.maxIterations??'no limit'}`,`- Active elapsed: ${Math.round((x.elapsedMs??0)/60000)} min`,`- Queue wait: ${Math.round((x.queueWaitMs??0)/60000)} min`,`- Description: ${t.goal}`,`- Last review: ${x.lastReason??'—'}`,'');
  }
  lines.push('## Recent events',...state.events.slice(-15).map(x=>`- ${x.at} ${x.type} ${taskTitles.get(x.task)??''} ${x.message??''}`));
  return lines.join('\n')+'\n';
}
export async function writeReport(config,state,file){
  state.report={...(state.report??{}),generatedAt:new Date().toISOString()};
  await fs.mkdir(path.dirname(file),{recursive:true});
  const temporary=`${file}.${process.pid}.tmp`;
  await fs.writeFile(temporary,report(config,state),{mode:0o600});
  await fs.rename(temporary,file);
  return state.report.generatedAt;
}
