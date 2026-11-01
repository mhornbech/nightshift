#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import {validateConfig,loadState,report} from './core.js';
import {Nightshift} from './engine.js';
const command=process.argv[2]??'help';
const configPath=path.resolve(process.env.NIGHTSHIFT_CONFIG??'config.json');
const paths={state:path.resolve(process.env.NIGHTSHIFT_STATE??'.nightshift/state.json'),report:path.resolve(process.env.NIGHTSHIFT_REPORT??'.nightshift/handover.md')};
async function main(){
 if(command==='help'){console.log('Nightshift v0.2: check | status | once | run | report\nLive prompts require NIGHTSHIFT_LIVE=1.');return;}
 const config=validateConfig(JSON.parse(await fs.readFile(configPath,'utf8')));
 const ns=new Nightshift(config,paths);
 if(command==='check'){await ns.preflight();console.log('Preflight OK. No prompts sent.');return;}
 if(command==='status'||command==='report'){
  const output=report(config,await loadState(paths.state));
  if(command==='status')console.log(output);
  else{await fs.mkdir(path.dirname(paths.report),{recursive:true});await fs.writeFile(paths.report,output);console.log(paths.report);}
  return;
 }
 if(!['once','run'].includes(command))throw Error('Unknown command');
 if(process.env.NIGHTSHIFT_LIVE!=='1'){console.log('DRY RUN: set NIGHTSHIFT_LIVE=1 to send prompts');console.log(config.tasks.map(t=>`${t.id}: ${t.goal}`).join('\n'));return;}
 await ns.run({once:command==='once'});console.log('Handover: '+paths.report);
}
main().catch(e=>{console.error('Nightshift:',e.message);process.exitCode=1;});
