"use strict";
const {fail,validate,nextDue,wallTime}=require("./appointments-core");
const P=require("./mail-event-parser");
const fold=s=>String(s||"").toLocaleLowerCase("tr").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i");
function extractChange(subject,body,now){
 const all=fold(subject+"\n"+body);
 const subjectText=fold(subject).trim();
 // Policy text or hypothetical cancellation does not prove a change.
 const cancelled=/\b(?:cancelled|canceled|iptal edildi|iptal edilmistir|iptal oldu)\b/;
 const cancelRequest=/\b(?:let'?s|can we|could we|please|we need to|i need to)\s+cancel\b|\biptal edelim\b/;
 const moveRequest=/\b(?:let'?s|can we|could we|please|we need to|i need to)\s+(?:reschedule|postpone)\b|\b(?:erteleyelim|degistirelim)\b/;
 const clean=all.replace(/\b(?:if|unless|when) (?:you |your |the )?[^.\n]{0,80}\b(?:cancelled|canceled|rescheduled|delayed|postponed)\b[^.\n]*/g," ").replace(/\b(?:can|may|might|could) be (?:cancelled|canceled|rescheduled|delayed|postponed)\b/g," ");
 const cancel=cancelled.test(clean)||cancelRequest.test(clean)||/^(?:your )?(?:appointment|flight|booking|reservation|meeting) cancellation(?: notice| confirmation)?$/.test(subjectText);
 const move=/\b(?:rescheduled|postponed|delayed|ertelendi|ertelenmistir|degisti|degistirildi)\b/.test(clean)||moveRequest.test(clean)||/^(?:(?:your )?(?:appointment|flight|booking|reservation|meeting) (?:schedule change|update)|updated itinerary|revised itinerary)$/.test(subjectText);
 const changeAction=cancel===move?null:cancel?"cancel":"reschedule";
 const detected=cancel||move;
 let date=null,time=null;
 // Only explicitly NEW labelled values, not the original booking date or purchase time.
 if(changeAction==="reschedule"){
  const dates=[...new Set([...body.matchAll(/^\s*(?:new|updated|revised|rescheduled)\s+(?:appointment\s+)?date\s*:\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]+\s+\d{4})\s*$/gim)].map(m=>P.dateValue(m[1])).filter(Boolean))];
  const times=[...new Set([...body.matchAll(/^\s*(?:new|updated|revised|rescheduled)\s+(?:appointment\s+)?time\s*:\s*([01]?\d|2[0-3]):([0-5]\d)\s*(?:\(Malta\)|Malta|Europe\/Malta)\s*$/gim)].map(m=>m[1].padStart(2,"0")+":"+m[2]))];
  if(dates.length===1){try{if(wallTime(dates[0],times.length===1?times[0]:"23:59")>now){date=dates[0];time=times.length===1?times[0]:null;}}catch(_){}}
  const departures=[...new Set([...body.matchAll(/^\s*(?:new|updated|revised)\s+departure(?: time| date and time)?\s*:\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2}))\s*$/gim)].map(m=>m[1]))];
  if(departures.length===1&&!date){const flight=P.extract("Flight booking confirmation","Departure: "+departures[0],now);if(flight?.date&&flight.time){date=flight.date;time=flight.time;}}
 }
 return {changeAction,date,time,detected};
}
function candidates(items,owner,identity,now){
 const valid=items.filter(a=>a.owner===owner&&a.status==="scheduled"&&Number.isFinite(a.startsAt)&&a.startsAt>now);
 const matches=identity?valid.filter(a=>a.mailIdentity===identity):[];
 const ordered=[...matches,...valid.filter(a=>!matches.includes(a)).sort((a,b)=>a.startsAt-b.startsAt)].slice(0,100);
 return {matchedId:matches.length===1?matches[0].id:null,candidates:ordered.map(a=>({id:a.id,title:a.title,date:a.date,time:a.time,version:a.updatedAt||0,linked:matches.includes(a)}))};
}
async function apply(tx,db,owner,ref,item,event,input,now){
 if(event.category!=="change"||!input||!["cancel","reschedule"].includes(input.action)||event.changeAction&&event.changeAction!==input.action)throw fail("Choose the change described by the original email.");
 if(!/^[a-zA-Z0-9_-]{1,128}$/.test(input.appointmentId||"")||!Number.isFinite(input.version))throw fail("Select an existing appointment.");
 const target=db.collection("personal_appointments").doc(input.appointmentId),a=(await tx.get(target)).data();
 if(!a||a.owner!==owner||a.status!=="scheduled"||a.startsAt<=now||(a.updatedAt||0)!==input.version)throw fail("The selected appointment changed. Reopen this suggestion.","conflict",409);
 if(!Array.isArray(a.reminders)||a.reminders.some(r=>r.state==="sending"))throw fail("A reminder is being delivered. Try again shortly.","busy",409);
 let message;
 if(input.action==="cancel"){
  tx.update(target,{status:"cancelled",nextAt:null,reminders:a.reminders.map(r=>r.state==="pending"?{...r,state:"cancelled"}:r),updatedAt:now});
  message="Appointment cancelled. Pending reminders cancelled.";
 }else{
  const data=validate({title:a.title,date:input.date,time:input.time,location:a.location,notes:a.notes,reminderMinutes:a.reminders.map(r=>r.minutes)},now);
  if(data.startsAt===a.startsAt)throw fail("Choose a different appointment date or time.");
  // Preserve the owner's existing reminder offsets; already elapsed offsets are skipped.
  tx.update(target,{...data,nextAt:nextDue(data.reminders),updatedAt:now});
  message="Appointment rescheduled. Existing reminder offsets preserved."+(data.reminders.some(r=>r.state==="skipped")?" Past reminder times were skipped.":"");
 }
 tx.update(ref,{status:"accepted",sealedTitle:null,notification:"closed",notificationRetryAt:null,appointmentId:input.appointmentId});
 return message;
}
module.exports={extractChange,candidates,apply};
