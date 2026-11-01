import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {safeRead,safeList,validateReadRequest,acquireLock} from '../src/safety.js';
import {parseSupervisor,activeSessions,extractAssistant,Nightshift} from '../src/engine.js';
import {validateConfig} from '../src/core.js';
const config={server:{url:'http://127.0.0.1:4096'},supervisor:{session:'super',directory:'/tmp/super'},tasks:[{id:'one',session:'dev',directory:'/tmp/dev',goal:'fix',maxMinutes:2}]};
test('configuration validates',()=>assert.equal(validateConfig(config),config));
test('reject duplicate sessions',()=>assert.throws(()=>validateConfig({...config,tasks:[{...config.tasks[0],session:'super'}]})));
test('supervisor structured decisions',()=>{
 assert.equal(parseSupervisor('```json\n{"action":"REVISE","reason":"test missing","instruction":"add test"}\n```').action,'REVISE');
 assert.equal(parseSupervisor('{"action":"READ_FILE","path":"src/a.js"}').action,'READ_FILE');
 assert.throws(()=>parseSupervisor('{"action":"DELETE_FILE","path":"src/a.js"}'));
});
test('global active session detection',()=>assert.deepEqual(activeSessions([{a:{type:'busy'},b:{type:'idle'}},{c:{type:'retry'}}]),['a','c']));
test('extract only newly generated assistant output',()=>assert.equal(extractAssistant([{info:{id:'a',role:'assistant'},parts:[{type:'text',text:'old'}]},{info:{id:'b',role:'assistant'},parts:[{type:'text',text:'new'}]}],new Set(['a'])),'new'));
test('read access prevents path escape and symlink escape',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-test-'));
 try{
  await fs.writeFile(path.join(root,'ok.txt'),'safe');await fs.symlink('/etc/passwd',path.join(root,'escape'));
  assert.equal(await safeRead(root,'ok.txt'),'safe');
  await assert.rejects(safeRead(root,'../passwd'));
  await assert.rejects(safeRead(root,'escape'));
  assert.ok((await safeList(root,'.')).some(e=>e.name==='ok.txt'));
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('lock blocks competing processes',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-lock-'));
 try{const unlock=await acquireLock(path.join(root,'lock'));await assert.rejects(acquireLock(path.join(root,'lock')));await unlock();const second=await acquireLock(path.join(root,'lock'));await second();}
 finally{await fs.rm(root,{recursive:true,force:true});}
});
test('preflight refuses any busy session, including unrelated',async()=>{
 const fake={session:async()=>({id:'ok'}),status:async()=>({other:{type:'busy'}})};
 const n=new Nightshift(config,{state:'/tmp/a',report:'/tmp/b'},fake);
 await assert.rejects(n.assertGloballyIdle(),/other/);
});
test('read requests are constrained to task directory',async()=>assert.throws(()=>validateReadRequest({action:'RUN_SHELL'})));
