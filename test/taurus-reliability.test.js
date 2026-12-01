"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const W=require("../lib/mail-scan-window"),D=require("../lib/mail-action-decision"),A=require("../lib/mail-suggestion-approval");
const day=86400000,now=Date.parse("2026-12-01T10:00:00Z");
test("mail recovery window survives more than seven days of downtime and partial pages",()=>{
 const conn={connectedAt:now-30*day,scanMode:"inbox",scanCompletedThrough:now-15*day};
 const w=W.open(conn,"inbox",now);
 assert.equal(w.from,now-15*day-600000);
 const id="a".repeat(64),partial=W.advance(w,{folderReady:true,nextCursor:"p2"},false,[id]);
 assert.equal(partial.completedThrough,null);assert.equal(partial.window.cursor,null);
 const resumed=W.open({...conn,scanWindow:partial.window},"inbox",now+20*day);
 assert.equal(resumed.to,w.to);assert.deepEqual(resumed.done,[id]);
 const next=W.advance(resumed,{folderReady:true,nextCursor:"p2"},true,[id]);
 assert.equal(next.window.cursor,"p2");assert.deepEqual(next.window.done,[]);
 const end=W.advance(next.window,{folderReady:true,nextCursor:null},true,[]);
 assert.equal(end.completedThrough,w.to);assert.equal(end.window,null);
});
test("missing selected folder cannot advance a mailbox watermark",()=>{
 const w=W.open({connectedAt:now-20*day},"folder",now);
 assert.equal(w.from,now-27*day);
 assert.equal(W.advance(w,{folderReady:false},true,[]).completedThrough,null);
});
test("confirmed explicitly labelled Malta appointment enables a single Telegram approval",()=>{
 const event=D.decide({subject:"Appointment confirmation",receivedAt:now},"Your appointment is confirmed.\nDate: 2026-12-12\nTime: 14:30 (Malta)",now);
 assert.equal(event.reviewRequired,false);assert.equal(A.offeredOffset(event,now),1440);
 const ambiguous=D.decide({subject:"Appointment request",receivedAt:now},"Can we meet?\nDate: 2026-12-12\nTime: 14:30 (Malta)",now);
 assert.equal(ambiguous.reviewRequired,true);assert.equal(A.offeredOffset(ambiguous,now),null);
});
test("mail task still runs when reminder endpoint fails",async()=>{
 const {runScheduled}=await import("../integrations/cloudflare/taurus-reminder-worker.mjs");
 const calls=[];
 await assert.rejects(runScheduled({scheduledTime:now},{TAURUS_REMINDER_AUTHORIZATION:"Bearer taurus_cron_"+"x".repeat(43)},async url=>{
  calls.push(url);return url.endsWith("appointment-cron")?{ok:false,status:503}:{ok:true,json:async()=>({ok:true})};
 }),/independent tasks failed/);
 assert.equal(calls.length,2);assert.ok(calls.some(u=>u.endsWith("appointment-mail-cron")));
});
