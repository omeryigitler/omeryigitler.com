"use strict";
const {hash}=require("./mail-suggestions-core");
const {dateKey}=require("./mail-inbox-context");
const LIMIT=100;
const settingsRef=(db,owner)=>db.collection("appointment_mail_settings").doc(owner);
const quotaRef=(db,owner,now)=>db.collection("appointment_mail_daily_quota").doc(hash(owner+":"+dateKey(now)));
function used(value){return Number.isInteger(value?.used)&&value.used>=0?Math.min(value.used,LIMIT):0;}
async function settings(db,owner){const d=(await settingsRef(db,owner).get()).data();return {mode:d?.mode==="inbox"?"inbox":"folder",enabledAt:d?.enabledAt||null};}
async function setMode(db,owner,mode){if(!["inbox","folder"].includes(mode))throw require("./appointments-core").fail("Invalid mailbox scan mode.");await settingsRef(db,owner).set({mode,enabledAt:Date.now()});}
async function usage(db,owner,now=Date.now()){const d=(await quotaRef(db,owner,now).get()).data();return {used:used(d),limit:LIMIT,day:dateKey(now)};}
async function reserve(db,owner,mode,now=Date.now()){
 const ref=quotaRef(db,owner,now),cfg=settingsRef(db,owner);
 return db.runTransaction(async tx=>{const [q,s]=await Promise.all([tx.get(ref),tx.get(cfg)]);const active=s.data()?.mode==="inbox"?"inbox":"folder";
  if(active!==mode)return "mode_changed";const n=used(q.data());if(n>=LIMIT)return "limit";
  tx.set(ref,{used:n+1,deleteAt:new Date(now+3*86400000)});return "reserved";
 });
}
module.exports={LIMIT,settings,setMode,usage,reserve};
