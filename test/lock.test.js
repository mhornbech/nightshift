import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {acquireLock} from '../src/lock.js';

test('local lock is recovered after its owning process is killed',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-lock-crash-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'state.lock');
 const source=`import {acquireLock} from ${JSON.stringify(new URL('../src/lock.js',import.meta.url).href)};await acquireLock(${JSON.stringify(file)});console.log('ready');process.stdin.resume();`;
 const child=spawn(process.execPath,['--input-type=module','-e',source],{stdio:['pipe','pipe','pipe']});
 t.after(()=>child.kill('SIGKILL'));
 const [chunk]=await once(child.stdout,'data');assert.equal(chunk.toString().trim(),'ready');
 await assert.rejects(acquireLock(file),/Lock exists/);
 const exited=once(child,'exit');child.kill('SIGKILL');await exited;
 // EOF on the orphaned helper is asynchronous; it must release promptly.
 let release;
 for(let i=0;i<20&&!release;i++){
  try{release=await acquireLock(file);}catch(error){if(!/Lock exists/.test(error.message))throw error;await new Promise(resolve=>setTimeout(resolve,25));}
 }
 assert.ok(release);await release();
});

test('legacy owner metadata requires proven process absence before recovery',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-lock-owner-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'lock');
 await fs.writeFile(file,JSON.stringify({pid:process.pid}));
 await assert.rejects(acquireLock(file),/still alive/);
 await fs.writeFile(file,'invalid');
 await assert.rejects(acquireLock(file),/invalid owner metadata/);
 await fs.writeFile(file,JSON.stringify({pid:2147483647}));
 const release=await acquireLock(file);await release();
});

test('competing starters cannot both reclaim a dead owner',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-lock-race-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'lock');
 await fs.writeFile(file,JSON.stringify({pid:2147483647}));
 const attempts=await Promise.allSettled(Array.from({length:8},()=>acquireLock(file)));
 const winners=attempts.filter(result=>result.status==='fulfilled');
 assert.equal(winners.length,1);
 await winners[0].value();
});

test('helper death before readiness cannot strand a lock owned by the still-live caller',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-lock-helper-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'lock'),hook=path.join(root,'die-before-ready.cjs');
 await fs.writeFile(hook,"const write=process.stdout.write.bind(process.stdout);process.stdout.write=chunk=>{if(chunk==='LOCKED\\n')process.exit(7);return write(chunk);};");
 const original=process.env.NODE_OPTIONS;
 try{
  process.env.NODE_OPTIONS=`--require ${hook}`;
  await assert.rejects(acquireLock(file));
 }finally{if(original===undefined)delete process.env.NODE_OPTIONS;else process.env.NODE_OPTIONS=original;}
 const release=await acquireLock(file);await release();
});
