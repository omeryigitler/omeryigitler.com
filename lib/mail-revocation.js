"use strict";
// Never log the token, provider response or request URL.
async function revokeGmail(refreshToken,fetchImpl=fetch){
 if(typeof refreshToken!=="string"||!refreshToken)return "not_confirmed";
 try{
  const result=await fetchImpl("https://oauth2.googleapis.com/revoke",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token:refreshToken}),redirect:"error",signal:AbortSignal.timeout(6000)});
  return result.ok?"revoked":"not_confirmed";
 }catch(_){return "not_confirmed";}
}
module.exports={revokeGmail};
