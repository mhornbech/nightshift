import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {ensureSupervisorSession,initializeConfig} from '../src/bootstrap.js';

test('first-run supervisor creation with a lost ACK is recovered using the saved native identity',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-initialization-recovery-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const configPath=path.join(root,'.nightshift','config.json');let created,posts=0;
 const oc={
  session:async id=>{if(created?.id===id)return created;throw Object.assign(Error('missing'),{status:404});},
  createSession:async(directory,title,model,options)=>{posts++;created={id:options.id,location:{directory}};throw Error('lost ACK');}
 };
 await assert.rejects(initializeConfig(configPath,root,oc),/lost ACK/);
 const config=JSON.parse(await fs.readFile(configPath,'utf8'));assert.equal(config.supervisor.session,created.id);
 const result=await ensureSupervisorSession({config,configPath,workspaceRoot:root,oc});
 assert.equal(result.session,created.id);assert.equal(posts,1);
 assert.equal(JSON.parse(await fs.readFile(configPath,'utf8')).supervisor.sessionPreparation,undefined);
});
