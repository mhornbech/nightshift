import fs from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export function validateConfig(c) {
  if (!c || !Array.isArray(c.tasks) || !c.tasks.length) throw Error('tasks must be a nonempty array');
  if (!c.supervisor?.session || !c.supervisor?.directory) throw Error('supervisor.session and supervisor.directory required');
  if (!c.server?.url || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(c.server.url)) throw Error('server.url must be localhost');
  const ids = new Set();
  for (const t of c.tasks) {
    if (!t.id || ids.has(t.id) || !t.session || !t.directory || !t.goal) throw Error('invalid/duplicate task: '+t.id);
    ids.add(t.id);
    if (t.session === c.supervisor.session) throw Error('supervisor and worker sessions must differ');
    if (!Number.isFinite(t.maxMinutes) || t.maxMinutes <= 0) throw Error('maxMinutes must be positive');
    if (t.minMinutes != null && (t.minMinutes < 0 || t.minMinutes > t.maxMinutes)) throw Error('invalid minMinutes');
  }
  if (new Set(c.tasks.map(t=>t.session)).size !== c.tasks.length) throw Error('developer sessions must be unique');
  if (c.tasks.some(t=>!path.isAbsolute(t.directory)) || !path.isAbsolute(c.supervisor.directory)) throw Error('directories must be absolute');
  return c;
}
export function parseDecision(s) {
  const candidate = s.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? s.slice(s.indexOf('{'),s.lastIndexOf('}')+1);
  const x = JSON.parse(candidate);
  if (!['ACCEPT','REVISE','BLOCKED'].includes(x.action) || typeof x.reason !== 'string' || !x.reason.trim()) throw Error('Invalid supervisor decision');
  if (x.action === 'REVISE' && (typeof x.instruction !== 'string' || !x.instruction.trim())) throw Error('REVISE requires instruction');
  return {action:x.action,reason:x.reason,instruction:x.instruction??''};
}
export class OpenCode {
  constructor(server) {this.url=server.url.replace(/\/$/,'');this.password=process.env.OPENCODE_SERVER_PASSWORD ?? '';}
  async req(method, endpoint, directory, body, timeout=30000) {
    const url=new URL(this.url+endpoint);url.searchParams.set('directory',directory);
    const headers={'accept':'application/json'};
    if(body!==undefined) headers['content-type']='application/json';
    if(this.password) headers.authorization='Basic '+Buffer.from('opencode:'+this.password).toString('base64');
    const r=await fetch(url,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(timeout)});
    if(!r.ok) throw Error(`${method} ${endpoint}: HTTP ${r.status} ${String(await r.text()).slice(0,400)}`);
    return r.status===204?null:r.json();
  }
  session(id,dir){return this.req('GET',`/session/${encodeURIComponent(id)}`,dir);}
  status(dir){return this.req('GET','/session/status',dir);}
  messages(id,dir){return this.req('GET',`/session/${encodeURIComponent(id)}/message?limit=20`,dir);}
  async prompt(id,dir,text,options={}){return this.req('POST',`/session/${encodeURIComponent(id)}/prompt_async`,dir,{parts:[{type:'text',text}],...options});}
  abort(id,dir){return this.req('POST',`/session/${encodeURIComponent(id)}/abort`,dir,{});}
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
export async function loadState(file){try{return JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return {tasks:{},events:[]};throw e;}}
export async function saveState(file,state){await fs.mkdir(path.dirname(file),{recursive:true});const temp=file+'.'+process.pid+'.tmp';await fs.writeFile(temp,JSON.stringify(state,null,2),{mode:0o600});await fs.rename(temp,file);}
export function event(state,type,data={}){state.events.push({at:new Date().toISOString(),type,...data});state.events=state.events.slice(-500);}
export function reviewPrompt(task,summary,evidence,iteration,elapsed){return `You are a skeptical engineering supervisor. Review ONLY the authorized task. You cannot create sessions or projects. Judge actual evidence, not agent confidence. If uncertain, request a concrete verification step. Do not recommend deployments or destructive commands.\nTASK: ${JSON.stringify({goal:task.goal,acceptance:task.acceptance??[],type:task.type??'implementation',minMinutes:task.minMinutes??0,maxMinutes:task.maxMinutes,elapsedMinutes:elapsed,iteration})}\nWORKER OUTPUT:\n${summary}\nGIT EVIDENCE:\n${JSON.stringify(evidence)}\nReturn ONLY JSON: {"action":"ACCEPT|REVISE|BLOCKED","reason":"...","instruction":"..."}. REVISE must contain a specific next instruction. BLOCKED if human judgment/permissions are needed. ACCEPT only with adequate evidence.`;}
export function report(config,state){const lines=['# Nightshift handover',`Generated: ${new Date().toISOString()}`,''];for(const t of config.tasks){const x=state.tasks[t.id]??{};lines.push(`## ${t.id}`,`- Project: \`${t.directory}\``,`- OpenCode session: \`${t.session}\``,`- Status: **${x.status??'pending'}**`,`- Iterations: ${x.iterations??0}`,`- Active elapsed: ${Math.round((x.elapsedMs??0)/60000)} min`,`- Goal: ${t.goal}`,`- Last review: ${x.lastReason??'—'}`,'');}lines.push('## Recent events',...state.events.slice(-15).map(x=>`- ${x.at} ${x.type} ${x.task??''} ${x.message??''}`));return lines.join('\n')+'\n';}
