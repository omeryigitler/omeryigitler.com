"use strict";
// Report pattern candidates only, never credential values, diffs or file contents.
const {spawn}=require("node:child_process"),readline=require("node:readline");
const patterns={
 telegram:/\b\d{5,16}:[A-Za-z0-9_-]{35,}\b/,
 taurusScheduler:/\btaurus_cron_[A-Za-z0-9_-]{43}\b/,
 googleOAuth:/\bGOCSPX-[A-Za-z0-9_-]{20,}\b/,
 googleApi:/\bAIza[A-Za-z0-9_-]{35}\b/,
 privateKey:/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/
};
const matches=Object.fromEntries(Object.keys(patterns).map(k=>[k,new Set()]));
const proc=spawn("git",["log","--all","--full-history","--format=TAURUS_COMMIT:%H","-p","--no-ext-diff","--no-textconv","--no-renames","--"],{stdio:["ignore","pipe","ignore"]});
let commit=null,commits=new Set();
readline.createInterface({input:proc.stdout,crlfDelay:Infinity}).on("line",line=>{
 if(/^TAURUS_COMMIT:[a-f0-9]{40}$/.test(line)){commit=line.slice(14);commits.add(commit);return;}
 if(!commit||!line.startsWith("+")||line.startsWith("+++"))return;
 for(const [name,pattern] of Object.entries(patterns))if(pattern.test(line.slice(1)))matches[name].add(commit);
});
proc.on("error",()=>{console.error("Credential history scan unavailable.");process.exitCode=1;});
proc.on("close",code=>{
 if(code!==0){console.error("Credential history scan incomplete.");process.exitCode=1;return;}
 console.log("Reachable commits inspected: "+commits.size);
 for(const [name,ids] of Object.entries(matches))console.log(name+" candidate commits: "+ids.size);
 console.log("Pattern candidates may include fixtures or revoked values. Review privately; rotate any actual exposed credential.");
});
