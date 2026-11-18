import fs from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual as same} from 'node:util';
import {acquireLock} from './lock.js';
import {writeJsonAtomic} from './storage.js';
import {resolveConfigPaths,validateConfig,workspaceRootForConfig} from './core.js';

export function configConflict(message){return Object.assign(Error(message),{status:409});}

export async function updateConfig(file,mutate,{allowMissing=false}={}){
 const release=await acquireLock(file+'.write.lock',{waitMs:5000});
 try{
  let current;
  try{current=JSON.parse(await fs.readFile(file,'utf8'));}
  catch(error){if(!allowMissing||error.code!=='ENOENT')throw error;current=null;}
  const next=await mutate(current)??current;
  validateConfig(resolveConfigPaths(next,workspaceRootForConfig(file)));
  await writeJsonAtomic(file,next);
  return next;
 }finally{await release();}
}

// Apply only the user's changed fields to the latest file. A runtime session
// assignment and an unrelated task/settings edit must not erase each other.
// Conflicting edits to the same field are rejected instead of picking a winner.
export function mergeDashboardConfig(raw,base,next,root){
 const current=validateConfig(resolveConfigPaths(raw,root));
 const set=(target,key,before,after,label)=>{
  if(same(before,after))return;
  if(!same(target[key],before)&&!same(target[key],after))throw configConflict(`Configuration changed concurrently: ${label}. Reload before saving.`);
  if(after===undefined)delete target[key];else target[key]=structuredClone(after);
 };
 for(const key of ['defaultModel','stopAt']){
  // Omitted optional settings and null have the same meaning.
  if(!same(base[key]??null,next[key]??null)){
   if(!same(current[key]??null,base[key]??null)&&!same(current[key]??null,next[key]??null))throw configConflict(`Configuration changed concurrently: ${key}. Reload before saving.`);
   current[key]=next[key]??null;
  }
 }
 const merged=new Map(current.tasks.map(task=>[task.id,task]));
 for(const previous of base.tasks){
  const updated=next.tasks.find(task=>task.id===previous.id),latest=merged.get(previous.id);
  if(!updated){
   if(latest&&!same(latest,previous))throw configConflict(`Task ${previous.id} changed before deletion. Reload before deleting.`);
   merged.delete(previous.id);continue;
  }
  if(same(previous,updated))continue;
  if(!latest)throw configConflict(`Task ${previous.id} was removed before saving.`);
  for(const key of ['title','directory','projectRoot','goal','priority','minMinutes','maxMinutes','maxIterations','session','createDirectory','model'])set(latest,key,previous[key],updated[key],`${previous.id}.${key}`);
 }
 for(const added of next.tasks.filter(task=>!base.tasks.some(previous=>previous.id===task.id))){
  if(merged.has(added.id))throw configConflict(`Task ${added.id} was created concurrently.`);
  merged.set(added.id,structuredClone(added));
 }
 let tasks=[...merged.values()];
 const beforeOrder=base.tasks.map(task=>task.id),nextOrder=next.tasks.map(task=>task.id);
 if(beforeOrder.length===nextOrder.length&&beforeOrder.every(id=>nextOrder.includes(id))&&!same(beforeOrder,nextOrder)){
  tasks=[...nextOrder.map(id=>merged.get(id)),...tasks.filter(task=>!nextOrder.includes(task.id))];
 }
 const result={...raw,defaultModel:current.defaultModel??null,stopAt:current.stopAt??null,tasks:tasks.map(task=>({...task,directory:task.directory===root||task.directory.startsWith(root+path.sep)?path.relative(root,task.directory)||'.':task.directory}))};
 delete result.projectsRoot;
 return result;
}
