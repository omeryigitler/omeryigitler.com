const test=require("node:test");
const assert=require("node:assert/strict");
const P=require("../lib/mail-event-parser");
const C=require("../lib/mail-suggestions-core");
const now=Date.parse("2026-11-28T00:00:00Z");
test("extracts explicit future Malta appointment",()=>{
 const a=P.extract("Brown's Pharmacy appointment","Appointment date: 12 December 2026\nAppointment time: 14:30 (Malta)",now);
 assert.equal(a.title,"Brown's Pharmacy appointment");assert.equal(a.date,"2026-12-12");assert.equal(a.time,"14:30");
});
test("flight dates require original timezone review",()=>{const a=P.extract("Turkish Airlines e-ticket","Date: 2026-12-12\nTime: 14:30 (Malta)",now);assert.equal(a.kind,"flight");assert.equal(a.date,null);});
test("sensitive content and ambiguous times do not become appointments",()=>{
 assert.equal(P.extract("Appointment verification code","OTP",now),null);
 assert.equal(P.extract("Appointment","Date: 2026-12-12\nTime: 14:30",now).date,null);
 assert.equal(P.extract("Appointment","Date: 2026-12-12\nDate: 2026-12-13\nTime: 14:30 (Malta)",now).date,null);
 assert.equal(P.extract("Appointment cancelled","Date: 2026-12-12\nTime: 14:30 (Malta)",now).kind,"notice");
});
test("MIME skips attachments and HTML",()=>{
 const p={mimeType:"multipart/mixed",parts:[{mimeType:"text/plain",body:{data:Buffer.from("Date: 2026-12-12").toString("base64url")}},{mimeType:"text/plain",filename:"secret.txt",body:{data:Buffer.from("secret").toString("base64url")}},{mimeType:"text/html",body:{data:Buffer.from("<script>").toString("base64url")}}]};
 assert.equal(P.plainMime(p),"Date: 2026-12-12");
});
test("mail OAuth read-only scopes reject sending and modifying",()=>{
 assert.equal(C.scopeAllowed("gmail",C.SPECS.gmail.scope),true);
 assert.equal(C.scopeAllowed("gmail",C.SPECS.gmail.scope+" https://www.googleapis.com/auth/gmail.send"),false);
 assert.equal(C.scopeAllowed("outlook","Mail.Read offline_access"),true);
 assert.equal(C.scopeAllowed("outlook","Mail.Read Mail.Send"),false);
 assert.equal(C.scopeAllowed("outlook","Mail.ReadWrite"),false);
});

test("Malta in footer does not establish timezone",()=>assert.equal(P.extract("Appointment","Date: 2026-12-12\nTime: 14:30\nOffice: Malta",now).date,null));
test("explicit departure offset is converted to Malta time for review only",()=>{
 const a=P.extract("Turkish Airlines e-ticket","Route: IST -> MLA\nDeparture: 2026-12-12T14:30+03:00",now);
 assert.equal(a.route,"IST → MLA");assert.equal(a.date,"2026-12-12");assert.equal(a.time,"12:30");
 assert.equal(require("../lib/mail-suggestion-approval").offeredOffset(a,now),null);
});
test("Telegram suggestion callbacks are compact and private-chat restricted",()=>{
 const A=require("../lib/mail-suggestion-approval"),id="a".repeat(64),value=A.encode("add",id);
 assert.ok(Buffer.byteLength(value)<=64);assert.deepEqual(A.decode(value),{action:"add",id});
 assert.equal(A.decode("mail_add:bad"),null);
 assert.equal(A.privateSender({message:{chat:{type:"private",id:123}},from:{id:123}},"123"),true);
 assert.equal(A.privateSender({message:{chat:{type:"group",id:123}},from:{id:123}},"123"),false);
 assert.equal(A.privateSender({message:{chat:{type:"private",id:123}},from:{id:456}},"123"),false);
 assert.equal(A.offeredOffset({kind:"appointment",title:"Meeting",date:"2026-12-12",time:"14:30"},now),1440);
});

test("invalid flight calendar date does not prefill",()=>{
 const a=P.extract("Flight booking","Departure: 2027-02-30T14:30+03:00",now);
 assert.equal(a.date,null);
});

test("message moved outside selected folder is never processed",async()=>{
 const fetcher=async()=>({ok:true,text:async()=>JSON.stringify({labelIds:["other"],payload:{mimeType:"text/plain",body:{data:"c2VjcmV0"}}})});
 assert.equal(await C.readBody("gmail","test",{id:"one",label:"review"},fetcher),null);
 const graph=async()=>({ok:true,text:async()=>JSON.stringify({parentFolderId:"other",body:{contentType:"text",content:"secret"}})});
 assert.equal(await C.readBody("outlook","test",{id:"one",label:"review"},graph),null);
});
test("Telegram approval is one-time, owner-bound, and creates only after explicit action",async()=>{
 const A=require("../lib/mail-suggestion-approval");
 const oldKey=process.env.TAURUS_MAIL_KEY;process.env.TAURUS_MAIL_KEY=require("node:crypto").randomBytes(32).toString("base64url");
 try{
 const owner="owner",id="a".repeat(64),path="appointment_mail_suggestions/"+id,docs=new Map();
 const event={title:"Appointment email",kind:"appointment",date:"2026-12-12",time:"14:30"};
 docs.set(path,{owner,provider:"gmail",generation:"g",status:"pending",expiresAt:now+86400000,offeredOffset:1440,sealedTitle:C.seal(JSON.stringify(event),owner+":"+id)});
 docs.set("appointment_mail_connections/"+C.hash(owner+":gmail"),{generation:"g"});
 const db={collection:name=>({doc:key=>name+"/"+key}),runTransaction:async fn=>fn({get:async k=>({data:()=>docs.get(k),exists:docs.has(k)}),set:(k,v)=>docs.set(k,v),update:(k,v)=>docs.set(k,{...docs.get(k),...v})})};
 await assert.rejects(A.act(db,"other","add",id,now));
 assert.equal([...docs.keys()].filter(k=>k.startsWith("personal_appointments/")).length,0);
 assert.match(await A.act(db,owner,"add",id,now),/Appointment saved/);
 assert.equal(docs.get(path).status,"accepted");assert.equal(docs.get(path).sealedTitle,null);
 assert.equal([...docs.keys()].filter(k=>k.startsWith("personal_appointments/")).length,1);
 await assert.rejects(A.act(db,owner,"add",id,now));
 assert.equal([...docs.keys()].filter(k=>k.startsWith("personal_appointments/")).length,1);
 }finally{if(oldKey===undefined)delete process.env.TAURUS_MAIL_KEY;else process.env.TAURUS_MAIL_KEY=oldKey;}
});

