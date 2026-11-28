const test=require("node:test");
const assert=require("node:assert/strict");
const {randomBytes}=require("node:crypto");
const C=require("../lib/mail-suggestions-core");
test("narrow scopes only",()=>{
  assert.equal(C.scopeAllowed("gmail",C.SPECS.gmail.scope),true);
  assert.equal(C.scopeAllowed("gmail",C.SPECS.gmail.scope+" https://www.googleapis.com/auth/gmail.send"),false);
  assert.equal(C.scopeAllowed("outlook","Mail.ReadBasic offline_access"),true);
  assert.equal(C.scopeAllowed("outlook","Mail.ReadBasic Mail.Send"),false);
  assert.equal(C.scopeAllowed("outlook","Mail.Read"),false);
});
test("encrypted mailbox tokens are bound to owner and provider",()=>{
  const env={TAURUS_MAIL_KEY:randomBytes(32).toString("base64url")};
  const enc=C.seal("example-refresh-token","owner:gmail:generation",env);
  assert.notEqual(enc,"example-refresh-token");
  assert.equal(C.unseal(enc,"owner:gmail:generation",env),"example-refresh-token");
  assert.throws(()=>C.unseal(enc,"other:gmail:generation",env));
  const parts=enc.split(".");parts[1]=(parts[1][0]==="A"?"B":"A")+parts[1].slice(1);assert.throws(()=>C.unseal(parts.join("."),"owner:gmail:generation",env));
});
test("only relevant non-sensitive headers become suggestions",()=>{
  assert.equal(C.subjectCandidate("Appointment confirmed").kind,"appointment");
  assert.equal(C.subjectCandidate("Your booking reminder").kind,"appointment");
  assert.equal(C.subjectCandidate("Randevu onayı").kind,"appointment");
  assert.equal(C.subjectCandidate("Appointment verification code 123456"),null);
  assert.equal(C.subjectCandidate("Bank appointment notice"),null);
  assert.equal(C.subjectCandidate("Ordinary newsletter"),null);
  assert.equal(C.subjectCandidate("Booking https://example.com/abc").title,"Booking [redacted]");
});
test("Gmail scans only the exact selected label, metadata only",async()=>{
  const calls=[];
  const fetcher=async(url,options)=>{calls.push(String(url));const u=new URL(url);let data;
    if(u.pathname.endsWith("/labels"))data={labels:[{name:"Taurus Review",type:"user",id:"Label_1"}]};
    else if(u.pathname.endsWith("/messages")){assert.equal(u.searchParams.get("labelIds"),"Label_1");data={messages:[{id:"abc"}]};}
    else{assert.equal(u.searchParams.get("format"),"metadata");assert.equal(u.searchParams.get("metadataHeaders"),"Subject");data={internalDate:"123",payload:{headers:[{name:"Subject",value:"Appointment confirmed"}]}};}
    return {ok:true,text:async()=>JSON.stringify(data)};
  };
  const result=await C.readMessages("gmail","test-access",fetcher);
  assert.equal(result.folderReady,true);assert.equal(result.messages[0].subject,"Appointment confirmed");assert.equal(calls.length,3);
  const absent=await C.readMessages("gmail","test-access",async()=>({ok:true,text:async()=>JSON.stringify({labels:[]})}));
  assert.deepEqual(absent,{folderReady:false,messages:[]});
});
test("Outlook reads only basic properties of selected folder",async()=>{
  const result=await C.readMessages("outlook","test-access",async(url)=>{const u=new URL(url);let data;
    if(u.pathname.endsWith("/mailFolders"))data={value:[{id:"folder",displayName:"Taurus Review"}]};
    else{assert.equal(u.pathname.endsWith("/folder/messages"),true);assert.equal(u.searchParams.get("$select"),"id,subject,receivedDateTime");data={value:[{id:"one",subject:"Meeting reminder",receivedDateTime:"2027-01-01T10:00:00Z"}]};}
    return {ok:true,text:async()=>JSON.stringify(data)};
  });assert.equal(result.messages[0].subject,"Meeting reminder");
});

test("unsupported provider never receives scope authorization",()=>assert.equal(C.scopeAllowed("unknown","Mail.ReadBasic"),false));

test("mail connections fail closed before activation",()=>assert.throws(()=>C.spec("gmail",{TAURUS_GMAIL_CLIENT_ID:"example",TAURUS_GMAIL_CLIENT_SECRET:"example",TAURUS_MAIL_KEY:randomBytes(32).toString("base64url")})));
