import fs from 'node:fs/promises';
import path from 'node:path';
import {workspaceRootForConfig} from './core.js';

export async function prepareTaskDirectory(task,configPath){
 if(!task.createDirectory)return;
 if(!configPath)throw Error('New task folders require a config path');
 const workspace=workspaceRootForConfig(configPath);
 const root=await fs.realpath(workspace);
 if(path.dirname(task.directory)!==workspace||!/^([a-z0-9]+-)*[a-z0-9]+$/.test(path.basename(task.directory)))throw Error('Invalid new task directory');
 // Exclusive creation also refuses symlinks and collisions introduced after saving.
 await fs.mkdir(path.join(root,path.basename(task.directory)),{mode:0o700});
 const saved=JSON.parse(await fs.readFile(configPath,'utf8'));
 const current=saved.tasks.find(item=>item.id===task.id);
 if(!current)throw Error('Task was removed before folder creation');
 delete current.createDirectory;
 const temporary=`${configPath}.${process.pid}.directory.tmp`;
 await fs.writeFile(temporary,JSON.stringify(saved,null,2),{mode:0o600});
 await fs.rename(temporary,configPath);
 delete task.createDirectory;
}
