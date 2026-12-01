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

test("inbox contextual classifier detects unlabelled personal proposals and deadlines",()=>{
 const I=require("../lib/mail-inbox-context");
 const received=Date.parse("2026-11-28T22:00:00Z");
 const cases=[
 ["Hello","Yarın 15:00'te buluşalım mı?","meeting","2026-11-29","15:00"],
 ["Hi","Are you free for coffee on Friday at 10:30?","meeting","2026-12-04","10:30"],
 ["Update","Your subscription expires in 7 days.","expiration","2026-12-05",null],
 ["Renewal","Your domain will expire on December 15.","expiration","2026-12-15",null],
 ["Update","Your payment is due on Monday.","deadline","2026-11-30",null],
 ["Bilgi","Aboneliğinizin süresi 7 gün sonra dolacak.","expiration","2026-12-05",null],
 ["Reminder","Please submit your documents by Friday.","deadline","2026-12-04",null],
 ["Meeting","Let's cancel tomorrow's meeting.","change","2026-11-29",null]
 ];
 for(const [subject,body,category,date,time] of cases){
  const a=I.classify(subject,body,received,received);
  assert.equal(a?.category,category,body);assert.equal(a.date,date,body);assert.equal(a.time,time,body);assert.equal(a.reviewRequired,true);
  assert.equal(require("../lib/mail-suggestion-approval").offeredOffset(a,received),null);
 }
 assert.equal(I.classify("Hello","Your verification code is 123456. Meet tomorrow.",received,received),null);
 assert.equal(I.classify("Newsletter","Shop now! Special offer.",received,received),null);
 const delayed=I.classify("Hi","Let's meet tomorrow at 15:00.",received,received+3*3600000);
 assert.equal(delayed.date,"2026-11-29");
 assert.equal(I.classify("Hi","Let's meet tomorrow at 15:00 or 16:00.",received,received).time,null);
});
test("inbox monitoring is opt-in and can be reverted",async()=>{
 const S=require("../lib/mail-inbox-settings"),docs=new Map();
 const db={collection:name=>({doc:key=>({get:async()=>({data:()=>docs.get(name+"/"+key)}),set:async value=>docs.set(name+"/"+key,value)})})};
 assert.equal((await S.settings(db,"owner")).mode,"folder");
 await S.setMode(db,"owner","inbox");assert.equal((await S.settings(db,"owner")).mode,"inbox");
 await S.setMode(db,"owner","folder");assert.equal((await S.settings(db,"owner")).mode,"folder");
 await assert.rejects(S.setMode(db,"owner","all"));
});
test("Gmail inbox mode is bounded and not restricted to subject whitelist",async()=>{
 const calls=[];const mock=async url=>{calls.push(url);return {ok:true,text:async()=>JSON.stringify({messages:[{id:"one"}],nextPageToken:"next"})};};
 const r=await C.inboxPage("gmail","test",{cutoff:now},mock);
 assert.equal(r.messages[0].label,"INBOX");assert.equal(r.nextCursor,"next");
 const u=new URL(calls[0]);assert.equal(u.searchParams.get("labelIds"),"INBOX");assert.equal(u.searchParams.get("maxResults"),"20");
 const metadata=async()=>({ok:true,text:async()=>JSON.stringify({labelIds:["INBOX"],internalDate:String(now),payload:{headers:[{name:"Subject",value:"Hello"}]}})});
 assert.equal((await C.inboxMetadata("gmail","test",r.messages[0],metadata)).subject,"Hello");
});

