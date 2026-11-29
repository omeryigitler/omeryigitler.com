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
function notification(event,provider,receivedAt){
 const source=event.source||{};
 const when=Number.isFinite(receivedAt)?new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Malta"}).format(new Date(receivedAt)):null;
 const lines=["TAURUS OS // EMAIL INTELLIGENCE","",event.title,"","Mailbox: "+(provider==="gmail"?"Gmail":"Outlook / Hotmail"),"From: "+(source.sender||"Not available"),"Subject: "+(source.subject||"Not available")];
 if(when)lines.push("Received: "+when+" (Malta)");
 if(event.route)lines.push(event.route);
 if(event.date)lines.push("Detected date: "+event.date+(event.time?" · "+event.time+" (confirm timezone)":event.category==="expiration"||event.category==="deadline"?" · Date only":" · Time to be confirmed"));
 else lines.push("Date: not confirmed");
 lines.push("",event.reviewReason,event.kind==="notice"?"Review this notification?":event.category==="expiration"||event.category==="deadline"?"Would you like to schedule a reminder?":"Would you like to add this to your schedule?");
 return lines.join("\n");
}
module.exports={sourceInfo,notification};
