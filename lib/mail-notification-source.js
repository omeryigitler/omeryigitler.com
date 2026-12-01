"use strict";
const {blocked}=require("./mail-inbox-context");
function safeText(value,max){
 const s=String(value||"").replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g," ").replace(/https?:\/\/\S+|\b\S+@\S+\.\S+\b/gi,"[redacted]").replace(/\b[A-Z0-9]{6,}\b/g,x=>/\d/.test(x)?"[redacted]":x).replace(/\b\d{5,}\b/g,"[redacted]").replace(/\s+/g," ").trim();
 return blocked(s)?"":s.slice(0,max);
}
function sourceInfo(message){
 const raw=String(message.sender||"");
 const display=raw.includes("<")?raw.split("<")[0].replace(/^["']|["']$/g,"").trim():raw;
 const addr=raw.match(/(?:^|<)[^<>\s@]+@([a-z0-9.-]+\.[a-z]{2,})(?:>|$)/i);
 const sender=display&&!display.includes("@")?safeText(display,100):addr?safeText(addr[1],100):"";
 return {sender:sender||null,subject:safeText(message.subject,180)||null};
}
const {escapeText}=require("./appointment-telegram-message");
function notification(event,provider,receivedAt){
 const source=event.source||{},e=escapeText;
 const when=Number.isFinite(receivedAt)?new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Malta"}).format(new Date(receivedAt)):null;
 const date=typeof event.date==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(event.date)?new Date(event.date+"T12:00:00Z"):null;
 const formatted=date&&Number.isFinite(date.getTime())?new Intl.DateTimeFormat("en-GB",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"Europe/Malta"}).format(date):null;
 const lines=["<b>TAURUS OS // EMAIL INTELLIGENCE</b>","","<b>"+e(event.title)+"</b>"];
 if(formatted)lines.push("📅 "+e(formatted));else lines.push("📅 Date not confirmed");
 if(event.time)lines.push("🕒 "+e(event.time)+" · Confirm timezone");
 else if(!["expiration","deadline"].includes(event.category))lines.push("🕒 Time not confirmed");
 if(event.location||event.route)lines.push("📍 "+e(event.location||event.route));
 lines.push("","Mailbox: "+(provider==="gmail"?"Gmail":"Outlook / Hotmail"),"From: "+e(source.sender||"Not available"),"Subject: "+e(source.subject||"Not available"));
 if(when)lines.push("Received: "+e(when)+" (Malta)");
 lines.push("",event.category==="change"?"Review the original email and confirm the existing appointment. Nothing has changed.":event.kind==="notice"?"Review before taking action.":"Confirmation required · Nothing scheduled yet.");
 return lines.join("\n");
}
module.exports={sourceInfo,notification};
