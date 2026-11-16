import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {spawn} from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const cliPath=fileURLToPath(new URL('../src/cli.js',import.meta.url));

test('version flag reports package version without initializing a workspace',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-version-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const result=spawnSync(process.execPath,[cliPath,'--version'],{cwd:root,encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/^nightshift \d+\.\d+\.\d+\n$/);
 await assert.rejects(fs.access(path.join(root,'.nightshift')),error=>error.code==='ENOENT');
});

test('package exposes the nightshift executable',async()=>{
 const manifest=JSON.parse(await fs.readFile(new URL('../package.json',import.meta.url),'utf8'));
 assert.equal(manifest.bin.nightshift,'src/cli.js');
});

test('bare command initializes config and starts the dashboard with OpenCode API',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-first-run-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 let createdSessionDirectory,createdID;
 const api=http.createServer(async(request,response)=>{
  const url=new URL(request.url,'http://localhost');
  response.setHeader('content-type','application/json');
  if(url.pathname==='/api/info'){response.end(JSON.stringify({version:'test'}));return;}
  if(url.pathname==='/api/session'&&request.method==='POST'){
   createdSessionDirectory=url.searchParams.get('directory');
   let body='';for await(const chunk of request)body+=chunk;createdID=JSON.parse(body).id;
   response.end(JSON.stringify({data:{id:createdID}}));return;
  }
  response.statusCode=404;
  response.end(JSON.stringify({error:'not found'}));
 });
 await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>api.close(resolve)));

 const env={...process.env,NIGHTSHIFT_SERVER_URL:`http://127.0.0.1:${api.address().port}`,NIGHTSHIFT_UI_PORT:'0'};
 delete env.NIGHTSHIFT_CONFIG;
 delete env.NIGHTSHIFT_STATE;
 delete env.NIGHTSHIFT_REPORT;
 const child=spawn(process.execPath,[cliPath],{cwd:root,env,stdio:['ignore','pipe','pipe']});
 let output='',errors='';
 child.stdout.setEncoding('utf8').on('data',chunk=>{output+=chunk;});
 child.stderr.setEncoding('utf8').on('data',chunk=>{errors+=chunk;});
 const stop=async()=>{
  if(child.exitCode!==null||child.signalCode!==null)return;
  const closed=new Promise(resolve=>child.once('exit',resolve));
  child.kill('SIGTERM');
  await Promise.race([closed,new Promise(resolve=>setTimeout(resolve,3000))]);
 };
 t.after(stop);

 const deadline=Date.now()+5000;
 let match;
 while(Date.now()<deadline&&!match&&child.exitCode===null){
  match=output.match(/Nightshift UI: http:\/\/127\.0\.0\.1:(\d+)/);
  if(!match)await new Promise(resolve=>setTimeout(resolve,25));
 }
 assert.ok(match,`dashboard did not start: ${errors}`);
 assert.match(output,/Initialized workspace configuration/);
 assert.ok(output.includes('Created supervisor session: '+createdID));
 assert.equal(createdSessionDirectory,path.join(root,'.nightshift','supervisor'));

 const config=JSON.parse(await fs.readFile(path.join(root,'.nightshift','config.json'),'utf8'));
 assert.equal(config.supervisor.session,createdID);
 assert.deepEqual(config.tasks,[]);
 assert.equal(config.server.password,undefined);
 const dashboard=await fetch(`http://127.0.0.1:${match[1]}/api/dashboard`);
 assert.equal(dashboard.status,200);
 assert.equal((await dashboard.json()).config.supervisor.session,createdID);
 await stop();
});

test('a run recreates a missing supervisor session before doing anything else',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-recreate-run-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 let createdDirectory,createdID;
 const api=http.createServer(async(request,response)=>{
  const url=new URL(request.url,'http://localhost');
  response.setHeader('content-type','application/json');
  if(url.pathname==='/api/session/stale-supervisor'){
   response.statusCode=404;response.end(JSON.stringify({error:'not found'}));return;
  }
  if(url.pathname==='/api/session'&&request.method==='POST'){
   createdDirectory=url.searchParams.get('directory');
   let body='';for await(const chunk of request)body+=chunk;createdID=JSON.parse(body).id;
   response.end(JSON.stringify({data:{id:createdID}}));return;
  }
  response.statusCode=404;response.end(JSON.stringify({error:'not found'}));
 });
 await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>api.close(resolve)));
 const configPath=path.join(root,'.nightshift','config.json');
 await fs.mkdir(path.dirname(configPath),{recursive:true});
 await fs.writeFile(configPath,JSON.stringify({
  server:{url:`http://127.0.0.1:${api.address().port}`},
  supervisor:{session:'stale-supervisor',directory:'.nightshift/supervisor'},
  stopAt:new Date(Date.now()+60*60000).toISOString(),
  pollMs:3000,
  watchdog:{idleGraceMs:3000,emptyResponseGraceMs:15000,busyNoProgressMs:900000,maxRecoveries:2},
  tasks:[]
 },null,2));
 const env={...process.env,NIGHTSHIFT_UI_PORT:'0'};
 delete env.NIGHTSHIFT_CONFIG;delete env.NIGHTSHIFT_STATE;delete env.NIGHTSHIFT_REPORT;delete env.NIGHTSHIFT_SERVER_URL;
 const result=await new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[cliPath,'run'],{cwd:root,env,stdio:['ignore','pipe','pipe']});
  let output='',errors='';
  child.stdout.on('data',chunk=>{output+=String(chunk);});
  child.stderr.on('data',chunk=>{errors+=String(chunk);});
  const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error(`child did not exit in time: ${output}${errors}`));},5000);
  child.on('close',code=>{clearTimeout(timer);resolve({code,output,errors});});
 });
 assert.equal(result.code,0,result.errors);
 assert.ok(result.output.includes('Recreated missing supervisor session: '+createdID));
 assert.match(result.output,/DRY RUN/);
 assert.equal(createdDirectory,path.join(root,'.nightshift','supervisor'));
 assert.equal(JSON.parse(await fs.readFile(configPath,'utf8')).supervisor.session,createdID);
});
