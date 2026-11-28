const test=require("node:test");
const assert=require("node:assert/strict");
const {wallTime,validate,nextDue,reminderOffsets,isAppointmentCommand}=require("../lib/appointments-core");
test("Malta winter and summer conversion",()=>{assert.equal(new Date(wallTime("2027-01-03","14:30")).toISOString(),"2027-01-03T13:30:00.000Z");assert.equal(new Date(wallTime("2027-07-03","14:30")).toISOString(),"2027-07-03T12:30:00.000Z");});
test("invalid calendar and DST",()=>{assert.throws(()=>wallTime("2027-02-30","10:00"));assert.throws(()=>wallTime("2027-03-28","02:30"));assert.throws(()=>wallTime("2027-10-31","02:30"));});
test("reminders and past times",()=>{const now=Date.parse("2027-01-01T10:00:00Z");const a=validate({title:"Dentist",date:"2027-01-02",time:"10:00",reminderMinutes:[1440,60,60]},now);assert.equal(a.reminders.length,2);assert.equal(a.reminders[0].state,"skipped");assert.equal(nextDue(a.reminders),a.startsAt-3600000);});
test("English and Turkish offsets",()=>{assert.deepEqual(reminderOffsets("remind me 1 day before and 2 hours before"),[1440,120]);assert.deepEqual(reminderOffsets("1 gün önceden bildir"),[1440]);assert.equal(isAppointmentCommand("randevu oluştur"),true);});
test("bad reminder values",()=>assert.throws(()=>validate({title:"A",date:"2027-01-01",time:"12:00",reminderMinutes:[-1]},0)));

test("combined reminder offsets",()=>assert.deepEqual(reminderOffsets("one day and two hours before"),[1440,120]));

test("monthly recurrence clamps short months and preserves original day",()=>{const {recurrenceDates}=require("../lib/appointments-core");assert.deepEqual(recurrenceDates("2027-01-31",{frequency:"monthly",count:3}),["2027-01-31","2027-02-28","2027-03-31"]);assert.throws(()=>recurrenceDates("2027-01-31",{frequency:"monthly",count:25}));});

test("OIDC scope is exact",()=>{const {validClaims}=require("../lib/appointment-oidc");const c={iss:"https://token.actions.githubusercontent.com",aud:"https://omeryigitler.com/taurus-appointment-scheduler",repository:"omeryigitler/omeryigitler.com",repository_id:"1116585867",repository_owner_id:"138784969",ref:"refs/heads/main",workflow_ref:"omeryigitler/omeryigitler.com/.github/workflows/appointment-reminders.yml@refs/heads/main",event_name:"schedule",iat:1000,exp:1300};assert.equal(validClaims(c,1010),true);for(const patch of [{ref:"refs/heads/feature"},{event_name:"pull_request"},{repository_id:"0"},{aud:"wrong"},{exp:1001}])assert.equal(validClaims({...c,...patch},1010),false);});
test("appointment matching rejects ambiguous titles and invalid IDs",()=>{const {matchAppointment,validateChange}=require("../lib/appointments-manage");const items=[{id:"a",title:"Dentist"},{id:"b",title:"Dentist"}];assert.equal(matchAppointment(items,"Dentist"),null);assert.equal(validateChange({action:"cancel",id:"other"},items),null);assert.equal(validateChange({action:"edit",id:"a",time:"15:00"},items).patch.time,"15:00");});

test("Telegram verification codes are strict and salted",()=>{const {digest,codeMatches}=require("../lib/appointment-connection");const hash=digest("salt","123456");assert.equal(codeMatches("salt","123456",hash),true);assert.equal(codeMatches("salt","123455",hash),false);assert.equal(codeMatches("salt","1234567",hash),false);assert.equal(codeMatches("other","123456",hash),false);});

