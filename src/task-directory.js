import fs from 'node:fs/promises';
import path from 'node:path';
import {workspaceRootForConfig} from './core.js';
import {updateConfig,configConflict} from './config-store.js';

export async function prepareTaskDirectory(task,configPath){
 if(!task.createDirectory)return;
 if(!configPath)throw Error('New task folders require a config path');
 const workspace=workspaceRootForConfig(configPath);
 const root=await fs.realpath(workspace);
 if(path.dirname(task.directory)!==workspace||!/^([a-z0-9]+-)*[a-z0-9]+$/.test(path.basename(task.directory)))throw Error('Invalid new task directory');
 // Exclusive creation also refuses symlinks and collisions introduced after saving.
 await fs.mkdir(path.join(root,path.basename(task.directory)),{mode:0o700});
 await updateConfig(configPath,saved=>{
  const current=saved.tasks.find(item=>item.id===task.id);
  if(!current)throw configConflict('Task was removed before folder creation');
  if(path.resolve(workspace,current.directory)!==task.directory)throw configConflict('Task directory changed during folder creation');
  delete current.createDirectory;
 });
 delete task.createDirectory;
}
