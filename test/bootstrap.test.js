import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {ensureSupervisorSession,initializeConfig} from '../src/bootstrap.js';
import {OpenCode} from '../src/core.js';

test('initialization authenticates with the server manager password without persisting it',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-bootstrap-auth-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const configPath=path.join(root,'.nightshift','config.json');
 const password='test-manager-password';
 let calls=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  calls++;
  assert.equal(url.pathname,'/api/session');
  assert.equal(options.method,'POST');
  assert.equal(options.headers.authorization,'Basic '+Buffer.from(`opencode:${password}`).toString('base64'));
  return new Response(JSON.stringify({data:{id:'authenticated-supervisor'}}),{status:200});
 });
 const config=await initializeConfig(configPath,root,new OpenCode({url:'http://127.0.0.1:4096',password}));
 assert.equal(calls,1);
 assert.equal(config.supervisor.session,'authenticated-supervisor');
 assert.equal(config.server.password,undefined);
 assert.ok(!(await fs.readFile(configPath,'utf8')).includes(password));
});

test('first-run initialization creates one supervisor session and a default workspace config',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-bootstrap-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const configPath=path.join(root,'.nightshift','config.json');
 const calls=[];
 const oc={createSession:async(directory,title)=>{
  calls.push({directory,title});
  return {id:'existing-supervisor-session'};
 }};

 const config=await initializeConfig(configPath,root,oc);
 assert.deepEqual(calls,[{directory:path.join(root,'.nightshift','supervisor'),title:'Nightshift Supervisor'}]);
 assert.equal(config.supervisor.session,'existing-supervisor-session');
 assert.deepEqual(config.tasks,[]);
 assert.equal(config.server.url,'http://127.0.0.1:4096');
 assert.equal(config.stopAt,null);
 assert.equal('maxReadRounds' in config,false);
 assert.deepEqual(JSON.parse(await fs.readFile(configPath,'utf8')),config);
 assert.equal((await fs.stat(configPath)).mode&0o777,0o600);
});

test('initialization reuses an existing config without creating another supervisor session',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-bootstrap-existing-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const configPath=path.join(root,'.nightshift','config.json');
 await fs.mkdir(path.dirname(configPath),{recursive:true});
 const existing={supervisor:{session:'configured-session'},tasks:[]};
 await fs.writeFile(configPath,JSON.stringify(existing));

 const config=await initializeConfig(configPath,root,{createSession:async()=>assert.fail('must not create a session')});
 assert.deepEqual(config,existing);
});

test('ensure keeps an existing supervisor session without creating another',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-ensure-existing-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const configPath=path.join(root,'.nightshift','config.json');
 await fs.mkdir(path.dirname(configPath),{recursive:true});
 const existing={supervisor:{session:'kept-session',directory:'.nightshift/supervisor'},tasks:[]};
 await fs.writeFile(configPath,JSON.stringify(existing));
 const oc={
  session:async(session,directory)=>{
   assert.equal(session,'kept-session');
   assert.equal(directory,path.join(root,'.nightshift','supervisor'));
   return {id:session};
  },
  createSession:()=>{throw new Error('must not create a session');}
 };
 const config={...existing};
 const result=await ensureSupervisorSession({config,configPath,workspaceRoot:root,oc});
 assert.equal(result.created,false);
 assert.equal(result.session,'kept-session');
 assert.equal(config.supervisor.session,'kept-session');
 assert.deepEqual(JSON.parse(await fs.readFile(configPath,'utf8')),existing);
});

test('ensure recreates a missing supervisor session and persists the new id',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-ensure-missing-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const configPath=path.join(root,'.nightshift','config.json');
 await fs.mkdir(path.dirname(configPath),{recursive:true});
 const existing={server:{url:'http://localhost:4096'},supervisor:{session:'stale-session',directory:'.nightshift/supervisor'},tasks:[]};
 await fs.writeFile(configPath,JSON.stringify(existing));
 const created=[];
 const oc={
  session:async()=>{
   const error=Error('GET /api/session/stale-session: HTTP 404 not found');
   error.status=404;
   throw error;
  },
  createSession:async(directory,title)=>{
   created.push({directory,title});
   return {id:'recreated-supervisor'};
  }
 };
 const config={...existing};
 const result=await ensureSupervisorSession({config,configPath,workspaceRoot:root,oc});
 assert.equal(result.created,true);
 assert.equal(result.session,'recreated-supervisor');
 assert.equal(config.supervisor.session,'recreated-supervisor');
 assert.deepEqual(created,[{directory:path.join(root,'.nightshift','supervisor'),title:'Nightshift Supervisor'}]);
 const saved=JSON.parse(await fs.readFile(configPath,'utf8'));
 assert.equal(saved.supervisor.session,'recreated-supervisor');
 assert.equal(saved.supervisor.directory,'.nightshift/supervisor');
 await fs.access(path.join(root,'.nightshift','supervisor'));
});

test('ensure propagates non-404 session errors without creating a replacement',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-ensure-errors-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const configPath=path.join(root,'.nightshift','config.json');
 await fs.mkdir(path.dirname(configPath),{recursive:true});
 const existing={server:{url:'http://localhost:4096'},supervisor:{session:'stale-session',directory:'.nightshift/supervisor'},tasks:[]};
 await fs.writeFile(configPath,JSON.stringify(existing));
 const networkError=Error('fetch failed');
 let created=0;
 const oc={
  session:async()=>{throw networkError;},
  createSession:async()=>{created++;return {id:'created-supervisor'};}
 };
 const config={...existing};
 await assert.rejects(ensureSupervisorSession({config,configPath,workspaceRoot:root,oc}),error=>error===networkError);
 assert.equal(created,0);
 assert.equal(config.supervisor.session,'stale-session');
 assert.equal(JSON.parse(await fs.readFile(configPath,'utf8')).supervisor.session,'stale-session');
});

test('ensure creates a supervisor session when the config records none',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-ensure-unset-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const configPath=path.join(root,'.nightshift','config.json');
 await fs.mkdir(path.dirname(configPath),{recursive:true});
 const existing={server:{url:'http://localhost:4096'},supervisor:{directory:'.nightshift/supervisor'},tasks:[]};
 await fs.writeFile(configPath,JSON.stringify(existing));
 const oc={createSession:async(directory,title)=>{
  assert.equal(directory,path.join(root,'.nightshift','supervisor'));
  assert.equal(title,'Nightshift Supervisor');
  return {id:'new-supervisor-when-unset'};
 }};
 const config={...existing};
 const result=await ensureSupervisorSession({config,configPath,workspaceRoot:root,oc});
 assert.equal(result.created,true);
 assert.equal(config.supervisor.session,'new-supervisor-when-unset');
 const saved=JSON.parse(await fs.readFile(configPath,'utf8'));
 assert.equal(saved.supervisor.session,'new-supervisor-when-unset');
 assert.equal(saved.supervisor.directory,'.nightshift/supervisor');
});
