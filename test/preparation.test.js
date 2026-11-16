import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {initializeConfig,ensureSupervisorSession} from '../src/bootstrap.js';

const worker=fileURLToPath(new URL('../fixtures/preparation-worker.js',import.meta.url));
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-preparation-'));
 const sessions=new Map();let creations=0;
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');let data='';for await(const chunk of req)data+=chunk;
  const send=(data,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify({data}));};
  if(req.method==='POST'&&url.pathname==='/api/session'){
   const body=JSON.parse(data);creations++;
   assert.ok(body.id);assert.equal(sessions.has(body.id),false,'must GET an existing session after a crash');
   sessions.set(body.id,{id:body.id,title:body.title,location:body.location});return send(sessions.get(body.id));
  }
  const id=url.pathname.split('/').at(-1);
  return sessions.has(id)?send(sessions.get(id)):send({},404);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const configPath=path.join(root,'config.json');
 await fs.writeFile(configPath,JSON.stringify({server:{url:`http://127.0.0.1:${server.address().port}`},supervisor:{session:'sup',directory:root},tasks:[{id:'task',goal:'Approved work',directory:'new-task',createDirectory:true,session:null}]}));
 const launch=(point,overrides={})=>{
  const env={...process.env,...overrides};delete env.NODE_TEST_CONTEXT;
  const child=spawn(process.execPath,[worker,configPath,point??''],{env,stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',chunk=>{output+=chunk;});child.stderr.on('data',chunk=>{output+=chunk;});
  const exited=once(child,'exit'),timer=setTimeout(()=>child.kill('SIGKILL'),15000);
  child.on('exit',()=>clearTimeout(timer));t.after(()=>child.kill('SIGKILL'));
  return {child,exited,output:()=>output};
 };
 return {root,configPath,sessions,launch,creations:()=>creations};
}
for(const point of ['folder_reserved','folder_unrecorded','folder_staged','folder_moved','session_reserved','session_created']){
 test(`SIGKILL after ${point} preserves the reserved directory and session`,async t=>{
  const h=await fixture(t),first=h.launch(point);
  const until=Date.now()+10000;
  while(!first.output().includes(point)&&first.child.exitCode===null&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,20));
  assert.ok(first.output().includes(point),first.output());
  const before=JSON.parse(await fs.readFile(h.configPath,'utf8')).tasks[0];
  first.child.kill('SIGKILL');await first.exited;
  const second=h.launch(),[code]=await second.exited;assert.equal(code,0,second.output());
  const after=JSON.parse(await fs.readFile(h.configPath,'utf8')).tasks[0];
  assert.equal(after.createDirectory,undefined);assert.equal(after.directoryPreparation,undefined);assert.equal(after.sessionPreparation,undefined);
  assert.equal(h.creations(),1);assert.equal(h.sessions.size,1);
  if(before.sessionPreparation)assert.equal(after.session,before.sessionPreparation.id);
  const info=await fs.stat(path.join(h.root,'new-task'));
  if(before.directoryPreparation?.inode)assert.equal(String(info.ino),before.directoryPreparation.inode);
  assert.deepEqual((await fs.readdir(h.root)).filter(name=>name.startsWith('.nightshift-folder-')),[]);
 });
}

test('a colliding empty directory is never adopted or overwritten after preparation was reserved',async t=>{
 const h=await fixture(t),first=h.launch('folder_staged');
 const until=Date.now()+10000;
 while(!first.output().includes('folder_staged')&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,20));
 assert.ok(first.output().includes('folder_staged'),first.output());
 first.child.kill('SIGKILL');await first.exited;
 await fs.mkdir(path.join(h.root,'new-task'));const inode=(await fs.stat(path.join(h.root,'new-task'))).ino;
 const second=h.launch(),[code]=await second.exited;
 assert.notEqual(code,0);assert.match(second.output(),/already exists or has changed/);
 assert.equal((await fs.stat(path.join(h.root,'new-task'))).ino,inode);assert.equal(h.creations(),0);
});


test('a collision racing the final move is not overwritten, including an empty directory',async t=>{
 const h=await fixture(t),bin=path.join(h.root,'bin');await fs.mkdir(bin);
 // Inject the collision after Nightshift's lstat but before GNU mv's rename.
 await fs.writeFile(path.join(bin,'mv'),'#!/bin/sh\n/usr/bin/mkdir -- "$5"\nexec /usr/bin/mv "$@"\n',{mode:0o700});
 const worker=h.launch(undefined,{PATH:bin+':'+process.env.PATH}),[code]=await worker.exited;
 assert.notEqual(code,0);assert.match(worker.output(),/already exists or has changed/);
 const task=JSON.parse(await fs.readFile(h.configPath,'utf8')).tasks[0];
 const target=await fs.stat(path.join(h.root,'new-task'));
 assert.notEqual(String(target.ino),task.directoryPreparation.inode);
 assert.deepEqual(await fs.readdir(path.join(h.root,'new-task')),[]);assert.equal(h.creations(),0);
 assert.equal((await fs.stat(path.join(h.root,'.nightshift-folder-'+task.directoryPreparation.token))).isDirectory(),true);
});
