"use strict";
const {randomBytes}=require("node:crypto");
const {fail}=require("./appointments-core");
const C=require("./mail-suggestions-core");
const Inbox=require("./mail-inbox-context"),Settings=require("./mail-inbox-settings"),Source=require("./mail-notification-source");
const {configuredOwnerUid}=require("./appointment-owner");
const db=()=>require("../api/_firebaseAdmin").db;
const connection=(owner,provider)=>db().collection("appointment_mail_connections").doc(C.hash(owner+":"+provider));
const stateRef=state=>db().collection("appointment_mail_oauth_states").doc(C.hash(state));
const suggestions=()=>db().collection("appointment_mail_suggestions");
const COOKIE="__Host-taurus_mail_state";
const validState=s=>/^taurusmail_[a-f0-9]{64}$/.test(String(s||""));
function production(){return process.env.VERCEL_ENV==="production";}
function cookie(res,value,maxAge){res.setHeader("Set-Cookie",COOKIE+"="+value+"; Path=/; Max-Age="+maxAge+"; HttpOnly; Secure; SameSite=Lax");}
function getCookie(req){return String(req.headers?.cookie||"").split(";").map(s=>s.trim()).find(s=>s.startsWith(COOKIE+"="))?.slice(COOKIE.length+1)||"";}
function redirect(res,status){res.statusCode=303;res.setHeader("Cache-Control","no-store");res.setHeader("Referrer-Policy","no-referrer");res.setHeader("Location",C.HOME+"?mail="+status);return res.end();}
function aad(owner,provider,generation){return owner+":"+provider+":"+generation;}
async function begin(owner,provider,res){
  if(!production())throw fail("Mailbox connections are available in production only.","mail_preview",403);
  const s=C.spec(provider),ref=connection(owner,provider);
  if((await ref.get()).exists)throw fail("Disconnect this mailbox before connecting another account.","mail_already_connected",409);
  const state="taurusmail_"+randomBytes(32).toString("hex"),verifier=randomBytes(32).toString("base64url"),now=Date.now();
  await stateRef(state).set({owner,provider,verifier:C.seal(verifier,state),expiresAt:now+600000,deleteAt:new Date(now+600000),used:false});
  const challenge=require("node:crypto").createHash("sha256").update(verifier).digest("base64url");
  const url=new URL(s.auth);url.search=new URLSearchParams({client_id:s.clientId,redirect_uri:C.REDIRECT,response_type:"code",scope:s.scope,state,code_challenge:challenge,code_challenge_method:"S256",prompt:"consent",...(provider==="gmail"?{access_type:"offline",include_granted_scopes:"false"}:{response_mode:"query"})}).toString();
  cookie(res,state,600);
  return {url:url.href};
}
async function callback(req,res){
  if(!production()||req.method!=="GET")return redirect(res,"connection_failed");
  const state=String(req.query?.state||""),code=String(req.query?.code||"");
  if(!validState(state)||!C.safeEqual(state,getCookie(req)))return redirect(res,"connection_failed");
  if(req.query?.error||!code||code.length>4096){cookie(res,"",0);return redirect(res,req.query?.error==="access_denied"?"connection_cancelled":"connection_failed");}
  try{
    // Gateway cookies are SameSite=Strict. Do not weaken Gateway auth or
    // exchange credentials during the cross-site provider redirect.
    await db().runTransaction(async tx=>{const ref=stateRef(state),d=(await tx.get(ref)).data();
      if(!d||d.used||d.returnedCode||d.expiresAt<=Date.now()||d.owner!==configuredOwnerUid())throw Error("state");
      tx.update(ref,{returnedCode:C.seal(code,state+":code")});
    });
    return redirect(res,"finish");
  }catch(_){cookie(res,"",0);return redirect(res,"connection_failed");}
}
async function finish(owner,req,res){
  if(!production())throw fail("Mailbox connection is production only.");
  const state=getCookie(req);
  if(!validState(state))throw fail("Mailbox connection expired. Connect again.");
  cookie(res,"",0);
  const pending=await db().runTransaction(async tx=>{const ref=stateRef(state),d=(await tx.get(ref)).data();
    if(!d||d.used||!d.returnedCode||d.expiresAt<=Date.now()||d.owner!==owner)throw fail("Mailbox connection expired. Connect again.");
    tx.update(ref,{used:true,verifier:null,returnedCode:null});return d;
  });
  const provider=pending.provider;
  const tokens=await C.tokenRequest(provider,{grant_type:"authorization_code",code:C.unseal(pending.returnedCode,state+":code"),redirect_uri:C.REDIRECT,code_verifier:C.unseal(pending.verifier,state)});
  if(!tokens.refresh_token)throw fail("Provider did not issue offline access. Reconnect and approve access.");
  const generation=randomBytes(16).toString("hex"),conn=connection(owner,provider);
  await db().runTransaction(async tx=>{const doc=await tx.get(conn);if(doc.exists)throw fail("Mailbox already connected. Disconnect before reconnecting.");tx.set(conn,{owner,provider,generation,refresh:C.seal(tokens.refresh_token,aad(owner,provider,generation)),connectedAt:Date.now(),folderReady:false,lastScanAt:null,scanState:"waiting",leaseUntil:0});});
  return {connected:true};
}
async function status(owner){
  const result=[];
  for(const provider of Object.keys(C.SPECS)){
    let configured=false;try{C.spec(provider);configured=true;}catch(_){}
    const d=(await connection(owner,provider).get()).data();
    result.push({provider,configured,connected:Boolean(d),folderReady:Boolean(d?.folderReady),lastScanAt:d?.lastScanAt||null,lastScanSuccessAt:d?.lastScanSuccessAt||null,scanCompletedThrough:d?.scanCompletedThrough||null,consecutiveFailures:d?.consecutiveFailures||0,scanState:d?.scanState||"not_connected",scanDiagnostic:d?.scanState==="connection_error"&&d?.scanDiagnostic?C.scanDiagnostic(d.scanDiagnostic.stage,{code:d.scanDiagnostic.code,providerStatus:d.scanDiagnostic.httpStatus}):null});
  }
  const snap=await suggestions().where("owner","==",owner).where("status","==","pending").limit(500).get();
  const items=snap.docs.map(d=>({id:d.id,...d.data()})).filter(d=>d.expiresAt>Date.now()).sort((a,b)=>b.receivedAt-a.receivedAt).slice(0,100).flatMap(({id,provider,sealedTitle,kind,receivedAt})=>{try{return [{id,provider,...JSON.parse(C.unseal(sealedTitle,owner+":"+id)),kind,receivedAt}];}catch(_){return [];}});
  return {connections:result,suggestions:items,scanSettings:await Settings.settings(db(),owner)};
}
async function detail(owner,id){
  if(!/^[a-f0-9]{64}$/.test(String(id||"")))throw fail("Email suggestion not found.","not_found",404);
  const d=(await suggestions().doc(id).get()).data();
  if(!d||d.owner!==owner||d.status!=="pending"||d.expiresAt<=Date.now())throw fail("Email suggestion not found or already reviewed.","not_found",404);
  const event=JSON.parse(C.unseal(d.sealedTitle,owner+":"+id));
  return {id,provider:d.provider,title:event.title,kind:event.kind,date:event.date||null,time:event.time||null,route:event.route||null,location:event.location||null,reviewReason:event.reviewReason,source:event.source||null,category:event.category||null,reviewRequired:event.reviewRequired===true,receivedAt:d.receivedAt};
}
async function disconnect(owner,provider){
  if(!Object.hasOwn(C.SPECS,provider))throw fail("Unsupported mailbox.");
  await connection(owner,provider).delete();
}
async function dismiss(owner,id){
  if(!/^[a-f0-9]{64}$/.test(String(id||"")))throw fail("Invalid email suggestion.");
  const ref=suggestions().doc(id);
  await db().runTransaction(async tx=>{const d=(await tx.get(ref)).data();if(!d||d.owner!==owner||d.status!=="pending")throw fail("Email suggestion not found or already reviewed.","not_found",404);tx.update(ref,{status:"dismissed",sealedTitle:null,notification:"closed",expiresAt:Date.now()+30*86400000,deleteAt:new Date(Date.now()+30*86400000)});});
}
async function scanProvider(owner,provider,mode){
  const ref=connection(owner,provider),now=Date.now(),lease=randomBytes(12).toString("hex");
  const conn=await db().runTransaction(async tx=>{const d=(await tx.get(ref)).data();if(!d||d.owner!==owner||d.leaseUntil>now||(d.lastScanStartedAt||d.lastScanAt)&&now-(d.lastScanStartedAt||d.lastScanAt)<240000)return null;tx.update(ref,{lease,leaseUntil:now+90000,lastScanStartedAt:now,scanState:"scanning",scanDiagnostic:null});return d;});
  if(!conn)return {provider,status:"skipped",count:0};
  let count=0,stage="token",window=null;
  try{
    const tokens=await C.tokenRequest(provider,{grant_type:"refresh_token",refresh_token:C.unseal(conn.refresh,aad(owner,provider,conn.generation)),...(provider==="outlook"?{scope:C.SPECS.outlook.scope}:{})});
    stage="storage";
    if(tokens.refresh_token)await db().runTransaction(async tx=>{const d=(await tx.get(ref)).data();if(!d||d.generation!==conn.generation||d.lease!==lease)throw Error("disconnected");tx.update(ref,{refresh:C.seal(tokens.refresh_token,aad(owner,provider,conn.generation))});});
    stage="folder";
    const W=require("./mail-scan-window");
    window=W.open(conn,mode,now);
    const result=await C.inboxPage(provider,tokens.access_token,{mode,cursor:window.cursor,cutoff:window.from,before:window.to});
    const done=new Set(window.done);
    let processed=0,complete=true;
    for(const entry of result.messages){
      if(!entry.id||String(entry.id).length>1024)continue;
      const id=C.hash(owner+":"+provider+":"+conn.generation+":"+entry.id),item=suggestions().doc(id);
      if(done.has(id))continue;
      if(processed>=4||Date.now()>now+27000){complete=false;break;}
      const prior=(await item.get()).data();
      const eligible=old=>!old||(mode==="inbox"&&old.owner===owner&&((old.status==="ignored"&&old.parserRevision!==3)||(old.status==="pending"&&!old.sourceVersion)));
      if(!eligible(prior)){done.add(id);continue;}
      stage="message";
      let m;
      try{m=await C.inboxMetadata(provider,tokens.access_token,entry);}catch(error){if(error.providerStatus===404){done.add(id);continue;}throw error;}
      if(!m||!Number.isFinite(m.receivedAt)||m.receivedAt<window.from||m.receivedAt>=window.to||require("./mail-intent-filter").excludedSender(m)||Inbox.blocked(m.subject)||mode!=="inbox"&&!C.subjectCandidate(m.subject)){done.add(id);continue;}
      if((await Settings.settings(db(),owner)).mode!==mode){complete=false;break;}
      processed++;
      let body;
      try{body=await C.readBody(provider,tokens.access_token,{...m,inbox:mode==="inbox"});}catch(error){if(error.providerStatus===404){done.add(id);continue;}throw error;}
      if(body===null){done.add(id);continue;}
      let parsed=require("./mail-action-decision").decide(m,body,now);
      if(parsed)parsed={...parsed,source:Source.sourceInfo(m)};
      stage="storage";
      const inserted=await db().runTransaction(async tx=>{
        const active=(await tx.get(ref)).data(),old=(await tx.get(item)).data(),cfg=await tx.get(db().collection("appointment_mail_settings").doc(owner));
        const activeMode=cfg.data()?.mode==="inbox"?"inbox":"folder";
        if(activeMode!==mode||!active||active.generation!==conn.generation||active.lease!==lease)throw Error("Scan interrupted");
        if(!eligible(old))return false;
        if(old?.status==="pending"){
          const event=JSON.parse(C.unseal(old.sealedTitle,owner+":"+id));
          tx.update(item,{sealedTitle:C.seal(JSON.stringify({...event,source:Source.sourceInfo(m)}),owner+":"+id),sourceVersion:1});return false;
        }
        const expiresAt=Date.now()+30*86400000;
        tx.set(item,{owner,provider,generation:conn.generation,kind:parsed?.kind||"notice",sealedTitle:parsed?C.seal(JSON.stringify(parsed),owner+":"+id):null,receivedAt:m.receivedAt,createdAt:Date.now(),expiresAt,deleteAt:new Date(expiresAt),parserRevision:mode==="inbox"?3:1,sourceVersion:1,status:parsed?"pending":"ignored",notification:parsed?"pending":"none"});
        return Boolean(parsed);
      });
      if(inserted)count++;
      done.add(id);
    }
    const progress=W.advance(window,result,complete,[...done]);
    stage="storage";
    const saved=await db().runTransaction(async tx=>{
      const d=(await tx.get(ref)).data(),cfg=(await tx.get(db().collection("appointment_mail_settings").doc(owner))).data();
      const activeMode=cfg?.mode==="inbox"?"inbox":"folder";
      if(d?.generation!==conn.generation||d.lease!==lease)return false;
      if(activeMode!==mode){tx.update(ref,{scanState:"waiting",leaseUntil:0,scanWindow:null,scanMode:null});return false;}
      const finishedAt=Date.now();
      tx.update(ref,{folderReady:result.folderReady,lastScanAt:finishedAt,scanState:result.folderReady?"ready":"folder_required",scanDiagnostic:null,leaseUntil:0,scanMode:mode,scanWindow:progress.window,scanCompletedThrough:progress.completedThrough??(d.scanMode===mode?d.scanCompletedThrough||null:null),...(result.folderReady?{lastScanSuccessAt:finishedAt,consecutiveFailures:0,failureAlerted:false}:{})});
      return true;
    });
    return {provider,status:!saved?"skipped":result.folderReady?"ready":"folder_required",count,backlog:Boolean(progress.window)};
  }catch(error){
    const diagnostic=C.scanDiagnostic(stage,error);
    const alert=await db().runTransaction(async tx=>{
      const d=(await tx.get(ref)).data();
      if(d?.generation!==conn.generation||d.lease!==lease)return false;
      const failures=(d.consecutiveFailures||0)+1,notify=failures>=2&&!d.failureAlerted;
      // Provider page tokens can expire; replay the same fixed window, never advance past it.
      const reset=stage==="folder"&&error.providerStatus===400&&window?.cursor;
      tx.update(ref,{lastScanAt:Date.now(),scanState:"connection_error",scanDiagnostic:diagnostic,leaseUntil:0,consecutiveFailures:failures,failureAlerted:Boolean(d.failureAlerted||notify),...(reset?{scanWindow:{...window,cursor:null,done:[]},scanMode:mode}:{})});
      return notify;
    });
    if(alert){try{
      const cfg=await require("./appointment-connection").requireVerified(owner);
      await C.request("https://api.telegram.org/bot"+cfg.token+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:cfg.chat,text:"Taurus: "+(provider==="gmail"?"Gmail":"Outlook")+" email scanning needs attention. Automatic retries continue. Check Appointments → Settings; reconnect only if access has expired."})});
    }catch(_){}}
    return {provider,status:"connection_error",count};
  }
}
async function purgeExpired(owner,now=Date.now()){
  const snap=await suggestions().where("expiresAt","<=",now).limit(100).get();
  const batch=db().batch();let count=0;
  for(const doc of snap.docs){if(doc.data().owner===owner){batch.delete(doc.ref);count++;}}
  if(count)await batch.commit();
  const expired=await db().collection("appointment_mail_oauth_states").where("expiresAt","<=",now).limit(100).get();
  const states=db().batch();let removed=0;for(const doc of expired.docs){if(doc.data().owner===owner){states.delete(doc.ref);removed++;}}if(removed)await states.commit();
}
async function scan(owner){
  if(process.env.TAURUS_MAIL_ENABLED!=="true")return {newSuggestions:0,skipped:"mail_disabled"};
  await purgeExpired(owner);
  const verified=await require("./appointment-connection").requireVerified(owner).catch(()=>null);
  if(!verified)return {newSuggestions:0,skipped:"telegram_verification_required"};
  const providers=Object.keys(C.SPECS);
  const {mode}=await Settings.settings(db(),owner);
  const results=await Promise.allSettled(providers.map(p=>scanProvider(owner,p,mode)));
  const counts=results.map((r,i)=>r.status==="fulfilled"?r.value:{provider:providers[i],status:"connection_error",count:0});
  const count=counts.reduce((a,b)=>a+b.count,0);
  const failedProviders=counts.filter(r=>r.status==="connection_error").length;
  // Claim once before delivery. Ambiguous Telegram outcomes are not resent automatically.
  const pending=await suggestions().where("owner","==",owner).where("notification","==","pending").limit(3).get();
  await Promise.all(pending.docs.map(async doc=>{
    const d=await db().runTransaction(async tx=>{const v=(await tx.get(doc.ref)).data();if(!v||v.owner!==owner||v.status!=="pending"||v.notification!=="pending"||v.expiresAt<=Date.now())return null;tx.update(doc.ref,{notification:"sending"});return v;});
    if(!d)return;
    let state="uncertain";
    try{
      const cfg=await require("./appointment-connection").requireVerified(owner);
      const event=JSON.parse(C.unseal(d.sealedTitle,owner+":"+doc.id));
      const A=require("./mail-suggestion-approval"),offset=A.offeredOffset(event);
      if(offset!==null)await doc.ref.update({offeredOffset:offset});
      const keyboard=[[{text:event.kind==="notice"?"Review details":"Review & schedule",url:C.HOME+"/email?id="+doc.id}],[{text:"Dismiss",callback_data:A.encode("dismiss",doc.id)}]];
      if(offset!==null)keyboard.unshift([{text:A.buttonLabel(offset),callback_data:A.encode("add",doc.id)}]);
      const message=Source.notification(event,d.provider,d.receivedAt);
      const result=await C.request("https://api.telegram.org/bot"+cfg.token+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:cfg.chat,text:message,parse_mode:"HTML",link_preview_options:{is_disabled:true},reply_markup:{inline_keyboard:keyboard}})});
      if(result.ok===true)state="sent";
    }catch(_){}
    await db().runTransaction(async tx=>{const current=(await tx.get(doc.ref)).data();if(current?.notification==="sending")tx.update(doc.ref,{notification:state});});
  }));
  return {newSuggestions:count,failedProviders,providers:counts};
}
module.exports={begin,callback,finish,status,detail,disconnect,dismiss,scan,validState};
