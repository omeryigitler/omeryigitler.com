"use strict";
const keys=["scanRuns","providerRequests","messagesAnalysed","suggestions","scanFailures","externalChecks","backupChecks","browserChecks","manualChecks","dispatchRuns"];
const month=now=>new Date(now).toISOString().slice(0,7);
const count=x=>Number.isSafeInteger(x)&&x>=0?x:0;
function add(previous,delta,now=Date.now()){
 const period=month(now),old=previous?.period===period?previous:{};
 const next={period,recordedSince:old.recordedSince||now};
 for(const k of keys)next[k]=Math.min(Number.MAX_SAFE_INTEGER,count(old[k])+count(delta[k]));
 return next;
}
function expose(value,now=Date.now()){
 if(value?.period!==month(now))return null;
 return add(value,{},now);
}
function metered(fetchImpl=fetch){
 let requests=0;
 return {fetch:async(...args)=>{requests++;return fetchImpl(...args);},requests:()=>requests};
}
module.exports={add,expose,metered};
