import fs from 'node:fs/promises';
import {Nightshift} from '../src/engine.js';

const [configFile,stateFile,point]=process.argv.slice(2);
const config=JSON.parse(await fs.readFile(configFile,'utf8'));
const ns=new Nightshift(config,{state:stateFile});
const persist=ns.persist.bind(ns);
let stopped=false;
async function stop(label){
 if(stopped||point!==label)return;
 stopped=true;console.log(JSON.stringify({stoppedAt:label}));
 await new Promise(()=>{});
}
ns.persist=async()=>{
 await persist();
 const calls=Object.values(ns.state.calls??{});
 const latest=calls.at(-1);
 if(latest?.submissions.at(-1)?.status==='submitting')await stop('before_native');
 if(latest?.status==='completed'&&latest.key.endsWith(':developer')&&ns.state.tasks[latest.task]?.checkpoint?.stage==='developer')await stop('after_worker_result');
 if(Object.values(ns.state.supervisorActions??{}).some(item=>item.action.action==='RESUME_TASK'))await stop('after_resume_effect');
};
const prompt=ns.oc.prompt.bind(ns.oc);
ns.oc.prompt=async(...args)=>{
 const reply=await prompt(...args);
 await stop(args[0]===config.supervisor.session?'during_review':'after_accept');
 return reply;
};
await ns.run();
console.log(JSON.stringify({finished:true}));
