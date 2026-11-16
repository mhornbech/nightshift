import fs from 'node:fs/promises';
import path from 'node:path';
import {acquireLock} from './safety.js';
import {updateConfig} from './config-store.js';
import {prepareSession,reserveSession} from './session-preparation.js';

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
  config.supervisor.sessionPreparation=reserveSession(supervisorDirectory,SUPERVISOR_TITLE);
  config.supervisor.session=config.supervisor.sessionPreparation.id;
  const saved=await updateConfig(configPath,current=>current??config,{allowMissing:true});
  if(saved.supervisor.sessionPreparation){
   const entry={...saved.supervisor,directory:supervisorDirectory};
   await prepareSession({entry,configPath,oc,title:SUPERVISOR_TITLE});
   saved.supervisor.session=entry.session;delete saved.supervisor.sessionPreparation;
  }
  return saved;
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
    if(!supervisor.sessionPreparation)return {created:false,session:supervisor.session};
   }catch(error){
    if(!isSessionMissing(error))throw error;
   }
  }
  await fs.mkdir(directory,{recursive:true,mode:0o700});
  const entry={...supervisor,directory};
  await prepareSession({entry,configPath,oc,title:SUPERVISOR_TITLE});
  config.supervisor={...supervisor,session:entry.session};delete config.supervisor.sessionPreparation;
  return {created:true,session:config.supervisor.session};
 }finally{
  await unlock();
 }
}
