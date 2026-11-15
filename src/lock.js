import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const worker=fileURLToPath(import.meta.url);
const releasing=new Map();
async function identity(pid){
 const [stat,bootId]=await Promise.all([fs.readFile(`/proc/${pid}/stat`,'utf8'),fs.readFile('/proc/sys/kernel/random/boot_id','utf8')]);
 return {pid,startTime:stat.slice(stat.lastIndexOf(')')+2).trim().split(/\s+/)[19],bootId:bootId.trim()};
}
async function ownerAlive(owner){
 if(!Number.isSafeInteger(owner.pid)||owner.pid<=0)throw Error('Lock exists with an unknown owner; inspect it before removal');
 try{
  const current=await identity(owner.pid);
  return (!owner.startTime||current.startTime===owner.startTime)&&(!owner.bootId||current.bootId===owner.bootId);
 }catch(error){if(error.code==='ENOENT')return false;throw error;}
}

// The persistent .lease inode is never unlinked. flock serializes acquisition
// and recovery of the human-readable owner file, including competing starters.
// stdin EOF releases the lease when the owning Node process crashes or exits.
export async function acquireLock(file,{waitMs=0}={}){
 await releasing.get(file);
 await fs.mkdir(path.dirname(file),{recursive:true});
 const owner={...await identity(process.pid),token:randomUUID(),created:new Date().toISOString()};
 const env={...process.env};delete env.NODE_TEST_CONTEXT;
 const child=spawn('flock',[...(waitMs>0?['--timeout',String(waitMs/1000)]:['--nonblock']),'--no-fork',file+'.lease',process.execPath,worker,'--hold-lock',file,JSON.stringify(owner)],{stdio:['pipe','pipe','pipe'],env});
 let errors='',ready=false;
 child.stderr.setEncoding('utf8').on('data',chunk=>{errors=(errors+chunk).slice(-2000);});
 const ended=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
 try{await new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>{child.kill('SIGTERM');reject(Error('Timed out acquiring local process lock'));},10000);
  child.once('error',error=>{clearTimeout(timeout);reject(Error(`Cannot acquire local lock (Linux flock is required): ${error.message}`));});
  child.stdout.once('data',chunk=>{
   if(String(chunk).trim()==='LOCKED'){ready=true;clearTimeout(timeout);resolve();}
  });
  child.once('close',()=>{clearTimeout(timeout);if(!ready)reject(Error(errors.trim()||'Lock exists; another Nightshift process owns it'));});
 });}catch(error){
  // A helper can die after writing our owner record but before signalling
  // readiness. No lease was handed to the caller; do not strand a live PID.
  if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');
  await ended;
  try{
   const saved=JSON.parse(await fs.readFile(file,'utf8'));
   if(saved.token===owner.token)await fs.unlink(file);
  }catch(cleanupError){if(cleanupError.code!=='ENOENT')error.message+=`; lock cleanup: ${cleanupError.message}`;}
  throw error;
 }
 let released=false;
 return async()=>{
  if(released)return;
  released=true;
  const release=(async()=>{
   child.stdin.end();
   const result=await ended;
   if(result.code!==0)throw Error(errors.trim()||'Local lock holder exited unexpectedly');
  })();
  releasing.set(file,release);
  try{await release;}finally{releasing.delete(file);}
 };
}

async function hold(file,owner){
 try{
  const previous=JSON.parse(await fs.readFile(file,'utf8'));
  if(await ownerAlive(previous))throw Error('Lock exists; its original Nightshift process is still alive');
 }catch(error){
  if(error.code!=='ENOENT'){
   if(error instanceof SyntaxError)throw Error('Lock exists with invalid owner metadata; inspect it before removal');
   throw error;
  }
 }
 // An orphaned launcher must not claim ownership on behalf of a dead process.
 if(!await ownerAlive(owner))throw Error('Nightshift owner exited before lock acquisition');
 const temporary=file+'.'+owner.token+'.tmp';
 await fs.writeFile(temporary,JSON.stringify(owner),{mode:0o600,flag:'wx'});
 await fs.rename(temporary,file);
 process.stdout.write('LOCKED\n');
 process.stdin.resume();
 process.stdin.once('end',async()=>{
  try{
   const current=JSON.parse(await fs.readFile(file,'utf8'));
   if(current.token!==owner.token)throw Error('Local lock ownership changed unexpectedly');
   await fs.unlink(file);
  }catch(error){console.error(error.message);process.exitCode=1;}
 });
}
if(process.argv[1]===worker&&process.argv[2]==='--hold-lock'){
 hold(process.argv[3],JSON.parse(process.argv[4])).catch(error=>{console.error(error.message);process.exitCode=1;});
}
