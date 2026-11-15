export function resetTaskProgress(state){
 Object.assign(state,{status:'pending',iterations:0,elapsedMs:0,recoveries:0,resumeAttempts:0,nextInstruction:null,lastReason:'Restart requested by the user.'});
 for(const key of ['projectInstructions','internalPlan','parked','resumeRequested','checkpoint','verificationRequest'])delete state[key];
 return state;
}
