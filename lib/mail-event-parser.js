"use strict";
const {wallTime}=require("./appointments-core");
const {promotional,flightEvidence}=require("./mail-intent-filter");
const pad=n=>String(n).padStart(2,"0");
const months=["january","february","march","april","may","june","july","august","september","october","november","december"];
function dateValue(value){
  let m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if(m)return m[0];
  m=/^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/i.exec(value);
  if(!m)return null;
  const month=months.findIndex(n=>n===m[2].toLowerCase()||n.slice(0,3)===m[2].toLowerCase());
  return month<0?null:m[3]+"-"+pad(month+1)+"-"+pad(m[1]);
}
function extract(subject,body,now=Date.now()){
  const s=String(subject||""), b=String(body||"").slice(0,16000);
  const all=s+"\n"+b;
  if(promotional(s,b))return null;
  if(/(?:\b(?:otp|2fa|mfa|password|passcode|verification code|security alert|bank statement|credit card|lab result|diagnosis)\b|doğrulama kodu|şifre|tahlil sonucu)/iu.test(all))return null;
  const changed=/(?:cancel(?:led|ed|lation)|reschedul|changed|updated itinerary|iptal|değişik)/iu.test(s);
  const flight=/(?:flight|e-ticket|eticket|electronic ticket|boarding|uçuş|uçak bileti|elektronik bilet|turkish airlines)/iu.test(s);
  if(flight&&!flightEvidence(s,b))return null;
  const appointment=/(?:appoint|booking|reservat|consultation|meeting|randevu|rezervasyon|görüşme|seans)/iu.test(s);
  const notice=/(?:confirm|reminder|notifi|update|schedule|deadline|hatırlat|bildirim|onay|duyuru)/iu.test(s);
  // A visit confirmation can have a membership-renewal subject, not "appointment".
  // Only process a dated visit confirmed in the newest message, not quoted history.
  const current=b.split(/^\s*(?:From:|On .+ wrote:|[- ]*Original Message[- ]*)/im)[0];
  const visit=/(?:membership|subscription)\s+(?:(?:second|first|third|annual)[ -]?(?:year)?\s+)?(?:renewal|extension)|renew(?:ing|al)?\s+(?:your\s+)?membership/iu.test(s)&&/\b(?:expecting you|expect you|you will be attending|your visit|look forward to seeing you)\b/iu.test(current);
  if(!flight&&!appointment&&!notice&&!visit)return null;
  // Do not store arbitrary subjects, sender addresses, codes, URLs or body text.
  const pharmacy=/brown[’'s ]*\s*pharmacy|brown[’']s/i.test(all);
  const airline=/turkish airlines|türk hava yolları/i.test(all);
  const title=flight?(airline?"Turkish Airlines flight":"Flight booking"):appointment?(pharmacy?"Brown's Pharmacy appointment":"Appointment email"):"Email notification";
  const kind=flight?"flight":appointment?"appointment":"notice";
  if(changed)return {title,kind:"notice",reviewReason:"Possible change or cancellation. Check the original email.",date:null,time:null};
  if(visit&&!flight&&!appointment){
    const hits=[...current.matchAll(/\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)(?:\s+(\d{4}))?\b/gi)];
    const todayYear=Number(new Intl.DateTimeFormat("en",{year:"numeric",timeZone:"Europe/Malta"}).format(new Date(now)));
    const dates=new Set();
    for(const h of hits)for(const y of h[4]?[Number(h[4])]:[todayYear,todayYear+1]){
      const date=dateValue(h[2]+" "+h[3]+" "+y);if(!date)continue;
      try{const noon=wallTime(date,"12:00"),weekday=new Intl.DateTimeFormat("en",{weekday:"long",timeZone:"Europe/Malta"}).format(new Date(noon));if(weekday.toLowerCase()===h[1].toLowerCase()&&noon>=now-12*3600000&&noon<now+120*86400000)dates.add(date);}catch(_){}
    }
    if(dates.size!==1)return null;
    return {title:pharmacy?"Brown's Pharmacy visit":"Upcoming visit",kind:"appointment",date:[...dates][0],time:null,reviewReason:"Visit date detected; no confirmed appointment time. Verify the date and choose a time before saving."};
  }
  // Only accept explicitly labelled, unique date/time pairs. Never infer year or timezone.
  const dates=[...new Set([...b.matchAll(/^\s*(?:appointment date|date|tarih)\s*:\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]+\s+\d{4})\s*$/gim)].map(m=>dateValue(m[1])).filter(Boolean))];
  const times=[...new Set([...b.matchAll(/^\s*(?:appointment time|time|saat)\s*:\s*([01]?\d|2[0-3]):([0-5]\d)(?:\s*(?:\(Malta\)|Malta|Europe\/Malta))?\s*$/gim)].map(m=>pad(m[1])+":"+m[2]))];
  const local=/^\s*(?:appointment time|time|saat)\s*:\s*(?:[01]?\d|2[0-3]):[0-5]\d\s*(?:\(Malta\)|Malta|Europe\/Malta)\s*$/im.test(b)||/^\s*(?:time zone|timezone)\s*:\s*(?:Malta|Europe\/Malta)\s*$/im.test(b);
  // Flight departure/arrival time zones are different; only prefill explicit ISO departure timestamps with offsets.
  if(kind==="flight"){
    const departures=[...new Set([...b.matchAll(/^\s*(?:departure|departure time|departure date and time)\s*:\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2}))\s*$/gim)].map(m=>m[1]))];
    const routes=[...new Set([...b.matchAll(/^\s*(?:route)\s*:\s*([A-Z]{3})\s*(?:→|->|–|-)\s*([A-Z]{3})\s*$/gim)].map(m=>m[1].toUpperCase()+" → "+m[2].toUpperCase()))];
    const route=routes.length===1?routes[0]:null;
    if(departures.length===1){const raw=departures[0],ms=Date.parse(raw),nominal=Date.parse(raw.slice(0,16)+":00Z");if(Number.isFinite(ms)&&Number.isFinite(nominal)&&new Date(nominal).toISOString().slice(0,16)===raw.slice(0,16)&&ms>now){const parts=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Malta",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(ms)).map(p=>[p.type,p.value]));const date=parts.year+"-"+parts.month+"-"+parts.day,time=parts.hour+":"+parts.minute;try{if(wallTime(date,time)===ms-(ms%60000))return {title,kind,route,date,time,reviewReason:"Departure converted to Malta time. Confirm the airport, itinerary and original local time."};}catch(_){}}}
    return {title,kind,route,date:null,time:null,reviewReason:"No confirmed departure timestamp in the email body. Check the original ticket or PDF and enter the departure date, airport and time."};
  }
  if(kind==="appointment"&&dates.length===1&&times.length===1&&local){
    try{if(wallTime(dates[0],times[0])>now)return {title,kind,date:dates[0],time:times[0],reviewReason:"Confirm the date and Malta time against the original email."};}catch(_){}
  }
  return {title,kind,date:null,time:null,reviewReason:flight?"Confirm departure airport, date and timezone from the original itinerary.":"Confirm the date and time from the original email."};
}
function plainMime(part,depth=0){
  if(!part||depth>8||part.filename||part.body?.attachmentId)return "";
  if(part.mimeType==="text/plain"&&typeof part.body?.data==="string")return Buffer.from(part.body.data.slice(0,50000),"base64url").toString("utf8").slice(0,16000);
  if(!/^multipart\//i.test(part.mimeType||""))return "";
  return (part.parts||[]).slice(0,12).map(p=>plainMime(p,depth+1)).filter(Boolean).join("\n").slice(0,16000);
}
// Convert bounded HTML-only bodies into inert text, without rendering, loading
// external resources or downloading attachment payloads.
function htmlText(value){
 const html=String(value||"").slice(0,64000);
 const entities={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:" ",ndash:"–",mdash:"—",rsquo:"’",lsquo:"‘",uuml:"ü",ouml:"ö",ccedil:"ç"};
 return html.replace(/<!--[\s\S]*?(?:-->|$)/g," ").replace(/<(script|style|head|template|svg|iframe|object|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi," ")
 .replace(/<\/?(?:br|p|div|li|tr|td|th|h[1-6]|table)\b[^>]*>/gi,"\n")
 .replace(/<[^>]*>/g," ").replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,12});/gi,(_,name)=>{
   if(name[0]!=="#")return entities[name.toLowerCase()]||" ";
   const code=name[1].toLowerCase()==="x"?parseInt(name.slice(2),16):Number(name.slice(1));
   return Number.isInteger(code)&&code>=32&&code<=0x10ffff&&!(code>=0xd800&&code<=0xdfff)?String.fromCodePoint(code):" ";
 }).replace(/https?:\/\/\S+|\S+@\S+/gi," ").replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ").replace(/[ \t]+/g," ").replace(/\n{3,}/g,"\n\n").trim().slice(0,16000);
}
function inboxMime(part){
 const plain=plainMime(part);if(plain.trim())return plain;
 function html(p,depth=0){
  if(!p||depth>8||p.filename||p.body?.attachmentId)return "";
  if(p.mimeType==="text/html"&&typeof p.body?.data==="string")return htmlText(Buffer.from(p.body.data.slice(0,90000),"base64url").toString("utf8"));
  if(!/^multipart\//i.test(p.mimeType||""))return "";
  return (p.parts||[]).slice(0,12).map(x=>html(x,depth+1)).filter(Boolean).join("\n").slice(0,16000);
 }
 return html(part);
}
module.exports={extract,plainMime,inboxMime,htmlText,dateValue};