test("HTML-only Inbox messages can be parsed without script, remote URL or attachment processing",()=>{
 const P=require("../lib/mail-event-parser"),I=require("../lib/mail-inbox-context");
 const html="<p>Your domain expires on 15/12/2026.</p><script>Meet tomorrow at 09:00</script><img src='https://invalid.test/tracker'><a href='https://invalid.test/'>Renew</a>";
 const part={mimeType:"text/html",body:{data:Buffer.from(html).toString("base64url")}};
 const body=P.inboxMime(part);assert.ok(!body.includes("09:00"));assert.ok(!body.includes("https://"));
 assert.equal(P.inboxMime({...part,filename:"attachment.html"}),"");
 const event=I.classify("Notice",body,now,now);assert.equal(event.date,"2026-12-15");assert.equal(event.category,"expiration");
});
test("next weekday uses Malta calendar week and ambiguous numeric dates stay unset",()=>{
 const I=require("../lib/mail-inbox-context"),received=Date.parse("2026-11-29T10:00:00Z");
 assert.equal(I.classify("Hi","Let's meet next Monday at 15:00.",received,received).date,"2026-11-30");
 assert.equal(I.extractDate("01/02/2027",received,received),null);
});
test("refresh scope may be omitted only for a previously validated refresh flow",async()=>{
 const C=require("../lib/mail-suggestions-core");
 const env={TAURUS_MAIL_ENABLED:"true",TAURUS_MAIL_KEY:Buffer.alloc(32,1).toString("base64url"),TAURUS_GMAIL_CLIENT_ID:"test",TAURUS_GMAIL_CLIENT_SECRET:"test"};
 const fake=data=>async()=>({ok:true,text:async()=>JSON.stringify(data)});
 assert.equal((await C.tokenRequest("gmail",{grant_type:"refresh_token",refresh_token:"fixture"},fake({access_token:"fixture"}),env)).access_token,"fixture");
 await assert.rejects(C.tokenRequest("gmail",{grant_type:"authorization_code"},fake({access_token:"fixture"}),env),e=>e.code==="mail_scope_invalid");
 await assert.rejects(C.tokenRequest("gmail",{grant_type:"refresh_token"},fake({access_token:"fixture",scope:"https://mail.google.com/"}),env),e=>e.code==="mail_scope_invalid");
});

test("expiration reminder distinguishes chosen time from original date-only notice",()=>{
 const R=require("../lib/appointment-telegram-message");
 const m=R.reminderMessage({category:"expiration",dateOnly:true,title:"Domain expiration",startsAt:Date.parse("2026-12-15T08:00:00Z")},{minutes:0});
 assert.match(m.text,/EXPIRATION REMINDER/);assert.match(m.text,/Reminder reference time/);assert.match(m.text,/At selected reminder time/);
});

test("notification includes mailbox, safe sender, subject and received time",()=>{
 const S=require("../lib/mail-notification-source");
 const source=S.sourceInfo({sender:"Example Team <person@example.test>",subject:"Your subscription expires in 7 days"});
 assert.equal(source.sender,"Example Team");assert.equal(source.subject,"Your subscription expires in 7 days");
 const m=S.notification({title:"Subscription renewal",source,category:"expiration",date:"2026-12-05",reviewReason:"Verify deadline."},"outlook",now);
 assert.match(m,/Mailbox: Outlook/);assert.match(m,/From: Example Team/);assert.match(m,/Subject: Your subscription expires in 7 days/);assert.match(m,/Received:/);assert.ok(!m.includes("person@example.test"));
 assert.equal(S.sourceInfo({subject:"Your password reset code"}).subject,null);
});
test("generic availability and appointment marketing without a concrete request do not alert",()=>{
 const I=require("../lib/mail-inbox-context");
 assert.equal(I.classify("Newsletter","Coffee is available now. Book an appointment for our special offer.",now,now),null);
 assert.equal(I.classify("Update","Appointments are available.",now,now),null);
 assert.equal(I.classify("Hi","Yarın 15:00'te buluşalım mı?",now,now).category,"meeting");
});

test("meeting details distinguish purpose and explicit location, including Gmail test",()=>{
 const I=require("../lib/mail-inbox-context"),received=Date.parse("2026-11-29T01:14:00Z");
 const x=I.classify("Coffee tomorrow?","Hi,\nAre you free to meet tomorrow at 15:00 in Sliema for coffee?",received,received);
 assert.equal(x.title,"Coffee meeting");assert.equal(x.location,"Sliema");assert.equal(x.date,"2026-11-30");assert.equal(x.time,"15:00");
 assert.equal(I.classify("Hi","Yarın 15:00'te Sliema'da kahve içmek için buluşalım mı?",received,received).location,"Sliema");
 assert.equal(I.classify("Hi","Let's meet tomorrow at 15:00 in Sliema or at Valletta.",received,received).location,null);
 assert.equal(I.classify("Hi","Let's meet tomorrow at 15:00.",received,received).location,null);
 const S=require("../lib/mail-notification-source");
 const m=S.notification({...x,title:"<Coffee>",source:{sender:"A & B",subject:"Coffee tomorrow?"}},"gmail",received);
 assert.match(m,/&lt;Coffee&gt;/);assert.match(m,/A &amp; B/);assert.match(m,/Monday, 30 November 2026/);assert.match(m,/Sliema/);assert.match(m,/15:00/);
});

