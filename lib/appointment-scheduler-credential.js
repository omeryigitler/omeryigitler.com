"use strict";
const {randomBytes,createHash,timingSafeEqual}=require("node:crypto");
const {fail}=require("./appointments-core");
const TOKEN=/^taurus_cron_[A-Za-z0-9_-]{43}$/;
const hash=value=>createHash("sha256").update(value).digest("hex");
const ref=(db,owner)=>db.collection("appointment_scheduler_credentials").doc(owner);
function matches(token,stored){
  if(typeof token!=="string"||!TOKEN.test(token)||!stored?.enabled||!(/^[a-f0-9]{64}$/.test(stored.hash||"")))return false;
  return timingSafeEqual(Buffer.from(hash(token),"hex"),Buffer.from(stored.hash,"hex"));
}
async function issue(db,owner,now=Date.now()){
  const token="taurus_cron_"+randomBytes(32).toString("base64url"),target=ref(db,owner);
  await db.runTransaction(async tx=>{
    const current=(await tx.get(target)).data();
    if(current?.updatedAt&&now-current.updatedAt<60000)throw fail("Wait one minute before rotating the scheduler key.","rate_limited",429);
    tx.set(target,{enabled:true,hash:hash(token),updatedAt:now});
  });
  // Only return the secret once, to the authenticated owner. No plaintext persistence.
  return {authorization:"Bearer "+token};
}
async function revoke(db,owner){
  await ref(db,owner).set({enabled:false,hash:null,updatedAt:Date.now()});
}
async function configured(db,owner){
  const stored=(await ref(db,owner).get()).data();
  return Boolean(stored?.enabled&&/^[a-f0-9]{64}$/.test(stored.hash||""));
}
async function authorize(db,owner,req){
  const header=String(req.headers?.authorization||"");
  if(!owner||!header.startsWith("Bearer "))return false;
  const token=header.slice(7);
  if(!TOKEN.test(token))return false;
  return matches(token,(await ref(db,owner).get()).data());
}
module.exports={hash,matches,issue,revoke,configured,authorize};
