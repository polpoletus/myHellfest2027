import test from "node:test";
import assert from "node:assert/strict";
import {prepareBackupImport,classifyImport,pullInventory} from "../backup-import.mjs";
import {createImportOutbox,createMemoryOutboxStore} from "../import-outbox.mjs";
import {createPilotTransport} from "../pilot-client.mjs";

const A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", P="festibolt-lab";
const backup=JSON.stringify({schema:"myFestival.backup.v1",
  preferences:{artists:{"id:one":{favorite:true,seen:false,artistNotes:"stay local"}},events:{festival:{appearance:{priority:"must"}}}},
  catalog:{},manualArtists:{},concerts:[{id:"fixture",title:"Synthetic gig",date:"2027-03-10",artists:["id:one"],status:"planned"}]});

// Explicit fake: simulates RPC semantics; NOT PostgreSQL, network or Auth.
function mockServer(){
  const accounts=new Map();let auth=A,loseNext=false,mutations=0;
  function account(uid){if(!accounts.has(uid))accounts.set(uid,{seq:0,records:new Map(),receipts:new Map()});return accounts.get(uid)}
  const client={async rpc(name,p){
    if(p.p_account_id!==auth)return {data:null,error:Error("auth mismatch")};
    const a=account(auth);
    if(name==="festibolt_pilot_pull"){
      const rows=[...a.records.values()].filter(r=>BigInt(r.seq)>BigInt(p.p_after)).sort((a,b)=>Number(a.seq)-Number(b.seq));
      const items=rows.slice(0,p.p_limit),has_more=rows.length>items.length;
      return {data:{items:structuredClone(items),has_more,next_cursor:has_more?items.at(-1).seq:String(a.seq)},error:null};
    }
    const key=JSON.stringify([p.p_kind,p.p_record_key]),old=a.records.get(key);
    if(a.receipts.has(p.p_operation_id)){
      const receipt=a.receipts.get(p.p_operation_id);
      assert.deepEqual(p,receipt.request);
      return {data:receipt.result,error:null};
    }
    const revision=old?.revision??"0";
    let result;
    if(p.p_expected_revision!==revision)result={status:"conflict",revision,deleted:old?.deleted??false};
    else{
      const seq=String(++a.seq);mutations++;
      const record={kind:p.p_kind,record_key:p.p_record_key,revision:String(Number(revision)+1),seq,deleted:p.p_delete,payload:structuredClone(p.p_payload)};
      a.records.set(key,record);result={status:"applied",revision:record.revision,seq,deleted:p.p_delete};
    }
    a.receipts.set(p.p_operation_id,{result,request:structuredClone(p)});
    if(loseNext){loseNext=false;throw Error("response lost after commit")}
    return {data:result,error:null};
  }};
  return {client,get auth(){return auth},set auth(v){auth=v},get mutations(){return mutations},lose:()=>{loseNext=true}};
}
function queue(s,store,uid=A){
  const transport=createPilotTransport(s.client,uid,{projectRef:P});
  const outbox=createImportOutbox({store,transport,accountId:uid,projectRef:P,getActiveScope:async()=>({accountId:s.auth,projectRef:P})});
  return {transport,outbox,async enqueue(rows){return outbox.enqueueCreates(rows,{confirmedAccountId:uid,confirmedProjectRef:P})}};
}
test("full synthetic import: preview -> explicit queue -> lost response -> exact retry -> verified re-read",async()=>{
  const server=mockServer(),store=createMemoryOutboxStore(),a=queue(server,store);
  const local=prepareBackupImport(backup);
  const plan=classifyImport(local,await pullInventory(a.transport,{limit:1}));
  assert.deepEqual(plan.map(r=>r.eligibility),["new","new","new"]);
  await a.enqueue(plan);assert.equal(server.mutations,0);
  server.lose();
  assert.equal((await a.outbox.sendNext()).status,"uncertain");
  assert.equal(server.mutations,1);
  const restarted=queue(server,store);
  const before=await restarted.outbox.inspect();
  assert.equal((await restarted.outbox.retryUncertain(before.rows[0].operationId)).status,"applied");
  assert.equal(server.mutations,1);
  await restarted.outbox.sendNext();await restarted.outbox.sendNext();
  assert.equal(server.mutations,3);
  assert.deepEqual(classifyImport(local,await pullInventory(restarted.transport,{limit:1})).map(r=>r.eligibility),
    ["identical","identical","identical"]);
  server.auth=B;
  const b=queue(server,store,B);assert.equal((await b.outbox.inspect()).rows.length,0);
  assert.deepEqual(await pullInventory(b.transport),[]);
  assert.equal(server.mutations,3);
  await assert.rejects(a.outbox.sendNext(),/SCOPE_CHANGED/);
});
test("remote record created between preview and dispatch: never overwrite it",async()=>{
  const server=mockServer(),store=createMemoryOutboxStore(),a=queue(server,store);
  const plan=classifyImport(prepareBackupImport(backup),[]);
  await a.enqueue(plan);
  await a.transport.write({operationId:crypto.randomUUID(),kind:"artist_preference",recordKey:"id:one",
    expectedRevision:"0",payload:{favorite:false}});
  const r=await a.outbox.sendNext();assert.equal(r.status,"conflict");
  assert.equal(server.mutations,1);
  const current=await pullInventory(a.transport);assert.deepEqual(current[0].payload,{favorite:false});
});
