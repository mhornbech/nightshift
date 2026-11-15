import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {runtimeFixture} from '../fixtures/opencode-runtime.js';
import {createCall,submitJournaled} from '../src/journal.js';
import {Nightshift} from '../src/engine.js';
import {OpenCode} from '../src/core.js';

async function setup(t){
 const h=await runtimeFixture(t,{tasks:['a']});
 h.ns.state={tasks:{a:{status:'running',iterations:2,elapsedMs:12000}},events:[],calls:{}};
 h.ns.activeTaskId='a';
 const entry=h.config.tasks[0];
 const record=createCall({key:'developer-cycle',entry,prompt:'Continue the approved task',known:[],deadline:100000,supervisor:false,task:'a',now:0});
 h.ns.state.calls[record.id]=record;
 let admissions=0,wakes=0;const native=new Map(),queued=[];
 h.api.prompt=async(session,directory,text,options)=>{
  const persisted=JSON.parse(await fs.readFile(h.ns.paths.state,'utf8'));
  assert.equal(persisted.calls[record.id].submissions.at(-1).id,options.id,'identity is durable before the server can accept it');
  admissions++;
  native.set(options.id,{id:options.id,type:'user',text,metadata:options.metadata});
  throw Error('Lost prompt acknowledgement');
 };
 h.api.message=async(_session,_directory,id)=>{if(!native.has(id))throw Object.assign(Error('Not found'),{status:404});return native.get(id);};
 h.api.inbox=async()=>queued;
 h.api.messagesAfter=async()=>[];
 h.api.wakeInput=async()=>{wakes++;};
 const restore=async()=>{
  const ns=new Nightshift(h.config,h.ns.paths,h.api,()=>0);
  ns.state=JSON.parse(await fs.readFile(h.ns.paths.state,'utf8'));
  return ns;
 };
 return {...h,entry,record,native,queued,restore,counts:()=>({admissions,wakes})};
}

test('lost prompt acknowledgement is recovered by exact identity without a second admission',async t=>{
 const h=await setup(t);
 await assert.rejects(submitJournaled(h.ns,h.entry,h.record.prompt,h.record),/Lost prompt/);
 const ns=await h.restore(),saved=ns.state.calls[h.record.id];
 await submitJournaled(ns,h.entry,saved.prompt,saved,{replay:true});
 assert.deepEqual(h.counts(),{admissions:1,wakes:0});
 assert.equal(saved.status,'accepted');
 assert.equal(ns.state.tasks.a.elapsedMs,12000);
});

test('a queued native input is woken rather than admitted again',async t=>{
 const h=await setup(t);
 await assert.rejects(submitJournaled(h.ns,h.entry,h.record.prompt,h.record));
 const native=h.native.get(h.record.id);h.native.clear();
 h.queued.push({id:native.id,delivery:'queue',payload:{text:native.text,metadata:native.metadata}});
 const ns=await h.restore(),saved=ns.state.calls[h.record.id];
 await submitJournaled(ns,h.entry,saved.prompt,saved,{replay:true});
 assert.deepEqual(h.counts(),{admissions:1,wakes:1});
});

test('already-steered inbox input wakes using the same deduplicated prompt ID',async t=>{
 const h=await setup(t);
 await assert.rejects(submitJournaled(h.ns,h.entry,h.record.prompt,h.record));
 const native=h.native.get(h.record.id);h.native.clear();
 h.queued.push({id:native.id,delivery:'steer',payload:{text:native.text,metadata:native.metadata}});
 let wakes=0;
 h.api.prompt=async(_id,_directory,text,options)=>{
  assert.equal(options.id,native.id);assert.equal(text,native.text);wakes++;
  return {data:{id:native.id}};
 };
 const ns=await h.restore(),record=ns.state.calls[h.record.id];
 await submitJournaled(ns,h.entry,record.prompt,record,{replay:true});
 assert.equal(wakes,1);assert.equal(h.counts().wakes,0);assert.equal(record.status,'accepted');
});

test('recovery rejects an identity collision or other queued work',async t=>{
 const h=await setup(t);
 await assert.rejects(submitJournaled(h.ns,h.entry,h.record.prompt,h.record));
 h.native.get(h.record.id).text='Some other input';
 let ns=await h.restore();
 await assert.rejects(submitJournaled(ns,h.entry,h.record.prompt,ns.state.calls[h.record.id],{replay:true}),/identity does not match/);
 h.native.clear();h.queued.push({id:'external-prompt'});
 ns=await h.restore();
 await assert.rejects(submitJournaled(ns,h.entry,h.record.prompt,ns.state.calls[h.record.id],{replay:true}),/Other queued native work/);
 assert.deepEqual(h.counts(),{admissions:1,wakes:0});
});

test('native recovery history paginates back to the exact owned prompt',async()=>{
 const oc=new OpenCode({url:'http://127.0.0.1:4096'});
 const requests=[];
 oc.req=async(_method,endpoint)=>{
  requests.push(endpoint);
  return endpoint.includes('cursor=')?{data:[{id:'answer1',type:'assistant'},{id:'owned',type:'user'},{id:'old',type:'assistant'}]}:{data:[{id:'idle',type:'idle'},{id:'answer2',type:'assistant'}],cursor:{next:'older-page'}};
 };
 assert.deepEqual((await oc.messagesAfter('session','/tmp','owned')).map(message=>message.id),['answer1','answer2','idle']);
 assert.equal(requests.length,2);
});
