import test from "node:test";
import assert from "node:assert/strict";
import {createSyncEngine,reviewThreeWay} from "../sync-engine.mjs";
import {createMemoryOutboxStore} from "../import-outbox.mjs";
import {createDemoSyncServer,fixtureAccount,fixtureProject} from "../lab/demo-sync.mjs";
const kind="artist_preference",recordKey="fixture",base={favorite:false,seen:false,rating:5};
const A=fixtureAccount,B="72000000-0000-4000-8000-000000000002";
async function setup(){
 const server=createDemoSyncServer(),stores={mobile:createMemoryOutboxStore(),pc:createMemoryOutboxStore()};let account=A;
 const client=(device,uid=A)=>createSyncEngine({store:stores[device],transport:server.transport(uid,device),accountId:uid,projectRef:fixtureProject,getActiveScope:async()=>({accountId:account,projectRef:fixtureProject})});
 const a=client("mobile"),b=client("pc");
 await server.transport(A,"seed").write({kind,recordKey,operationId:crypto.randomUUID(),expectedRevision:"0",deleted:false,payload:base});
 await a.pullPage();await b.pullPage();return {server,a,b,client,setAccount:v=>account=v};
}
const stage=(c,payload,reviewedRevision="1")=>c.stage({kind,recordKey,payload,reviewedRevision},{confirmed:true});
test("offline staging survives reconstruction and no network until explicit send",async()=>{
 const {server,a,b,client}=await setup();server.setOffline("mobile",true);
 const q=await stage(a,{...base,favorite:true});assert.equal(q.status,"queued");assert.equal((await b.inspect()).remote[0].payload.favorite,false);
 const restarted=client("mobile");assert.equal((await restarted.inspect()).queue[0].operationId,q.operationId);assert.equal((await restarted.sendNext()).status,"uncertain");
 server.setOffline("mobile",false);assert.equal((await restarted.retryUncertain(q.operationId)).status,"applied");
 await b.pullPage();assert.equal((await b.inspect()).remote[0].payload.favorite,true);
});
test("lost response after commit replays same UUID and no duplicate revision",async()=>{
 const {server,a,b,client}=await setup();const q=await stage(a,{...base,rating:8});server.loseNext("mobile");
 assert.equal((await a.sendNext()).status,"uncertain");assert.equal((await a.pullPage()).status,"blocked");
 const r=await client("mobile").retryUncertain(q.operationId);assert.equal(r.revision,"2");await b.pullPage();assert.equal((await b.inspect()).remote[0].revision,"2");
});
test("disjoint changes require conflict review then explicit merge and new operation",async()=>{
 const {a,b}=await setup(),qa=await stage(a,{...base,favorite:true});const qb=await stage(b,{...base,seen:true});
 await a.sendNext();assert.equal((await b.sendNext()).status,"conflict");
 await assert.rejects(b.reviewConflict(qb.operationId),/PULL_REQUIRED/);await b.pullPage();
 const v=await b.reviewConflict(qb.operationId);assert.equal(v.status,"merge_available");assert.deepEqual(v.merged,{favorite:true,seen:true,rating:5});
 const next=await b.resolveConflict(qb.operationId,{choice:"merge",reviewedRemoteRevision:v.remoteRevision,confirmed:true});assert.notEqual(next.operationId,qb.operationId);assert.notEqual(next.operationId,qa.operationId);
 await b.sendNext();await a.pullPage();assert.deepEqual((await a.inspect()).remote[0].payload,v.merged);
});
test("same-field conflicts do not silently merge",async()=>{
 const {a,b}=await setup();await stage(a,{...base,rating:7});const q=await stage(b,{...base,rating:8});await a.sendNext();await b.sendNext();await b.pullPage();
 const v=await b.reviewConflict(q.operationId);assert.deepEqual(v.fields,["rating"]);
 await assert.rejects(b.resolveConflict(q.operationId,{choice:"merge",reviewedRemoteRevision:v.remoteRevision,confirmed:true}),/MANUAL_CONFLICT/);
 assert.equal((await b.resolveConflict(q.operationId,{choice:"remote",reviewedRemoteRevision:v.remoteRevision,confirmed:true})).status,"kept_remote");
});
test("remote tombstone never silently resurrected",async()=>{
 const {a,b}=await setup();const q=await stage(b,{...base,rating:8});await stage(a,null);await a.sendNext();await b.sendNext();await b.pullPage();
 const v=await b.reviewConflict(q.operationId);assert.equal(v.remoteDeleted,true);
 await assert.rejects(b.resolveConflict(q.operationId,{choice:"local",reviewedRemoteRevision:v.remoteRevision,confirmed:true}),/TOMBSTONE/);
 await b.resolveConflict(q.operationId,{choice:"remote",reviewedRemoteRevision:v.remoteRevision,confirmed:true});await assert.rejects(stage(b,base,"2"),/TOMBSTONE/);
});
test("stale rendered view cannot stage new write against a newer cached revision",async()=>{
 const {a,b}=await setup();await stage(a,{...base,rating:7});await a.sendNext();await b.pullPage();await assert.rejects(stage(b,base),/REVIEW_STALE/);
});
test("new initial pull required and no-op doesn't enqueue",async()=>{
 const server=createDemoSyncServer(),a=createSyncEngine({store:createMemoryOutboxStore(),transport:server.transport(A,"new"),accountId:A,projectRef:fixtureProject,getActiveScope:async()=>({accountId:A,projectRef:fixtureProject})});
 await assert.rejects(stage(a,base,"0"),/INITIAL_PULL_REQUIRED/);
 await a.pullPage();assert.equal((await stage(a,null,"0")).status,"unchanged");
});
test("account partition and scope change freeze the old queue",async()=>{
 const {a,client,setAccount}=await setup();await stage(a,{...base,seen:true});setAccount(B);
 await assert.rejects(a.sendNext(),/SCOPE_CHANGED/);const b=client("mobile",B);assert.equal((await b.inspect()).queue.length,0);setAccount(A);assert.equal((await a.inspect()).queue.length,1);
});
test("arrays are atomic and missing fields can merge only if valid",()=>{
 assert.equal(reviewThreeWay({kind,recordKey,base:{songs:["a"]},local:{songs:["a","b"]},remote:{songs:["a","c"]}}).status,"conflict");
 const r=reviewThreeWay({kind,recordKey,base,local:{seen:false,rating:5},remote:{...base,rating:9}});assert.deepEqual(r.merged,{seen:false,rating:9});
});
test("conflict preview becomes stale if remote changes again",async()=>{
 const {a,b}=await setup();await stage(a,{...base,rating:6});const q=await stage(b,{...base,seen:true});await a.sendNext();await b.sendNext();await b.pullPage();const v=await b.reviewConflict(q.operationId);
 await stage(a,{...base,rating:7},"2");await a.sendNext();await b.pullPage();await assert.rejects(b.resolveConflict(q.operationId,{choice:"remote",reviewedRemoteRevision:v.remoteRevision,confirmed:true}),/REVIEW_STALE/);
});
test("malformed remote payload does not advance durable cursor",async()=>{
 const store=createMemoryOutboxStore(),transport={accountId:A,projectRef:fixtureProject,async write(){throw Error()},async pull(){return {items:[{kind,record_key:recordKey,revision:"1",seq:"1",deleted:false,payload:{role:"admin"}}],has_more:false,next_cursor:"1"}}};
 const a=createSyncEngine({store,transport,accountId:A,projectRef:fixtureProject,getActiveScope:async()=>({accountId:A,projectRef:fixtureProject})});
 await assert.rejects(a.pullPage(),/INVALID_SYNC_RECORD/);assert.equal((await a.inspect()).cursor,"0");
});
test("durable claim prevents two workers from dispatching same op",async()=>{
 const {a,client}=await setup();await stage(a,{...base,seen:true});const rs=await Promise.all([a.sendNext(),client("mobile").sendNext()]);assert.equal(rs.filter(r=>r.status==="applied").length,1);assert.equal((await a.inspect()).queue.length,0);
});
test("local commit failure before dispatch prevents network write",async()=>{
 const server=createDemoSyncServer(),under=createMemoryOutboxStore();let fail=false,writes=0;
 const t=server.transport(A,"mobile"),transport={...t,async write(op){writes++;return t.write(op)}};
 const store={async transact(key,fn){if(fail)throw Error("disk full");return under.transact(key,fn)}};
 const a=createSyncEngine({store,transport,accountId:A,projectRef:fixtureProject,getActiveScope:async()=>({accountId:A,projectRef:fixtureProject})});
 await a.pullPage();await stage(a,base,"0");fail=true;await assert.rejects(a.sendNext(),/disk full/);assert.equal(writes,0);fail=false;assert.equal((await a.inspect()).queue[0].status,"queued");
});
test("failed receipt persistence leaves recoverable in-flight operation; exact retry reconciles",async()=>{
 const server=createDemoSyncServer(),under=createMemoryOutboxStore();let fail=false;
 const t=server.transport(A,"mobile"),transport={...t,async write(op){const r=await t.write(op);fail=true;return r}};
 const store={async transact(key,fn){if(fail){fail=false;throw Error("disk full after commit")}return under.transact(key,fn)}};
 const scope={accountId:A,projectRef:fixtureProject,getActiveScope:async()=>({accountId:A,projectRef:fixtureProject})};
 const a=createSyncEngine({store,transport,...scope});await a.pullPage();const q=await stage(a,base,"0");
 await assert.rejects(a.sendNext(),/disk full/);assert.equal((await a.inspect()).queue[0].status,"in_flight");
 await a.recoverInterrupted({confirm:true});const restarted=createSyncEngine({store,transport:t,...scope});
 assert.equal((await restarted.retryUncertain(q.operationId)).revision,"1");assert.equal((await restarted.inspect()).queue.length,0);
});
test("invalid receipt cannot drop a queued operation",async()=>{
 const store=createMemoryOutboxStore(),transport={accountId:A,projectRef:fixtureProject,async pull(){return {items:[],next_cursor:"0",has_more:false}},async write(){return {status:"applied",revision:"5",seq:"1",deleted:false}}};
 const a=createSyncEngine({store,transport,accountId:A,projectRef:fixtureProject,getActiveScope:async()=>({accountId:A,projectRef:fixtureProject})});await a.pullPage();await stage(a,base,"0");
 assert.equal((await a.sendNext()).status,"uncertain");assert.equal((await a.inspect()).queue.length,1);
});
