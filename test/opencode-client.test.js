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