test("airline marketing is not a flight reservation",()=>{
 const I=require("../lib/mail-inbox-context");
 const subject="Enjoy an exclusive 20% discount on international flights!";
 const body="Book now and save on flights. Offer valid until 15 December 2026.";
 assert.equal(P.extract(subject,body,now),null);
 assert.equal(I.classify(subject,body,now,now),null);
 assert.equal(P.extract("Cheap flights to Malta","Explore our destinations.",now),null);
 assert.equal(P.extract("Uçuşlarda %20 indirim","Kampanya 15 Aralık 2026 tarihine kadar geçerli.",now),null);
});
test("transactional flight notices still work with marketing footers",()=>{
 assert.equal(P.extract("Turkish Airlines - Online Ticket - Information Message","Flight details\nManage booking\nSpecial offer",now).kind,"flight");
 assert.equal(P.extract("Your flight has been cancelled","Your booking has been cancelled.",now).kind,"notice");
 assert.equal(P.extract("Flight booking","Route: IST -> MLA\nDeparture: 2026-12-12T14:30+03:00",now).kind,"flight");
 const I=require("../lib/mail-inbox-context");
 assert.equal(I.classify("Hi","Let's meet tomorrow at 15:00.",now,now).category,"meeting");
 assert.equal(I.classify("Reminder","Your subscription expires in 7 days.",now,now).category,"expiration");
});

test("Netlify mail is excluded by sender domain, not by subject or display name",()=>{
 const F=require("../lib/mail-intent-filter");
 assert.equal(F.excludedSender({sender:"Netlify team@netlify.com"}),true);
 assert.equal(F.excludedSender({sender:"Netlify <team@netlify.com>"}),true);
 assert.equal(F.excludedSender({sender:"Netlify",senderAddress:"notifications@updates.netlify.com"}),true);
 assert.equal(F.excludedSender({sender:"Netlify <person@example.com>"}),false);
 assert.equal(F.excludedSender({sender:"person@example.com",subject:"Netlify meeting tomorrow"}),false);
 assert.equal(F.excludedSender({sender:"team@netlify.com.example.com"}),false);
});

test("single decision boundary rejects unrelated, historical, marketing and operational mail",()=>{
 const D=require("../lib/mail-action-decision");
 const negatives=[
 ["Weekly status","Build failed. Deployment scheduled for tomorrow at 15:00."],
 ["Service update","Your team has used all available credits. Upgrade to restore full service."],
 ["Meeting report","Yesterday's meeting was productive. Our next newsletter arrives Friday."],
 ["New article","This article describes how to book an appointment on December 15."],
 ["Your order has shipped","Delivery date: 2026-12-15. Track your package."],
 ["Flight deals","Save 20% on international flights. Offer valid until December 15."],
 ["Reminder","No action required. Your appointment is not a booking confirmation."],
 ["Hi","Thanks for your message.\nOn Monday someone wrote:\nLet's meet tomorrow at 15:00."],
 ["Update","The meeting room is available on Friday."],
 ["Account update","Your deployment credits expire soon. Upgrade to restore service."],
 ["News","Flight bookings are available."],
 ["System notification","A new workflow run is scheduled on Monday."],
 ["Appointment tips","Book an appointment today for our special offer."]
 ];
 for(const [subject,body] of negatives)assert.equal(D.decide({subject,receivedAt:now},body,now),null,subject);
 const positives=[
 ["Hi","Yarın 15:00'te Valletta'da kahve içmek için buluşalım mı?","meeting"],
 ["Coffee tomorrow?","Are you free to meet tomorrow at 15:00 in Sliema for coffee?","meeting"],
 ["Appointment","Appointment date: 12 December 2026\nAppointment time: 14:30 (Malta)","meeting"],
 ["Membership renewal","We will be expecting you on Monday 30th November to renew your membership.","meeting"],
 ["Renewal","Your domain will expire on December 15.","expiration"],
 ["Reminder","Your subscription expires in 7 days.","expiration"],
 ["Update","Your insurance expires next month.","expiration"],
 ["Update","Your payment is due on Monday.","deadline"],
 ["Documents","Please submit your documents by Friday.","deadline"],
 ["Turkish Airlines - Online Ticket - Information Message","Flight details. Manage booking.","flight"],
 ["Your flight has been cancelled","Your booking has been cancelled.","change"],
 ["Hi","Let's cancel tomorrow's meeting.","change"]
 ];
 for(const [subject,body,category] of positives)assert.equal(D.decide({subject,receivedAt:now},body,now)?.category,category,subject);
});

