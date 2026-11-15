import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

const worker=fileURLToPath(new URL('../fixtures/crash-worker.js',import.meta.url));
async function fixture(t,{resume=false,verify=false,question=false,idleQuestion=false,permission=false}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-recovery-'));
 const tasks=resume?['a','b','c']:['a'];
 for(const id of [...tasks,'sup'])await fs.mkdir(path.join(root,id));
 const sessions=Object.fromEntries([...tasks,'sup'].map(id=>[id,{id,permissions:[]}])) ,messages={},active={},admissions=[];
 for(const id of [...tasks,'sup'])messages[id]=[];
 let seq=0,parked=false,resumed=false,questionStarted=false,permissionStarted=false,verificationRequested=false;
 const form={id:'frm_a',sessionID:'a',title:'Choose approach',fields:[{key:'choice',type:'string',required:true,options:[{value:'simple',label:'Simple'}]}],state:{status:'pending'}};
 const permit={id:'per_a',sessionID:'a',action:'shell',resources:['node test.mjs']};
 let pendingForms=[],pendingPermissions=[],formReplies=0,permissionReplies=0,interrupts=0;
 const finish=id=>setTimeout(()=>{messages[id].push({id:'answer'+(++seq),type:'assistant',content:[{type:'text',text:'Completed and checked'}]},{id:'idle'+(++seq),type:'idle',outcome:'succeeded'});delete active[id];},80);
 const server=http.createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  const input=body?JSON.parse(body):{},url=new URL(req.url,'http://localhost'),parts=url.pathname.split('/').filter(Boolean),id=parts[2];
  const send=(data,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify({data}));};
  if(url.pathname==='/api/session/active')return send(active);
  if(url.pathname==='/api/model/default')return send({id:'test',providerID:'mock'});
  if(parts.length===3&&req.method==='GET')return send(sessions[id]);
  if(parts.length===3&&req.method==='PATCH'){sessions[id].permissions=input.permissions;return send(sessions[id]);}
  if(parts[3]==='model'){sessions[id].model=input.model;return send({});}
  if(parts[3]==='inbox')return send([]);
  if(parts[3]==='form'){
   if(req.method==='POST'){formReplies++;form.state={status:'answered',answer:input.answer};pendingForms=[];active.a={type:'running'};finish('a');return send({});}
   return send(parts[4]?form:id==='a'?pendingForms:[]);
  }
  if(parts[3]==='permission'){
   if(req.method==='POST'){permissionReplies++;pendingPermissions=[];finish('a');return send({});}
   return send(id==='a'?pendingPermissions:[]);
  }
  if(parts[3]==='message'){
   if(parts[4]){const message=messages[id].find(message=>message.id===parts[4]);return send(message??{},message?200:404);}
   return send([...messages[id]].reverse());
  }
  if(parts[3]==='prompt'){
   const existing=messages[id].find(message=>message.id===input.id);
   if(existing)return send({id:existing.id});
   admissions.push({id,text:input.text,messageID:input.id});
   messages[id].push({id:input.id,type:'user',text:input.text,metadata:input.metadata});active[id]={type:'running'};
   if(id==='a'&&question&&!questionStarted){questionStarted=true;pendingForms=[form];if(idleQuestion)delete active.a;return send({id:input.id});}
   if(id==='a'&&permission&&!permissionStarted){permissionStarted=true;pendingPermissions=[permit];return send({id:input.id});}
   let output='Completed and checked';
   if(id==='sup'){
    const context=JSON.parse(input.text.split('CONTEXT:\n')[1]);
    if(input.text.includes('answering a developer question'))output=JSON.stringify({action:'ANSWER',answer:{choice:'simple'},reason:'Use the simplest approved approach'});
    else if(verify&&!verificationRequested){verificationRequested=true;output=JSON.stringify({action:'VERIFY',taskVersion:context.taskVersion,reason:'Need concrete evidence',instruction:'Run the approved test and report the exit status'});}
    else if(resume&&context.task.id==='a'&&!parked){parked=true;output=JSON.stringify({action:'PARK_TASK',taskVersion:context.taskVersion,reason:'Missing fixture'});}
    else if(resume&&context.task.id==='b'&&!resumed){resumed=true;const target=context.parkedTasks.find(task=>task.id==='a');output=JSON.stringify({action:'RESUME_TASK',taskId:'a',taskVersion:target.taskVersion,reason:'Fixture now available'});}
    else output=JSON.stringify({action:'ACCEPT',reason:'Verified'});
   }
   setTimeout(()=>{messages[id].push({id:'answer'+(++seq),type:'assistant',content:[{type:'text',text:output}]},{id:'idle'+(++seq),type:'idle',outcome:'succeeded'});delete active[id];},80);
   return send({id:input.id});
  }
  if(parts[3]==='interrupt'){
   interrupts++;delete active[id];
   if(id==='a'&&pendingForms.length){pendingForms=[];form.state={status:'cancelled'};messages.a.push({id:'cancelled'+(++seq),type:'assistant',finish:'error',error:{message:'Interrupted question'},content:[]});}
   return send({interrupted:true});
  }
  return send({},404);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const config={server:{url:`http://127.0.0.1:${server.address().port}`},supervisor:{session:'sup',directory:path.join(root,'sup')},pollMs:50,watchdog:{idleGraceMs:1},tasks:tasks.map((id,i)=>({id,session:id,directory:path.join(root,id),goal:'Complete '+id,priority:i,maxMinutes:2,maxIterations:resume?3:verify?2:1}))};
 const configFile=path.join(root,'config.json'),stateFile=path.join(root,'state.json');
 await fs.writeFile(configFile,JSON.stringify(config));
 await fs.writeFile(stateFile,JSON.stringify({runId:'preserved-run',tasks:{a:{status:'pending',iterations:0,elapsedMs:12000,projectInstructions:[]}},events:[]}));
 const launch=point=>{
  const env={...process.env};delete env.NODE_TEST_CONTEXT;
  const child=spawn(process.execPath,[worker,configFile,stateFile,point??''],{env,stdio:['ignore','pipe','pipe']});
  let out='',err='';child.stdout.on('data',data=>{out+=data;});child.stderr.on('data',data=>{err+=data;});
  const exited=once(child,'exit');
  const timer=setTimeout(()=>child.kill('SIGKILL'),30000);child.once('exit',()=>clearTimeout(timer));
  t.after(()=>child.kill('SIGKILL'));
  return {child,exited,output:()=>({out,err})};
 };
 return {root,admissions,stateFile,launch,counts:()=>({formReplies,permissionReplies,interrupts})};
}

