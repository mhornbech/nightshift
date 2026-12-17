import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));

test('npm pack contains the executable and runtime modules but not development files',()=>{
 const result=spawnSync('npm',['pack','--dry-run','--json'],{cwd:root,encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 const response=JSON.parse(result.stdout);
 const packed=Array.isArray(response)?response[0]:response[Object.keys(response)[0]];
 const files=new Set(packed.files.map(file=>file.path));
 assert.ok(files.has('src/cli.js'));
 assert.ok(files.has('src/bootstrap.js'));
 assert.ok(files.has('src/web.js'));
 assert.ok(files.has('README.md'));
 assert.ok(files.has('DOCS.md'));
 assert.ok(![...files].some(file=>file.startsWith('test/')));
 assert.ok(!files.has('AGENTS.md'));
});

test('release builds an installable versioned snapshot and refuses to overwrite it',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-release-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const manifest=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
 const releaseDirectory=path.join(directory,'nested','releases');
 const env={...process.env,NIGHTSHIFT_RELEASE_DIR:releaseDirectory};
 const built=spawnSync(process.execPath,['scripts/release.js'],{cwd:root,encoding:'utf8',env,timeout:120000});
 assert.equal(built.status,0,built.stdout+'\n'+built.stderr);
 const archive=path.join(releaseDirectory,`${manifest.name.replace(/^@/,'').replace('/','-')}-${manifest.version}.tgz`);
 await fs.access(archive);

 const prefix=path.join(directory,'install');
 const installed=spawnSync('npm',['install','--global','--prefix',prefix,archive],{cwd:root,encoding:'utf8',timeout:120000});
 assert.equal(installed.status,0,installed.stdout+'\n'+installed.stderr);
 const executable=path.join(prefix,'bin','nightshift');
 const version=spawnSync(executable,['--version'],{cwd:directory,encoding:'utf8'});
 assert.equal(version.status,0,version.stderr);
 assert.equal(version.stdout,`nightshift ${manifest.version}\n`);

 const rebuild=spawnSync(process.execPath,['scripts/release.js'],{cwd:root,encoding:'utf8',env,timeout:120000});
 assert.notEqual(rebuild.status,0);
 assert.match(rebuild.stderr,/refusing to overwrite/i);
});
