// Dedicated scheduled-only trigger. Does not read or store personal data.
const endpoint="https://omeryigitler.com/api/agent?action=appointment-cron";
export default {
  async fetch(){return new Response("Not found",{status:404});},
  async scheduled(controller,env){
    const authorization=env.TAURUS_REMINDER_AUTHORIZATION;
    if(!/^Bearer taurus_cron_[A-Za-z0-9_-]{43}$/.test(authorization||""))throw new Error("Scheduler credential missing");
    let response;
    try{response=await fetch(endpoint,{method:"GET",headers:{Authorization:authorization,Accept:"application/json"},redirect:"manual",signal:AbortSignal.timeout(55000)});}
    catch{throw new Error("Dispatch request failed");}
    if(!response.ok)throw new Error("Dispatch rejected: HTTP "+response.status);
    let result;try{result=await response.json();}catch{throw new Error("Invalid dispatch response");}
    if(result.ok!==true||result.failed||result.uncertain||result.skipped==="telegram_verification_required")throw new Error("Dispatch needs attention");
    console.log("Taurus dispatch: accepted");
    // Mail processing is an independent call, after the reminder queue.
    if(new Date(controller.scheduledTime).getUTCMinutes()%5===0){
      const mail=await fetch("https://omeryigitler.com/api/agent?action=appointment-mail-cron",{method:"GET",headers:{Authorization:authorization,Accept:"application/json"},redirect:"manual",signal:AbortSignal.timeout(55000)});
      if(!mail.ok)throw new Error("Mail scan rejected: HTTP "+mail.status);
      const status=await mail.json();if(status.ok!==true)throw new Error("Mail scan failed");
      console.log("Taurus email scan: accepted");
    }
  }
};
