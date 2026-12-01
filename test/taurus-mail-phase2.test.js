"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),crypto=require("node:crypto");
const I=require("../lib/mail-identity"),D=require("../lib/mail-action-decision"),M=require("../lib/mail-change"),Q=require("../lib/mail-notification-queue"),C=require("../lib/mail-suggestions-core");
const now=Date.parse("2026-12-01T10:00:00Z"),env={TAURUS_MAIL_KEY:crypto.randomBytes(32).toString("base64url")};
test("exact copies across mailboxes use same private digest, but different events and owners do not",()=>{
 const a={sender:"Clinic <booking@example.com>",subject:"Appointment confirmation",receivedAt:now},b={senderAddress:"booking@example.com",subject:a.subject,receivedAt:now+60000};
 const body="Booking reference: ABC123\nDate: 2026-12-12\nTime: 14:30 (Malta)",event={kind:"appointment",category:"meeting",date:"2026-12-12",time:"14:30"};
 const x=I.identity("owner",a,body,event,env),y=I.identity("owner",b,body,event,env);
 assert.equal(x.duplicateKey,y.duplicateKey);assert.equal(x.mailIdentity,y.mailIdentity);assert.match(x.mailIdentity,/^[a-f0-9]{64}$/);
 assert.notEqual(x.duplicateKey,I.identity("other",a,body,event,env).duplicateKey);
 assert.notEqual(x.duplicateKey,I.identity("owner",b,body.replace("14:30","15:30"),{...event,time:"15:30"},env).duplicateKey);
 assert.equal(I.identity("owner",a,body+"\nBooking reference: XYZ234",event,env).mailIdentity,null);
 const rel={kind:"appointment",category:"meeting",date:null,time:null};assert.notEqual(I.identity("owner",a,"Can we meet tomorrow?",rel,env).duplicateKey,I.identity("owner",{...a,receivedAt:now+86400000},"Can we meet tomorrow?",rel,env).duplicateKey);
});
test("duplicate claim suppresses active pending or previously reviewed copies, not a disconnected orphan",async()=>{
 const docs=new Map(),db={collection:n=>({doc:k=>n+"/"+k})},tx={get:async k=>({data:()=>docs.get(k)})};
 const key="copy",id="new",old="old",owner="owner";
 docs.set("appointment_mail_dedup/"+key,{owner,suggestionId:old,expiresAt:now+1000});
 docs.set("appointment_mail_suggestions/"+old,{owner,status:"pending",expiresAt:now+1000,provider:"gmail",generation:"g"});
 assert.equal((await I.duplicateInTransaction(tx,db,owner,key,id,now)).duplicate,false);
 docs.set("appointment_mail_connections/"+C.hash(owner+":gmail"),{owner,generation:"g"});
 assert.equal((await I.duplicateInTransaction(tx,db,owner,key,id,now)).duplicate,true);
 docs.set("appointment_mail_suggestions/"+old,{owner,status:"accepted"});
 assert.equal((await I.duplicateInTransaction(tx,db,owner,key,id,now)).duplicate,true);
});
test("cancellation and flight changes stay notices; only new explicit timezone-qualified time is prefilled",()=>{
 const cancel=D.decide({subject:"Your flight has been cancelled",receivedAt:now},"Your booking has been cancelled.",now);
 assert.equal(cancel.category,"change");assert.equal(cancel.changeAction,"cancel");assert.equal(cancel.kind,"notice");assert.equal(cancel.date,null);
 const move=D.decide({subject:"Your appointment has been rescheduled",receivedAt:now},"Your appointment has been rescheduled.\nDate: 2026-12-12\nTime: 09:00 (Malta)\nNew date: 2026-12-13\nNew time: 14:30 (Malta)",now);
 assert.equal(move.changeAction,"reschedule");assert.equal(move.date,"2026-12-13");assert.equal(move.time,"14:30");assert.equal(move.reviewRequired,true);
 const f=M.extractChange("Updated itinerary","New departure: 2026-12-12T14:30:00+03:00",now);
 assert.equal(f.time,"12:30");
 assert.equal(M.extractChange("Your appointment has been rescheduled","New date: 2026-12-13\nNew time: 14:30",now).time,null);
});
test("only a unique linked scheduled appointment is suggested; legacy and other-owner records remain safe",()=>{
 const row={owner:"owner",status:"scheduled",startsAt:now+10000,id:"a",title:"A",date:"2026-12-12",time:"10:00",updatedAt:1,mailIdentity:"key"};
 assert.equal(M.candidates([row,{...row,owner:"other",id:"x"}],"owner","key",now).matchedId,"a");
 assert.equal(M.candidates([row,{...row,id:"b"}],"owner","key",now).matchedId,null);
 assert.equal(M.candidates([row],"owner",null,now).matchedId,null);
});
test("explicit change transaction checks owner, version, action and preserves reminder timing",async()=>{
 const key="personal_appointments/a",ref="suggestion",docs=new Map();
 const db={collection:n=>({doc:k=>n+"/"+k})},tx={get:async k=>({data:()=>docs.get(k)}),update:(k,v)=>docs.set(k,{...docs.get(k),...v})};
 const row={owner:"owner",status:"scheduled",startsAt:now+10*86400000,title:"A",date:"2026-12-11",time:"12:00",updatedAt:1,reminders:[{minutes:1440,state:"pending"}]};
 docs.set(key,row);const event={category:"change",changeAction:"reschedule"};
 const input={action:"reschedule",appointmentId:"a",version:1,date:"2026-12-12",time:"14:30"};
 await assert.rejects(M.apply(tx,db,"other",ref,{},event,input,now));
 await assert.rejects(M.apply(tx,db,"owner",ref,{},event,{...input,version:0},now));
 await assert.rejects(M.apply(tx,db,"owner",ref,{},event,{...input,action:"cancel"},now));
 assert.match(await M.apply(tx,db,"owner",ref,{},event,input,now),/rescheduled/);
 assert.equal(docs.get(key).date,"2026-12-12");assert.equal(docs.get(key).reminders[0].minutes,1440);assert.equal(docs.get(ref).status,"accepted");
 await assert.rejects(M.apply(tx,db,"owner",ref,{},event,input,now));
 const current=docs.get(key);assert.match(await M.apply(tx,db,"owner",ref,{}, {category:"change",changeAction:"cancel"},{action:"cancel",appointmentId:"a",version:current.updatedAt},now),/cancelled/);
 assert.equal(docs.get(key).nextAt,null);assert.equal(docs.get(key).reminders[0].state,"cancelled");
});
test("notification retries only explicit 429 rejection, never ambiguous delivery",()=>{
 assert.equal(Q.outcome(200,{ok:true},1,now).notification,"sent");
 assert.deepEqual(Q.outcome(429,{ok:false,error_code:429,parameters:{retry_after:120}},1,now),{notification:"retry_wait",notificationRetryAt:now+120000});
 assert.equal(Q.outcome(429,{ok:false,error_code:429},4,now).notification,"failed");
 assert.equal(Q.outcome(403,{ok:false,error_code:403},1,now).notification,"failed");
 assert.equal(Q.outcome(502,{ok:false,error_code:502},1,now).notification,"uncertain");
 assert.equal(Q.outcome(429,{},1,now).notification,"uncertain");
});
test("ordinary concrete human scheduling is not rejected solely for technical topic",()=>{
 const event=D.decide({subject:"Meeting about deployment",receivedAt:now},"Can we meet tomorrow at 15:00 to discuss the deployment?",now);
 assert.equal(event?.category,"meeting");assert.equal(event.reviewRequired,true);
 assert.equal(D.decide({subject:"Deployment update",receivedAt:now},"Deployment scheduled for tomorrow at 15:00.",now),null);
});

test("cancellation policy or conditional language does not turn a confirmed booking into a cancellation",()=>{
 const subject="Flight booking confirmation";
 const result=D.decide({subject,receivedAt:now},"Your flight is confirmed.\nIf your flight is cancelled, contact us.\nCancellation policy applies.\nDeparture: 2026-12-12T14:30:00+03:00",now);
 assert.equal(result?.category,"flight");
 const move=D.decide({subject:"Updated itinerary",receivedAt:now},"Booking reference: ABC123\nNew departure: 2026-12-12T14:30:00+03:00",now);
 assert.equal(move?.category,"change");assert.equal(move.changeAction,"reschedule");assert.equal(move.time,"12:30");
});
