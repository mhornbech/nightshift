import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {initializeConfig} from '../src/bootstrap.js';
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
 assert.equal(config.maxRunMinutes,1440);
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
