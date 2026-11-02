import fs from 'node:fs/promises';
import path from 'node:path';
import {safeRead} from './safety.js';

// Collect before generation, including nested scopes even when files do not yet exist.
export async function projectInstructions(root){
 const files=[];
 let entries=0,bytes=0;
 async function visit(relative){
  const directory=path.join(root,relative);
  for(const entry of await fs.readdir(directory,{withFileTypes:true})){
   if(++entries>20000)throw Error('Project instruction scan exceeded 20000 entries; manual review required');
   const name=path.join(relative,entry.name);
   if(entry.name==='AGENTS.md'){
    const text=await safeRead(root,name);
    bytes+=Buffer.byteLength(text);
    if(bytes>96000)throw Error('Project instructions exceed review context budget; manual review required');
    files.push({path:name,text});
   }else if(entry.isDirectory()&&!['.git','node_modules','.nightshift','.venv','vendor'].includes(entry.name)){
    await visit(name);
   }
  }
 }
 await visit('');
 return files.sort((a,b)=>a.path.localeCompare(b.path));
}
