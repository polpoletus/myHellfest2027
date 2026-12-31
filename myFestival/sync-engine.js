// LAB offline sync for the existing three typed pilot record kinds. No PWA import,
// background sending, localStorage access, automatic resurrection or silent merge.
import {object,canonical,validateRecord,validateRemote,recordIdentity,KINDS,validKey} from "./backup-import.js";
import {isId,decimal} from "./operations-contract.js";
const clone=structuredClone,cap=20000;
const assert=(ok,e="INVALID_SYNC_STATE")=>{if(!ok)throw Error(e)};
const eq=(a,b)=>a===undefined||b===undefined?a===b:canonical(a)===canonical(b);
const target=(kind,key)=>recordIdentity(kind,key);
const payloadValid=(kind,key,p)=>p===null||validateRecord({kind,recordKey:key,payload:p});
function remoteValid(r){return validateRemote(r)&&(r.deleted||validateRecord({kind:r.kind,recordKey:r.record_key,payload:r.payload}))}
function baseState(r){return {revision:r?.revision??"0",payload:!r||r.deleted?null:clone(r.payload),deleted:r?.deleted??false}}
export function reviewThreeWay({kind,recordKey,base,local,remote}){
  assert(KINDS.has(kind)&&validKey(recordKey)&&[base,local,remote].every(p=>payloadValid(kind,recordKey,p)),"INVALID_MERGE");
  if(eq(local,remote))return {status:"identical",merged:clone(remote),fields:[]};
  if(eq(base,remote))return {status:"local_only",merged:clone(local),fields:[]};
  if(eq(base,local))return {status:"remote_only",merged:clone(remote),fields:[]};
  // Creates/deletes and array-valued fields are not automatically reconciled.
  if(base===null||local===null||remote===null)return {status:"conflict",merged:null,fields:["record"]};
  const merged={},conflicts=[];
  for(const key of new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)])){
    const b=base[key],l=local[key],r=remote[key];
    let choice;
    if(eq(l,r)||eq(b,r))choice=l;
    else if(eq(b,l))choice=r;
    else{conflicts.push(key);continue}
    if(choice!==undefined)merged[key]=clone(choice);
  }
  if(conflicts.length||!validateRecord({kind,recordKey,payload:merged}))return {status:"conflict",merged:null,fields:conflicts.length?conflicts:["record"]};
  return {status:"merge_available",merged,fields:[]};
}
function receiptValid(r,op){
  if(!object(r)||!decimal(r.revision)||typeof r.deleted!=="boolean")return false;
  if(r.status==="conflict")return true;
  return r.status==="applied"&&r.revision===String(BigInt(op.expectedRevision)+1n)&&decimal(r.seq)&&r.seq!=="0"&&r.deleted===(op.payload===null);
}
function stateOf(value,scope){
  if(value===null)return {version:1,scope,cursor:"0",initialized:false,remote:[],queue:[]};
  assert(object(value)&&value.version===1&&value.scope===scope&&decimal(value.cursor)&&typeof value.initialized==="boolean"&&Array.isArray(value.remote)&&Array.isArray(value.queue)&&value.remote.length<=cap&&value.queue.length<=cap);
  const remote=new Set(),keys=new Set(),ids=new Set();let blocking=0;
  for(const r of value.remote){const key=target(r.kind,r.record_key);assert(remoteValid(r)&&!remote.has(key));remote.add(key)}
  for(const op of value.queue){
    const key=target(op.kind,op.recordKey);
    assert(object(op)&&KINDS.has(op.kind)&&validKey(op.recordKey)&&isId(op.operationId)&&!ids.has(op.operationId)&&!keys.has(key)&&decimal(op.expectedRevision)&&payloadValid(op.kind,op.recordKey,op.payload)&&payloadValid(op.kind,op.recordKey,op.base)&&
      ["queued","in_flight","uncertain","conflict"].includes(op.status)&&Number.isSafeInteger(op.attempts)&&op.attempts>=0&&
      (op.status==="in_flight"?isId(op.attemptId):op.attemptId===null)&&
      (op.status==="conflict"?receiptValid(op.receipt,op)&&op.receipt.status==="conflict":op.receipt===null));
    if(Object.hasOwn(op,"draft"))assert(op.status==="conflict"&&op.payload!==null&&validateRecord({kind:op.kind,recordKey:op.recordKey,payload:op.draft}));
    if(op.status==="queued")assert(op.attempts===0);
    else assert(op.attempts>=1);
    if(["in_flight","uncertain"].includes(op.status))blocking++;
    ids.add(op.operationId);keys.add(key);
  }
  assert(blocking<=1);return value;
}
function findRemote(s,kind,key){return s.remote.find(r=>r.kind===kind&&r.record_key===key)}
function upsert(s,row){
  const pos=s.remote.findIndex(r=>r.kind===row.kind&&r.record_key===row.record_key);
  if(pos<0){assert(s.remote.length<cap,"SYNC_LIMIT");s.remote.push(clone(row));return}
  const prev=s.remote[pos];
  if(BigInt(row.seq)<BigInt(prev.seq))return;
  if(row.seq===prev.seq){assert(row.revision===prev.revision&&row.deleted===prev.deleted&&eq(row.payload,prev.payload),"SYNC_INCONSISTENT_REMOTE");return}
  assert(BigInt(row.revision)>BigInt(prev.revision),"SYNC_INCONSISTENT_REMOTE");s.remote[pos]=clone(row);
}
export function createSyncEngine({store,transport,projectRef,accountId,getActiveScope,makeId=()=>crypto.randomUUID()}={}){
  assert(typeof store?.transact==="function"&&typeof transport?.pull==="function"&&typeof transport?.write==="function"&&isId(accountId)&&typeof projectRef==="string"&&/^[a-z0-9-]{1,80}$/.test(projectRef)&&transport.accountId===accountId&&transport.projectRef===projectRef&&typeof getActiveScope==="function","SYNC_SCOPE_INVALID");
  const epoch=transport.recoveryEpoch??null;
  assert(epoch===null||isId(epoch),"SYNC_EPOCH_INVALID");
  const scope=JSON.stringify(epoch===null?["festibolt-sync-v1",projectRef,accountId]:["festibolt-sync-v2",projectRef,accountId,epoch]);
  async function check(){const a=await getActiveScope();assert(a?.accountId===accountId&&a?.projectRef===projectRef,"SYNC_SCOPE_CHANGED")}
  async function checkEpoch(){if(epoch!==null){assert(typeof transport.currentEpoch==="function","SYNC_EPOCH_INVALID");assert(await transport.currentEpoch()===epoch,"FESTIBOLT_RECOVERY_EPOCH_CHANGED")}}
  const id=()=>{const v=makeId();assert(isId(v),"SYNC_UUID_INVALID");return v};
  function tx(mutate){return store.transact(scope,value=>{const next=stateOf(value,scope),result=mutate(next);stateOf(next,scope);return {next,result}})}
  const busy=s=>s.queue.some(op=>["in_flight","uncertain"].includes(op.status));
  function newOp(s,kind,key,base,payload){
    assert(s.queue.length<cap,"SYNC_LIMIT");const operationId=id();assert(!s.queue.some(r=>r.operationId===operationId));
    return {kind,recordKey:key,operationId,expectedRevision:base.revision,base:clone(base.payload),payload:clone(payload),status:"queued",attemptId:null,attempts:0,receipt:null};
  }
  async function pullPage(limit=100,deferRecord=null){
    await check();await checkEpoch();assert(Number.isInteger(limit)&&limit>=1&&limit<=200,"INVALID_SYNC_PAGE");
    const start=await tx(s=>({cursor:s.cursor,blocked:busy(s)}));if(start.blocked)return {status:"blocked"};
    const p=await transport.pull(start.cursor,limit);await check();
    assert(object(p)&&Array.isArray(p.items)&&p.items.length<=limit&&decimal(p.next_cursor)&&BigInt(p.next_cursor)>=BigInt(start.cursor)&&typeof p.has_more==="boolean"&&(!p.has_more||(p.items.length===limit&&p.next_cursor!==start.cursor)),"INVALID_SYNC_PAGE");
    let last=BigInt(start.cursor);for(const r of p.items){assert(remoteValid(r)&&BigInt(r.seq)>last&&BigInt(r.seq)<=BigInt(p.next_cursor),"INVALID_SYNC_RECORD");last=BigInt(r.seq)}
    if(p.has_more)assert(last===BigInt(p.next_cursor),"INVALID_SYNC_CURSOR");
    const result=await tx(s=>{
      if(s.cursor!==start.cursor||busy(s))return {status:"superseded"};
      // A newer edit can still be in the local journal during a slow pull
      // or receipt retry. Keep both cursor and comparison base unchanged
      // until the caller has staged the edit against the revision it saw.
      if(deferRecord&&p.items.some(row=>deferRecord(row.kind,row.record_key)&&
        !findRemote(s,row.kind,row.record_key)?.deleted))return {status:"local_pending"};
      for(const row of p.items)upsert(s,row);
      s.cursor=p.next_cursor;if(!p.has_more)s.initialized=true;
      return {status:"pulled",count:p.items.length,cursor:s.cursor,hasMore:p.has_more};
    });await check();return result;
  }
  async function finish(op,receipt){
    return tx(s=>{
      const i=s.queue.findIndex(x=>x.operationId===op.operationId&&x.attemptId===op.attemptId&&x.status==="in_flight");
      if(i<0)return {status:"superseded"};
      const r=s.queue[i];r.attemptId=null;
      if(receipt===null){r.status="uncertain";return {status:"uncertain"}}
      if(receipt.status==="conflict"){r.status="conflict";r.receipt=clone(receipt);return {status:"conflict",revision:receipt.revision}}
      upsert(s,{kind:r.kind,record_key:r.recordKey,revision:receipt.revision,seq:receipt.seq,deleted:r.payload===null,payload:clone(r.payload)});
      s.queue.splice(i,1);return {status:"applied",revision:receipt.revision};
    });
  }
  async function send(operationId=null){
    await check();await checkEpoch();
    const claim=await tx(s=>{
      if(s.queue.some(r=>r.status==="in_flight"))return {status:"busy"};
      let r;if(operationId===null){if(s.queue.some(r=>r.status==="uncertain"))return {status:"uncertain_pending"};r=s.queue.find(r=>r.status==="queued")}
      else r=s.queue.find(r=>r.status==="uncertain"&&r.operationId===operationId);
      if(!r)return {status:"nothing_to_send"};
      r.status="in_flight";r.attemptId=id();r.attempts++;return {status:"claimed",row:clone(r)};
    });
    if(claim.status!=="claimed")return claim;const op=claim.row;
    try{await check()}catch{
      await tx(s=>{const r=s.queue.find(x=>x.operationId===op.operationId&&x.attemptId===op.attemptId);if(r){r.attemptId=null;r.attempts--;r.status=r.attempts?"uncertain":"queued"}return null});
      throw Error("SYNC_SCOPE_CHANGED");
    }
    let receipt=null;
    try{const r=await transport.write({operationId:op.operationId,kind:op.kind,recordKey:op.recordKey,expectedRevision:op.expectedRevision,deleted:op.payload===null,payload:clone(op.payload)});if(receiptValid(r,op))receipt=r}catch{}
    const result=await finish(op,receipt);await check();return result;
  }
  function review(s,op){
    const r=findRemote(s,op.kind,op.recordKey),remote=baseState(r);
    assert(op.status==="conflict"&&BigInt(remote.revision)>=BigInt(op.receipt.revision)&&remote.revision!==op.expectedRevision,"SYNC_PULL_REQUIRED");
    // A later edit must not change the payload bound to an existing receipt.
    const local=op.draft??op.payload;
    return {operationId:op.operationId,remoteRevision:remote.revision,remoteDeleted:remote.deleted,base:clone(op.base),local:clone(local),remote:clone(remote.payload),
      ...reviewThreeWay({kind:op.kind,recordKey:op.recordKey,base:op.base,local,remote:remote.payload})};
  }
  const unsent=op=>op.status==="queued"&&op.attempts===0;
  async function reviewRestoreReceipts(expectedQueue){
    await check();await checkEpoch();await check();
    assert(epoch!==null&&Array.isArray(expectedQueue)&&typeof transport.receipt==="function","SYNC_RECEIPT_UNAVAILABLE");
    const queue=await tx(s=>{assert(eq(s.queue,expectedQueue),"SYNC_REVIEW_STALE");return clone(s.queue)});
    const results=[];
    for(const op of queue.filter(op=>!unsent(op))){
      await check();
      const r=await transport.receipt({operationId:op.operationId,kind:op.kind,recordKey:op.recordKey,expectedRevision:op.expectedRevision,deleted:op.payload===null,payload:clone(op.payload)});
      assert(object(r)&&["found","unknown"].includes(r.status),"SYNC_RECEIPT_INVALID");
      if(r.status==="found"){
        assert(receiptValid(r.outcome,op)&&(op.status!=="conflict"||eq(op.receipt,r.outcome)),"SYNC_RECEIPT_INVALID");
        results.push({operationId:op.operationId,status:"found",outcome:clone(r.outcome)});
      }else results.push({operationId:op.operationId,status:"unknown"});
    }
    await check();await checkEpoch();await check();
    await tx(s=>{assert(eq(s.queue,queue),"SYNC_REVIEW_STALE");return null});
    return results;
  }
  return Object.freeze({
    async inspect(){await check();const r=await tx(s=>clone(s));await check();return r},
    pullPage,
    // Preserve all unsent operations and raw pending patches in the SAME
    // IndexedDB transaction before removing them from the active outbox.
    // Attempted writes require an exact, independently rechecked receipt.
    reviewRestoreReceipts:({expectedQueue}={})=>reviewRestoreReceipts(expectedQueue),
    async archiveRestoreQueue({stamp,expectedQueue,pending,reviewedReceipts=null,confirmed=false}={}){
      await check();await checkEpoch();await check();
      const prefix="fb.pending."+accountId+"."+epoch+".";
      assert(confirmed===true&&epoch!==null&&typeof stamp==="string"&&stamp.startsWith("restore:")&&stamp.length<=300&&Array.isArray(expectedQueue)&&
        Array.isArray(pending)&&pending.length<=cap&&pending.every(x=>Array.isArray(x)&&x.length===2&&typeof x[0]==="string"&&x[0].startsWith(prefix)&&
        x[0].length<=2000&&typeof x[1]==="string"&&x[1].length<=20000)&&new Set(pending.map(x=>x[0])).size===pending.length,"SYNC_RESTORE_ARCHIVE_INVALID");
      let receiptReviews=[];
      if(expectedQueue.some(op=>!unsent(op))){
        assert(Array.isArray(reviewedReceipts),"SYNC_RESTORE_ARCHIVE_UNCERTAIN");
        receiptReviews=await reviewRestoreReceipts(expectedQueue);
        assert(receiptReviews.every(r=>r.status==="found")&&eq(receiptReviews,reviewedReceipts),"SYNC_RESTORE_ARCHIVE_UNCERTAIN");
      }
      return tx(s=>{
        assert(eq(s.queue,expectedQueue),"SYNC_REVIEW_STALE");
        assert(s.queue.filter(op=>!unsent(op)).length===receiptReviews.length,"SYNC_RESTORE_ARCHIVE_UNCERTAIN");
        assert(s.queue.length||pending.length,"SYNC_RESTORE_ARCHIVE_EMPTY");
        const archives=s.restoreArchives??[];
        assert(Array.isArray(archives)&&archives.length<20,"SYNC_RESTORE_ARCHIVE_LIMIT");
        const entry={version:1,id:id(),stamp,queue:clone(s.queue),pending:clone(pending),...(receiptReviews.length?{receiptReviews:clone(receiptReviews)}:{})};
        assert(JSON.stringify([...archives,entry]).length<=2000000,"SYNC_RESTORE_ARCHIVE_LIMIT");
        s.restoreArchives=[...archives,entry];s.queue=[];return clone(entry);
      });
    },
    // Fold a newer local patch into the same record, retaining the original
    // comparison base. Never rewrite a write that might already be on the server.
    async amendPending(operationId,patch,{confirmed=false}={}){
      await check();assert(confirmed===true&&object(patch),"SYNC_CONFIRMATION_REQUIRED");
      return tx(s=>{
        const op=s.queue.find(x=>x.operationId===operationId);
        assert(op&&op.payload!==null&&(unsent(op)||op.status==="conflict"),"SYNC_REVIEW_STALE");
        const local=op.draft??op.payload,next={...local,...patch};
        assert(validateRecord({kind:op.kind,recordKey:op.recordKey,payload:next}),"INVALID_SYNC_RECORD");
        if(eq(next,local))return;
        if(unsent(op)){
          const fresh=id();assert(!s.queue.some(x=>x.operationId===fresh),"SYNC_UUID_INVALID");
          op.operationId=fresh;op.payload=next;
        }else op.draft=next;
      });
    },
    async stage({kind,recordKey,payload,reviewedRevision},{confirmed=false}={}){
      await check();assert(confirmed===true&&decimal(reviewedRevision)&&KINDS.has(kind)&&validKey(recordKey)&&payloadValid(kind,recordKey,payload),"SYNC_CONFIRMATION_REQUIRED");
      return tx(s=>{
        assert(s.initialized,"SYNC_INITIAL_PULL_REQUIRED");
        assert(!s.queue.some(r=>r.kind===kind&&r.recordKey===recordKey),"SYNC_TARGET_QUEUED");
        const base=baseState(findRemote(s,kind,recordKey));
        assert(base.revision===reviewedRevision,"SYNC_REVIEW_STALE");
        assert(!base.deleted,"SYNC_TOMBSTONE_NO_RESURRECTION");
        if(eq(base.payload,payload))return {status:"unchanged"};
        const op=newOp(s,kind,recordKey,base,payload);s.queue.push(op);return {status:"queued",operationId:op.operationId};
      });
    },
    sendNext:()=>send(),
    retryUncertain:op=>{assert(isId(op));return send(op)},
    async recoverInterrupted({confirm=false}={}){
      await check();assert(confirm===true,"SYNC_CONFIRMATION_REQUIRED");return tx(s=>{let count=0;for(const op of s.queue)if(op.status==="in_flight"){op.status="uncertain";op.attemptId=null;count++}return {count}});
    },
    async reviewConflict(operationId){
      await check();const result=await tx(s=>{const op=s.queue.find(x=>x.operationId===operationId);assert(op,"SYNC_UNKNOWN_OPERATION");return review(s,op)});await check();return result;
    },
    async resolveConflict(operationId,{choice,reviewedRemoteRevision,reviewedLocal,confirmed=false}={}){
      await check();assert(confirmed===true&&["remote","local","merge"].includes(choice),"SYNC_CONFIRMATION_REQUIRED");
      return tx(s=>{
        const i=s.queue.findIndex(x=>x.operationId===operationId);assert(i>=0,"SYNC_UNKNOWN_OPERATION");const op=s.queue[i],v=review(s,op);
        assert(v.remoteRevision===reviewedRemoteRevision,"SYNC_REVIEW_STALE");
        if(op.draft||reviewedLocal!==undefined)assert(eq(v.local,reviewedLocal),"SYNC_REVIEW_STALE");
        if(choice==="remote"){s.queue.splice(i,1);return {status:"kept_remote"}}
        assert(!v.remoteDeleted,"SYNC_TOMBSTONE_NO_RESURRECTION");
        if(choice==="merge")assert(["merge_available","local_only","remote_only","identical"].includes(v.status),"SYNC_MANUAL_CONFLICT");
        const payload=choice==="merge"?v.merged:v.local;
        if(eq(payload,v.remote)){s.queue.splice(i,1);return {status:"kept_remote"}}
        const next=newOp(s,op.kind,op.recordKey,{revision:v.remoteRevision,payload:v.remote},payload);s.queue.splice(i,1,next);return {status:"queued",operationId:next.operationId};
      });
    }
  });
}

