"use strict";
const {createPublicKey,verify}=require("node:crypto");
const ISSUER="https://token.actions.githubusercontent.com";
const AUDIENCE="https://omeryigitler.com/taurus-appointment-scheduler";
const REPO="omeryigitler/omeryigitler.com";
const WORKFLOW=REPO+"/.github/workflows/appointment-reminders.yml@refs/heads/main";
function validClaims(c,now=Math.floor(Date.now()/1000)){
  return c.iss===ISSUER&&c.aud===AUDIENCE&&c.repository===REPO&&String(c.repository_id)==="1116585867"&&String(c.repository_owner_id)==="138784969"&&c.ref==="refs/heads/main"&&c.workflow_ref===WORKFLOW&&["schedule","workflow_dispatch","push"].includes(c.event_name)&&Number.isInteger(c.exp)&&Number.isInteger(c.iat)&&c.exp>now&&c.iat<=now+30&&c.exp-c.iat<=600&&c.iat>=now-600&&(c.nbf===undefined||Number.isInteger(c.nbf)&&c.nbf<=now+30);
}
let cached=null;
async function getKeys(){
  if(cached&&cached.until>Date.now())return cached.keys;
  const r=await fetch(ISSUER+"/.well-known/jwks",{signal:AbortSignal.timeout(5000),redirect:"error"});
  if(!r.ok)throw Error("OIDC keys unavailable");
  const {keys}=await r.json();if(!Array.isArray(keys))throw Error("Invalid OIDC keys");
  cached={keys,until:Date.now()+300000};return keys;
}
async function verifiedGitHubEvent(req){
  try{
    const token=String(req.headers?.authorization||"").replace(/^Bearer /,"");
    if(token.length>12000||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(token))return false;
    const [h,p,s]=token.split(".");
    const header=JSON.parse(Buffer.from(h,"base64url").toString("utf8")),claims=JSON.parse(Buffer.from(p,"base64url").toString("utf8"));
    if(header.alg!=="RS256"||typeof header.kid!=="string"||!validClaims(claims))return false;
    let keys=await getKeys();let key=keys.find(k=>k.kid===header.kid&&k.kty==="RSA");
    if(!key){cached=null;keys=await getKeys();key=keys.find(k=>k.kid===header.kid&&k.kty==="RSA");}
    if(!key)return false;
    return verify("RSA-SHA256",Buffer.from(h+"."+p),createPublicKey({key,format:"jwk"}),Buffer.from(s,"base64url"))?claims.event_name:false;
  }catch(_){return false;}
}
async function authorizeGitHub(req){return Boolean(await verifiedGitHubEvent(req));}
module.exports={authorizeGitHub,verifiedGitHubEvent,validClaims};
