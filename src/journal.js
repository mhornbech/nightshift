import {randomUUID} from 'node:crypto';

export function createCall({key,entry,prompt,known,deadline,supervisor,task,taskVersion,now}){
 return {id:'msg_'+randomUUID().replaceAll('-',''),key,session:entry.session,directory:entry.directory,task,
  taskVersion,supervisor,prompt,known:[...known],deadline:Number.isFinite(deadline)?deadline:null,
  status:'prepared',createdAt:now,observedAt:now,submissions:[]};
}

export async function submitJournaled(ns,entry,text,record,{replay=false,interaction}={}){
 let submission=record.submissions.at(-1);
 if(!replay){
  submission={id:record.id+(record.submissions.length?'_r'+record.submissions.length:''),text,status:'prepared'};
  record.submissions.push(submission);
  record.interruptRequested=false;
  if(interaction){interaction.continuationId=submission.id;interaction.callId=record.id;}
 }
 if(!submission)throw Error('Journal has no submission to reconcile');
 const metadata={nightshiftAction:record.id};
 const busy=ns.submittedCalls.get(entry.session);
 if(busy&&busy.recordId!==record.id)throw Error('A different journaled call still owns this session');
 ns.submittedCalls.set(entry.session,{session:entry.session,directory:entry.directory,task:record.task,recordId:record.id,interruptRequested:false});
 // Persist the exact native identity and payload BEFORE any request can reach OpenCode.
 submission.status='submitting';record.status='submitting';await ns.persist();
 if(replay){
  let delivered;
  try{delivered=await ns.oc.message(entry.session,entry.directory,submission.id);}
  catch(error){if(error.status!==404)throw error;}
  if(delivered){
   if(delivered.type!=='user'||delivered.text!==submission.text||delivered.metadata?.nightshiftAction!==record.id)throw Error('Native prompt identity does not match the saved action');
   const history=await ns.oc.messagesAfter(entry.session,entry.directory,submission.id);
   if(history.some(message=>message.type==='user'))throw Error('External input followed the saved prompt; refusing ambiguous recovery');
   submission.status='delivered';record.status='accepted';await ns.persist();return;
  }
  const inbox=await ns.oc.inbox(entry.session,entry.directory);
  const pending=inbox.find(item=>item.id===submission.id);
  if(inbox.some(item=>item.id!==submission.id))throw Error('Other queued native work prevents safe prompt reconciliation');
  if(pending){
   if(pending.payload?.text!==submission.text||pending.payload?.metadata?.nightshiftAction!==record.id)throw Error('Native inbox identity does not match the saved action');
   // PATCH only changes a queued item's delivery. v2.2.5 rejects a no-op
   // steer -> steer transition with 409. Re-admitting the SAME durable ID
   // wakes an already-steered input without creating another user message.
   if(pending.delivery==='queue')await ns.oc.wakeInput(entry.session,entry.directory,submission.id);
   else{
    const response=await ns.oc.prompt(entry.session,entry.directory,submission.text,{id:submission.id,metadata});
    if(response?.data?.id&&response.data.id!==submission.id)throw Error('OpenCode acknowledged a different prompt identity');
   }
   submission.status='accepted';record.status='accepted';await ns.persist();return;
  }
  // v2.2.5 durably deduplicates this ID, including an admission whose ACK was lost.
  // Never allocate a replacement ID when reconciling an ambiguous POST.
 }
 const response=await ns.oc.prompt(entry.session,entry.directory,submission.text,{id:submission.id,metadata});
 if(response?.data?.id&&response.data.id!==submission.id)throw Error('OpenCode acknowledged a different prompt identity');
 submission.status='accepted';record.status='accepted';await ns.persist();
}