test("primary Gateway subjects share the existing private appointment namespace",()=>{
  const {resolveGatewayOwner}=require("../lib/appointment-owner");
  const env={AGENT_ADMIN_UIDS:"existing-agent-uid"};
  const actor=uid=>({id:uid,uid,source:"gateway",role:"admin"});
  assert.equal(resolveGatewayOwner(actor("passkey_admin_primary"),env),"existing-agent-uid");
  assert.equal(resolveGatewayOwner(actor("telegram_admin_primary"),env),"existing-agent-uid");
  assert.equal(resolveGatewayOwner(actor("existing-agent-uid"),env),null);
  assert.equal(resolveGatewayOwner(actor("other_admin_primary"),env),null);
  assert.equal(resolveGatewayOwner({...actor("passkey_admin_primary"),source:"api_secret"},env),null);
  assert.equal(resolveGatewayOwner({...actor("passkey_admin_primary"),role:"user"},env),null);
  assert.equal(resolveGatewayOwner({...actor("passkey_admin_primary"),uid:"other"},env),null);
  assert.equal(resolveGatewayOwner(actor("passkey_admin_primary"),{AGENT_ADMIN_UIDS:"a,b"}),null);
});
test("Telegram verification is bound to an active primary Gateway subject",async()=>{
  const {isVerifiedConnection}=require("../lib/appointment-connection");
  const cfg={fingerprint:"fingerprint"},data={verifiedFingerprint:"fingerprint",verifiedBy:"passkey_admin_primary",verifiedAt:200000};
  const auth=user=>({getUser:async()=>user});
  const user={uid:"passkey_admin_primary",disabled:false,tokensValidAfterTime:new Date(100000).toISOString()};
  assert.equal(await isVerifiedConnection(data,cfg,auth(user)),true);
  assert.equal(await isVerifiedConnection({...data,verifiedBy:"other"},cfg,auth(user)),false);
  assert.equal(await isVerifiedConnection({...data,verifiedFingerprint:"wrong"},cfg,auth(user)),false);
  assert.equal(await isVerifiedConnection({...data,verifiedBy:undefined},cfg,auth(user)),false);
  assert.equal(await isVerifiedConnection(data,cfg,auth({...user,disabled:true})),false);
  assert.equal(await isVerifiedConnection(data,cfg,auth({...user,tokensValidAfterTime:new Date(300000).toISOString()})),false);
  assert.equal(await isVerifiedConnection(data,cfg,{getUser:async()=>{throw Error("missing");}}),false);
});

test("scheduler health distinguishes browser from automatic dispatch",()=>{
  const {publicHealth}=require("../lib/appointment-dispatch");
  assert.equal(publicHealth({lastBrowserAt:100000},100001).automaticHealthy,false);
  assert.equal(publicHealth({lastAutomaticSuccessAt:100000},100001).automaticHealthy,true);
  assert.equal(publicHealth({lastAutomaticSuccessAt:100000},1100000).automaticHealthy,false);
});
test("dispatch lease prevents concurrent browser and scheduler delivery",async()=>{
  const {dispatch}=require("../lib/appointment-dispatch");
  let d={},runs=0;
  const ref={};const db={collection:()=>({doc:()=>ref}),runTransaction:async fn=>fn({get:async()=>({data:()=>d}),set:(_,value)=>{d={...d,...value};},update:(_,value)=>{d={...d,...value};}})};
  const args={db,owner:"owner",connection:async()=>({token:"dummy",chat:"dummy"}),runDue:async()=>{runs++;return {sent:1,failed:0,uncertain:0};}};
  const first=await dispatch({...args,source:"browser",now:100000});
  const second=await dispatch({...args,source:"scheduled",now:100001});
  assert.equal(first.sent,1);assert.equal(second.skipped,"recent_dispatch");assert.equal(runs,1);assert.equal(d.lastAutomaticAt,100001);assert.equal(d.lastAutomaticSuccessAt,undefined);
  await dispatch({...args,source:"scheduled",now:150000});assert.equal(runs,2);assert.ok(d.lastAutomaticSuccessAt);
});

