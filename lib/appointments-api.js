"use strict";
const {randomUUID,timingSafeEqual,createHash}=require("node:crypto");
const {validate,recurrenceDates,nextDue,interpret,fail,ZONE}=require("./appointments-core");
const collection=()=>require("../api/_firebaseAdmin").db.collection("personal_appointments");
const database=()=>require("../api/_firebaseAdmin").db;
const {configuredOwnerUid,resolveGatewayOwner}=require("./appointment-owner");
function expose(doc) { const {owner,mailIdentity,...data}=doc.data(); return {id:doc.id,...data}; }
async function list(owner) {
  const snap=await collection().where("owner","==",owner).limit(500).get();
  return snap.docs.map(expose).sort((a,b)=>a.startsAt-b.startsAt);
}
async function save(owner, input) {
  const data=validate(input);
  const id=input.id;
  if(id && !/^[a-zA-Z0-9_-]{1,128}$/.test(id))throw fail("Invalid appointment ID.");
  const key=createHash("sha256").update(JSON.stringify([owner,data.title.toLowerCase(),data.startsAt,data.location.toLowerCase()])).digest("hex");
  const ref=collection().doc(id||key);
  await database().runTransaction(async tx=>{
    const old=await tx.get(ref);
    if(id&&(!old.exists||old.data().owner!==owner))throw fail("Appointment not found.","not_found",404);
    if(!id&&old.exists&&old.data().status==="scheduled")throw fail("This appointment already exists.","duplicate_appointment",409);
    if(old.exists&&old.data().reminders.some(r=>r.state==="sending"))throw fail("A reminder is being delivered. Try again shortly.","busy",409);
    if(old.exists&&old.data().startsAt===data.startsAt) {
      data.reminders=data.reminders.map(r=>old.data().reminders.find(o=>o.minutes===r.minutes&&["sent","uncertain"].includes(o.state))||r);
    }
    const series=old.exists&&old.data().seriesId?{seriesId:old.data().seriesId,seriesFrequency:old.data().seriesFrequency,seriesIndex:old.data().seriesIndex}:{};
    const mailCategory=old.exists&&["meeting","expiration","deadline","flight","appointment"].includes(old.data().category)?{category:old.data().category,dateOnly:old.data().dateOnly===true}:{};
    tx.set(ref,{...data,...series,...mailCategory,...(old.exists&&old.data().mailIdentity?{mailIdentity:old.data().mailIdentity}:{}),owner,status:"scheduled",nextAt:nextDue(data.reminders),createdAt:old.exists?old.data().createdAt:Date.now(),updatedAt:Date.now()});
  });
  return {id:ref.id,...data,status:"scheduled"};
}
async function saveSeries(owner,input) {
  if(!input.recurrence||input.id)return {appointment:await save(owner,input)};
  const dates=recurrenceDates(input.date,input.recurrence),now=Date.now(),seriesId=randomUUID();
  const records=dates.map((date,i)=>{
    const data=validate({...input,date},now);
    const id=createHash("sha256").update(JSON.stringify([owner,data.title.toLowerCase(),data.startsAt,data.location.toLowerCase()])).digest("hex");
    return {ref:collection().doc(id),data:{...data,seriesId,seriesFrequency:input.recurrence.frequency,seriesIndex:i+1,status:"scheduled"}};
  });
  await database().runTransaction(async tx=>{
    const existing=await tx.getAll(...records.map(r=>r.ref));
    if(existing.some(doc=>doc.exists&&doc.data().status==="scheduled"))throw fail("One or more appointments already exist. No series was created.","duplicate_appointment",409);
    for(const {ref,data} of records)tx.set(ref,{...data,owner,nextAt:nextDue(data.reminders),createdAt:now,updatedAt:now});
  });
  const appointments=records.map(r=>({id:r.ref.id,...r.data}));
  return {appointment:appointments[0],appointments};
}
async function transition(owner,input) {
  if(!/^[a-zA-Z0-9_-]{1,128}$/.test(input.id||"")||!["cancelled","completed"].includes(input.status))throw fail("Invalid appointment action.");
  const ref=collection().doc(input.id);
  await database().runTransaction(async tx=>{
    const snap=await tx.get(ref);
    if(!snap.exists||snap.data().owner!==owner)throw fail("Appointment not found.","not_found",404);
    const old=snap.data();
    if(old.reminders.some(r=>r.state==="sending"))throw fail("A reminder is being delivered. Try again shortly.","busy",409);
    tx.update(ref,{status:input.status,nextAt:null,reminders:old.reminders.map(r=>r.state==="pending"?{...r,state:"cancelled"}:r),updatedAt:Date.now()});
  });
}
async function prepareChange(owner,text) {
  const items=(await list(owner)).filter(a=>a.status==="scheduled").slice(0,100);
  const change=await require("./appointments-manage").interpretChange(text,items);
  if(!change)return {message:"I could not identify a single appointment or the requested changes. Use its exact title and date, or open Appointments."};
  const a=change.appointment;
  const ref=database().collection("appointment_confirmations").doc(randomUUID());
  let preview=null;
  if(change.action==="edit"){
    preview=validate({title:a.title,date:a.date,time:a.time,location:a.location,notes:a.notes,reminderMinutes:a.reminders.map(r=>r.minutes),...change.patch});
    // A validated snapshot, not model-generated instructions, is persisted.
  }
  await ref.set({owner,appointmentId:a.id,version:a.updatedAt||0,action:change.action,patch:preview?{title:preview.title,date:preview.date,time:preview.time,location:preview.location,notes:preview.notes,reminderMinutes:preview.reminders.map(r=>r.minutes)}:null,expiresAt:Date.now()+600000,used:false});
  const summary=preview?preview.title+" — "+preview.date+" "+preview.time+" (Malta), "+preview.reminders.map(r=>r.minutes+" min before").join(", "):a.title+" — "+a.date+" "+a.time+" (Malta)";
  return {message:"Confirm "+change.action+": "+summary+"\nType: Confirm appointment "+ref.id+"\nThis confirmation expires in 10 minutes.",confirmationId:ref.id};
}
async function confirmChange(owner,id){
  const pendingRef=database().collection("appointment_confirmations").doc(id);
  return database().runTransaction(async tx=>{
    const pending=await tx.get(pendingRef),p=pending.data();
    if(!p||p.owner!==owner||p.used||p.expiresAt<=Date.now())throw fail("Confirmation expired or unavailable.");
    const ref=collection().doc(p.appointmentId),snap=await tx.get(ref),a=snap.data();
    if(!a||a.owner!==owner||a.status!=="scheduled"||(a.updatedAt||0)!==p.version)throw fail("The appointment changed. Request a new confirmation.","conflict",409);
    if(a.reminders.some(r=>r.state==="sending"))throw fail("A reminder is being delivered. Try again shortly.","busy",409);
    const now=Date.now();
    if(p.action==="edit"){
      const data=validate(p.patch,now);
      if(a.startsAt===data.startsAt)data.reminders=data.reminders.map(r=>a.reminders.find(old=>old.minutes===r.minutes&&["sent","uncertain"].includes(old.state))||r);
      tx.update(ref,{...data,nextAt:nextDue(data.reminders),updatedAt:now});
    }else if(p.action==="cancel"||p.action==="complete"){
      tx.update(ref,{status:p.action==="cancel"?"cancelled":"completed",nextAt:null,reminders:a.reminders.map(r=>r.state==="pending"?{...r,state:"cancelled"}:r),updatedAt:now});
    }else throw fail("Invalid confirmation.");
    tx.update(pendingRef,{used:true});
    return {message:p.action==="edit"?"Appointment updated.":p.action==="cancel"?"Appointment cancelled. Pending reminders cancelled.":"Appointment completed."};
  });
}
async function command(owner,text) {
  const confirmation=/^confirm appointment ([0-9a-f-]{36})$/i.exec(String(text||"").trim());
  if(confirmation)return confirmChange(owner,confirmation[1]);
  const result=await interpret(text);
  if(result.intent==="list"){const appointments=await list(owner);const upcoming=appointments.filter(a=>a.status==="scheduled"&&a.startsAt>=Date.now()).slice(0,10);return {message:upcoming.length?"Upcoming appointments (Malta):\n"+upcoming.map(a=>a.date+" "+a.time+" — "+a.title).join("\n"):"No upcoming appointments.",appointments:upcoming};}
  if(result.intent==="manage")return prepareChange(owner,text);
  if(result.intent!=="create")return result;
  const created=await saveSeries(owner,{...result.appointment,reminderMinutes:result.appointment.reminders.map(r=>r.minutes)});
  const {appointment}=created;
  if(created.appointments)return {...created,message:created.appointments.length+" recurring appointments saved. Open Appointments to view their reminder schedules."};
  const pending=appointment.reminders.filter(r=>r.state==="pending").length;
  return {appointment,message:"Appointment saved: "+appointment.title+" — "+appointment.date+" at "+appointment.time+" (Malta). "+pending+" reminder(s) scheduled."+(appointment.reminders.length>pending?" Past reminder times were skipped.":"")};
}
function authorizedCron(req) {
  const secret=process.env.CRON_SECRET;
  const value=String(req.headers?.authorization||"");
  if(!secret||secret.length<24)return false;
  const a=Buffer.from(value),b=Buffer.from("Bearer "+secret);
  return a.length===b.length&&timingSafeEqual(a,b);
}
async function deliver(data,r,cfg) {
  const {token,chat}=cfg;
  const message=require("./appointment-telegram-message").reminderMessage(data,r);
  const result=await fetch("https://api.telegram.org/bot"+token+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:chat,...message}),signal:AbortSignal.timeout(10000)});
  const body=await result.json();
  const outcome=require("./mail-notification-queue").outcome(result.status,body,r.attempts,Date.now());
  if(outcome.notification!=="sent")throw Object.assign(Error("telegram_delivery_failed"),{known:outcome.notification!=="uncertain",retry:outcome.notification==="retry_wait",retryAt:outcome.notificationRetryAt});
}
async function runDue(owner,now=Date.now(),cfg) {
  // A stale lease is delivery-uncertain, not automatically resent.
  const due=await collection().where("nextAt",">",0).where("nextAt","<=",now).orderBy("nextAt").limit(4).get();
  let sent=0,failed=0,uncertain=0;
  for(const doc of due.docs) {
    const ref=doc.ref, lease=randomUUID();
    const claimed=await database().runTransaction(async tx=>{
      const snap=await tx.get(ref), data=snap.data();
      if(!data||data.owner!==owner||data.status!=="scheduled")return null;
      const staleUncertain=data.reminders.filter(r=>r.state==="sending"&&r.leaseUntil<=now).length;
      const reminders=data.reminders.map(r=>r.state==="sending"&&r.leaseUntil<=now?{...r,state:"uncertain",finishedAt:now}:r);
      const i=reminders.findIndex(r=>r.state==="pending"&&(r.retryAt||r.dueAt)<=now);
      if(i<0){tx.update(ref,{reminders,nextAt:nextDue(reminders)});return {staleUncertain};}
      if(data.startsAt+5*60000<now){const expired=reminders.map(r=>r.state==="pending"?{...r,state:"skipped",finishedAt:now}:r);tx.update(ref,{reminders:expired,nextAt:nextDue(expired)});return {staleUncertain};}
      reminders[i]={...reminders[i],state:"sending",lease,leaseUntil:now+120000,attempts:reminders[i].attempts+1};
      tx.update(ref,{reminders,nextAt:nextDue(reminders)});
      return {data,index:i,reminder:reminders[i],staleUncertain};
    });
    if(!claimed)continue;
    uncertain+=claimed.staleUncertain||0;
    if(!claimed.reminder)continue;
    let state="sent",retryAt=null;
    try {await deliver(claimed.data,claimed.reminder,cfg);sent++;}
    catch (error) {
      if(error.known){state=error.retry&&claimed.reminder.attempts<3?"pending":"failed";retryAt=error.retryAt;failed++;}
      else {state="uncertain";uncertain++;}
    }
    await database().runTransaction(async tx=>{
      const snap=await tx.get(ref),data=snap.data();
      if(!data)return;
      const reminders=data.reminders.map(r=>r.lease===lease&&r.state==="sending"?{...r,state,finishedAt:Date.now(),...(state==="pending"?{retryAt:Math.max(retryAt||0,Date.now()+60000*Math.pow(2,r.attempts))}:{})}:r);
      tx.update(ref,{reminders,nextAt:data.status==="scheduled"?nextDue(reminders):null});
    });
  }
  return {sent,failed,uncertain};
}
async function dispatchReminders(owner,source){
  return require("./appointment-dispatch").dispatch({db:database(),owner,source,connection:async uid=>require("./appointment-connection").requireVerified(uid).catch(()=>null),runDue});
}
async function handle(req,res,action,{sendJson,readJson,publicError}) {
  try {
    if(action==="appointment-mail-cron"){
      if(req.method!=="GET")return sendJson(res,405,{ok:false,error:"Method not allowed."});
      if(process.env.VERCEL_ENV!=="production")return sendJson(res,403,{ok:false,error:"Production scheduler only."});
      const owner=configuredOwnerUid();
      if(!owner||!await require("./appointment-scheduler-credential").authorize(database(),owner,req))return sendJson(res,401,{ok:false,error:"Unauthorized."});
      const result=await require("./mail-suggestions").scan(owner);
      const ok=!result.failedProviders&&!result.failed&&!result.uncertain&&result.skipped!=="telegram_verification_required";
      return sendJson(res,ok?200:503,{ok,...result});
    }
    if(action==="appointment-cron"){
      if(req.method!=="GET")return sendJson(res,405,{ok:false,error:"Method not allowed."});
      if(process.env.VERCEL_ENV!=="production")return sendJson(res,403,{ok:false,error:"Production scheduler only."});
      const owner=configuredOwnerUid();
      const external=authorizedCron(req)||Boolean(owner&&await require("./appointment-scheduler-credential").authorize(database(),owner,req));
      const event=external?null:await require("./appointment-oidc").verifiedGitHubEvent(req);
      if(!external&&!event)return sendJson(res,401,{ok:false,error:"Unauthorized."});
      if(!owner)return sendJson(res,503,{ok:false,error:"A single appointment owner must be configured."});
      return sendJson(res,200,{ok:true,...await dispatchReminders(owner,external?"external":event==="schedule"?"scheduled":"manual")});
    }
    if(process.env.VERCEL_ENV&&process.env.VERCEL_ENV!=="production"&&req.method==="POST")return sendJson(res,403,{ok:false,error:"Appointment writes are available in production only."});
    const access=require("./studio-access");
    access.applyOriginPolicy(req,res);
    if(req.method==="OPTIONS"){res.statusCode=204;return res.end();}
    const actor=await access.verifySession(req);
    if(!actor)return sendJson(res,401,{ok:false,error:"Renew your Gateway session."});
    const owner=configuredOwnerUid();
    if(!owner)return sendJson(res,503,{ok:false,error:"A single appointment owner must be configured."});
    if(resolveGatewayOwner(actor)!==owner)return sendJson(res,403,{ok:false,error:"Appointment access denied."});
    if(action==="appointment-health"&&req.method==="GET"){const health=(await database().collection("appointment_scheduler_health").doc(owner).get()).data();return sendJson(res,200,{ok:true,ownerVerified:true,...await require("./appointment-connection").status(owner),aiConfigured:Boolean(process.env.GEMINI_API_KEY),scheduler:"External Cron + GitHub Actions OIDC",externalSchedulerConfigured:await require("./appointment-scheduler-credential").configured(database(),owner),...require("./appointment-dispatch").publicHealth(health)});}
    if(action==="appointment-mail-status"&&req.method==="GET")return sendJson(res,200,{ok:true,...await require("./mail-suggestions").status(owner)});
    if(action==="appointment-list"&&req.method==="GET")return sendJson(res,200,{ok:true,appointments:await list(owner)});
    if(req.method!=="POST")return sendJson(res,405,{ok:false,error:"Method not allowed."});
    const body=await readJson(req);
    if(action==="appointment-mail-mode"){await require("./mail-inbox-settings").setMode(database(),owner,body.mode);return sendJson(res,200,{ok:true});}
    if(action==="appointment-mail-detail")return sendJson(res,200,{ok:true,suggestion:await require("./mail-suggestions").detail(owner,body.id)});
    if(action==="appointment-mail-accept")return sendJson(res,200,{ok:true,message:await require("./mail-suggestion-approval").act(database(),owner,"review",body.id,Date.now(),body.appointment)});
    if(action==="appointment-mail-finish")return sendJson(res,200,{ok:true,...await require("./mail-suggestions").finish(owner,req,res)});
    if(action==="appointment-mail-connect")return sendJson(res,200,{ok:true,...await require("./mail-suggestions").begin(owner,body.provider,res)});
    if(action==="appointment-mail-disconnect"){return sendJson(res,200,{ok:true,...await require("./mail-suggestions").disconnect(owner,body.provider,body.revokeProvider===true)});}
    if(action==="appointment-mail-dismiss"){await require("./mail-suggestions").dismiss(owner,body.id);return sendJson(res,200,{ok:true});}
    if(action==="appointment-scheduler-key"){if(process.env.VERCEL_ENV!=="production")return sendJson(res,403,{ok:false,error:"Production setup only."});await require("./appointment-connection").requireVerified(owner);return sendJson(res,200,{ok:true,...await require("./appointment-scheduler-credential").issue(database(),owner)});}
    if(action==="appointment-scheduler-revoke"){if(process.env.VERCEL_ENV!=="production")return sendJson(res,403,{ok:false,error:"Production setup only."});await require("./appointment-scheduler-credential").revoke(database(),owner);return sendJson(res,200,{ok:true});}
    if(action==="appointment-dispatch"){if(process.env.VERCEL_ENV!=="production")return sendJson(res,403,{ok:false,error:"Production dispatch only."});return sendJson(res,200,{ok:true,...await dispatchReminders(owner,"browser")});}
    if(action==="appointment-test"){return sendJson(res,200,{ok:true,...await require("./appointment-connection").start(owner)});}
    if(action==="appointment-verify"){return sendJson(res,200,{ok:true,...await require("./appointment-connection").confirm(owner,body.code,actor.uid)});}
    if(action==="appointment-save")return sendJson(res,200,{ok:true,...await saveSeries(owner,body)});
    if(action==="appointment-transition"){await transition(owner,body);return sendJson(res,200,{ok:true});}
    if(action==="appointment-command")return sendJson(res,200,{ok:true,...await command(owner,body.text)});
    return sendJson(res,404,{ok:false,error:"Unknown appointment action."});
  }catch(error){const {status,body}=publicError(error);return sendJson(res,status,body);}
}
async function telegramCommand(message) {
  const chat=String(process.env.TELEGRAM_CHAT_ID||"");
  const uid=configuredOwnerUid();
  if(message.chat?.type!=="private"||!chat||String(message.chat.id)!==chat||String(message.from?.id)!==chat)return null;
  if(!uid)return "Appointment commands are not configured for Telegram. Use Start Page.";
  if(!(await require("./appointment-connection").status(uid)).telegramVerified)return "Verify the Telegram connection in your private Appointments workspace first.";
  const result=await command(uid,message.text);
  return result.message;
}
module.exports={handle,authorizedCron,telegramCommand,configuredOwnerUid};
