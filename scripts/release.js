import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const manifest=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
const releaseDirectory=path.resolve(process.env.NIGHTSHIFT_RELEASE_DIR??path.join(root,'releases'));
const archiveName=`${manifest.name.replace(/^@/,'').replace('/','-')}-${manifest.version}.tgz`;
const archivePath=path.join(releaseDirectory,archiveName);

try{
 await fs.access(archivePath);
 throw Error(`Release archive already exists; refusing to overwrite: ${archivePath}`);
}catch(error){
 if(error.code!=='ENOENT')throw error;
}

await fs.mkdir(releaseDirectory,{recursive:true});

for(const args of [['pack','--pack-destination',releaseDirectory]]){
 const result=spawnSync('npm',args,{cwd:root,stdio:'inherit'});
 if(result.error)throw result.error;
 if(result.status!==0)throw Error(`npm ${args.join(' ')} failed with exit code ${result.status}`);
}

await fs.access(archivePath);
console.log(`Release snapshot created: ${archivePath}`);
console.log(`Install or update with: npm install --global ${archivePath}`);
