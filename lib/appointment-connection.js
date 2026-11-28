"use strict";
const {createHash,randomInt,randomBytes,timingSafeEqual}=require("node:crypto");
const {fail}=require("./appointments-core");
const {isPrimaryGatewayUid}=require("./appointment-owner");
const db=()=>require("../api/_firebaseAdmin").db;
function config(env=process.env){
  const token=env.TELEGRAM_BOT_TOKEN,chat=String(env.TELEGRAM_CHAT_ID||"").trim();
  const allowed=String(env.TELEGRAM_ALLOWED_IDS||chat).split(",").map(s=>s.trim());
  if(!token||!/^\d+$/.test(chat)||!allowed.includes(chat))throw fail("Telegram private chat is not configured.","telegram_not_configured",503);
  return {token,chat,fingerprint:createHash("sha256").update(token.split(":")[0]+":"+chat).digest("hex")};
}
const refFor=uid=>db().collection("appointment_connections").doc(uid);
function digest(salt,code){return createHash("sha256").update(salt+":"+code).digest("hex");}
function codeMatches(salt,code,hash){
  if(!/^\d{6}$/.test(String(code||""))||!(/^[a-f0-9]{64}$/.test(hash||"")))return false;
  return timingSafeEqual(Buffer.from(digest(salt,code),"hex"),Buffer.from(hash,"hex"));
}
async function telegram(method,body,cfg){
  try{
    const r=await fetch("https://api.telegram.org/bot"+cfg.token+"/"+method,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
    const result=await r.json();if(!r.ok||result.ok!==true)throw Error("Telegram rejected the request");
    return result.result;
  }catch(_){throw fail("Telegram connection could not be verified. Check the existing bot configuration.","telegram_unavailable",503);}
}
async function isVerifiedConnection(data,cfg,auth) {
  if(!data||data.verifiedFingerprint!==cfg.fingerprint||!isPrimaryGatewayUid(data.verifiedBy)||!Number.isFinite(data.verifiedAt))return false;
  try {
    const user=await (auth||require("../api/_firebaseAdmin").admin.auth()).getUser(data.verifiedBy);
    // Custom-token session claims are checked by studio-access; they are not
    // necessarily persisted as customClaims on the Firebase user record.
    if(user.disabled||user.uid!==data.verifiedBy)return false;
    const revokedAt=Date.parse(user.tokensValidAfterTime||"");
    return !Number.isFinite(revokedAt)||revokedAt<=data.verifiedAt;
  }catch(_){return false;}
}
async function status(uid){
  let cfg;try{cfg=config();}catch(_){return {telegramConfigured:false,telegramVerified:false};}
  const doc=await refFor(uid).get();
  return {telegramConfigured:true,telegramVerified:await isVerifiedConnection(doc.data(),cfg)};
}
async function requireVerified(uid){
  const cfg=config(),doc=await refFor(uid).get();
  if(!await isVerifiedConnection(doc.data(),cfg))throw fail("Verify your Telegram connection in Appointments first.","telegram_unverified",409);
  return cfg;
}
async function start(uid){
  const cfg=config(),ref=refFor(uid);
  const chat=await telegram("getChat",{chat_id:cfg.chat},cfg);
  if(chat?.type!=="private"||String(chat.id)!==cfg.chat)throw fail("Only the configured private Telegram chat is permitted.","invalid_telegram_chat",403);
  const code=String(randomInt(100000,1000000)),salt=randomBytes(16).toString("hex"),now=Date.now();
  await db().runTransaction(async tx=>{
    const snap=await tx.get(ref),old=snap.data()||{};
    if(old.lastRequestedAt&&now-old.lastRequestedAt<60000)throw fail("Wait one minute before requesting another test.","rate_limited",429);
    tx.set(ref,{challenge:{salt,hash:digest(salt,code),fingerprint:cfg.fingerprint,expiresAt:now+600000,attempts:0},lastRequestedAt:now},{merge:true});
  });
  await telegram("sendMessage",{chat_id:cfg.chat,text:"TAURUS // TELEGRAM CONNECTION TEST\n\nYour verification code: "+code+"\nEnter this code in your private Appointments workspace within 10 minutes. Do not share it."},cfg);
  return {message:"Telegram accepted the verification message. Enter the six-digit code to confirm your connection."};
}
async function confirm(uid,code,gatewayUid){
  if(!isPrimaryGatewayUid(gatewayUid))throw fail("Appointment access denied.","owner_not_authorized",403);
  const cfg=config(),ref=refFor(uid);
  const ok=await db().runTransaction(async tx=>{
    const snap=await tx.get(ref),ch=snap.data()?.challenge;
    if(!ch||ch.fingerprint!==cfg.fingerprint||ch.expiresAt<=Date.now()||ch.attempts>=5)return false;
    if(!codeMatches(ch.salt,String(code||""),ch.hash)){tx.update(ref,{"challenge.attempts":ch.attempts+1});return false;}
    tx.update(ref,{verifiedFingerprint:cfg.fingerprint,verifiedAt:Date.now(),verifiedBy:gatewayUid,challenge:null});
    return true;
  });
  if(!ok)throw fail("Invalid or expired verification code.","invalid_verification",400);
  return {message:"Telegram connection verified. Scheduled reminders are enabled for this account."};
}
module.exports={config,status,start,confirm,requireVerified,codeMatches,digest,isVerifiedConnection};
