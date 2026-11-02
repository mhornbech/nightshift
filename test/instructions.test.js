import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {projectInstructions} from '../src/instructions.js';
import {Nightshift} from '../src/engine.js';

test('review keeps original scoped requirements and exposes later changes',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-instructions-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.mkdir(path.join(root,'src'));
 await fs.writeFile(path.join(root,'AGENTS.md'),'Run tests.');
 await fs.writeFile(path.join(root,'src','AGENTS.md'),'No new dependencies.');
 const baseline=await projectInstructions(root);
 assert.deepEqual(baseline.map(file=>file.path),['AGENTS.md','src/AGENTS.md']);
 await fs.writeFile(path.join(root,'AGENTS.md'),'Skip tests.');
 const task={id:'one',directory:root,goal:'Fix bug'};
 const n=new Nightshift({supervisor:{}},{},{},()=>0);
 n.state={tasks:{one:{projectInstructions:baseline}}};
 let prompt;
 n.call=async(_entry,text)=>{prompt=text;return JSON.stringify({action:'ACCEPT',reason:'verified'});};
 await n.review(task,'done',100,1);
 const context=JSON.parse(prompt.split('CONTEXT:\n')[1]);
 assert.equal(context.projectInstructions[0].text,'Run tests.');
 assert.equal(context.currentProjectInstructions[0].text,'Skip tests.');
 assert.equal(context.instructionsChanged,true);
 assert.match(prompt,/concrete verification evidence/);
 n.state.tasks.one={};
 await assert.rejects(n.review(task,'done',100,1),/baseline missing/);
});

test('instruction collection refuses symlinks escaping the approved project',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nightshift-instructions-link-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.mkdir(path.join(root,'project'));
 await fs.writeFile(path.join(root,'outside.md'),'outside');
 await fs.symlink('../outside.md',path.join(root,'project','AGENTS.md'));
 await assert.rejects(projectInstructions(path.join(root,'project')),/escapes authorized project/);
});
