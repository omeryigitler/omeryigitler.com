"use strict";
// A rolling lookback is not a recovery cursor. Keep an immutable time window until
// every provider page has been examined. The initial seven days are a one-time
// migration/bootstrap before connection, never an age cap on queued messages.
const DAY=86400000,OVERLAP=10*60000;
function open(conn,mode,now){
 const stored=conn.scanMode===mode?conn.scanWindow:null;
 if(stored&&Number.isFinite(stored.from)&&Number.isFinite(stored.to)&&stored.from<stored.to&&stored.to<=now+1000){
  return {...stored,done:Array.isArray(stored.done)?stored.done.filter(x=>/^[a-f0-9]{64}$/.test(x)).slice(0,20):[]};
 }
 const initial=Math.max(0,(Number.isFinite(conn.connectedAt)?conn.connectedAt:now)-7*DAY);
 // Selected-folder mode revisits recent messages to catch manual label moves;
 // this audit never discards older unscanned mail after downtime.
 const through=conn.scanMode===mode&&Number.isFinite(conn.scanCompletedThrough)?conn.scanCompletedThrough:null;
 const floor=mode==="folder"?now-7*DAY:now-OVERLAP;
 return {from:through===null?initial:Math.max(initial,Math.min(through-OVERLAP,floor)),to:now,cursor:null,done:[]};
}
function advance(window,page,complete,done){
 if(!page.folderReady)return {window,completedThrough:null};
 if(!complete)return {window:{...window,done:[...new Set(done)].slice(0,20)},completedThrough:null};
 if(page.nextCursor)return {window:{...window,cursor:page.nextCursor,done:[]},completedThrough:null};
 return {window:null,completedThrough:window.to};
}
module.exports={open,advance};
