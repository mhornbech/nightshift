import fs from 'node:fs/promises';
import {Nightshift} from '../src/engine.js';
import {resolveConfigPaths,workspaceRootForConfig} from '../src/core.js';

const [configPath,point]=process.argv.slice(2);
const config=resolveConfigPaths(JSON.parse(await fs.readFile(configPath,'utf8')),workspaceRootForConfig(configPath));
const runtime=new Nightshift(config,{config:configPath});
async function stop(label){
 if(point!==label)return;
 console.log(label);await new Promise(()=>{});
}
const rename=fs.rename.bind(fs);
fs.rename=async(...args)=>{
 await rename(...args);
 if(args[1]!==configPath)return;
 const task=JSON.parse(await fs.readFile(configPath,'utf8')).tasks[0];
 if(task.directoryPreparation)await stop(task.directoryPreparation.inode?'folder_staged':'folder_reserved');
 if(task.sessionPreparation)await stop('session_reserved');
};
const lstat=fs.lstat.bind(fs);
fs.lstat=async(file,...options)=>{
 const info=await lstat(file,...options);
 if(file===config.tasks[0].directory&&info.isDirectory())await stop('folder_moved');
 return info;
};
const mkdir=fs.mkdir.bind(fs);
fs.mkdir=async(file,...options)=>{
 const result=await mkdir(file,...options);
 if(String(file).includes('/.nightshift-folder-'))await stop('folder_unrecorded');
 return result;
};
const create=runtime.oc.createSession.bind(runtime.oc);
runtime.oc.createSession=async(...args)=>{const session=await create(...args);await stop('session_created');return session;};
await runtime.ensureSession(config.tasks[0]);
console.log('prepared');
