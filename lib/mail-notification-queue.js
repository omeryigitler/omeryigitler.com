"use strict";
const {randomUUID}=require("node:crypto"),C=require("./mail-suggestions-core"),A=require("./mail-suggestion-approval"),Source=require("./mail-notification-source");
const leaseMs=90000;
function outcome(http,body,attempt,now){
 if(http>=200&&http<300&&body?.ok===true)return {notification:"sent",notificationRetryAt:null};
 // Retry only when Telegram explicitly rejects with rate limit; timeouts and 5xx
 // could have delivered the message, so never automatically resend those.
 if(http===429&&body?.ok===false&&body.error_code===429&&attempt<4){
  const seconds=Math.max(60,Math.min(86400,Number(body.parameters?.retry_after)||60));
  return {notification:"retry_wait",notificationRetryAt:now+seconds*1000};
 }
 if(http>=400&&http<500&&body?.ok===false&&body.error_code===http)return {notification:"failed",notificationRetryAt:null};
 return {notification:"uncertain",notificationRetryAt:null};
}
async function send(cfg,payload,attempt,fetchImpl=fetch,now=Date.now()){
 try{
  const response=await fetchImpl("https://api.telegram.org/bot"+cfg.token+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:cfg.chat,...payload}),redirect:"error",signal:AbortSignal.timeout(6000)});
  return outcome(response.status,await response.json(),attempt,now);
 }catch(_){return {notification:"uncertain",notificationRetryAt:null};}
}
async function dispatch(db,owner,cfg,now=Date.now(),fetchImpl=fetch){
 const collection=db.collection("appointment_mail_suggestions");
 const [pending,retry,stale]=await Promise.all([
  collection.where("owner","==",owner).where("notification","==","pending").limit(6).get(),
  collection.where("notificationRetryAt",">",0).where("notificationRetryAt","<=",now).limit(10).get(),
  collection.where("owner","==",owner).where("notification","==","sending").limit(20).get()
 ]);
 let uncertain=0,failed=0,sent=0,retrying=0;
 for(const doc of stale.docs){
  const changed=await db.runTransaction(async tx=>{const d=(await tx.get(doc.ref)).data();if(d?.owner!==owner||d.notification!=="sending"||d.notificationLeaseUntil>now)return false;tx.update(doc.ref,{notification:d.status==="pending"?"uncertain":"closed",notificationLease:null,notificationLeaseUntil:0,notificationRetryAt:null});return d.status==="pending";});
  if(changed)uncertain++;
 }
 const work=[...new Map([...retry.docs,...pending.docs].filter(d=>d.data().owner===owner).map(d=>[d.id,d])).values()].sort((a,b)=>(a.data().receivedAt||0)-(b.data().receivedAt||0)).slice(0,3);
 await Promise.all(work.map(async doc=>{
  const lease=randomUUID();
  const d=await db.runTransaction(async tx=>{
   const v=(await tx.get(doc.ref)).data();
   if(!v||v.owner!==owner)return null;
   if(!["pending","retry_wait"].includes(v.notification)){if(v.notificationRetryAt>0)tx.update(doc.ref,{notificationRetryAt:null});return null;}
   if(v.notification==="retry_wait"&&v.notificationRetryAt>now)return null;
   if(v.status!=="pending"||v.expiresAt<=now){tx.update(doc.ref,{notification:"closed",notificationRetryAt:null});return null;}
   const conn=(await tx.get(db.collection("appointment_mail_connections").doc(C.hash(owner+":"+v.provider)))).data();
   if(conn?.owner!==owner||conn.generation!==v.generation){tx.update(doc.ref,{notification:"closed",notificationRetryAt:null});return null;}
   const event=JSON.parse(C.unseal(v.sealedTitle,owner+":"+doc.id)),offset=A.offeredOffset(event,now),attempt=(v.notificationAttempts||0)+1;
   tx.update(doc.ref,{notification:"sending",notificationLease:lease,notificationLeaseUntil:now+leaseMs,notificationAttempts:attempt,notificationRetryAt:null,offeredOffset:offset});
   return {...v,event,offset,attempt};
  });
  if(!d)return;
  const keyboard=[[{text:d.event.kind==="notice"?"Review details":"Review & schedule",url:C.HOME+"/email?id="+doc.id}],[{text:"Dismiss",callback_data:A.encode("dismiss",doc.id)}]];
  if(d.offset!==null)keyboard.unshift([{text:A.buttonLabel(d.offset),callback_data:A.encode("add",doc.id)}]);
  const result=await send(cfg,{text:Source.notification(d.event,d.provider,d.receivedAt),parse_mode:"HTML",link_preview_options:{is_disabled:true},reply_markup:{inline_keyboard:keyboard}},d.attempt,fetchImpl,Date.now());
  await db.runTransaction(async tx=>{const v=(await tx.get(doc.ref)).data();if(v?.owner===owner&&v.notification==="sending"&&v.notificationLease===lease)tx.update(doc.ref,{...result,notificationLease:null,notificationLeaseUntil:0,notificationFinishedAt:Date.now()});});
  if(result.notification==="sent")sent++;else if(result.notification==="retry_wait")retrying++;else if(result.notification==="failed")failed++;else uncertain++;
 }));
 return {notificationSent:sent,notificationRetrying:retrying,failed,uncertain};
}
module.exports={outcome,send,dispatch};
