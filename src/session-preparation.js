import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {updateConfig,configConflict} from './config-store.js';
import {workspaceRootForConfig} from './core.js';
import {acquireLock} from './lock.js';

export const missingSession=error=>error?.status===404||/HTTP 404/.test(error?.message??'');
export function reserveSession(directory,title,model){
 return {id:'ses_'+randomUUID().replaceAll('-',''),directory,title,...(model?{model}:{})};
}
function checkLocation(session,directory){
 if(session.location?.directory&&path.resolve(session.location.directory)!==directory)throw Error('Assigned OpenCode session belongs to a different project directory; reassign it explicitly');
}

// The reservation is durable before POST. After a lost acknowledgement, GET
// the same identity; never allocate a second session for an unfinished creation.
export async function prepareSession({entry,configPath,oc,title,model}){
 if(!configPath){
  entry.session=(await oc.createSession(entry.directory,title,model)).id;return;
 }
 const release=await acquireLock(configPath+'.prepare.lock',{waitMs:5000});
 try{
  const select=saved=>{
   const current=entry.id?saved.tasks.find(task=>task.id===entry.id):saved.supervisor;
   if(!current)throw configConflict('Task was removed during session preparation');
   if(path.resolve(workspaceRootForConfig(configPath),current.directory)!==entry.directory)throw configConflict('Project directory changed during session preparation');
   if((current.session??null)!==(entry.session??null))throw configConflict('Session assignment changed during session preparation');
   return current;
  };
  const saved=await updateConfig(configPath,config=>{
   const current=select(config);
   if(!current.sessionPreparation){
    current.sessionPreparation=reserveSession(entry.directory,title,model);
    current.session=current.sessionPreparation.id;
   }
  });
  const current=entry.id?saved.tasks.find(task=>task.id===entry.id):saved.supervisor;
  entry.session=current.session;entry.sessionPreparation=current.sessionPreparation;
  const pending=entry.sessionPreparation;
  if(pending.id!==entry.session||pending.directory!==entry.directory||!/^ses_[a-zA-Z0-9]+$/.test(pending.id))throw Error('Invalid saved session reservation');
  let native;
  if(oc.session){try{native=await oc.session(pending.id,entry.directory);}catch(error){if(!missingSession(error))throw error;}}
  if(!native)native=await oc.createSession(entry.directory,pending.title,pending.model,{id:pending.id});
  if(native.id!==pending.id)throw Error('OpenCode acknowledged a different session identity');
  checkLocation(native,entry.directory);
  await updateConfig(configPath,config=>{
   const current=select(config);
   if(current.sessionPreparation?.id!==pending.id)throw configConflict('Session reservation changed during preparation');
   delete current.sessionPreparation;
  });
  delete entry.sessionPreparation;
 }finally{await release();}
}
