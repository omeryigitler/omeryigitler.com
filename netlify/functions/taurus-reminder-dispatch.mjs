// Independent scheduler; no appointment data or Telegram credentials leave Vercel.
const DESTINATION = "https://omeryigitler.com/api/agent?action=appointment-cron";
const SITE = "d6e3d683-52f7-426a-9fef-19b0e037a03f";
export default async function handler(_request, context) {
  // The repository is linked to more than one Netlify site.
  if (context.site.id !== SITE || context.deploy.context !== "production" || !context.deploy.published) {
    return new Response(null, {status:204});
  }
  const secret = Netlify.env.get("TAURUS_REMINDER_DISPATCH_SECRET");
  if (!secret || secret.length < 32) {
    console.warn("Taurus reminder scheduler: credential not configured");
    return new Response("Not configured", {status:503});
  }
  try {
    const response = await fetch(DESTINATION, {method:"GET",headers:{Authorization:"Bearer "+secret,Accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(24000)});
    if (!response.ok) {
      console.warn("Taurus reminder scheduler: HTTP "+response.status);
      return new Response("Dispatch rejected",{status:502});
    }
    const result = await response.json();
    // Log only aggregate counters; no appointment data, URL secrets or request headers.
    console.log(JSON.stringify({ok:result.ok===true,sent:Number(result.sent)||0,failed:Number(result.failed)||0,uncertain:Number(result.uncertain)||0,skipped:typeof result.skipped==="string"?result.skipped.slice(0,60):null}));
    if(result.ok!==true||result.failed||result.uncertain||result.skipped==="telegram_verification_required")return new Response("Dispatch needs attention",{status:502});
    return new Response("OK",{status:200});
  } catch {
    console.warn("Taurus reminder scheduler: request failed");
    return new Response("Dispatch unavailable",{status:502});
  }
}
// Every two minutes, UTC. No browser, device or GitHub schedule dependency.
export const config = {schedule:"*/2 * * * *"};
