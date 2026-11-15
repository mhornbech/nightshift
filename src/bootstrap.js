import fs from 'node:fs/promises';
import path from 'node:path';
import {acquireLock} from './safety.js';
import {updateConfig,configConflict} from './config-store.js';

export function defaultConfig(){
 return {
  server:{url:'http://127.0.0.1:4096'},
  supervisor:{session:null,directory:'.nightshift/supervisor'},
  stopAt:null,
  pollMs:3000,
  watchdog:{idleGraceMs:3000,emptyResponseGraceMs:15000,busyNoProgressMs:900000,maxRecoveries:2,maxTaskResumes:2,interruptGraceMs:30000,sessionIdleMs:300000,settleAfterDeadlineMs:300000,handoverWaitIdleMs:300000,handoverBudgetMs:300000},
  tasks:[]
 };
}

const SUPERVISOR_TITLE='Nightshift Supervisor';


function isSessionMissing(error){
 return error?.status===404||/HTTP 404/.test(String(error?.message??''));
}

export async function initializeConfig(configPath,workspaceRoot,oc){
 await fs.mkdir(path.dirname(configPath),{recursive:true,mode:0o700});
 const unlock=await acquireLock(`${configPath}.init.lock`);
 try{
  try{return JSON.parse(await fs.readFile(configPath,'utf8'));}
  catch(error){if(error.code!=='ENOENT')throw error;}

  const config=defaultConfig();
  const supervisorDirectory=path.resolve(workspaceRoot,config.supervisor.directory);
  await fs.mkdir(supervisorDirectory,{recursive:true,mode:0o700});
  config.supervisor.session=(await oc.createSession(supervisorDirectory,SUPERVISOR_TITLE)).id;
  return await updateConfig(configPath,current=>current??config,{allowMissing:true});
 }finally{
  await unlock();
 }
}

export async function ensureSupervisorSession({config,configPath,workspaceRoot,oc}){
 const unlock=await acquireLock(`${configPath}.init.lock`);
 try{
  const supervisor=config.supervisor;
  const directory=path.resolve(workspaceRoot,supervisor?.directory??'.nightshift/supervisor');
  if(supervisor?.session){
   try{
    const session=await oc.session(supervisor.session,directory);
    if(session.location?.directory&&path.resolve(session.location.directory)!==directory)throw Error('Supervisor session belongs to a different directory; correct its assignment explicitly');
    return {created:false,session:supervisor.session};
   }catch(error){
    if(!isSessionMissing(error))throw error;
   }
  }
  await fs.mkdir(directory,{recursive:true,mode:0o700});
  config.supervisor={...supervisor,session:(await oc.createSession(directory,SUPERVISOR_TITLE)).id};
  await updateConfig(configPath,current=>{
   if((current.supervisor?.session??null)!==(supervisor?.session??null))throw configConflict('Supervisor assignment changed during session preparation');
   if(path.resolve(workspaceRoot,current.supervisor?.directory??'.nightshift/supervisor')!==directory)throw configConflict('Supervisor directory changed during session preparation');
   current.supervisor??={directory:'.nightshift/supervisor'};
   current.supervisor.session=config.supervisor.session;
  });
  return {created:true,session:config.supervisor.session};
 }finally{
  await unlock();
 }
}
