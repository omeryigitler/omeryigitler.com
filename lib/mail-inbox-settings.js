"use strict";
const {fail}=require("./appointments-core");
const settingsRef=(db,owner)=>db.collection("appointment_mail_settings").doc(owner);
async function settings(db,owner){const d=(await settingsRef(db,owner).get()).data();return {mode:d?.mode==="inbox"?"inbox":"folder",enabledAt:d?.enabledAt||null};}
async function setMode(db,owner,mode){if(!["inbox","folder"].includes(mode))throw fail("Invalid mailbox scan mode.");await settingsRef(db,owner).set({mode,enabledAt:Date.now()});}
module.exports={settings,setMode};