test("legacy manual success cannot certify independent scheduling",()=>{
  const {publicHealth}=require("../lib/appointment-dispatch");
  assert.equal(publicHealth({lastScheduledSuccessAt:100000,lastManualAt:100000},100001).automaticHealthy,false);
  assert.equal(publicHealth({lastAutomaticSuccessAt:100000,lastAutomaticSource:"external"},100001).automaticHealthy,true);
});
test("manual dispatch does not record an automatic success",async()=>{
  const {dispatch}=require("../lib/appointment-dispatch");
  let d={};const db={collection:()=>({doc:()=>({})}),runTransaction:async fn=>fn({get:async()=>({data:()=>d}),set:(_,value)=>{d={...d,...value};},update:(_,value)=>{d={...d,...value};}})};
  const args={db,owner:"owner",connection:async()=>({token:"dummy",chat:"dummy"}),runDue:async()=>({sent:0,failed:0,uncertain:0})};
  await dispatch({...args,source:"manual",now:100000});assert.equal(d.lastManualAt,100000);assert.equal(d.lastAutomaticSuccessAt,undefined);
  await dispatch({...args,source:"external",now:150000});assert.equal(d.lastAutomaticSource,"external");assert.ok(d.lastAutomaticSuccessAt);
});

test("external scheduler credentials are strict, hashed, and revocable",()=>{
  const {hash,matches}=require("../lib/appointment-scheduler-credential");
  const token="taurus_cron_"+require("node:crypto").randomBytes(32).toString("base64url");
  assert.equal(matches(token,{hash:hash(token),enabled:true}),true);
  assert.equal(matches(token,{hash:hash(token),enabled:false}),false);
  assert.equal(matches("Bearer "+token,{hash:hash(token),enabled:true}),false);
  assert.equal(matches(token,{hash:"0".repeat(64),enabled:true}),false);
  assert.equal(matches(token,undefined),false);
});
test("scheduler key generation keeps only a digest and permits revocation",async()=>{
  const C=require("../lib/appointment-scheduler-credential");let data;
  const ref={get:async()=>({data:()=>data}),set:async value=>{data=value;}};
  const db={collection:()=>({doc:()=>ref}),runTransaction:async fn=>fn({get:()=>ref.get(),set:(_,value)=>{data=value;}})};
  const result=await C.issue(db,"test",100000);
  assert.equal(data.enabled,true);assert.notEqual(data.hash,result.authorization);assert.equal(JSON.stringify(data).includes(result.authorization),false);
  assert.equal(await C.authorize(db,"test",{headers:{authorization:result.authorization}}),true);
  await assert.rejects(C.issue(db,"test",100001));
  await C.revoke(db,"test");assert.equal(await C.authorize(db,"test",{headers:{authorization:result.authorization}}),false);
});

test("appointment Telegram layout preserves Malta date, time and reminder",()=>{
  const {reminderMessage}=require("../lib/appointment-telegram-message");
  const p=reminderMessage({title:"Meeting",startsAt:Date.parse("2026-11-28T20:57:00Z"),location:"Sliema"},{minutes:15});
  assert.ok(p.text.startsWith("<b>TAURUS OS // APPOINTMENT REMINDER</b>\n\n<b>Meeting</b>"));
  assert.ok(p.text.includes("Saturday, 28 November 2026"));
  assert.ok(p.text.includes("21:57 (Malta)"));
  assert.ok(p.text.includes("15 minutes before"));
  assert.ok(p.text.includes("Sliema"));
  assert.equal(p.parse_mode,"HTML");
  assert.equal(p.link_preview_options.is_disabled,true);
  assert.equal(p.reply_markup.inline_keyboard.length,1);
  assert.equal(p.reply_markup.inline_keyboard[0].length,1);
  assert.equal(p.reply_markup.inline_keyboard[0][0].url,"https://start.omeryigitler.com/appointments");
  assert.equal(p.text.includes("https://"),false);
});
test("appointment Telegram user text cannot inject markup",()=>{
  const {reminderMessage,offsetLabel}=require("../lib/appointment-telegram-message");
  const p=reminderMessage({title:'<b>Fake</b> &\nextra',location:'<a href="x">bad</a>',startsAt:Date.parse("2026-07-01T10:00:00Z")},{minutes:1500});
  assert.ok(p.text.includes("&lt;b&gt;Fake&lt;/b&gt; &amp; extra"));
  assert.ok(!p.text.includes('<a href='));
  assert.ok(p.text.includes("12:00 (Malta)"));
  assert.equal(offsetLabel(1500),"1 day, 1 hour before");
  assert.equal(offsetLabel(0),"At appointment time");
  const noLocation=reminderMessage({title:"Meeting",startsAt:Date.parse("2026-11-28T20:57:00Z")},{minutes:15});
  assert.ok(!noLocation.text.includes("Location:"));
});
