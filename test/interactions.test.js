import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Nightshift} from '../src/engine.js';
import {OpenCode} from '../src/core.js';
import {validateFormAnswer} from '../src/interactions.js';

async function harness(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-interactions-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const task={id:'one',session:'dev',directory:root,goal:'Implement the approved feature'};
 const config={server:{url:'http://localhost:4096'},supervisor:{session:'sup',directory:root},tasks:[task],pollMs:1,watchdog:{idleGraceMs:1}};
 const permission={id:'per_one',sessionID:'dev',action:'shell',resources:['npm test']};
 const form={id:'frm_one',sessionID:'dev',title:'Which implementation?',fields:[{key:'choice',type:'string',required:true,options:[{value:'simple',label:'Simple'},{value:'complex',label:'Complex'}]}]};
 const calls=[],messages={dev:[],sup:[]};
 let busy={},permissions=[],forms=[],supervisorPermissions=[],model;
 const oc={
  status:async()=>busy,
  session:async id=>({id,model,permissions:id==='sup'?supervisorPermissions:[]}),
  defaultModel:async()=>({id:'model',providerID:'provider'}),
  setModel:async(_id,_dir,value)=>{model=value;},
  setPermissions:async(_id,_dir,value)=>{supervisorPermissions=value;},
  pendingInteractions:async id=>({permissions:id==='dev'?permissions.length:0,forms:id==='dev'?forms.length:0,permissionRequests:id==='dev'?permissions:[],formRequests:id==='dev'?forms:[]}),
  replyPermission:async(id,dir,requestId)=>{calls.push({kind:'permission',id,requestId});permissions=permissions.filter(item=>item.id!==requestId);},
  replyForm:async(id,dir,formId,answer)=>{assert.deepEqual(busy,{});calls.push({kind:'form',id,formId,answer});forms=forms.filter(item=>item.id!==formId);},
  abort:async id=>{calls.push({kind:'interrupt',id});delete busy[id];forms=[];},
  messages:async id=>messages[id],
  prompt:async(id,dir,text)=>{
   assert.deepEqual(busy,{},'never prompt while a server session is active');
   calls.push({kind:'prompt',id,text});
   messages[id].push({id:`m${calls.length}`,type:'assistant',content:[{type:'text',text:id==='sup'?JSON.stringify({action:'ANSWER',answer:{choice:'simple'},reason:'Fits the task with less complexity'}):'Implemented and tested.'}]});
  }
 };
 const ns=new Nightshift(config,{state:path.join(root,'state.json')},oc);
 ns.state={runId:'test',tasks:{one:{status:'pending'}},events:[]};
 return {ns,oc,task,permission,form,calls,setBusy:value=>{busy=value;},setPermissions:value=>{permissions=value;},setForms:value=>{forms=value;}};
}

test('native client preserves pending details and uses installed v2 reply contracts',async()=>{
 const client=new OpenCode({url:'http://localhost'}),calls=[];
 client.req=async(...args)=>{calls.push(args);return {data:args[1].endsWith('/permission')?[{id:'per_one'}]:[{id:'frm_one',fields:[]}]};};
 const pending=await client.pendingInteractions('dev/one','/project');
 assert.equal(pending.permissions,1);assert.equal(pending.forms,1);
 assert.equal(pending.permissionRequests[0].id,'per_one');assert.equal(pending.formRequests[0].id,'frm_one');
 await client.replyPermission('dev/one','/project','per/a');
 await client.replyForm('dev/one','/project','frm/a',{choice:'simple'});
 assert.deepEqual(calls[2],['POST','/api/session/dev%2Fone/permission/per%2Fa/reply','/project',{decision:'once'}]);
 assert.deepEqual(calls[3],['POST','/api/session/dev%2Fone/form/frm%2Fa/reply','/project',{answer:{choice:'simple'}}]);
 await client.abort('dev/one','/project');
 assert.deepEqual(calls[4],['POST','/api/session/dev%2Fone/interrupt?resume=false','/project']);
});

