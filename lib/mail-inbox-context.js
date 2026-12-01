"use strict";
const {wallTime}=require("./appointments-core");
const {promotional}=require("./mail-intent-filter");
const zone="Europe/Malta";
const dayKey=ms=>Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
const dateKey=ms=>{const p=dayKey(ms);return p.year+"-"+p.month+"-"+p.day;};
const fold=s=>String(s||"").toLocaleLowerCase("tr").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i");
const sensitive=/(?:\b(?:otp|2fa|mfa|password|passcode|verification code|security alert|bank statement|credit card|lab result|diagnosis|one[- ]time code|reset link|pin code|authentication code)\b|dogrulama kodu|sifre|tahlil sonucu|giris kodu)/i;
const blocked=s=>sensitive.test(fold(s));
const monthNames=["january|jan|ocak","february|feb|subat","march|mar|mart","april|apr|nisan","may|mayis","june|jun|haziran","july|jul|temmuz","august|aug|agustos","september|sep|sept|eylul","october|oct|ekim","november|nov|kasim","december|dec|aralik"];
const monthIndex=s=>monthNames.findIndex(m=>m.split("|").includes(s))+1;
function shift(date,days){const x=Date.parse(date+"T12:00:00Z")+days*86400000;return new Date(x).toISOString().slice(0,10);}
function validDate(date){try{wallTime(date,"12:00");return true;}catch{return false;}}
function extractDate(s,receivedAt,now){
 const base=dateKey(receivedAt),out=new Set();
 const add=x=>{if(validDate(x))out.add(x);};
 for(const m of s.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g))add(m[1]);
 for(const m of s.matchAll(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/g)){
   // 01/02 is ambiguous without locale context; only accept day-first when unambiguous.
   if(Number(m[1])>12||Number(m[1])===Number(m[2]))add(m[3]+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0"));
 }
 for(const m of s.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)(?:\s+(\d{4}))?\b/g)){
   const month=monthIndex(m[2]);if(!month)continue;
   const year=Number(m[3]||base.slice(0,4));let date=year+"-"+String(month).padStart(2,"0")+"-"+m[1].padStart(2,"0");
   if(!m[3]&&date<base)date=(year+1)+date.slice(4);
   if(m[3]||date<=shift(base,180))add(date);
 }
 for(const m of s.matchAll(/\b([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/g)){
   const month=monthIndex(m[1]);if(!month)continue;
   const year=Number(m[3]||base.slice(0,4));let date=year+"-"+String(month).padStart(2,"0")+"-"+m[2].padStart(2,"0");
   if(!m[3]&&date<base)date=(year+1)+date.slice(4);
   if(m[3]||date<=shift(base,180))add(date);
 }
 if(/\b(?:tomorrow|yarin)\b/.test(s))add(shift(base,1));
 if(/\b(?:today|bugun)\b/.test(s))add(base);
 for(const m of s.matchAll(/\b(?:in|within|for)\s+(\d{1,3})\s+(days?|weeks?|hours?)\b|\b(\d{1,3})\s*(gun|hafta|saat)\s+(?:sonra|icinde)\b/g)){
   const n=Number(m[1]||m[3]),unit=m[2]||m[4];if(n>365)continue;
   if(/hour|saat/.test(unit))add(dateKey(receivedAt+n*3600000));else add(shift(base,n*(/week|hafta/.test(unit)?7:1)));
 }
 const weekdays=["sunday|pazar","monday|pazartesi","tuesday|sali","wednesday|carsamba","thursday|persembe","friday|cuma","saturday|cumartesi"];
 const explicit=[...out];
 if(!explicit.length)for(let i=0;i<7;i++){
   const re=new RegExp("\\b(?:(next|gelecek|on|by|this|bu)\\s+)?(?:"+weekdays[i]+")\\b","g");
   for(const m of s.matchAll(re)){
     const dow=new Date(base+"T12:00:00Z").getUTCDay(),weekDay=(dow+6)%7,target=(i+6)%7;let delta=(i-dow+7)%7;
     if(m[1]==="next"||m[1]==="gelecek")delta=7-weekDay+target;
     else if(m[1]==="this"||m[1]==="bu"){delta=target-weekDay;if(delta<0)continue;}
     add(shift(base,delta));
   }
 }
 if(out.size!==1)return null;const date=[...out][0];return date>=dateKey(now)?date:null;
}
function extractTime(s){
 const times=new Set();
 for(const m of s.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)(?:\s*(am|pm))?\b/g)){
  let h=Number(m[1]);if(m[3]){if(h<1||h>12)continue;h=h%12+(m[3]==="pm"?12:0);}
  times.add(String(h).padStart(2,"0")+":"+m[2]);
 }
 for(const m of s.matchAll(/\b(?:at\s+)?(1[0-2]|[1-9])\s*(am|pm)\b/g))times.add(String(Number(m[1])%12+(m[2]==="pm"?12:0)).padStart(2,"0")+":00");
 return times.size===1?[...times][0]:null;
}
// Conservative extraction: a named place must be explicitly present in the current text.
function meetingLocation(current){
 const text=String(current||"").replace(/https?:\/\/\S+|\S+@\S+/gi," ").slice(0,16000);
 const places=new Set();
 const patterns=[/\b(?:in|at|near)\s+(\p{Lu}[\p{L}\p{M}'’-]*(?:[ \t]+(?:\p{Lu}[\p{L}\p{M}'’-]*|de|of|the)){0,4})(?=\s+(?:for|on|at|tomorrow|today|this|next|to|around|or|and)\b|[.,?!;\n]|$)/gu,/\b(\p{Lu}[\p{L}\p{M}'’-]*(?:[ \t]+\p{Lu}[\p{L}\p{M}'’-]*){0,3})['’](?:da|de|ta|te)\b/gu];
 for(const re of patterns)for(const m of text.matchAll(re)){
  const p=m[1].trim();if(p.length>1&&p.length<=80&&!blocked(p)&&!/^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Tomorrow|Today|Malta time|Christmas|January|February|March|April|May|June|July|August|September|October|November|December|Hi|Hello|Zoom|Teams|Google Meet)$/i.test(p))places.add(p);
 }
 return places.size===1?[...places][0]:null;
}
function meetingDetails(subject,current){
 const all=fold(subject+"\n"+current);
 const title=/\b(?:coffee|kahve)\b/.test(all)?"Coffee meeting":/\b(?:lunch|ogle yemegi)\b/.test(all)?"Lunch meeting":/\b(?:dinner|aksam yemegi)\b/.test(all)?"Dinner meeting":/\b(?:interview|mulakat)\b/.test(all)?"Interview":null;
 return {title,location:meetingLocation(current)};
}
function classify(subject,body,receivedAt,now=Date.now()){
 if(!Number.isFinite(receivedAt)||receivedAt>now+300000||blocked(subject)||blocked(body))return null;
 const current=String(body||"").slice(0,16000).split(/^\s*(?:From:|On .+ wrote:|[- ]*Original Message[- ]*|>|Best regards[,!]?\s*$|Kind regards[,!]?\s*$|Saygılarımla[,!]?\s*$)/im)[0];
 if(promotional(subject,current))return null;
 const all=fold(subject+"\n"+current).replace(/https?:\/\/\S+|\S+@\S+/g," ");
 // Use general context, not sender or a whitelist of subject words.
 const expiry=/\b(?:expir(?:es?|ing|ation|y)|valid (?:until|for)|renew(?:al)? (?:by|before|due)|sona er(?:ecek|iyor)|suresi(?:\s+\d{1,3}\s+(?:gun|hafta|saat)\s+sonra)?\s+(?:dol\w*|bit\w*)|gecerli(?:lik)?|yenileme tarihi)\b/i;
 const deadline=/\b(?:deadline|due (?:on|by|before|in)|submit|submission|pay (?:by|before)|payment due|respond by|last day|son (?:odeme|basvuru|teslim|tarih)|teslim (?:et|tarih)|odeme tarihi)\b/i;
 const meeting=/\b(?:meet(?:ing)?|appointment|interview|consultation|your booking|your reservation|catch up|are you free|see you|expecting you|your visit|you will be attending|bulusalim|bulus(?:ma|mak)|goruselim|gorusme|randevu|musait|bekliyoruz)\b/i;
 const actionable=/\b(?:let'?s (?:meet|catch up|have coffee)|(?:can|could|shall|should) we (?:meet|catch up)|would you like to (?:meet|have coffee)|are you free|(?:your|our|an) (?:appointment|meeting|visit) (?:is|has been|at|on)|appointment (?:confirmation|request|scheduled|booked)|(?:we have|i have|we've|i've) (?:booked|scheduled) (?:you|your appointment|our meeting)|(?:your|our) (?:booking|reservation) (?:is confirmed|has been confirmed)|(?:would|does) .{1,45} (?:work for you|suit you)|expecting you|you will be attending|see you (?:on|at|tomorrow)|bulusalim|goruselim|musait misin|randevun(?:uz)?|randevu (?:onay|talep)|bekliyoruz)\b/i;
 const change=/\b(?:cancel(?:led|ed|lation)?|reschedul(?:ed|e|ing)|postponed|delayed|schedule change|updated itinerary|iptal|ertelen(?:di|mistir)|degisti|degistirildi)\b/i;
 const flight=/\b(?:flight|e-ticket|online ticket|ucus|ucak bileti|boarding)\b/i;
 const promo=/\b(?:unsubscribe|special offer|shop now|sale ends|black friday|discount|indirim|kampanya)\b/i;
 const category=change.test(all)&&(meeting.test(all)||flight.test(all))?"change":expiry.test(all)?"expiration":deadline.test(all)?"deadline":meeting.test(all)?"meeting":null;
 if(!category||flight.test(all)&&category!=="change")return null;
 // Promotions alone are not obligations; expiry of a concrete subscription is relevant.
 if(promo.test(all)&&!/\b(?:your (?:subscription|membership|domain|insurance|offer)|your visit|expecting you|uyeliginiz|aboneliginiz)\b/i.test(all)&&category!=="meeting")return null;
 const date=extractDate(all,receivedAt,now);
 if(category==="meeting"&&!actionable.test(all)&&!date)return null;
 if(category==="meeting"&&!actionable.test(all)&&promo.test(all))return null;
 if(!date&&category!=="change"&&category!=="meeting"&&!/\b(?:expires soon|about to expire|suresi dol\w*|sona eriyor|expires next month|due next month|gelecek ay|deadline)\b/.test(all))return null;
 let time=category==="meeting"&&date?extractTime(all):null;
 if(time){try{if(wallTime(date,time)<=now)time=null;}catch{time=null;}}
 const titles={meeting:"Meeting or visit proposal",expiration:"Expiration or renewal",deadline:"Upcoming deadline",change:"Schedule change or cancellation"};
 const details=category==="meeting"?meetingDetails(subject,current):null;
 const title=details?.title|| (category==="expiration"&&/\b(?:domain|alan adi)\b/.test(all)?"Domain expiration":category==="expiration"&&/\b(?:ssl|certificate|sertifika)\b/.test(all)?"Certificate expiration":category==="expiration"&&/\b(?:insurance|sigorta)\b/.test(all)?"Insurance renewal":category==="expiration"&&/\b(?:subscription|membership|aboneli\w*|uyeli\w*)\b/.test(all)?"Subscription renewal":category==="deadline"&&/\b(?:pay|payment|odeme)\b/.test(all)?"Payment deadline":titles[category]);
 return {title,location:details?.location||null,kind:category==="change"?"notice":"appointment",category,date,time,reviewRequired:true,reviewReason:category==="change"?"Review the original message before changing any existing appointment.":time?"A possible meeting date and time were detected; confirm timezone and intent before saving.":category==="meeting"?"A meeting or visit was requested or confirmed, but a precise date/time could not be established. Check the original email.":category==="expiration"?"An expiration or renewal was mentioned. Verify the deadline and choose a reminder time.":"A deadline was mentioned. Verify the date and choose a reminder time."};
}
module.exports={classify,blocked,dateKey,extractDate,extractTime};
