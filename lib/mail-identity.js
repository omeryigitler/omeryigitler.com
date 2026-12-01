"use strict";
const {createHmac}=require("node:crypto");
const C=require("./mail-suggestions-core"),I=require("./mail-inbox-context");
const clean=s=>String(s||"").normalize("NFKC").replace(/\s+/g," ").trim();
const current=s=>String(s||"").slice(0,16000).split(/^\s*(?:From:|On .+ wrote:|[- ]*Original Message[- ]*|>|Best regards[,]?\s*$|Kind regards[,]?\s*$|Saygılarımla[,]?\s*$)/im)[0];
function sender(m){
 const raw=String(m.senderAddress||m.sender||"").trim();
 const a=raw.match(/<([^<>\s]+@[^<>\s]+)>\s*$/)?.[1]||raw.match(/^([^\s<>]+@[^\s<>]+)$/)?.[1];
 return a&&/^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(a)?a.toLowerCase():null;
}
function digest(owner,type,parts,env=process.env){
 return createHmac("sha256",C.key(env)).update(JSON.stringify([owner,type,...parts])).digest("hex");
}
function identity(owner,m,body,event,env=process.env){
 const address=sender(m),text=clean(current(body)),subject=clean(m.subject);
 if(!address||!text||!subject||!event)return {duplicateKey:null,mailIdentity:null};
 // Exact current content, sender and resolved date/clock. Relative or undated messages
 // also carry the receipt day so identical repeated invitations are not silently merged.
 const received=Number.isFinite(m.receivedAt)?I.dateKey(m.receivedAt):null;
 const temporal=[event.date||received,event.time||null];
 const duplicateKey=digest(owner,"copy-v1",[address,subject,text,event.kind,event.category||null,...temporal],env);
 // Only a uniquely labelled transaction reference links a later change to a booking.
 // No raw booking reference, sender address or mail body is persisted.
 const refs=new Set();
 const re=/(?:booking reference|reservation reference|confirmation number|appointment reference|appointment id|reservation number|booking number|pnr|rezervasyon kodu|randevu numaras[ıi])\s*[:#]\s*([A-Z0-9-]{5,24})\b/gi;
 for(const hit of current(body).matchAll(re)){const v=hit[1].toUpperCase();if(/[0-9]/.test(v)||/^[A-Z]{6}$/.test(v))refs.add(v);}
 const domain=address.split("@").pop();
 const mailIdentity=refs.size===1?digest(owner,"reference-v1",[domain,[...refs][0]],env):null;
 return {duplicateKey,mailIdentity};
}
async function duplicateInTransaction(tx,db,owner,key,id,now){
 if(!key)return {duplicate:false,ref:null};
 const ref=db.collection("appointment_mail_dedup").doc(key),d=(await tx.get(ref)).data();
 if(!d||d.owner!==owner||d.expiresAt<=now||d.suggestionId===id)return {duplicate:false,ref};
 const prior=(await tx.get(db.collection("appointment_mail_suggestions").doc(d.suggestionId))).data();
 if(prior?.owner===owner&&["accepted","dismissed"].includes(prior.status))return {duplicate:true,ref};
 if(prior?.owner===owner&&prior.status==="pending"&&prior.expiresAt>now){
  const conn=(await tx.get(db.collection("appointment_mail_connections").doc(C.hash(owner+":"+prior.provider)))).data();
  if(conn?.owner===owner&&conn.generation===prior.generation)return {duplicate:true,ref};
 }
 return {duplicate:false,ref};
}
module.exports={identity,duplicateInTransaction};
