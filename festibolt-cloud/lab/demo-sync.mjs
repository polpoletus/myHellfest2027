// Deterministic fake backend for offline tests. Not PostgreSQL/Auth or a real network.
import {canonical,validateRecord} from "../backup-import.mjs";
export const fixtureAccount="72000000-0000-4000-8000-000000000001",fixtureProject="synthetic-lab";
export function createDemoSyncServer(){
 const accounts=new Map(),controls=new Map();
 function account(uid){if(!accounts.has(uid))accounts.set(uid,{seq:0n,records:new Map(),receipts:new Map()});return accounts.get(uid)}
 function settings(device){if(!controls.has(device))controls.set(device,{offline:false,lose:false});return controls.get(device)}
 const key=(kind,id)=>JSON.stringify([kind,id]);
 return {
  setOffline(device,offline){settings(device).offline=offline},
  loseNext(device){settings(device).lose=true},
  transport(uid,device){const a=account(uid),s=settings(device);return {
   accountId:uid,projectRef:fixtureProject,
   async pull(cursor,limit){if(s.offline)throw Error("offline");if(BigInt(cursor)>a.seq)throw Error("cursor ahead");
    const rows=[...a.records.values()].filter(r=>BigInt(r.seq)>BigInt(cursor)).sort((a,b)=>BigInt(a.seq)<BigInt(b.seq)?-1:1),items=rows.slice(0,limit),has_more=rows.length>items.length;
    return {items:structuredClone(items),has_more,next_cursor:has_more?items.at(-1).seq:String(a.seq)};
   },
   async write(op){if(s.offline)throw Error("offline");
    if(!op.deleted&&!validateRecord(op))throw Error("invalid");
    const oldReceipt=a.receipts.get(op.operationId);if(oldReceipt){if(oldReceipt.digest!==canonical(op))throw Error("reused");return structuredClone(oldReceipt.result)}
    const k=key(op.kind,op.recordKey),old=a.records.get(k),revision=old?.revision??"0";
    let result;
    if(revision!==op.expectedRevision||(op.deleted&&(!old||old.deleted)))result={status:"conflict",revision,deleted:old?.deleted??false};
    else{a.seq++;const row={kind:op.kind,record_key:op.recordKey,revision:String(BigInt(revision)+1n),seq:String(a.seq),deleted:op.deleted,payload:structuredClone(op.payload)};a.records.set(k,row);result={status:"applied",revision:row.revision,deleted:row.deleted,seq:row.seq}}
    a.receipts.set(op.operationId,{digest:canonical(op),result});
    if(s.lose){s.lose=false;throw Error("lost after commit")};return structuredClone(result);
   }
  }}
 };
}
