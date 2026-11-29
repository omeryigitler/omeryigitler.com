"use strict";
const fold=value=>String(value||"").toLocaleLowerCase("tr").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i");
const marketing=/\b(?:discounts?|exclusive offer|special offer|flash sale|seat sale|sale ends|promo(?:tional)? code|book now|shop now|save (?:up to|big)|black friday|cyber monday|newsletter|indirim\w*|kampanya\w*|firsat\w*|promosyon\w*)\b|\d+\s*%\s*(?:off|discount)|%\s*\d+\s*indirim/i;
const ticketSubject=/\b(?:e[- ]?ticket|electronic ticket|online ticket|flight booking confirmation|flight confirmation|confirmed flight|booking confirmation|reservation confirmation|boarding pass|ucus onay\w*|elektronik bilet|ucak bileti|rezervasyon onay\w*)\b/i;
const ticketBody=/\b(?:your (?:flight|booking|reservation) (?:is confirmed|has been confirmed|has been cancelled|has been rescheduled)|(?:booking|reservation|confirmation) (?:reference|number)|ticket number|e[- ]?ticket number|pnr|rezervasyon kodu|bilet numarasi)\s*[:#]?\s*(?:[a-z0-9-]{5,})?\b/i;
const changeSubject=/\b(?:your flight (?:has been |is )?(?:cancelled|canceled|rescheduled|delayed)|flight (?:cancellation|schedule change|delay)|updated itinerary|ucusunuz (?:iptal|ertelen|degis)\w*)\b/i;
const itinerary=/^\s*(?:departure|departure time|departure date and time)\s*:\s*\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})\s*$/im;
function promotional(subject,body){
 const s=fold(subject),b=fold(String(body||"").slice(0,16000));
 // An actual transaction or personal obligation can contain promotional footer copy.
 // Subject-level advertising wins unless the current message has clear transaction evidence.
 if(marketing.test(s)&&!ticketSubject.test(s)&&!changeSubject.test(s)&&!ticketBody.test(b)&&!itinerary.test(body||""))return true;
 return false;
}
function flightEvidence(subject,body){
 const s=fold(subject),b=fold(String(body||"").slice(0,16000));
 if(promotional(subject,body))return false;
 return ticketSubject.test(s)||changeSubject.test(s)||ticketBody.test(b)||itinerary.test(body||"")||(/\b(?:flight booking|flight reservation)\b/.test(s)&&!marketing.test(s)&&!marketing.test(b));
}
module.exports={promotional,flightEvidence};
