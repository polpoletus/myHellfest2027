// LAB-only create-only import queue. Nothing is sent on boot, reconnect or account change.
// Durable store must commit before transact resolves. Each callback must be synchronous.
import {object, canonical, recordIdentity, validateRecord} from "./backup-import.mjs";
const uuid = v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const project = v=>typeof v==="string"&&/^[a-z0-9-]{1,80}$/.test(v);
const states = new Set(["queued","in_flight","uncertain","applied","conflict"]);
const positive = v=>typeof v==="string"&&/^[1-9][0-9]*$/.test(v)&&v.length<=19&&BigInt(v)<=9223372036854775807n;
const scopeKey = (projectRef,accountId)=>JSON.stringify([projectRef,accountId]);
const cap=20000;
function checkState(s, scope) {
  if(s==null)return {version:1,scope,rows:[]};
  if(!object(s)||s.version!==1||s.scope!==scope||!Array.isArray(s.rows)||s.rows.length>cap)throw Error("OUTBOX_CORRUPT");
  const ids=new Set(), targets=new Set();let active=0;
  for(const r of s.rows) {
    if(!validateRecord(r)||!uuid(r.operationId)||!states.has(r.status)||
       ids.has(r.operationId)||targets.has(recordIdentity(r.kind,r.recordKey))||
       !Number.isSafeInteger(r.attempts)||r.attempts<0||
       (r.status==="in_flight"?!uuid(r.attemptId):r.attemptId!==null)||
       (["applied","conflict"].includes(r.status)?!validOutcome(r.outcome,r.status):r.outcome!==null))
      throw Error("OUTBOX_CORRUPT");
    if(["uncertain","in_flight","applied","conflict"].includes(r.status)&&r.attempts===0)throw Error("OUTBOX_CORRUPT");
    if(r.status==="in_flight"||r.status==="uncertain")active++;
    ids.add(r.operationId);targets.add(recordIdentity(r.kind,r.recordKey));
  }
  if(active>1)throw Error("OUTBOX_CORRUPT");
  return s;
}
function validOutcome(v,status){
  if(!object(v)||v.status!==status||!positive(v.revision)||typeof v.deleted!=="boolean")return false;
  return status==="conflict"||(status==="applied"&&v.revision==="1"&&positive(v.seq)&&v.deleted===false);
}
function outcome(v){
  if(!validOutcome(v,v?.status))throw Error("INVALID_RPC_RECEIPT");
  return v.status==="applied"?{status:v.status,revision:v.revision,seq:v.seq,deleted:false}:
    {status:v.status,revision:v.revision,deleted:v.deleted};
}

// Memory substitute only for deterministic tests; not crash-durable.
export function createMemoryOutboxStore(){
  const data=new Map();
  return {async transact(key,mutate){
    const value=structuredClone(data.get(key)??null);
    const {next,result}=mutate(value);
    data.set(key,structuredClone(next));
    return structuredClone(result);
  }};
}

// Browser transactional storage. Account+project namespacing is not encryption or
// permission isolation from arbitrary same-origin scripts. Synthetic data only.
export async function openIndexedDBOutbox({indexedDB=globalThis.indexedDB,name="festibolt-cloud-lab-outbox-v1"}={}){
  if(!indexedDB)throw Error("INDEXEDDB_UNAVAILABLE");
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open(name,1);
    req.onupgradeneeded=()=>{req.result.createObjectStore("outboxes")};
    req.onerror=()=>reject(req.error??Error("INDEXEDDB_OPEN_FAILED"));
    req.onblocked=()=>reject(Error("INDEXEDDB_BLOCKED"));
    req.onsuccess=()=>resolve(req.result);
  });
  db.onversionchange=()=>db.close();
  return {
    close:()=>db.close(),
    transact(key,mutate){
      return new Promise((resolve,reject)=>{
        let result, failure;
        const tx=db.transaction("outboxes","readwrite");
        const store=tx.objectStore("outboxes");
        const req=store.get(key);
        req.onsuccess=()=>{
          try{
            const m=mutate(req.result??null);
            result=structuredClone(m.result);
            store.put(m.next,key);
          }catch(e){failure=e;tx.abort()}
        };
        tx.oncomplete=()=>resolve(result);
        tx.onabort=()=>reject(failure??tx.error??Error("INDEXEDDB_TRANSACTION_ABORTED"));
        tx.onerror=()=>{ /* abort is terminal; never resolve a failed write */ };
      });
    }
  };
}

