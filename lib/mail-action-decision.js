"use strict";
// Shared conservative decision boundary. Extraction is not proof of intent.
const P=require("./mail-event-parser"),I=require("./mail-inbox-context"),F=require("./mail-intent-filter");
const fold=s=>String(s||"").toLocaleLowerCase("tr").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i");
const currentBody=b=>String(b||"").slice(0,16000).split(/^\s*(?:From:|On .+ wrote:|[- ]*Original Message[- ]*|>|Best regards[,!]?\s*$|Kind regards[,!]?\s*$|Saygılarımla[,!]?\s*$)/im)[0];
const technical=/\b(?:deploy(?:ment|ed|ing)?|build (?:failed|succeeded|completed|status)|pull request|pipeline|workflow run|usage (?:limit|quota)|(?:credits?|quota) (?:used|exhausted|reached|remaining)|all available credits|function storage|server status|service outage|incident report|ci\/cd|commit status|build log|release notes|system maintenance|status page|automated notification|deployment notification)\b/i;
const actualObligation=/\b(?:your (?:domain|subscription|membership|insurance|policy|certificate|license|licence|permit|visa|passport|contract|trial|invoice|payment|account balance)|(?:domain|subscription|membership|insurance|policy|certificate|license|licence|permit|visa|passport|contract|trial) (?:expires?|expiration|expiry|renewal)|(?:invoice|payment|balance|rent|fee) (?:is )?(?:due|payable)|(?:aboneli|uyeli|sigorta|pasaport|vize|sertifika|sozlesme|fatura|odeme|alan adi)\w*)\b/i;
const obligationAction=/\b(?:expir(?:es?|ing|ation|y)|renew(?:al)?|due|payable|valid until|suresi|sona er|yenile|son odeme|odeme tarihi)\w*/i;
const explicitRequest=/\b(?:please (?:submit|send|provide|complete|return|upload|respond|reply|pay|sign|bring)|(?:you (?:must|need to|are required to)|we require you to) (?:submit|send|provide|complete|return|upload|respond|reply|pay|sign|bring)|(?:submit|send|provide|complete|return|upload|respond|reply|pay|sign)\b.{0,75}\b(?:by|before|no later than)|(?:teslim|gonder|ode|tamamla|imzala|yanitla)\w*|son (?:basvuru|teslim|odeme) tarihi)\b/i;
const meetingRequest=/\b(?:let'?s (?:meet|catch up|have (?:coffee|lunch|dinner))|(?:can|could|shall|should) we (?:meet|catch up|have (?:coffee|lunch|dinner))|would you like to (?:meet|have (?:coffee|lunch|dinner))|are you free (?:to meet|for (?:coffee|lunch|dinner)|on|tomorrow|today)|(?:your|our) (?:appointment|meeting|visit|consultation|interview) (?:is|has been|at|on)|appointment (?:confirmation|request|scheduled|booked)|(?:we have|i have|we've|i've) (?:booked|scheduled) (?:you|your appointment|our meeting)|(?:your|our) (?:booking|reservation) (?:is confirmed|has been confirmed)|(?:would|does) .{1,45} (?:work for you|suit you)|expect(?:ing)? you|you will be attending|look forward to seeing you|see you (?:on|at|tomorrow)|bulusalim|goruselim|(?:kahve|cay) (?:icelim|icer miyiz)|musait misin|randevun(?:uz)?|randevu (?:onay|talep)|bekliyoruz)\b/i;
const meetingRecord=/\b(?:appointment|meeting|consultation|interview|randevu|gorusme)\b/i;
const change=/\b(?:cancel(?:led|ed|lation)?|reschedul(?:ed|e|ing)|postponed|delayed|schedule change|updated itinerary|iptal|ertelen\w*|degisti|degistirildi)\b/i;
const personalChange=/\b(?:your|our|my|the|tomorrow'?s|today'?s)\s+(?:flight|appointment|meeting|booking|visit|interview)\b|\b(?:flight|appointment|meeting|booking|visit|interview)\s+(?:has been |is )?(?:cancelled|canceled|rescheduled|postponed|delayed)\b|\b(?:randevu|ucus|bulusma|gorusme)\w*\s+(?:iptal|ertelen|degis)\w*|\b(?:let'?s|can we|please)\s+(?:cancel|reschedule|postpone)\b/i;
const negated=/\b(?:no (?:meeting|appointment|booking|flight) (?:is )?(?:scheduled|booked|confirmed|required)|(?:do not|don'?t|no need to) (?:book|schedule|attend|pay|submit)|not (?:a|an) (?:booking|appointment|reservation|confirmation)|no action (?:is )?required|for informational purposes only|ornek (?:randevu|bilet)|randevu (?:yok|gerekmiyor)|islem yapmaniz gerekmiyor)\b/i;
const labelledDate=/^\s*(?:appointment date|date|tarih)\s*:\s*(?:\d{4}-\d{2}-\d{2}|\d{1,2}\s+[a-z]+\s+\d{4})\s*$/im;
function decide(message,body,now=Date.now()){
 const subject=String(message.subject||""),current=currentBody(body),s=fold(subject),b=fold(current),all=s+"\n"+b;
 if(F.excludedSender(message)||I.blocked(subject)||I.blocked(body)||F.promotional(subject,current)||negated.test(all))return null;
 const obligation=actualObligation.test(all)&&obligationAction.test(all);
 if(technical.test(all)&&!obligation&&!meetingRequest.test(all))return null;
 const strict=P.extract(subject,current,now),context=I.classify(subject,current,message.receivedAt,now);
 const {detected,...update}=require("./mail-change").extractChange(subject,current,now);
 const transactionalChange=/\b(?:flight schedule change|updated itinerary|revised itinerary|appointment cancellation|booking cancellation|reservation cancellation|flight cancellation)\b/.test(s)&&/\b(?:booking reference|reservation reference|pnr|new departure|your booking|your flight|your appointment|confirmed)\b/.test(b);
 let candidate=null,category=null;
 if(detected&&(personalChange.test(all)||transactionalChange)&&(strict?.kind==="notice"||strict?.kind==="flight"||context?.category==="change"||transactionalChange)){
   candidate={...(context?.category==="change"?context:strict),title:update.changeAction==="cancel"?"Appointment cancellation":update.changeAction==="reschedule"?"Appointment schedule change":"Schedule change or cancellation",kind:"notice",...update,reviewReason:"Review the original email and confirm the existing appointment before making any change."};category="change";
 }else if(strict?.kind==="flight"){
   if(!F.flightEvidence(subject,current))return null;
   candidate=strict;category="flight";
 }else if(context?.category==="expiration"||context?.category==="deadline"){
   if(!obligation&&!explicitRequest.test(all))return null;
   candidate=context;category=context.category;
 }else if(context?.category==="meeting"||strict?.kind==="appointment"){
   if(!meetingRequest.test(all)&&!(meetingRecord.test(s)&&labelledDate.test(current)))return null;
   if(strict?.date&&strict?.time)candidate={...strict,...(context?.category==="meeting"?{title:context.title==="Meeting or visit proposal"?strict.title:context.title,location:context.location||null}:{})};
   else if(strict?.date&&(!context?.date||context.date===strict.date))candidate={...strict,location:context?.location||null};
   else candidate=context?.category==="meeting"?context:null;
   if(!candidate)return null;
   category="meeting";
 }else return null;
 // Only strict, explicitly confirmed appointment dates with a unique labelled
 // Malta time can bypass web review. An explicit Telegram click is still required.
 const confirmed=/\b(?:appointment (?:confirmation|confirmed|scheduled|booked)|(?:your|our) appointment (?:is confirmed|has been confirmed|is scheduled|has been scheduled|is booked|has been booked)|randevu(?:nuz)? (?:onaylandi|onaylanmistir|planlandi))\b/i.test(all);
 const direct=category==="meeting"&&confirmed&&!detected&&strict?.kind==="appointment"&&Boolean(strict.date&&strict.time)&&candidate.date===strict.date&&candidate.time===strict.time;
 return {...candidate,category,reviewRequired:!direct};
}
module.exports={decide};
