// Dedicated scheduled-only trigger. Does not read or store personal data.
const base="https://omeryigitler.com/api/agent?action=";
async function invoke(action,authorization,fetchImpl=fetch){
 const response=await fetchImpl(base+action,{method:"GET",headers:{Authorization:authorization,Accept:"application/json"},redirect:"manual",signal:AbortSignal.timeout(55000)});
 if(!response.ok)throw new Error(action+" rejected: HTTP "+response.status);
 let result;try{result=await response.json();}catch{throw new Error(action+" invalid response");}
 if(result.ok!==true||result.failed||result.failedProviders||result.uncertain||result.skipped==="telegram_verification_required")throw new Error(action+" needs attention");
 return result;
}
export async function runScheduled(controller,env,fetchImpl=fetch){
 const authorization=env.TAURUS_REMINDER_AUTHORIZATION;
 if(!/^Bearer taurus_cron_[A-Za-z0-9_-]{43}$/.test(authorization||""))throw new Error("Scheduler credential missing");
 const tasks=[["reminder",invoke("appointment-cron",authorization,fetchImpl)]];
 if(new Date(controller.scheduledTime).getUTCMinutes()%5===0)tasks.push(["mail",invoke("appointment-mail-cron",authorization,fetchImpl)]);
 const outcomes=await Promise.allSettled(tasks.map(t=>t[1]));
 let failed=false;
 for(let i=0;i<outcomes.length;i++){
  if(outcomes[i].status==="fulfilled")console.log("Taurus "+tasks[i][0]+": accepted");
  else {failed=true;console.error("Taurus "+tasks[i][0]+": needs attention");}
 }
 if(failed)throw new Error("Taurus scheduler: one or more independent tasks failed");
}
export default {async fetch(){return new Response("Not found",{status:404});},async scheduled(controller,env){return runScheduled(controller,env);}};
