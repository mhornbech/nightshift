import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawnSync} from 'node:child_process';
import {Nightshift} from '../src/engine.js';
import {safeRead} from '../src/safety.js';

const git=(cwd,...args)=>{const r=spawnSync('git',args,{cwd,encoding:'utf8'});if(r.status!==0)throw Error(r.stderr)};
async function setup(t,behavior){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-e2e-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const project=path.join(root,'project'),supervisor=path.join(root,'supervisor');
 await fs.mkdir(project);await fs.mkdir(supervisor);
 await fs.writeFile(path.join(project,'calculator.js'),'export function add(a,b) { return a-b; }\n');
 await fs.writeFile(path.join(project,'SECRET.env'),'private-token');
 git(project,'init','-q');git(project,'add','.');git(project,'-c','user.name=Test','-c','user.email=test@example.org','commit','-qm','initial');
 const calls=[],messages={dev:[],sup:[]};let seq=0,devTurns=0,supTurns=0;
 const server=http.createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  const url=new URL(req.url,'http://localhost');const parts=url.pathname.split('/').filter(Boolean);
  const send=(obj,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(obj))};
  const id=parts[1];
  if(parts[0]!=='session')return send({error:'missing'},404);
  if(parts[1]==='status')return send({});
  if(parts.length===2&&req.method==='GET')return send({id});
  if(parts[2]==='message'&&req.method==='GET')return send(messages[id]??[]);
  if(parts[2]==='prompt_async'&&req.method==='POST'){
   const data=JSON.parse(body);calls.push({id,text:data.parts?.[0]?.text,tools:data.tools});
   if(id==='dev'){
    devTurns++;
    const reply=await behavior.developer({turn:devTurns,project,text:data.parts[0].text});
    if(reply!==null)messages.dev.push({info:{id:'m'+(++seq),role:'assistant'},parts:[{type:'text',text:reply}]});
   }else if(id==='sup'){
    supTurns++;
    const reply=await behavior.supervisor({turn:supTurns,text:data.parts[0].text,project});
    messages.sup.push({info:{id:'m'+(++seq),role:'assistant'},parts:[{type:'text',text:reply}]});
   }else return send({error:'unknown'},404);
   return send(null,204);
  }
  send({error:'not found'},404);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const config={server:{url:`http://127.0.0.1:${server.address().port}`},supervisor:{session:'sup',directory:supervisor},pollMs:20,maxReadRounds:3,maxRunMinutes:1,watchdog:{idleGraceMs:1,emptyResponseGraceMs:40,maxRecoveries:1},tasks:[{id:'fix-calculator',session:'dev',directory:project,goal:'Fix addition',acceptance:['add(2,3) returns 5'],priority:1,maxMinutes:1,maxIterations:3}]};
 const paths={state:path.join(root,'state.json'),report:path.join(root,'report.md')};
 return {root,project,config,paths,calls,run:()=>new Nightshift(config,paths).run({once:true})};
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
 assert.ok(h.calls.filter(c=>c.id==='sup').every(c=>c.tools?.write===false));
 assert.match(await fs.readFile(h.paths.report,'utf8'),/accepted/);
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

test('read boundary rejects symlink escape',async t=>{
 const h=await setup(t,{developer:async()=>'',supervisor:async()=>''});
 await fs.symlink('/etc/passwd',path.join(h.project,'outside'));
 await assert.rejects(()=>safeRead(h.project,'outside'),/escapes authorized project/);
});

test('preflight refuses concurrent busy session',async t=>{
 const h=await setup(t,{developer:async()=>'',supervisor:async()=>''});
 const oc={session:async()=>({}),status:async()=>({dev:{type:'busy'}})};
 const ns=new Nightshift(h.config,h.paths,oc);
 await assert.rejects(()=>ns.preflight(),/Active OpenCode session/);
});
