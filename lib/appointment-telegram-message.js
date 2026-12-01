"use strict";
const {ZONE}=require("./appointments-core");
const URL="https://start.omeryigitler.com/appointments";
function escapeText(value){
  return String(value??"").replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g," ").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
}
function offsetLabel(minutes){
  if(!Number.isInteger(minutes)||minutes<0)return null;
  if(minutes===0)return "At appointment time";
  const parts=[];
  let left=minutes;
  for(const [unit,size] of [["day",1440],["hour",60],["minute",1]]){
    const count=Math.floor(left/size);left%=size;
    if(count)parts.push(count+" "+unit+(count===1?"":"s"));
  }
  return parts.join(", ")+" before";
}
function reminderMessage(data,reminder){
  const startsAt=new Date(data.startsAt);
  const date=new Intl.DateTimeFormat("en-GB",{timeZone:ZONE,weekday:"long",day:"numeric",month:"long",year:"numeric"}).format(startsAt);
  const time=new Intl.DateTimeFormat("en-GB",{timeZone:ZONE,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(startsAt);
  const kind=data.category==="expiration"?"EXPIRATION":data.category==="deadline"?"DEADLINE":data.category==="flight"?"FLIGHT":data.category==="meeting"?"MEETING":"APPOINTMENT";
  const lines=[
    "<b>TAURUS OS // "+kind+" REMINDER</b>",
    "",
    "<b>"+escapeText(data.title)+"</b>",
    "",
    "📅 <b>Date:</b> "+escapeText(date),
    "🕒 <b>"+(data.dateOnly?"Reminder reference time":"Time")+":</b> "+escapeText(time)+" (Malta)"
  ];
  if(data.location)lines.push("📍 <b>Location:</b> "+escapeText(data.location));
  const offset=offsetLabel(reminder?.minutes);
  if(offset)lines.push("🔔 <b>Reminder:</b> "+(data.dateOnly&&reminder.minutes===0?"At selected reminder time":offset));
  const due=Number.isFinite(reminder?.dueAt)?reminder.dueAt:Number.isInteger(reminder?.minutes)&&reminder.minutes>=0?data.startsAt-reminder.minutes*60000:null;
  if(Number.isFinite(due)){
    const scheduled=new Date(due);
    const scheduledDate=new Intl.DateTimeFormat("en-GB",{timeZone:ZONE,weekday:"long",day:"numeric",month:"long",year:"numeric"}).format(scheduled);
    const scheduledTime=new Intl.DateTimeFormat("en-GB",{timeZone:ZONE,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(scheduled);
    lines.push("","<b>Scheduled reminder delivery</b>",escapeText(scheduledDate+" · "+scheduledTime+" (Malta)"));
  }
  lines.push("","Open your private workspace to review this appointment.");

  return {text:lines.join("\n"),parse_mode:"HTML",link_preview_options:{is_disabled:true},reply_markup:{inline_keyboard:[[{text:"View appointments",url:URL}]]}};
}
module.exports={reminderMessage,escapeText,offsetLabel};
