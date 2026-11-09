#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {OpenCode,validateConfig,resolveConfigPaths,workspaceRootForConfig,loadState,report,startNewRun} from './core.js';
import {Nightshift} from './engine.js';
import {createDashboardServer,startOpenCodeServer} from './web.js';
import {ensureSupervisorSession,initializeConfig} from './bootstrap.js';
const command=process.argv[2]??'ui';
const configPath=path.resolve(process.env.NIGHTSHIFT_CONFIG??'.nightshift/config.json');
const statePath=path.resolve(process.env.NIGHTSHIFT_STATE??'.nightshift/state.json');
const paths={config:configPath,state:statePath,report:path.resolve(process.env.NIGHTSHIFT_REPORT??'.nightshift/handover.md'),taskEdits:`${statePath}.task-edits`};
let taskEditHandler;
let pendingTaskEditSignals=0;
process.on('SIGUSR1',()=>{
 if(taskEditHandler)taskEditHandler();
 else pendingTaskEditSignals++;
});

function watchTaskEdits(ns){
 let processing=Promise.resolve();
 taskEditHandler=()=>{
  processing=processing.then(async()=>{
   await ns.ready;
   let files;
   try{files=(await fs.readdir(paths.taskEdits)).filter(file=>file.endsWith('.json')).sort();}
   catch(error){if(error.code==='ENOENT')return;throw error;}
   for(const file of files){
    const commandData=JSON.parse(await fs.readFile(path.join(paths.taskEdits,file),'utf8'));
    const latestData=JSON.parse(await fs.readFile(configPath,'utf8'));
    if(process.env.NIGHTSHIFT_SERVER_URL)latestData.server.url=process.env.NIGHTSHIFT_SERVER_URL;
    const latest=validateConfig(resolveConfigPaths(latestData,workspaceRootForConfig(configPath)));
    const task=latest.tasks.find(item=>item.id===commandData.taskId);
    if(commandData.action==='sync'){ns.config.defaultModel=latest.defaultModel;ns.config.stopAt=latest.stopAt??null;ns.config.tasks=latest.tasks.map(updated=>{const current=ns.config.tasks.find(task=>task.id===updated.id);return current?Object.assign(current,updated):updated;});await fs.rm(path.join(paths.taskEdits,file));continue;}
    if(!task) {await fs.rm(path.join(paths.taskEdits,file));continue;}
    if(commandData.action==='restart')await ns.requestTaskRestart(commandData.taskId);
    else await ns.applyTaskEdit(commandData.taskId,task);
    await fs.rm(path.join(paths.taskEdits,file));
   }
  }).catch(error=>console.error('Nightshift task edit:',error.message));
 };
 while(pendingTaskEditSignals>0){pendingTaskEditSignals--;taskEditHandler();}
}
async function main(){
 const packageData=JSON.parse(await fs.readFile(new URL('../package.json',import.meta.url),'utf8'));
 if(process.argv.slice(2).some(argument=>argument==='--version'||argument==='-v')){console.log(`nightshift ${packageData.version}`);return;}
 if(command==='help'||command==='--help'||command==='-h'){console.log(`Nightshift ${packageData.version}: ui | check | status | once | run | new-run | report\nWith no command, initialize this workspace and start the dashboard.\nLive prompts require NIGHTSHIFT_LIVE=1.`);return;}
 let openCodeServer;
 let configData;
 let supervisorCreated=false;
 try{configData=JSON.parse(await fs.readFile(configPath,'utf8'));}
 catch(error){
  if(error.code!=='ENOENT'||command!=='ui')throw error;
  const requestedPort=Number(process.env.NIGHTSHIFT_UI_PORT??4173);
  if(!Number.isInteger(requestedPort)||requestedPort<0||requestedPort>65535)throw Error('UI port must be an integer between 0 and 65535');
  const defaults={server:{url:process.env.NIGHTSHIFT_SERVER_URL??'http://127.0.0.1:4096'}};
  openCodeServer=await startOpenCodeServer(defaults.server);
  try{
   const serverConfig={...defaults.server,url:openCodeServer.url};
   if(openCodeServer.password)serverConfig.password=openCodeServer.password;
   configData=await initializeConfig(configPath,workspaceRootForConfig(configPath),new OpenCode(serverConfig));
  }catch(initializationError){
   await openCodeServer.stop();
   throw initializationError;
  }
  supervisorCreated=true;
  console.log(`Initialized workspace configuration: ${configPath}`);
  console.log(`Created supervisor session: ${configData.supervisor.session}`);
 }
 if(process.env.NIGHTSHIFT_SERVER_URL)configData.server.url=process.env.NIGHTSHIFT_SERVER_URL;
 const workspaceRoot=workspaceRootForConfig(configPath);
 let uiPort;
 if(command==='ui'){
  uiPort=Number(process.env.NIGHTSHIFT_UI_PORT??configData.ui?.port??4173);
  if(!Number.isInteger(uiPort)||uiPort<0||uiPort>65535)throw Error('UI port must be an integer between 0 and 65535');
  openCodeServer??=await startOpenCodeServer(configData.server);
  configData.server.url=openCodeServer.url;
  if(openCodeServer.password)configData.server.password=openCodeServer.password;
 }
 if(!supervisorCreated&&['ui','check','once','run'].includes(command)){
  let ensured;
  try{
   ensured=await ensureSupervisorSession({config:configData,configPath,workspaceRoot,oc:new OpenCode(configData.server)});
  }catch(error){
   await openCodeServer?.stop();
   throw error;
  }
  if(ensured.created)console.log(`Recreated missing supervisor session: ${ensured.session}`);
 }
 const config=validateConfig(resolveConfigPaths(configData,workspaceRoot));
 const ns=new Nightshift(config,paths);
 if(command==='ui'){
  const ui=createDashboardServer({config,configPath,paths,cliPath:fileURLToPath(import.meta.url),openCodeServer,port:uiPort});
  ui.server.once('close',()=>{void openCodeServer.stop();});
  process.once('exit',()=>{openCodeServer.child?.kill('SIGTERM');});
  for(const signal of ['SIGINT','SIGTERM']){
   process.once(signal,()=>{
    ui.server.close();
    void openCodeServer.stop().catch(error=>console.error('OpenCode shutdown:',error.message));
   });
  }
  let address;
  try{address=await ui.listen();}
  catch(error){await openCodeServer.stop();throw error;}
  console.log(`Nightshift UI: http://127.0.0.1:${address.port}`);
  console.log(`OpenCode API: ${openCodeServer.url} (${openCodeServer.source}${openCodeServer.managed?' — stopped with Nightshift':''})`);
  return;
 }
 if(command==='new-run'){
  const state=await startNewRun(paths.state,config);
  await fs.rm(paths.report,{force:true});
  console.log(`Started new work run: ${state.runId}`);
  return;
 }
 if(command==='check'){await ns.preflight();console.log('Preflight OK. No prompts sent.');return;}
 if(command==='status'||command==='report'){
  const output=report(config,await loadState(paths.state));
  if(command==='status')console.log(output);
  else{await fs.mkdir(path.dirname(paths.report),{recursive:true});await fs.writeFile(paths.report,output);console.log(paths.report);}
  return;
 }
 if(!['once','run'].includes(command))throw Error('Unknown command');
 if(process.env.NIGHTSHIFT_LIVE!=='1'){console.log('DRY RUN: set NIGHTSHIFT_LIVE=1 to send prompts');console.log(config.tasks.map(t=>`${t.id}: ${t.goal}`).join('\n'));return;}
 watchTaskEdits(ns);
 let stopPromise;
 process.once('SIGTERM',()=>{stopPromise=ns.requestStop().catch(error=>console.error('Nightshift stop:',error.message));});
 process.once('SIGINT',()=>{stopPromise=ns.requestStop().catch(error=>console.error('Nightshift stop:',error.message));});
 await ns.run({once:command==='once',handover:true});
 if(stopPromise)await stopPromise;
 console.log('Nightshift run finished.');
}
main().catch(e=>{console.error('Nightshift:',e.message);process.exitCode=1;});
