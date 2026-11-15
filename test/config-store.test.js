import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {updateConfig,mergeDashboardConfig} from '../src/config-store.js';
import {resolveConfigPaths} from '../src/core.js';

async function setup(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-config-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'config.json');
 const raw={server:{url:'http://localhost:4096'},supervisor:{session:'sup',directory:'supervisor'},custom:'preserve me',tasks:[{id:'a',directory:'project',goal:'Original task',session:null,priority:1}]};
 await fs.writeFile(file,JSON.stringify(raw));
 return {root,file,raw,base:resolveConfigPaths(raw,root),read:async()=>JSON.parse(await fs.readFile(file,'utf8'))};
}

test('concurrent runtime session assignment and stale dashboard edit preserve each other',async t=>{
 const h=await setup(t),next=structuredClone(h.base);
 next.tasks[0].goal='Edited task';
 await Promise.all([
  updateConfig(h.file,async current=>{await new Promise(resolve=>setTimeout(resolve,40));current.tasks[0].session='new-native-session';}),
  updateConfig(h.file,current=>mergeDashboardConfig(current,h.base,next,h.root))
 ]);
 const saved=await h.read();
 assert.equal(saved.tasks[0].session,'new-native-session');
 assert.equal(saved.tasks[0].goal,'Edited task');
 assert.equal(saved.custom,'preserve me');
});

test('saving one setting does not erase a concurrently saved setting or new task',async t=>{
 const h=await setup(t),next=structuredClone(h.base);
 next.stopAt='2030-01-01T10:00:00Z';
 await updateConfig(h.file,current=>{
  current.defaultModel={id:'chosen',providerID:'provider'};
  current.tasks.push({id:'b',directory:'other',goal:'Added independently',priority:2});
 });
 await updateConfig(h.file,current=>mergeDashboardConfig(current,h.base,next,h.root));
 const saved=await h.read();
 assert.equal(saved.stopAt,next.stopAt);assert.equal(saved.defaultModel.id,'chosen');
 assert.deepEqual(saved.tasks.map(task=>task.id),['a','b']);
});

test('same-field conflicts and stale deletions fail without overwriting the latest config',async t=>{
 const h=await setup(t),next=structuredClone(h.base);next.tasks[0].goal='Other edit';
 await updateConfig(h.file,current=>{current.tasks[0].goal='Latest edit';});
 const before=await h.read();
 await assert.rejects(updateConfig(h.file,current=>mergeDashboardConfig(current,h.base,next,h.root)),error=>error.status===409);
 next.tasks=[];
 await assert.rejects(updateConfig(h.file,current=>mergeDashboardConfig(current,h.base,next,h.root)),/changed before deletion/);
 assert.deepEqual(await h.read(),before);
});

test('dashboard edits preserve task fields that the dashboard does not expose',async t=>{
 const h=await setup(t);
 await updateConfig(h.file,current=>{current.tasks[0].type='investigation';current.tasks[0].custom={keep:true};});
 const base=resolveConfigPaths(await h.read(),h.root),next=structuredClone(base);
 delete next.tasks[0].type;delete next.tasks[0].custom;next.tasks[0].title='New title';
 await updateConfig(h.file,current=>mergeDashboardConfig(current,base,next,h.root));
 const task=(await h.read()).tasks[0];
 assert.equal(task.title,'New title');assert.equal(task.type,'investigation');assert.deepEqual(task.custom,{keep:true});
});
