import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {Nightshift} from '../src/engine.js';

// Script the OpenCode boundary, while running the real queue, watchdog and review
// code. Advance virtual time on observations so long grace windows stay fast.
export async function runtimeFixture(t,{tasks=['a','b','c'],watchdog={},tickMs=500,onPrompt,onAbort}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-queue-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const config={server:{url:'http://localhost:4096'},supervisor:{session:'sup',directory:path.join(root,'supervisor')},pollMs:1,watchdog:{idleGraceMs:1,...watchdog},tasks:tasks.map((id,index)=>({id,title:id,directory:path.join(root,id),session:id,goal:`Complete ${id}`,priority:index+1}))};
 await Promise.all([config.supervisor,...config.tasks].map(entry=>fs.mkdir(entry.directory)));
 const calls=[],active={},messages={},sessions=new Map();
 for(const entry of [config.supervisor,...config.tasks]){sessions.set(entry.session,{id:entry.session});messages[entry.session]=[];}
 let now=0,sequence=0;
 const reply=(id,text)=>messages[id].push({id:`m-${++sequence}`,type:'assistant',content:[{type:'text',text}]});
 const api={
  session:async id=>{calls.push({type:'session',id});if(!sessions.has(id))throw Object.assign(Error('Session missing'),{status:404});return sessions.get(id);},
  createSession:async()=>{assert.fail('Existing sessions must be preserved');},
  status:async()=>{now+=tickMs;return structuredClone(active);},
  pendingInteractions:async()=>({permissions:0,forms:0,permissionRequests:[],formRequests:[]}),
  defaultModel:async()=>({id:'test',providerID:'fixture'}),
  setModel:async(id,directory,model)=>{sessions.get(id).model=model;},
  setPermissions:async(id,directory,permissions)=>{sessions.get(id).permissions=permissions;},
  messages:async id=>{now+=tickMs;return structuredClone(messages[id]);},
  prompt:async(id,directory,text)=>{
   assert.deepEqual(Object.keys(active),[],`Prompt to ${id} must not overlap another session`);
   calls.push({type:'prompt',id,text});
   if(onPrompt&&await onPrompt({id,directory,text,active,reply,calls,config}))return;
   reply(id,id==='sup'?JSON.stringify({action:'ACCEPT',reason:'Verified'}):'Completed and checked.');
  },
  abort:async id=>{calls.push({type:'abort',id});if(onAbort)await onAbort({id,active,calls});else delete active[id];}
 };
 const ns=new Nightshift(config,{state:path.join(root,'state.json')},api,()=>now);
 return {root,config,calls,active,messages,reply,api,ns,advance:ms=>{now+=ms;}};
}
