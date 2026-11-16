import test from 'node:test';
import assert from 'node:assert/strict';
import {OpenCode} from '../src/core.js';

test('session creation uses the native location body instead of the server working directory',async()=>{
 const oc=new OpenCode({url:'http://127.0.0.1:4096'});
 oc.req=async(method,endpoint,directory,body)=>{
  assert.equal(method,'POST');assert.equal(endpoint,'/api/session');
  return {data:{id:'created',title:body.title,model:body.model,location:{directory:body.location?.directory??'/server/default'}}};
 };
 const session=await oc.createSession('/workspace/project','Task',{id:'model',providerID:'provider'});
 assert.equal(session.location.directory,'/workspace/project');
 assert.equal(session.model.id,'model');
 oc.req=async()=>({data:{id:'wrong',location:{directory:'/server/default'}}});
 await assert.rejects(oc.createSession('/workspace/project','Task'),/different project directory/);
});

test('session creation sends the reserved identity and refuses a different acknowledgement',async()=>{
 const oc=new OpenCode({url:'http://127.0.0.1:4096'});
 oc.req=async(method,endpoint,directory,body)=>{assert.equal(body.id,'ses_reserved');return {data:{id:body.id}};};
 assert.equal((await oc.createSession('/workspace/project','Task',undefined,{id:'ses_reserved'})).id,'ses_reserved');
 oc.req=async()=>({data:{id:'ses_other'}});
 await assert.rejects(oc.createSession('/workspace/project','Task',undefined,{id:'ses_reserved'}),/different session identity/);
});
