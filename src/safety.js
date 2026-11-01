import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';

const MAX_READ=24000;
export async function safeRead(root, relative){
  if(typeof relative!=='string'||!relative||path.isAbsolute(relative)||relative.includes('\0')) throw Error('Invalid relative path');
  const base=await fs.realpath(root);
  const target=await fs.realpath(path.resolve(base,relative));
  if(target!==base&&!target.startsWith(base+path.sep))throw Error('Path escapes authorized project');
  const st=await fs.stat(target);
  if(!st.isFile())throw Error('Not a regular file');
  if(st.size>MAX_READ)throw Error('File too large for read-only inspection');
  const b=await fs.readFile(target);
  if(b.includes(0))throw Error('Binary file');
  return b.toString('utf8');
}
export async function safeList(root,relative='.'){
  const base=await fs.realpath(root);
  if(typeof relative!=='string'||path.isAbsolute(relative)||relative.includes('\0'))throw Error('Invalid relative path');
  const target=await fs.realpath(path.resolve(base,relative));
  if(target!==base&&!target.startsWith(base+path.sep))throw Error('Path escapes authorized project');
  const st=await fs.stat(target);if(!st.isDirectory())throw Error('Not directory');
  const entries=await fs.readdir(target,{withFileTypes:true});
  return entries.filter(e=>!['.git','node_modules','.env'].includes(e.name)).slice(0,150).map(e=>({name:e.name,type:e.isDirectory()?'directory':e.isFile()?'file':'other'}));
}
export function validateReadRequest(x){
  if(!x||typeof x!=='object'||!['READ_FILE','LIST_DIR','GIT_DIFF','SESSION_HISTORY'].includes(x.action))throw Error('Unsupported read action');
  if(['READ_FILE','LIST_DIR'].includes(x.action)&&typeof x.path!=='string')throw Error('path required');
  return x;
}
export async function acquireLock(file){
  await fs.mkdir(path.dirname(file),{recursive:true});
  const h=await fs.open(file,'wx',0o600).catch(e=>{if(e.code==='EEXIST')throw Error('Lock exists; inspect and remove only after confirming no Nightshift process is running');throw e;});
  await h.writeFile(JSON.stringify({pid:process.pid,created:new Date().toISOString()}));
  return async()=>{await h.close();await fs.unlink(file);};
}
export function runGit(root,args){
  return new Promise((resolve,reject)=>{
    const p=spawn('git',['-C',root,'--no-pager',...args],{stdio:['ignore','pipe','pipe'],env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0',LC_ALL:'C'}});
    let out='',err='';const cap=(s,v)=>s.length<MAX_READ?s+v.slice(0,MAX_READ-s.length):s;
    p.stdout.on('data',b=>out=cap(out,b.toString()));p.stderr.on('data',b=>err=cap(err,b.toString()));
    const timer=setTimeout(()=>p.kill('SIGKILL'),10000);
    p.on('error',e=>{clearTimeout(timer);reject(e)});
    p.on('close',code=>{clearTimeout(timer);code===0?resolve(out):reject(Error(err||`git exited ${code}`));});
  });
}
export async function evidence(root){
  try{
    await runGit(root,['rev-parse','--show-toplevel']);
  }catch(error){
    if(error instanceof Error&&/fatal: not a git repository/i.test(error.message)){
      return {repository:false,note:'This project is not a Git repository; status, diff, and commit history are unavailable.'};
    }
    throw error;
  }
  const [status,diff,log]=await Promise.all([
    runGit(root,['status','--short']),runGit(root,['diff','--no-ext-diff','--','.' ]),runGit(root,['log','-3','--format=%h %s'])
  ]);
  return {repository:true,status,diff,log};
}