test("Gmail list retries a transient network failure and keeps the identical scan window",async()=>{
 const urls=[];
 const data=await C.inboxPage("gmail","test",{cutoff:now-600000,before:now},async url=>{
   urls.push(url);if(urls.length===1)throw new TypeError("private network error");
   return {ok:true,text:async()=>JSON.stringify({messages:[{id:"abc"}]})};
 });
 assert.equal(urls.length,2);assert.equal(urls[0],urls[1]);assert.equal(data.messages[0].id,"abc");
});
test("Gmail list does not retry an authorization rejection",async()=>{
 let requests=0;
 await assert.rejects(C.inboxPage("gmail","test",{cutoff:now},async()=>{requests++;return {ok:false,status:401};}),e=>e.providerStatus===401);
 assert.equal(requests,1);
});
test("Gmail invalid list fails closed instead of silently advancing the watermark",async()=>{
 let requests=0;
 await assert.rejects(C.inboxPage("gmail","test",{cutoff:now},async()=>{requests++;return {ok:true,text:async()=>JSON.stringify({messages:"invalid"})};}),e=>e.code==="mail_invalid_response");
 assert.equal(requests,2);
});
test("mail transport diagnostics distinguish safe failure categories without raw details",async()=>{
 for(const [name,code] of [["TimeoutError","mail_timeout"],["TypeError","mail_network_error"]]){
  await assert.rejects(C.request("https://example.com",{},async()=>{throw Object.assign(Error("sensitive"),{name});}),e=>{assert.equal(e.code,code);assert.equal(e.message.includes("sensitive"),false);assert.equal(C.scanDiagnostic("folder",e).code,code);return true;});
 }
 await assert.rejects(C.request("https://example.com",{},async()=>({ok:true,text:async()=>"<private>"})),e=>e.code==="mail_invalid_response");
});

test("Gmail full list response retains empty-window evidence and accepts nullable optional pagination",async()=>{
 const calls=[];const mock=async url=>{calls.push(new URL(url));return {ok:true,text:async()=>JSON.stringify({resultSizeEstimate:0,messages:null,nextPageToken:null})};};
 const r=await C.inboxPage("gmail","test",{cutoff:now-600000,before:now},mock);
 assert.equal(calls.length,1);assert.equal(calls[0].searchParams.has("fields"),false);assert.equal(calls[0].searchParams.get("alt"),"json");
 assert.deepEqual(r.messages,[]);assert.equal(r.nextCursor,null);assert.equal(r.folderReady,true);
});
test("Gmail full response supports documented message identifiers and terminal null token",async()=>{
 const r=await C.inboxPage("gmail","test",{cutoff:now},async()=>({ok:true,text:async()=>JSON.stringify({messages:[{id:"abc123",threadId:"xyz"}],nextPageToken:null,resultSizeEstimate:1})}));
 assert.deepEqual(r.messages,[{id:"abc123",label:"INBOX"}]);assert.equal(r.nextCursor,null);
});
test("empty, non-JSON and invalid list diagnostics stay distinct and never advance on unknown response",async()=>{
 for(const [raw,expected] of [["","mail_empty_response"],["<html>private</html>","mail_non_json_response"],["null","mail_invalid_response_shape"]]){
  await assert.rejects(C.request("https://example.com",{},async()=>({ok:true,text:async()=>raw})),e=>C.scanDiagnostic("folder",e).code===expected);
 }
 let calls=0;
 await assert.rejects(C.inboxPage("gmail","test",{cutoff:now},async()=>{calls++;return {ok:true,text:async()=>"{}"};}),e=>C.scanDiagnostic("folder",e).code==="mail_invalid_list_shape");
 assert.equal(calls,2);
});
