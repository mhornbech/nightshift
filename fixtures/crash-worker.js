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
 if(Object.values(ns.state.supervisorActions??{}).some(item=>item.action.action==='VERIFY'))await stop('after_verify_effect');
 if(Object.values(ns.state.interactions??{}).some(item=>item.kind==='question'&&item.answer&&item.status==='submitting'&&!item.continuationId))await stop('before_question_reply');
 if(Object.values(ns.state.interactions??{}).some(item=>item.kind==='permission'&&item.status==='submitting'))await stop('before_permission_reply');
};
const prompt=ns.oc.prompt.bind(ns.oc);
ns.oc.prompt=async(...args)=>{
 const reply=await prompt(...args);
 if(args[2].startsWith('[Nightshift supervisor answer]'))await stop('after_question_continuation');
 if(args[0]===config.supervisor.session&&args[2].includes("answering a developer question"))await stop('during_question');
 await stop(args[0]===config.supervisor.session?'during_review':'after_accept');
 return reply;
};
for(const [method,point] of [['replyForm','after_form_reply'],['replyPermission','after_permission_reply']]){
 const original=ns.oc[method].bind(ns.oc);
 ns.oc[method]=async(...args)=>{const result=await original(...args);await stop(point);return result;};
}
await ns.run();
console.log(JSON.stringify({finished:true}));