export function createImportOutbox({store,transport,projectRef,accountId,getActiveScope,makeId=()=>crypto.randomUUID()}){
  if(typeof store?.transact!=="function"||typeof transport?.write!=="function"||!project(projectRef)||!uuid(accountId)||
     transport.accountId!==accountId||transport.projectRef!==projectRef||typeof getActiveScope!=="function")throw Error("OUTBOX_SCOPE_INVALID");
  const epoch=transport.recoveryEpoch??null;
  if(epoch!==null&&!uuid(epoch))throw Error("OUTBOX_EPOCH_INVALID");
  const scope=epoch===null?scopeKey(projectRef,accountId):JSON.stringify(["festibolt-import-v2",projectRef,accountId,epoch]);
  async function checkActive(){
    const a=await getActiveScope();
    if(a?.accountId!==accountId||a?.projectRef!==projectRef)throw Error("OUTBOX_SCOPE_CHANGED");
  }
  function newId(){const v=makeId();if(!uuid(v))throw Error("OUTBOX_UUID_INVALID");return v}
  function tx(mutate){return store.transact(scope,value=>{
    const next=checkState(value,scope),result=mutate(next);
    checkState(next,scope);
    return {next,result};
  })}
  function summarize(s){
    const totals=Object.fromEntries([...states].map(k=>[k,0]));
    for(const r of s.rows)totals[r.status]++;
    return {totals,rows:s.rows.map(r=>({kind:r.kind,recordKey:r.recordKey,operationId:r.operationId,status:r.status,
      attempts:r.attempts,outcome:r.outcome}))};
  }
  async function finish(operationId,attemptId,status,value=null){
    return tx(s=>{
      const r=s.rows.find(x=>x.operationId===operationId);
      if(!r||r.status!=="in_flight"||r.attemptId!==attemptId)return {status:"superseded"};
      r.status=status;r.attemptId=null;r.outcome=value;
      return {status,outcome:value};
    });
  }
  async function send(operationId,retry){
    await checkActive();
    if(epoch!==null&&(typeof transport.currentEpoch!=="function"||await transport.currentEpoch()!==epoch))throw Error("FESTIBOLT_RECOVERY_EPOCH_CHANGED");
    const claimed=await tx(s=>{
      if(s.rows.some(r=>r.status==="in_flight"))return {status:"busy"};
      let r;
      if(retry)r=s.rows.find(x=>x.status==="uncertain"&&x.operationId===operationId);
      else {
        if(s.rows.some(x=>x.status==="uncertain"))return {status:"needs_review"};
        r=s.rows.find(x=>x.status==="queued"&&(operationId==null||x.operationId===operationId));
      }
      if(!r)return {status:"nothing_to_send"};
      const previous=r.status;
      r.status="in_flight";r.attemptId=newId();r.attempts++;
      return {status:"claimed",previous,row:structuredClone(r)};
    });
    if(claimed.status!=="claimed")return claimed;
    const r=claimed.row;
    // Do not dispatch if the user switches accounts while the durable claim is committed.
    try{await checkActive()}catch{return finish(r.operationId,r.attemptId,claimed.previous)}
    let receipt;
    try{
      const data=await transport.write({operationId:r.operationId,kind:r.kind,recordKey:r.recordKey,
        expectedRevision:"0",deleted:false,payload:structuredClone(r.payload)});
      receipt=outcome(data);
    }catch{
      // Network/Auth/malformed receipt: exact operation may have committed; never assume failure.
      return finish(r.operationId,r.attemptId,"uncertain");
    }
    // A failure storing a valid receipt leaves the claim in flight. Recover explicitly;
    // never report successful storage or allocate a fresh operation ID.
    return finish(r.operationId,r.attemptId,receipt.status,receipt);
  }
  return Object.freeze({
    async inspect(){await checkActive();return tx(s=>summarize(s))},
    async enqueueCreates(rows,{confirmedAccountId,confirmedProjectRef}={}){
      await checkActive();
      if(confirmedAccountId!==accountId||confirmedProjectRef!==projectRef||!Array.isArray(rows)||rows.length>cap)
        throw Error("IMPORT_CONFIRMATION_REQUIRED");
      return tx(s=>{
        let added=0,existing=0;const byKey=new Map(s.rows.map(r=>[recordIdentity(r.kind,r.recordKey),r]));
        const ids=new Set(s.rows.map(r=>r.operationId));
        for(const row of rows){
          if(!validateRecord(row)||row.eligibility!=="new"||row.remoteRevision!=="0")throw Error("IMPORT_NOT_NEW");
          const key=recordIdentity(row.kind,row.recordKey),prior=byKey.get(key);
          if(prior){
            if(canonical(prior.payload)!==canonical(row.payload))throw Error("IMPORT_TARGET_ALREADY_QUEUED");
            existing++;continue;
          }
          if(s.rows.length>=cap)throw Error("OUTBOX_LIMIT");
          const id=newId();if(ids.has(id))throw Error("OUTBOX_UUID_DUPLICATE");ids.add(id);
          const r={kind:row.kind,recordKey:row.recordKey,payload:structuredClone(row.payload),operationId:id,
            status:"queued",attemptId:null,attempts:0,outcome:null};
          s.rows.push(r);byKey.set(key,r);added++;
        }
        // Entire selection is committed atomically, before any possible network request.
        return {added,existing,totals:summarize(s).totals};
      });
    },
    async sendNext(){return send(null,false)},
    async retryUncertain(operationId){if(!uuid(operationId))throw Error("OUTBOX_UUID_INVALID");return send(operationId,true)},
    async recoverInterrupted({confirm=false}={}){
      await checkActive();if(confirm!==true)throw Error("RECOVERY_CONFIRMATION_REQUIRED");
      return tx(s=>{
        let recovered=0;
        for(const r of s.rows)if(r.status==="in_flight"){r.status="uncertain";r.attemptId=null;recovered++}
        return {recovered};
      });
    }
  });
}
