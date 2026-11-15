import {createHash} from 'node:crypto';

// Fixed field order gives an identity to the user's approved task, independent
// of runtime progress and JSON property ordering. Internal plans are not inputs.
export function taskVersion(task){
 const fields=[task.id,task.title??task.id,task.goal,task.type??'implementation',task.directory,
  task.session??null,task.priority??100,task.minMinutes??null,task.maxMinutes??null,
  task.maxIterations??null,task.createDirectory===true,task.model?.providerID??null,task.model?.id??null];
 return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

export function validateSupervisorAction(value){
 if(!['UPDATE_PLAN','PARK_TASK','RESUME_TASK','VERIFY'].includes(value?.action))throw Error('Unsupported supervisor action');
 const fields=[['reason',4000],...(value.action==='UPDATE_PLAN'?[['plan',12000]]:value.action==='RESUME_TASK'?[['taskId',120]]:value.action==='VERIFY'?[['instruction',4000]]:[])];
 const allowed=new Set(['action','taskVersion',...fields.map(([key])=>key)]);
 if(Object.keys(value).some(key=>!allowed.has(key)))throw Error('Supervisor action contains unsupported fields');
 if(typeof value.taskVersion!=='string'||! /^[a-f0-9]{64}$/.test(value.taskVersion))throw Error('Supervisor action requires taskVersion from context');
 for(const [key,limit] of fields){
  if(typeof value[key]!=='string'||!value[key].trim()||value[key].length>limit)throw Error(`Supervisor action requires ${key} (1–${limit} characters)`);
 }
 return {action:value.action,taskVersion:value.taskVersion,...Object.fromEntries(fields.map(([key])=>[key,value[key]]))};
}
