import fs from 'node:fs/promises';
import path from 'node:path';
import {workspaceRootForConfig} from './core.js';
import {updateConfig,configConflict} from './config-store.js';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {acquireLock} from './lock.js';

const move=promisify(execFile);
const collision=()=>Object.assign(Error('New task directory already exists or has changed'),{code:'EEXIST'});
async function stat(file){try{return await fs.lstat(file,{bigint:true});}catch(error){if(error.code==='ENOENT')return null;throw error;}}
async function syncDirectory(file){const handle=await fs.open(file,'r');try{await handle.sync();}finally{await handle.close();}}

export async function prepareTaskDirectory(task,configPath){
 if(!task.createDirectory)return;
 if(!configPath)throw Error('New task folders require a config path');
 const workspace=task.projectRoot??workspaceRootForConfig(configPath);
 const root=await fs.realpath(workspace);
 if(path.dirname(task.directory)!==workspace||!/^([a-z0-9]+-)*[a-z0-9]+$/.test(path.basename(task.directory)))throw Error('Invalid new task directory');
 const release=await acquireLock(configPath+'.directory.lock',{waitMs:5000});
 try{
  const target=path.join(root,path.basename(task.directory));
  const select=saved=>{
   const current=saved.tasks.find(item=>item.id===task.id);
   if(!current)throw configConflict('Task was removed before folder creation');
   if(path.resolve(workspace,current.directory)!==task.directory)throw configConflict('Task directory changed during folder creation');
   return current;
  };
  const saved=await updateConfig(configPath,config=>{
   const current=select(config);
   if(!current.createDirectory)return;
   current.directoryPreparation??={token:randomUUID(),directory:task.directory};
  });
  const current=select(saved);
  if(!current.createDirectory){delete task.createDirectory;delete task.directoryPreparation;return;}
  const pending=current.directoryPreparation;
  if(!/^[a-f0-9-]{36}$/.test(pending.token)||pending.directory!==task.directory)throw Error('Invalid saved folder reservation');
  const staging=path.join(root,'.nightshift-folder-'+pending.token);
  const matches=info=>info?.isDirectory()&&String(info.dev)===pending.device&&String(info.ino)===pending.inode;
  let destination=await stat(target);
  if(destination&&!matches(destination))throw collision();
  if(!destination){
   // Only the journal's unpredictable private staging name may be reclaimed.
   await fs.mkdir(staging,{mode:0o700}).catch(error=>{if(error.code!=='EEXIST')throw error;});
   const info=await fs.lstat(staging,{bigint:true});
   if(!info.isDirectory()||(pending.inode&&!matches(info)))throw collision();
   pending.device=String(info.dev);pending.inode=String(info.ino);
   await syncDirectory(staging);await syncDirectory(root);
   await updateConfig(configPath,config=>{
    const current=select(config);
    if(current.directoryPreparation?.token!==pending.token)throw configConflict('Folder reservation changed during creation');
    current.directoryPreparation=pending;
   });
   // GNU mv uses a no-replace rename on Linux. A racing collision is never
   // overwritten; mv's successful no-op is detected by checking the inode.
   await move('mv',['--no-clobber','--no-target-directory','--',staging,target]);
   destination=await fs.lstat(target,{bigint:true});
   if(!matches(destination))throw collision();
  }
  await syncDirectory(root);
  await updateConfig(configPath,config=>{
   const current=select(config);
   if(current.directoryPreparation?.token!==pending.token)throw configConflict('Folder reservation changed during creation');
   delete current.createDirectory;delete current.directoryPreparation;
  });
  delete task.createDirectory;delete task.directoryPreparation;
 }finally{await release();}
}
