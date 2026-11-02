import fs from 'node:fs/promises';
import path from 'node:path';
import {acquireLock} from './safety.js';

export function defaultConfig(){
 return {
  server:{url:'http://127.0.0.1:4096'},
  supervisor:{session:null,directory:'.nightshift/supervisor'},
  maxRunMinutes:1440,
  pollMs:3000,
  watchdog:{idleGraceMs:3000,emptyResponseGraceMs:15000,busyNoProgressMs:900000,maxRecoveries:2},
  tasks:[]
 };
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
  const session=await oc.createSession(supervisorDirectory,'Nightshift Supervisor');
  config.supervisor.session=session.id;

  const temporary=`${configPath}.${process.pid}.tmp`;
  try{
   await fs.writeFile(temporary,JSON.stringify(config,null,2)+'\n',{mode:0o600,flag:'wx'});
   await fs.rename(temporary,configPath);
  }finally{
   await fs.rm(temporary,{force:true});
  }
  return config;
 }finally{
  await unlock();
 }
}
