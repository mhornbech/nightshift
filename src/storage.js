import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

export async function writeJsonAtomic(file,value){
 await fs.mkdir(path.dirname(file),{recursive:true});
 const temporary=file+'.'+randomUUID()+'.tmp';
 try{
  const handle=await fs.open(temporary,'wx',0o600);
  try{await handle.writeFile(JSON.stringify(value,null,2));await handle.sync();}
  finally{await handle.close();}
  await fs.rename(temporary,file);
  const directory=await fs.open(path.dirname(file),'r');
  try{await directory.sync();}finally{await directory.close();}
 }finally{await fs.rm(temporary,{force:true});}
}