test("personal Outlook app uses consumers authority for both OAuth endpoints",()=>{
 assert.equal(C.SPECS.outlook.auth,"https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize");
 assert.equal(C.SPECS.outlook.token,"https://login.microsoftonline.com/consumers/oauth2/v2.0/token");
 assert.equal(C.SPECS.outlook.scope,"https://graph.microsoft.com/Mail.Read offline_access");
 assert.equal(C.SPECS.gmail.scope,"https://www.googleapis.com/auth/gmail.readonly");
});

test("scan diagnostics expose only safe stage, code and numeric status",()=>{
 assert.deepEqual(C.scanDiagnostic("folder",{code:"mail_provider_error",providerStatus:403,message:"private token"}),{stage:"folder",code:"mail_provider_error",httpStatus:403});
 assert.deepEqual(C.scanDiagnostic("private text",{code:"secret",providerStatus:"secret"}),{stage:"unknown",code:"scan_failed",httpStatus:null});
});
test("mail request errors capture HTTP status without exposing response body",async()=>{
 await assert.rejects(C.request("https://example.com",{},async()=>({ok:false,status:403,text:async()=>{throw Error("Do not read error body");}})),e=>e.providerStatus===403&&e.code==="mail_provider_error");
});

test("membership visit requires a confirmed date and never invents time",()=>{
 const subject="Membership renewal";
 assert.ok(C.subjectCandidate(subject));
 const a=P.extract(subject,"Our team will be expecting you on Monday 30th November to renew your membership.",now);
 assert.equal(a.title,"Upcoming visit");assert.equal(a.date,"2026-11-30");assert.equal(a.time,null);
 assert.equal(P.extract(subject,"Special offer on memberships, buy today.",now),null);
 assert.equal(P.extract(subject,"We will be expecting you on Tuesday 30 November.",now),null);
 assert.equal(require("../lib/mail-suggestion-approval").offeredOffset(a,now),null);
});

test("membership subject with second-year qualifier is eligible",()=>{
 const subject="Membership second-year renewal";
 assert.ok(C.subjectCandidate(subject));
 const a=P.extract(subject,"We will be expecting you on Monday 30th November to renew your membership.",now);
 assert.equal(a.date,"2026-11-30");assert.equal(a.time,null);
});

test("web review requires pending owner suggestion and atomically consumes it",async()=>{
 const A=require("../lib/mail-suggestion-approval");
 const oldKey=process.env.TAURUS_MAIL_KEY;process.env.TAURUS_MAIL_KEY=require("node:crypto").randomBytes(32).toString("base64url");
 try{
 const owner="owner",id="b".repeat(64),path="appointment_mail_suggestions/"+id,docs=new Map();
 const event={title:"Upcoming visit",kind:"appointment",date:"2026-12-12",time:null};
 docs.set(path,{owner,provider:"outlook",generation:"g",status:"pending",expiresAt:now+86400000,sealedTitle:C.seal(JSON.stringify(event),owner+":"+id)});
 docs.set("appointment_mail_connections/"+C.hash(owner+":outlook"),{generation:"g"});
 const db={collection:name=>({doc:key=>name+"/"+key}),runTransaction:async fn=>fn({get:async k=>({data:()=>docs.get(k),exists:docs.has(k)}),set:(k,v)=>docs.set(k,v),update:(k,v)=>docs.set(k,{...docs.get(k),...v})})};
 const input={title:"Upcoming visit",date:"2026-12-12",time:"14:30",location:"",notes:"",reminderMinutes:[1440]};
 await assert.rejects(A.act(db,"other","review",id,now,input));
 await assert.rejects(A.act(db,owner,"review",id,now,{...input,time:""}));
 assert.equal(docs.get(path).status,"pending");
 assert.match(await A.act(db,owner,"review",id,now,input),/Appointment saved/);
 assert.equal(docs.get(path).status,"accepted");
 await assert.rejects(A.act(db,owner,"review",id,now,{...input,time:"15:30"}));
 assert.equal([...docs.keys()].filter(k=>k.startsWith("personal_appointments/")).length,1);
 }finally{if(oldKey===undefined)delete process.env.TAURUS_MAIL_KEY;else process.env.TAURUS_MAIL_KEY=oldKey;}
});

test("ticket purchase timestamp must not be interpreted as departure",()=>{
 const a=P.extract("Turkish Airlines - Online Ticket - Information Message","Transaction date: 26 November 2026 23:19 (GMT +03)\nFlight details\nPlease view Manage booking page for detailed information regarding your flight.",now);
 assert.equal(a.kind,"flight");assert.equal(a.date,null);assert.equal(a.time,null);
 assert.match(a.reviewReason,/original ticket or PDF/);
});
