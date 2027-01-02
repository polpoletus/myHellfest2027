import test from "node:test";
import assert from "node:assert/strict";
import {createRecoveryTransport,reviewRecoveredQueue,discoverRecoveryEpoch} from "../recovery-client.mjs";
const account="00000000-0000-4000-8000-000000000001",old="00000000-0000-4000-8000-000000000002",fresh="00000000-0000-4000-8000-000000000003";
test("recovery epoch explicitly pinned and passed to reads and writes",async()=>{
 const calls=[];const api={rpc:async(n,a)=>{calls.push([n,a]);return {data:{epoch:old}}}};
 assert.equal(await discoverRecoveryEpoch(api,account,"lab"),old);
 assert.throws(()=>createRecoveryTransport(api,account,"lab",null),/CONFIRMATION/);
 const t=createRecoveryTransport(api,account,"lab",old);
 await t.pull();await t.write({operationId:fresh,kind:"artist_preference",recordKey:"qa",expectedRevision:"2",payload:{rating:9}});
 assert.deepEqual(calls.map(([n])=>n),["festibolt_recovery_epoch","festibolt_pilot_pull_v2","festibolt_pilot_write_v2"]);
 assert.equal(calls[1][1].p_epoch,old);assert.equal(calls[2][1].p_epoch,old);
});
test("recovery review requires fresh completed snapshot and same account, retains pending conflict",()=>{
 const a={scope:JSON.stringify(["festibolt-sync-v2","lab",account,old]),queue:[{operationId:old,kind:"artist_preference",recordKey:"qa",base:{rating:8},payload:{rating:9}}]};
 const b={scope:JSON.stringify(["festibolt-sync-v2","lab",account,fresh]),initialized:true,queue:[],remote:[{kind:"artist_preference",record_key:"qa",revision:"2",deleted:false,payload:{rating:6}}]};
 assert.throws(()=>reviewRecoveredQueue(a,{...b,initialized:false}),/SNAPSHOT/);
 assert.throws(()=>reviewRecoveredQueue(a,{...b,scope:JSON.stringify(["festibolt-sync-v2","lab",fresh,fresh])}),/SCOPE/);
 const r=reviewRecoveredQueue(a,b);assert.equal(r[0].status,"conflict");assert.equal(a.queue[0].payload.rating,9);assert.equal(b.remote[0].payload.rating,6);
});
