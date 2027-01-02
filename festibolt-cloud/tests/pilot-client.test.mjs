import test from "node:test";
import assert from "node:assert/strict";
import {createPilotTransport} from "../pilot-client.mjs";

const A = "00000000-0000-4000-8000-000000000001";
const OP = "00000000-0000-4000-8000-000000000002";
const BASE = {operationId:OP,kind:"artist_preference",recordKey:"fixture-id",expectedRevision:"0",payload:{favorite:true}};
function setup(reply={data:{status:"applied",revision:"1",seq:"1",deleted:false},error:null}) {
  const calls=[];
  const cloud=createPilotTransport({rpc:async(name,args)=>{calls.push({name,args});return reply}},A);
  return {calls,cloud};
}
test("explicit account and mutation contract; no local access",async()=>{
  const {calls,cloud}=setup(); assert.equal((await cloud.write(BASE)).status,"applied");
  assert.deepEqual(calls,[{name:"festibolt_pilot_write",args:{
    p_account_id:A,p_operation_id:OP,p_kind:"artist_preference",p_record_key:"fixture-id",
    p_expected_revision:"0",p_delete:false,p_payload:{favorite:true}
  }}]);
});
test("same operation UUID preserved after explicit retry; payload snapshot detached",async()=>{
  const {calls,cloud}=setup();const payload={favorite:true};
  await cloud.write({...BASE,payload});payload.favorite=false;
  await cloud.write(BASE);assert.deepEqual(calls[0],calls[1]);
});
test("conflict is surfaced, not silently replayed",async()=>{
  const {calls,cloud}=setup({data:{status:"conflict",revision:"5"},error:null});
  assert.equal((await cloud.write(BASE)).status,"conflict");assert.equal(calls.length,1);
});
test("network error never triggers an automatic resend",async()=>{
  const {calls,cloud}=setup({data:null,error:new Error("network")});
  await assert.rejects(cloud.write(BASE),/network/);assert.equal(calls.length,1);
});
test("delete sends tombstone request, not data",async()=>{
  const {calls,cloud}=setup();await cloud.write({...BASE,expectedRevision:"1",deleted:true,payload:null});
  assert.equal(calls[0].args.p_delete,true);assert.equal(calls[0].args.p_payload,null);
});
test("pull preserves cursor precision",async()=>{
  const {calls,cloud}=setup();await cloud.pull("9007199254740993",12);
  assert.deepEqual(calls[0],{name:"festibolt_pilot_pull",args:{p_account_id:A,p_after:"9007199254740993",p_limit:12}});
});
test("invalid inputs rejected without network calls",async()=>{
  const {calls,cloud}=setup();
  for(const patch of [{kind:"profile"},{operationId:"bad"},{recordKey:""},{expectedRevision:0},
    {expectedRevision:"-1"},{expectedRevision:"9223372036854775808"},{payload:[]},
    {payload:{text:"x".repeat(17000)}},{deleted:true},{deleted:"true"}]) {
    await assert.rejects(cloud.write({...BASE,...patch}));
  }
  for(const [a,l] of [["0",0],["-1",1],[0,1],["0",201]]) await assert.rejects(cloud.pull(a,l));
  assert.equal(calls.length,0);
});
