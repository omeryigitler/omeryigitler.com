"use strict";
const {randomUUID}=require("node:crypto");
const {fail}=require("./appointments-core");
const Usage=require("./appointment-usage");
function publicHealth(data,now=Date.now()){
  const lastScheduledAt=data?.lastAutomaticAt||null;
  const lastScheduledSuccessAt=data?.lastAutomaticSuccessAt||null;
  return {lastScheduledAt,lastScheduledSuccessAt,lastBrowserAt:data?.lastBrowserAt||null,lastManualAt:data?.lastManualAt||null,lastAutomaticSource:data?.lastAutomaticSource||null,lastResult:data?.lastResult||null,lastExternalSuccessAt:data?.lastExternalSuccessAt||null,usage:Usage.expose(data?.usage,now),automaticHealthy:Boolean(lastScheduledSuccessAt&&now-lastScheduledSuccessAt<=10*60000)};
}
async function dispatch({db,owner,source,connection,runDue,now=Date.now()}){
  const ref=db.collection("appointment_scheduler_health").doc(owner),lease=randomUUID();
  const admitted=await db.runTransaction(async tx=>{
    const d=(await tx.get(ref)).data()||{};
    const automatic=source==="scheduled"||source==="external";
    const counter=source==="external"?"externalChecks":source==="scheduled"?"backupChecks":source==="manual"?"manualChecks":"browserChecks";
    const stamp={...(automatic?{lastAutomaticAt:now}:source==="manual"?{lastManualAt:now}:{lastBrowserAt:now}),usage:Usage.add(d.usage,{[counter]:1},now)};
    // GitHub's scheduled invocation is a fallback, not a second primary.
    if(source==="scheduled"&&d.lastExternalSuccessAt&&now-d.lastExternalSuccessAt<3*60000){
      tx.set(ref,stamp,{merge:true});return false;
    }
    if(d.leaseUntil>now||d.lastDispatchAt&&now-d.lastDispatchAt<45000){
      tx.set(ref,stamp,{merge:true});return false;
    }
    tx.set(ref,{...stamp,usage:Usage.add(d.usage,{[counter]:1,dispatchRuns:1},now),lastDispatchAt:now,lease,leaseUntil:now+65000},{merge:true});return true;
  });
  if(!admitted)return {skipped:"recent_dispatch"};
  let result;
  try{
    const cfg=await connection(owner);
    if(!cfg)result={skipped:"telegram_verification_required"};
    else result=await runDue(owner,now,cfg);
    return result;
  }catch(_){
    result={error:"dispatch_failed"};
    throw fail("Reminder dispatch could not be completed.","dispatch_failed",503);
  }finally{
    await db.runTransaction(async tx=>{
      const d=(await tx.get(ref)).data();
      if(d?.lease!==lease)return;
      const success=!result?.error&&!result?.skipped&&!result?.failed&&!result?.uncertain;
      tx.update(ref,{leaseUntil:0,lastResult:result||{error:"dispatch_failed"},...((source==="scheduled"||source==="external")&&success?{lastAutomaticSuccessAt:Date.now(),lastAutomaticSource:source,...(source==="external"?{lastExternalSuccessAt:Date.now()}: {})}: {})});
    });
  }
}
module.exports={publicHealth,dispatch};
