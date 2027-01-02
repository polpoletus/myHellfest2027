import test from "node:test";
import assert from "node:assert/strict";
import {createImportOutbox,createMemoryOutboxStore,openIndexedDBOutbox} from "../import-outbox.mjs";
const A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",B="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const P="festibolt-lab",Q="other-lab";
const row=(key="id:one",payload={seen:true})=>({kind:"artist_preference",recordKey:key,payload,eligibility:"new",remoteRevision:"0"});
const applied={status:"applied",revision:"1",seq:"1",deleted:false};
const conflict={status:"conflict",revision:"2",deleted:false};
function fixture({store=createMemoryOutboxStore(),accountId=A,projectRef=P,write=async()=>applied,active={accountId,projectRef}}={}){
  const calls=[];
  const transport={accountId,projectRef,write:async op=>{calls.push(structuredClone(op));return write(op)}};
  const getActiveScope=async()=>active;
  const queue=createImportOutbox({store,transport,accountId,projectRef,getActiveScope});
  return {queue,store,calls,transport,active,make:()=>createImportOutbox({store,transport,accountId,projectRef,getActiveScope}),
    add:rows=>queue.enqueueCreates(rows,{confirmedAccountId:accountId,confirmedProjectRef:projectRef})};
}
test("confirmation and durable enqueue before send; identical repeated import reuses operation",async()=>{
  const f=fixture();await assert.rejects(f.queue.enqueueCreates([row()]),/CONFIRMATION/);
  assert.equal((await f.add([row()])).added,1);
  const first=(await f.queue.inspect()).rows[0];assert.equal(f.calls.length,0);
  assert.equal((await f.add([row()])).existing,1);
  const recreated=f.make();assert.equal((await recreated.inspect()).rows[0].operationId,first.operationId);
  assert.equal((await recreated.sendNext()).status,"applied");assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].operationId,first.operationId);assert.equal(f.calls[0].expectedRevision,"0");
  assert.equal((await recreated.sendNext()).status,"nothing_to_send");
});
test("changed or conflicted preview cannot overwrite; enqueue batch is atomic",async()=>{
  const f=fixture();await f.add([row()]);
  await assert.rejects(f.add([row("id:other"),row("id:one",{seen:false})]),/ALREADY_QUEUED/);
  assert.equal((await f.queue.inspect()).rows.length,1);
  for(const eligibility of ["identical","conflict","deleted_remotely"])await assert.rejects(f.add([{...row(),eligibility}]),/IMPORT_NOT_NEW/);
  await assert.rejects(f.add([{...row(),remoteRevision:"1"}]),/IMPORT_NOT_NEW/);
  assert.equal(f.calls.length,0);
});
test("lost response blocks further sends; explicit retry preserves exact UUID and payload",async()=>{
  const f=fixture({write:async()=>{if(f.calls.length===1)throw Error("lost");return applied}});
  await f.add([row(),row("id:two")]);
  assert.equal((await f.queue.sendNext()).status,"uncertain");
  assert.equal((await f.make().sendNext()).status,"needs_review");
  assert.equal(f.calls.length,1);
  const op=(await f.queue.inspect()).rows[0].operationId;
  assert.equal((await f.make().retryUncertain(op)).status,"applied");
  assert.deepEqual(f.calls[0],f.calls[1]);
  assert.equal((await f.queue.sendNext()).status,"applied");
});
test("server conflict remains terminal and is never automatically overwritten",async()=>{
  const f=fixture({write:async()=>conflict});await f.add([row()]);
  assert.equal((await f.queue.sendNext()).status,"conflict");
  assert.equal((await f.queue.sendNext()).status,"nothing_to_send");
  const op=(await f.queue.inspect()).rows[0].operationId;
  assert.equal((await f.queue.retryUncertain(op)).status,"nothing_to_send");
  assert.equal(f.calls.length,1);
});
test("malformed server receipt cannot mark data applied",async()=>{
  const f=fixture({write:async()=>({status:"applied",revision:"2",deleted:false,seq:"1"})});
  await f.add([row()]);assert.equal((await f.queue.sendNext()).status,"uncertain");
  assert.equal((await f.queue.inspect()).totals.applied,0);
});
test("account/project partition; mismatched transport and inactive session denied",async()=>{
  const a=fixture();const b=fixture({store:a.store,accountId:B});const q=fixture({store:a.store,projectRef:Q});
  await a.add([row()]);assert.equal((await b.queue.inspect()).rows.length,0);
  assert.equal((await q.queue.inspect()).rows.length,0);
  await b.add([row("id:b")]);assert.equal((await a.queue.inspect()).rows.length,1);
  a.active.accountId=B;await assert.rejects(a.queue.sendNext(),/SCOPE_CHANGED/);
  await assert.rejects(a.queue.inspect(),/SCOPE_CHANGED/);assert.equal(a.calls.length,0);
  assert.throws(()=>createImportOutbox({store:a.store,transport:b.transport,accountId:A,projectRef:P,getActiveScope:async()=>({accountId:A,projectRef:P})}),/SCOPE_INVALID/);
});
test("two workers share a claim; interrupted claim can only retry same operation",async()=>{
  let resolveFirst,started;
  const begin=new Promise(r=>started=r);
  const f=fixture({write:()=>{if(f.calls.length===1){started();return new Promise(r=>resolveFirst=r)}return applied}});
  await f.add([row()]);
  const first=f.queue.sendNext();await begin;
  const second=f.make();
  assert.equal((await second.sendNext()).status,"busy");
  const id=(await second.inspect()).rows[0].operationId;
  await assert.rejects(second.recoverInterrupted(),/CONFIRMATION_REQUIRED/);
  await second.recoverInterrupted({confirm:true});
  assert.equal((await second.sendNext()).status,"needs_review");
  assert.equal((await second.retryUncertain(id)).status,"applied");
  resolveFirst(applied);assert.equal((await first).status,"superseded");
  assert.deepEqual(f.calls[0],f.calls[1]);
});
test("storage failure before claim aborts network; lost receipt persisted as in-flight",async()=>{
  const mem=createMemoryOutboxStore();let fail=false;
  const store={transact:async(k,fn)=>{if(fail)throw Error("disk");return mem.transact(k,fn)}};
  const f=fixture({store,write:async()=>{fail=true;return applied}});
  await f.add([row()]);fail=true;await assert.rejects(f.queue.sendNext(),/disk/);assert.equal(f.calls.length,0);
  fail=false;await assert.rejects(f.queue.sendNext(),/disk/);assert.equal(f.calls.length,1);
  fail=false;assert.equal((await f.make().inspect()).totals.in_flight,1);
  await f.make().recoverInterrupted({confirm:true});
  assert.equal((await f.make().inspect()).totals.uncertain,1);
});
test("session changes after durable claim: no write",async()=>{
  const mem=createMemoryOutboxStore(),active={accountId:A,projectRef:P};let switchOn=false;
  const store={transact:async(k,fn)=>{const res=await mem.transact(k,fn);if(switchOn)active.accountId=B;return res}};
  const f=fixture({store,active});await f.add([row()]);switchOn=true;
  assert.equal((await f.queue.sendNext()).status,"queued");assert.equal(f.calls.length,0);
  switchOn=false;active.accountId=A;assert.equal((await f.queue.inspect()).totals.queued,1);
});
test("corrupted queue rejected instead of silently creating a new one",async()=>{
  const store={transact:async(k,fn)=>fn({version:1,scope:k,rows:[{kind:"artist_preference"}]})};
  const f=fixture({store});await assert.rejects(f.queue.sendNext(),/OUTBOX_CORRUPT/);
  assert.equal(f.calls.length,0);
});
test("does not substitute volatile memory when IndexedDB unavailable",async()=>{
  await assert.rejects(openIndexedDBOutbox({indexedDB:null}),/INDEXEDDB_UNAVAILABLE/);
});
