"use strict";
const {validate,nextDue,fail}=require("./appointments-core");
const {createHash}=require("node:crypto");
const C=require("./mail-suggestions-core");
const {offsetLabel}=require("./appointment-telegram-message");
const {ZONE}=require("./appointments-core");
function plain(value,max=180){
 return String(value??"").replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g," ").trim().slice(0,max);
}
function formatDate(ms){
 return new Intl.DateTimeFormat("en-GB",{timeZone:ZONE,weekday:"long",day:"numeric",month:"long",year:"numeric"}).format(new Date(ms));
}
function formatTime(ms){
 return new Intl.DateTimeFormat("en-GB",{timeZone:ZONE,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(ms));
}
function sourceLines(event,item){
 const subject=plain(event?.source?.subject),sender=plain(event?.source?.sender,100);
 const lines=["Mailbox: "+(item.provider==="gmail"?"Gmail":item.provider==="outlook"?"Outlook / Hotmail":"Unknown")];
 if(sender)lines.push("From: "+sender);
 if(subject)lines.push("Subject: "+subject);
 if(Number.isFinite(item.receivedAt)&&Number.isFinite(new Date(item.receivedAt).getTime()))lines.push("Received: "+formatDate(item.receivedAt)+" · "+formatTime(item.receivedAt)+" (Malta)");
 return lines;
}
function savedMessage(data,event,item){
 const lines=["✅ Appointment saved","","Appointment: "+plain(data.title,160),"📅 Date: "+formatDate(data.startsAt),"🕒 Time: "+formatTime(data.startsAt)+" (Malta)"];
 if(data.location)lines.push("📍 Location: "+plain(data.location,240));
 lines.push("",...sourceLines(event,item),"");
 const pending=data.reminders.filter(r=>r.state==="pending");
 if(!pending.length)lines.push("No Telegram reminders scheduled.");
 else{
  lines.push("🔔 Telegram reminder"+(pending.length>1?"s":"")+" scheduled:");
  for(const r of pending)lines.push("• "+formatDate(r.dueAt)+" · "+formatTime(r.dueAt)+" (Malta) — "+offsetLabel(r.minutes));
 }
 return lines.join("\n");
}
const ID=/^[a-f0-9]{64}$/;
function encode(action,id){
 if(!ID.test(id)||!["add","dismiss"].includes(action))throw Error("Invalid callback");
 return "mail_"+action+":"+Buffer.from(id,"hex").toString("base64url");
}
function decode(value){
 const m=/^mail_(add|dismiss):([A-Za-z0-9_-]{43})$/.exec(String(value||""));if(!m)return null;
 const id=Buffer.from(m[2],"base64url").toString("hex");
 return ID.test(id)&&encode(m[1],id)===value?{action:m[1],id}:null;
}
function privateSender(query,chat){
 return query?.message?.chat?.type==="private"&&String(query.message.chat.id)===String(chat)&&String(query.from?.id)===String(chat);
}
function offeredOffset(event,now=Date.now()){
 if(event?.kind!=="appointment"||event.reviewRequired===true||!event.date||!event.time)return null;
 try{const starts=validate({...event,reminderMinutes:[]},now).startsAt;return [1440,60,15,0].find(v=>starts-v*60000>now+60000)??null;}catch(_){return null;}
}
function buttonLabel(offset){return offset===1440?"Add · 1 day before":offset===60?"Add · 1 hour before":offset===15?"Add · 15 minutes before":"Add · At appointment time";}
async function act(db,owner,action,id,now=Date.now(),input=null){
 if(!ID.test(String(id||""))||!["add","dismiss","review"].includes(action))throw fail("Invalid email suggestion.");
 const ref=db.collection("appointment_mail_suggestions").doc(id);
 return db.runTransaction(async tx=>{
  const item=(await tx.get(ref)).data();
  if(!item||item.owner!==owner||item.status!=="pending"||item.expiresAt<=now)throw fail("Suggestion is no longer available.");
  if(action==="dismiss"){
   let event=null;try{event=JSON.parse(C.unseal(item.sealedTitle,owner+":"+id));}catch(_){}
   const lines=["Suggestion dismissed", "", "Appointment / notice: "+(plain(event?.title,160)||"Details unavailable")];
   if(event?.date)lines.push("Date: "+plain(event.date,10)+(event.time?" · "+plain(event.time,5)+" (as shown in email)":""));
   lines.push(...sourceLines(event,item),"","Your email was not changed. No appointment was created by this suggestion.");
   tx.update(ref,{status:"dismissed",sealedTitle:null,notification:"closed",notificationRetryAt:null});
   return lines.join("\n");
  }
  const conn=(await tx.get(db.collection("appointment_mail_connections").doc(C.hash(owner+":"+item.provider)))).data();
  if(!conn||conn.generation!==item.generation)throw fail("Mailbox connection changed. Review in Appointments.");
  const event=JSON.parse(C.unseal(item.sealedTitle,owner+":"+id));
  if(action==="review"&&event.category==="change")return require("./mail-change").apply(tx,db,owner,ref,item,event,input,now);
  const offset=item.offeredOffset;
  let data;
  if(action==="review"){
    if(!["appointment","flight"].includes(event.kind)||!input||typeof input!=="object")throw fail("This notification is not an appointment.");
    data=validate({title:input.title,date:input.date,time:input.time,location:input.location,notes:input.notes,reminderMinutes:input.reminderMinutes},now);
    if(data.reminders.some(r=>r.state!=="pending"))throw fail("One or more reminder times have passed. Choose a later reminder.");
  }else{
    if(event.kind!=="appointment"||event.reviewRequired===true||!Number.isInteger(offset)||![0,15,60,1440].includes(offset))throw fail("Review the original email in Appointments.");
    data=validate({title:event.title,date:event.date,time:event.time,location:event.location||"",notes:"Reviewed from an email suggestion.",reminderMinutes:[offset]},now);
    if(data.reminders[0].state!=="pending")throw fail("The offered reminder time has passed. Review in Appointments.");
  }
  const key=createHash("sha256").update(JSON.stringify([owner,data.title.toLowerCase(),data.startsAt,data.location.toLowerCase()])).digest("hex");
  const dest=db.collection("personal_appointments").doc(key),old=await tx.get(dest);
  const category=["meeting","expiration","deadline"].includes(event.category)?event.category:event.kind==="flight"?"flight":"appointment";
  const dateOnly=(category==="expiration"||category==="deadline")&&!event.time;
  if(old.exists)throw fail("An appointment with the same details exists. Review it in Appointments.");
  tx.set(dest,{...data,category,dateOnly,...(item.mailIdentity?{mailIdentity:item.mailIdentity}:{}),owner,status:"scheduled",nextAt:nextDue(data.reminders),createdAt:now,updatedAt:now});
  tx.update(ref,{status:"accepted",sealedTitle:null,notification:"closed",notificationRetryAt:null,appointmentId:key});
  return savedMessage(data,event,item);
 });
}
module.exports={encode,decode,privateSender,offeredOffset,buttonLabel,act};