for(const point of ['before_native','after_accept','after_worker_result','during_review']){
 test(`process death ${point} resumes the same native work and the last allowed review`,async t=>{
  const h=await fixture(t),first=h.launch(point);
  for(let i=0;i<200&&!first.output().out.includes('stoppedAt');i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.match(first.output().out,/stoppedAt/,JSON.stringify(first.output()));
  const before=JSON.parse(await fs.readFile(h.stateFile,'utf8'));
  first.child.kill('SIGKILL');await first.exited;
  const second=h.launch();const [code]=await second.exited;
  assert.equal(code,0,JSON.stringify(second.output()));
  const state=JSON.parse(await fs.readFile(h.stateFile,'utf8'));
  assert.equal(state.runId,'preserved-run');assert.equal(state.tasks.a.status,'accepted');
  assert.equal(state.tasks.a.iterations,1);assert.ok(state.tasks.a.elapsedMs>=12000);
  assert.deepEqual(state.tasks.a.projectInstructions,[]);assert.equal(state.tasks.a.checkpoint,undefined);
  assert.equal(h.admissions.filter(call=>call.id==='a').length,1);
  assert.equal(h.admissions.filter(call=>call.id==='sup').length,1);
  const original=Object.values(before.calls)[0];assert.equal(h.admissions[0].messageID,original.id);
 });
}

test('a crash after a resume effect does not repeat it or interrupt the current review turn',async t=>{
 const h=await fixture(t,{resume:true}),first=h.launch('after_resume_effect');
 for(let i=0;i<1000&&!first.output().out.includes('stoppedAt');i++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.match(first.output().out,/stoppedAt/,JSON.stringify(first.output()));
 first.child.kill('SIGKILL');await first.exited;
 const second=h.launch(),[code]=await second.exited;
 assert.equal(code,0,JSON.stringify(second.output()));
 const state=JSON.parse(await fs.readFile(h.stateFile,'utf8'));
 assert.equal(state.tasks.a.resumeAttempts,1);
 assert.deepEqual(h.admissions.filter(call=>call.id!=='sup').map(call=>call.id),['a','b','a','c']);
 for(const id of ['a','b','c'])assert.equal(state.tasks[id].status,'accepted');
 assert.equal(state.tasks.b.iterations,1);assert.equal(state.tasks.a.iterations,2);
});

for(const [point,options] of [
 ['during_question',{question:true}],
 ['before_question_reply',{question:true}],
 ['after_question_continuation',{question:true}],
 ['after_form_reply',{question:true,idleQuestion:true}],
 ['before_permission_reply',{permission:true}],
 ['after_permission_reply',{permission:true}]
]){
 test(`process death ${point} reconciles the interaction without duplicate effects`,async t=>{
  const h=await fixture(t,options),first=h.launch(point);
  for(let i=0;i<500&&!first.output().out.includes('stoppedAt');i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.match(first.output().out,/stoppedAt/,JSON.stringify(first.output()));
  first.child.kill('SIGKILL');await first.exited;
  const second=h.launch(),[code]=await second.exited;
  assert.equal(code,0,JSON.stringify(second.output()));
  const state=JSON.parse(await fs.readFile(h.stateFile,'utf8'));
  assert.equal(state.tasks.a.status,'accepted',state.tasks.a.lastReason);
  assert.equal(state.tasks.a.iterations,1);assert.ok(state.tasks.a.elapsedMs>=12000);
  const calls=h.admissions.filter(call=>call.id==='a');
  assert.equal(calls.length,options.question&&!options.idleQuestion?2:1);
  if(options.question){
   assert.equal(h.admissions.filter(call=>call.id==='sup'&&call.text.includes('answering a developer question')).length,1);
   assert.equal(h.counts().interrupts,options.idleQuestion?0:1);
   assert.equal(h.counts().formReplies,options.idleQuestion?1:0);
  }
  if(options.permission)assert.equal(h.counts().permissionReplies,1);
 });
}

test('an already requested verification is not duplicated after a process crash',async t=>{
 const h=await fixture(t,{verify:true}),first=h.launch('after_verify_effect');
 for(let i=0;i<500&&!first.output().out.includes('stoppedAt');i++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.match(first.output().out,/stoppedAt/,JSON.stringify(first.output()));
 first.child.kill('SIGKILL');await first.exited;
 const second=h.launch(),[code]=await second.exited;
 assert.equal(code,0,JSON.stringify(second.output()));
 const state=JSON.parse(await fs.readFile(h.stateFile,'utf8'));
 assert.equal(state.tasks.a.status,'accepted');assert.equal(state.tasks.a.iterations,2);
 assert.equal(h.admissions.filter(call=>call.id==='a').length,2);
 assert.equal(state.events.filter(event=>event.action==='VERIFY'&&event.outcome==='applied').length,1);
});