test('developer permissions are granted and logged without a model turn',async t=>{
 const h=await harness(t);h.setPermissions([h.permission]);h.setBusy({dev:{type:'busy'}});
 assert.equal(await h.ns.handleInteractions(h.task,Date.now()+5000),true);
 assert.deepEqual(h.calls,[{kind:'permission',id:'dev',requestId:'per_one'}]);
 assert.ok(h.ns.state.events.some(item=>item.type==='permission_granted'&&item.message.includes('npm test')));
 const saved=JSON.parse(await fs.readFile(h.ns.paths.state,'utf8'));
 assert.equal(Object.values(saved.interactions)[0].status,'granted');
});

test('permissions do not release a developer while an unrelated session is busy',async t=>{
 const h=await harness(t);h.setPermissions([h.permission]);h.setBusy({external:{type:'busy'}});
 assert.equal(await h.ns.handleInteractions(h.task,Date.now()+5000),false);
 assert.equal(h.calls.length,0);
});

test('ambiguous approval failure is logged and never blindly resubmitted',async t=>{
 const h=await harness(t);h.setPermissions([h.permission]);let submissions=0;
 h.oc.replyPermission=async()=>{submissions++;throw Error('connection reset after submission');};
 await assert.rejects(h.ns.handleInteractions(h.task,Date.now()+5000),/connection reset/);
 await assert.rejects(h.ns.handleInteractions(h.task,Date.now()+5000),/ambiguous resubmission/);
 assert.equal(submissions,1);
 assert.ok(h.ns.state.events.some(item=>item.type==='permission_error'));
});

test('idle question gets a native supervisor decision and native form answer',async t=>{
 const h=await harness(t);h.setForms([h.form]);
 await h.ns.handleInteractions(h.task,Date.now()+5000);
 assert.deepEqual(h.calls.map(call=>[call.kind,call.id]),[['prompt','sup'],['form','dev']]);
 assert.deepEqual(h.calls[1].answer,{choice:'simple'});
 assert.match(h.calls[0].text,/Implement the approved feature/);
 assert.ok(h.ns.state.events.some(item=>item.type==='question_answered'));
 assert.equal(h.ns.handlingQuestion,false);
});

test('busy question interrupts developer, decides sequentially, and continues same session',async t=>{
 const h=await harness(t);h.setForms([h.form]);h.setBusy({dev:{type:'busy'}});
 await h.ns.handleInteractions(h.task,Date.now()+5000);
 assert.deepEqual(h.calls.map(call=>[call.kind,call.id]),[['interrupt','dev'],['prompt','sup'],['prompt','dev']]);
 assert.match(h.calls[2].text,/Nightshift supervisor answer/);
 assert.match(h.calls[2].text,/"choice":"simple"/);
});

test('supervisor may read project files to decide a question',async t=>{
 const h=await harness(t);h.setForms([h.form]);let turns=0;
 await fs.writeFile(path.join(h.task.directory,'design.txt'),'Prefer simple');
 const prompt=h.oc.prompt;
 h.oc.prompt=async(id,dir,text)=>{
  if(id==='sup'&&++turns===1){
   const messages=await h.oc.messages(id);
   messages.push({id:'read',type:'assistant',content:[{type:'text',text:'{"action":"READ_FILE","path":"design.txt"}'}]});
  }else{if(id==='sup')assert.match(text,/Prefer simple/);await prompt(id,dir,text);}
 };
 await h.ns.handleInteractions(h.task,Date.now()+6000);
 assert.equal(turns,2);assert.ok(h.calls.some(call=>call.kind==='form'));
});

test('invalid supervisor answers do not reach the form endpoint',async t=>{
 const h=await harness(t);h.setForms([h.form]);
 h.oc.prompt=async()=>{(await h.oc.messages('sup')).push({id:'invalid',type:'assistant',content:[{type:'text',text:'{"action":"ANSWER","answer":{"choice":"invented"},"reason":"guess"}'}]});};
 await assert.rejects(h.ns.handleInteractions(h.task,Date.now()+5000),/not an offered option/);
 assert.ok(!h.calls.some(call=>call.kind==='form'));
 assert.ok(h.ns.state.events.some(item=>item.type==='question_error'));
});

