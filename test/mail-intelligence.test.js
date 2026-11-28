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
