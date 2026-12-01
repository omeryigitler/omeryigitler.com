"use strict";
const {createHash,randomBytes,createCipheriv,createDecipheriv,timingSafeEqual}=require("node:crypto");
const {fail}=require("./appointments-core");
const REDIRECT="https://omeryigitler.com/api/agent", HOME="https://start.omeryigitler.com/appointments";
const LABEL="Taurus Review";
const SPECS={
  gmail:{auth:"https://accounts.google.com/o/oauth2/v2/auth",token:"https://oauth2.googleapis.com/token",scope:"https://www.googleapis.com/auth/gmail.readonly",id:"TAURUS_GMAIL_CLIENT_ID",secret:"TAURUS_GMAIL_CLIENT_SECRET"},
  outlook:{auth:"https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize",token:"https://login.microsoftonline.com/consumers/oauth2/v2.0/token",scope:"https://graph.microsoft.com/Mail.Read offline_access",id:"TAURUS_OUTLOOK_CLIENT_ID",secret:"TAURUS_OUTLOOK_CLIENT_SECRET"}
};
const hash=s=>createHash("sha256").update(String(s)).digest("hex");
function key(env=process.env){const k=Buffer.from(String(env.TAURUS_MAIL_KEY||""),"base64url");if(k.length!==32)throw fail("Mail encryption is not configured.","mail_not_configured",503);return k;}
function spec(provider,env=process.env){const s=SPECS[provider];if(env.TAURUS_MAIL_ENABLED!=="true"||!Object.hasOwn(SPECS,provider)||!s||!env[s.id]||!env[s.secret])throw fail("Read-only mailbox connection is not configured.","mail_not_configured",503);key(env);return {...s,clientId:env[s.id],clientSecret:env[s.secret]};}
function seal(value,aad,env=process.env){const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key(env),iv);cipher.setAAD(Buffer.from(aad));const data=Buffer.concat([cipher.update(String(value),"utf8"),cipher.final()]);return [iv,cipher.getAuthTag(),data].map(b=>b.toString("base64url")).join(".");}
function unseal(value,aad,env=process.env){const [iv,tag,data]=String(value).split(".").map(x=>Buffer.from(x,"base64url"));const decipher=createDecipheriv("aes-256-gcm",key(env),iv);decipher.setAAD(Buffer.from(aad));decipher.setAuthTag(tag);return Buffer.concat([decipher.update(data),decipher.final()]).toString("utf8");}
function scopeAllowed(provider,value){
  const scopes=String(value||"").split(/\s+/).filter(Boolean).map(s=>s.toLowerCase());
  if(provider==="gmail")return scopes.length===1&&scopes[0]===SPECS.gmail.scope;
  if(provider!=="outlook")return false;
  const allowed=new Set(["mail.read","https://graph.microsoft.com/mail.read","offline_access"]);
  return scopes.some(s=>s==="mail.read"||s==="https://graph.microsoft.com/mail.read")&&scopes.every(s=>allowed.has(s));
}
function safeEqual(a,b){const x=Buffer.from(String(a||"")),y=Buffer.from(String(b||""));return x.length>0&&x.length===y.length&&timingSafeEqual(x,y);}
function subjectCandidate(subject){
  const s=String(subject||"").replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g," ").replace(/\s+/g," ").trim().slice(0,200);
  if(!s||/(?:\b(?:otp|2fa|mfa|password|passcode|verification|authentication|security alert|sign[ -]?in|login|one[- ]time|bank|banking|credit card|pin code|reset|statement|salary|diagnosis|lab result|test result)\b|doğrulama|dogrulama|şifre|sifre|giriş kod|giris kod|banka|hesap ekstresi|tahlil|sonuç)/iu.test(s))return null;
  const kind=/(?:flight|e-ticket|eticket|electronic ticket|uçuş|uçak bileti|turkish airlines|appoint|booking|reservat|consultation|meeting|randevu|rezervasyon|görüşme|gorusme|seans|appointment reminder)/iu.test(s)?"appointment":/(?:confirm|reminder|notifi|update|schedule|deadline|hatırlat|hatirlat|bildirim|onay|duyuru)/iu.test(s)?"notice":null;
  if(!kind&&!/(?:membership|subscription)\s+(?:(?:second|first|third|annual)[ -]?(?:year)?\s+)?(?:renewal|extension)|renew(?:ing|al)?\s+(?:your\s+)?membership/iu.test(s))return null;
  // No body, attachment, URL, sender address or secret-like numeric values persisted.
  const title=s.replace(/https?:\/\/\S+|\b\S+@\S+\.\S+\b/gi,"[redacted]").trim();
  return {kind:kind||"notice",title};
}
function transportError(error){
  if(error?.name==="TimeoutError"||error?.name==="AbortError"||["ETIMEDOUT","UND_ERR_CONNECT_TIMEOUT","UND_ERR_HEADERS_TIMEOUT","UND_ERR_BODY_TIMEOUT"].includes(error?.cause?.code))return fail("Mailbox request timed out.","mail_timeout",503);
  return fail("Mailbox network request failed.","mail_network_error",503);
}
async function request(url,options={},fetchImpl=fetch){
  let r;
  try{r=await fetchImpl(url,{...options,redirect:"error",signal:AbortSignal.timeout(6000)});}catch(error){throw transportError(error);}
  if(!r.ok){
    const error=fail("Mailbox service is unavailable. Reconnect if access has expired.","mail_provider_error",503);
    // Only numeric HTTP status is retained. Never log URL, headers, body or credentials.
    if(Number.isInteger(r.status)&&r.status>=400&&r.status<=599)error.providerStatus=r.status;
    throw error;
  }
  let raw;
  try{raw=await r.text();}catch(error){throw transportError(error);}
  if(Buffer.byteLength(raw)>500000)throw fail("Mailbox response exceeded the size limit.","mail_provider_error",503);
  let data;
  if(!raw.trim())throw Object.assign(fail("Mailbox returned an empty response.","mail_invalid_response",503),{responseIssue:"mail_empty_response"});
  try{data=JSON.parse(raw.replace(/^\uFEFF/,""));}catch(_){throw Object.assign(fail("Mailbox returned an invalid response.","mail_invalid_response",503),{responseIssue:"mail_non_json_response"});}
  if(!data||typeof data!=="object"||Array.isArray(data))throw Object.assign(fail("Mailbox returned an invalid response.","mail_invalid_response",503),{responseIssue:"mail_invalid_response_shape"});
  return data;
}
// Only repeat an idempotent Gmail listing once for a transient failure. The
// scheduler retries later for rate limits and authorization failures.
async function gmailList(url,headers,fetchImpl){
  const list=async()=>{
    const data=await request(url,{headers},fetchImpl);
    // The full list response includes resultSizeEstimate even for no matches.
    // Nullable optional fields are equivalent to absent fields, not malformed JSON.
    const messages=data.messages??[],token=data.nextPageToken??null;
    const estimate=data.resultSizeEstimate;
    const hasList=Array.isArray(data.messages)||typeof token==="string"&&token.length>0||estimate===0;
    if(!hasList||!Array.isArray(messages)||messages.length>20||
      (token!==null&&(typeof token!=="string"||token.length>=4096))||
      (estimate!==undefined&&estimate!==null&&(!Number.isInteger(estimate)||estimate<0))||
      messages.some(m=>!m||typeof m.id!=="string"||!(/^[a-zA-Z0-9_-]{1,128}$/.test(m.id)))||
      data.error!==undefined)throw Object.assign(fail("Gmail returned an invalid message list.","mail_invalid_response",503),{responseIssue:"mail_invalid_list_shape"});
    return {...data,messages,nextPageToken:token||null};
  };
  try{return await list();}catch(error){
    if(!["mail_timeout","mail_network_error","mail_invalid_response"].includes(error?.code)&&!(error?.providerStatus>=500&&error?.providerStatus<=599))throw error;
    await new Promise(resolve=>setTimeout(resolve,1000));
    return list();
  }
}
async function tokenRequest(provider,params,fetchImpl=fetch,env=process.env){
  const s=spec(provider,env),data=await request(s.token,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:s.clientId,client_secret:s.clientSecret,...params})},fetchImpl);
  const scope=data.scope===undefined&&params.grant_type==="refresh_token"?s.scope:data.scope;
  if(!data.access_token||!scopeAllowed(provider,scope))throw fail("Mailbox permissions were not exactly read-only. Reconnect using the requested permissions.","mail_scope_invalid",403);
  return data;
}
async function readMessages(provider,access,fetchImpl=fetch){
  const headers={Authorization:"Bearer "+access,Accept:"application/json"};
  if(provider==="gmail"){
    const root="https://gmail.googleapis.com/gmail/v1/users/me";
    const labels=await request(root+"/labels?fields=labels(id,name,type)",{headers},fetchImpl);
    const matches=(labels.labels||[]).filter(l=>l.name===LABEL&&l.type==="user");
    if(matches.length!==1)return {folderReady:false,messages:[]};
    const q=new URLSearchParams({labelIds:matches[0].id,maxResults:"20",fields:"messages(id),nextPageToken"});
    const list=await request(root+"/messages?"+q,{headers},fetchImpl);
    const messages=await Promise.all((list.messages||[]).slice(0,20).map(async m=>{
      if(!/^[a-zA-Z0-9_-]{1,128}$/.test(m.id||""))return null;
      const params=new URLSearchParams({format:"metadata",metadataHeaders:"Subject",fields:"id,internalDate,payload(headers),labelIds"});
      params.append("metadataHeaders","From");
      const data=await request(root+"/messages/"+encodeURIComponent(m.id)+"?"+params,{headers},fetchImpl);
      const subject=(data.payload?.headers||[]).find(h=>String(h.name).toLowerCase()==="subject")?.value||"";
      if(!data.labelIds?.includes(matches[0].id)||!subjectCandidate(subject))return null;
      return {id:m.id,receivedAt:Number(data.internalDate),subject,sender:headerValue(data,"from"),label:matches[0].id};
    }));
    return {folderReady:true,messages:messages.filter(Boolean)};
  }
  if(provider==="outlook"){
    const root="https://graph.microsoft.com/v1.0/me/mailFolders";
    const folders=await request(root+"?"+new URLSearchParams({"$select":"id,displayName","$top":"100"}),{headers},fetchImpl);
    const matches=(folders.value||[]).filter(f=>f.displayName===LABEL);
    if(matches.length!==1)return {folderReady:false,messages:[]};
    const query=new URLSearchParams({"$select":"id,subject,receivedDateTime,parentFolderId,from","$top":"20","$orderby":"receivedDateTime desc"});
    const data=await request(root+"/"+encodeURIComponent(matches[0].id)+"/messages?"+query,{headers,Prefer:'IdType="ImmutableId"'},fetchImpl);
    return {folderReady:true,messages:(data.value||[]).slice(0,20).filter(m=>m.parentFolderId===matches[0].id).map(m=>({id:m.id,subject:m.subject,sender:m.from?.emailAddress?.name||m.from?.emailAddress?.address||"",senderAddress:m.from?.emailAddress?.address||"",receivedAt:Date.parse(m.receivedDateTime),label:matches[0].id}))};
  }
  throw fail("Unsupported mailbox.","invalid_mail_provider");
}
// Inbox scope is opt-in. Only provider-issued cursors are retained server-side.
async function inboxPage(provider,access,{cursor=null,cutoff,before=null,mode="inbox"},fetchImpl=fetch){
 const headers={Authorization:"Bearer "+access,Accept:"application/json"};
 if(provider==="gmail"){
  const root="https://gmail.googleapis.com/gmail/v1/users/me";
  let label="INBOX";
  if(mode==="folder"){
   const labels=await request(root+"/labels?fields=labels(id,name,type)",{headers},fetchImpl);
   const matches=(labels.labels||[]).filter(l=>l.name===LABEL&&l.type==="user");
   if(matches.length!==1)return {folderReady:false,messages:[],nextCursor:null};
   label=matches[0].id;
  }
  const q=new URLSearchParams({labelIds:label,q:"after:"+Math.floor(cutoff/1000)+(Number.isFinite(before)?" before:"+Math.ceil(before/1000):""),maxResults:"20",alt:"json"});
  if(typeof cursor==="string"&&cursor.length<4096)q.set("pageToken",cursor);
  const data=await gmailList(root+"/messages?"+q,headers,fetchImpl);
  return {folderReady:true,messages:(data.messages||[]).slice(0,20).filter(m=>/^[a-zA-Z0-9_-]{1,128}$/.test(m.id||"")).map(m=>({id:m.id,label})),nextCursor:typeof data.nextPageToken==="string"&&data.nextPageToken.length<4096?data.nextPageToken:null};
 }
 if(provider==="outlook"){
  const root="https://graph.microsoft.com/v1.0/me/mailFolders";
  let f;
  if(mode==="folder"){
   const folders=await request(root+"?"+new URLSearchParams({"$select":"id,displayName","$top":"100"}),{headers},fetchImpl);
   const matches=(folders.value||[]).filter(x=>x.displayName===LABEL);
   if(matches.length!==1)return {folderReady:false,messages:[],nextCursor:null};
   f=matches[0];
  }else f=await request(root+"/inbox?$select=id",{headers},fetchImpl);
  if(!f.id||typeof f.id!=="string")throw fail("Inbox unavailable.","mail_provider_error",503);
  const target=root+"/"+encodeURIComponent(f.id)+"/messages";
  const query=new URLSearchParams({"$select":"id,subject,receivedDateTime,parentFolderId,from","$top":"20","$filter":"receivedDateTime ge "+new Date(cutoff).toISOString()+(Number.isFinite(before)?" and receivedDateTime lt "+new Date(before).toISOString():""),"$orderby":"receivedDateTime desc"});
  if(typeof cursor==="string"&&cursor.length<4096){
    const c=JSON.parse(cursor);if(typeof c.skipToken==="string"&&c.skipToken.length<3500)query.set("$skiptoken",c.skipToken);
    else if(Number.isInteger(c.skip)&&c.skip>=0&&c.skip<=10000)query.set("$skip",String(c.skip));
  }
  const data=await request(target+"?"+query,{headers,Prefer:'IdType="ImmutableId"'},fetchImpl);
  let nextCursor=null;try{const u=new URL(data["@odata.nextLink"]);if(u.origin==="https://graph.microsoft.com"&&decodeURIComponent(u.pathname)===decodeURIComponent(new URL(target).pathname)){
   const token=u.searchParams.get("$skiptoken"),skip=u.searchParams.get("$skip");if(token&&token.length<3500)nextCursor=JSON.stringify({skipToken:token});else if(skip&&/^\d{1,5}$/.test(skip)&&Number(skip)<=10000)nextCursor=JSON.stringify({skip:Number(skip)});
  }}catch{}
  return {folderReady:true,messages:(data.value||[]).slice(0,20).filter(m=>m.parentFolderId===f.id).map(m=>({id:m.id,subject:m.subject,sender:m.from?.emailAddress?.name||m.from?.emailAddress?.address||"",senderAddress:m.from?.emailAddress?.address||"",receivedAt:Date.parse(m.receivedDateTime),label:f.id})),nextCursor};
 }
 throw fail("Unsupported mailbox.","invalid_mail_provider");
}
async function inboxMetadata(provider,access,message,fetchImpl=fetch){
 if(provider!=="gmail")return message;
 const headers={Authorization:"Bearer "+access,Accept:"application/json"};
 const q=new URLSearchParams({format:"metadata",metadataHeaders:"Subject",fields:"id,internalDate,payload(headers),labelIds"});
 q.append("metadataHeaders","From");
 const d=await request("https://gmail.googleapis.com/gmail/v1/users/me/messages/"+encodeURIComponent(message.id)+"?"+q,{headers},fetchImpl);
 if(!d.labelIds?.includes(message.label||"INBOX"))return null;
 return {...message,subject:headerValue(d,"subject"),sender:headerValue(d,"from"),receivedAt:Number(d.internalDate)};
}
async function readBody(provider,access,message,fetchImpl=fetch){
  const headers={Authorization:"Bearer "+access,Accept:"application/json"};
  if(provider==="gmail"){
    const d=await request("https://gmail.googleapis.com/gmail/v1/users/me/messages/"+encodeURIComponent(message.id)+"?format=full&fields=id,labelIds,payload(mimeType,filename,body,parts)",{headers},fetchImpl);
    if(!d.labelIds?.includes(message.label))return null;
    const parser=require("./mail-event-parser");
    return message.inbox?parser.inboxMime(d.payload):parser.plainMime(d.payload);
  }
  if(provider==="outlook"){
    const d=await request("https://graph.microsoft.com/v1.0/me/messages/"+encodeURIComponent(message.id)+"?"+new URLSearchParams({"$select":"parentFolderId,body"}),{headers,Prefer:'outlook.body-content-type="text", IdType="ImmutableId"'},fetchImpl);
    if(d.parentFolderId!==message.label)return null;
    return d.body?.contentType==="text"?String(d.body.content||"").slice(0,16000):message.inbox&&d.body?.contentType==="html"?require("./mail-event-parser").htmlText(d.body.content):"";
  }
  return "";
}
function headerValue(data,name){return (data.payload?.headers||[]).find(h=>String(h.name).toLowerCase()===name)?.value||"";}
function scanDiagnostic(stage,error){
  const step=["token","folder","message","storage"].includes(stage)?stage:"unknown";
  const responseIssues=["mail_empty_response","mail_non_json_response","mail_invalid_response_shape","mail_invalid_list_shape"];
  const code=responseIssues.includes(error?.responseIssue)?error.responseIssue:["mail_scope_invalid","mail_not_configured","mail_provider_error","mail_timeout","mail_network_error","mail_invalid_response",...responseIssues].includes(error?.code)?error.code:"scan_failed";
  const status=Number.isInteger(error?.providerStatus)&&error.providerStatus>=400&&error.providerStatus<=599?error.providerStatus:null;
  return {stage:step,code,httpStatus:status};
}
module.exports={REDIRECT,HOME,LABEL,SPECS,hash,key,spec,seal,unseal,scopeAllowed,safeEqual,subjectCandidate,request,tokenRequest,readMessages,inboxPage,inboxMetadata,readBody,scanDiagnostic};