test('stop, deadline, and read-only supervisor restrictions prevent interaction grants',async t=>{
 const h=await harness(t);h.setPermissions([h.permission]);
 assert.equal(await h.ns.handleInteractions(h.ns.config.supervisor,Date.now()+5000),false);
 h.ns.stopRequested=true;
 await assert.rejects(h.ns.handleInteractions(h.task,Date.now()+5000),/Stopped by user/);
 h.ns.stopRequested=false;
 await assert.rejects(h.ns.handleInteractions(h.task,Date.now()-1),/Time budget/);
 assert.equal(h.calls.length,0);
});

test('form validation handles typed values, conditions, required fields and external actions',()=>{
 const form={fields:[{key:'enabled',type:'boolean',required:true},{key:'count',type:'integer',minimum:1,maximum:3,when:[{key:'enabled',op:'eq',value:true}],required:true},{key:'features',type:'multiselect',options:[{value:'tests',label:'Tests'}],maxItems:1}]};
 assert.deepEqual(validateFormAnswer(form,{enabled:true,count:2,features:['tests']}),{enabled:true,count:2,features:['tests']});
 assert.deepEqual(validateFormAnswer(form,{enabled:false}),{enabled:false});
 assert.throws(()=>validateFormAnswer(form,{enabled:true}),/Missing required/);
 assert.throws(()=>validateFormAnswer(form,{enabled:true,count:2.5}),/Invalid answer/);
 assert.throws(()=>validateFormAnswer(form,{enabled:false,features:['other']}),/offered option/);
 assert.throws(()=>validateFormAnswer({fields:[{key:'auth',type:'external'}]},{auth:true}),/external interaction/);
});

test('worker polling handles permission and question requests instead of mistaking them for completion',async t=>{
 const h=await harness(t);let workerTurns=0;
 const prompt=h.oc.prompt,approve=h.oc.replyPermission;
 h.oc.prompt=async(id,dir,text)=>{
  if(id==='dev'&&++workerTurns===1){h.setPermissions([h.permission]);h.setBusy({dev:{type:'busy'}});return;}
  await prompt(id,dir,text);
 };
 h.oc.replyPermission=async(...args)=>{await approve(...args);h.setForms([h.form]);};
 h.ns.activeTaskId='one';
 const output=await h.ns.call(h.task,'Work on the task',Date.now()+6000);
 assert.match(output,/Implemented and tested/);
 assert.deepEqual(h.calls.map(call=>[call.kind,call.id]),[['permission','dev'],['interrupt','dev'],['prompt','sup'],['prompt','dev']]);
 assert.ok(h.ns.state.events.some(item=>item.type==='permission_granted'));
 assert.ok(h.ns.state.events.some(item=>item.type==='question_answered'));
});

test('a stop during supervisor decision prevents submitting or resuming the developer',async t=>{
 const h=await harness(t);h.setForms([h.form]);h.setBusy({dev:{type:'busy'}});
 h.oc.prompt=async()=>{h.ns.stopRequested=true;};
 await assert.rejects(h.ns.handleInteractions(h.task,Date.now()+5000),/Stopped by user/);
 assert.deepEqual(h.calls.map(call=>call.kind),['interrupt']);
});

test('an external session appearing after the decision prevents the answer from restarting work',async t=>{
 const h=await harness(t);h.setForms([h.form]);
 const prompt=h.oc.prompt;
 h.oc.prompt=async(...args)=>{await prompt(...args);h.setBusy({external:{type:'busy'}});};
 await assert.rejects(h.ns.handleInteractions(h.task,Date.now()+5000),/still active after answering/);
 assert.equal(h.calls.filter(call=>call.kind==='form').length,0);
});

test('question time before task dispatch counts against its effort budget',async t=>{
 const h=await harness(t);h.setForms([h.form]);
 const before=Date.now();await h.ns.handleInteractions(h.task,before+5000);
 assert.ok(h.ns.state.tasks.one.elapsedMs>=1000);
 assert.equal(h.ns.state.tasks.one.projectInstructions.length,0);
});
