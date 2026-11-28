"use strict";
// These two exact subjects are issued by createAdminCustomToken in api/gateway.js
// for the same primary administrator, after the corresponding Gateway challenge.
const PRIMARY_GATEWAY_UIDS = Object.freeze(["passkey_admin_primary", "telegram_admin_primary"]);
function isPrimaryGatewayUid(uid) { return PRIMARY_GATEWAY_UIDS.includes(uid); }
function configuredOwnerUid(env=process.env) {
  // Preserve the deployed document namespace, not an authorization allowlist.
  const explicit=String(env.APPOINTMENT_OWNER_UID||"").trim();
  if(explicit)return explicit;
  const uids=[...new Set(String(env.AGENT_ADMIN_UIDS||"").split(",").map(s=>s.trim()).filter(Boolean))];
  return uids.length===1?uids[0]:null;
}
function resolveGatewayOwner(actor,env=process.env) {
  if(!actor||actor.source!=="gateway"||actor.role!=="admin"||actor.id!==actor.uid||!isPrimaryGatewayUid(actor.uid))return null;
  return configuredOwnerUid(env);
}
module.exports={isPrimaryGatewayUid,configuredOwnerUid,resolveGatewayOwner};
