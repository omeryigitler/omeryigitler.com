"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),U=require("../lib/appointment-usage"),R=require("../lib/mail-revocation");
test("usage aggregates only recorded nonnegative values and resets by UTC month",()=>{
 const now=Date.parse("2026-12-01T10:00:00Z");
 let u=U.add(null,{scanRuns:1,providerRequests:5,messagesAnalysed:3,unknown:99},now);
 u=U.add(u,{scanRuns:1,providerRequests:4,messagesAnalysed:-1},now+1000);
 assert.equal(u.scanRuns,2);assert.equal(u.providerRequests,9);assert.equal(u.messagesAnalysed,3);assert.equal(u.recordedSince,now);assert.equal(u.unknown,undefined);
 const next=Date.parse("2027-01-01T00:00:00Z");
 assert.equal(U.expose(u,next),null);assert.equal(U.add(u,{scanRuns:1},next).providerRequests,0);
});
test("meter counts attempted provider calls including rejection",async()=>{
 const meter=U.metered(async v=>{if(v==="bad")throw Error("network");return v;});
 assert.equal(await meter.fetch("ok"),"ok");await assert.rejects(meter.fetch("bad"));assert.equal(meter.requests(),2);
});
test("explicit Gmail revocation uses only fixed endpoint and form body, never query token",async()=>{
 const fake="test-refresh-value";
 const result=await R.revokeGmail(fake,async(url,o)=>{assert.equal(url,"https://oauth2.googleapis.com/revoke");assert.equal(o.method,"POST");assert.equal(o.body.get("token"),fake);assert.equal(o.redirect,"error");return {ok:true};});
 assert.equal(result,"revoked");assert.equal(await R.revokeGmail(fake,async()=>({ok:false})),"not_confirmed");assert.equal(await R.revokeGmail(fake,async()=>{throw Error("network");}),"not_confirmed");
});
