import test from "node:test";
import assert from "node:assert/strict";
import {createCommunityClient,forumPayload,kinds,defaultNotice} from "../community-client.mjs";
import {createDemoCommunity,demoPeople,demoGroup,otherGroup,initialThread,initialPost} from "../lab/demo-community.mjs";
const make=()=>{const backend=createDemoCommunity();let seq=0;return {backend,op:()=>"80000000-0000-4000-8000-"+String(++seq).padStart(12,"0"),client:(name)=>createCommunityClient(backend.client(demoPeople[name].id),{accountId:demoPeople[name].id,projectRef:"lab",isCurrent:()=>true})}};
test("notification defaults include nine categories; recommendations and releases opt-in",async()=>{
  const {client}=make();const p=await client("alex").preferences();
  assert.equal(p.length,Object.keys(kinds).length);assert.equal(p.find(x=>x.kind==="recommendation").enabled,false);assert.equal(defaultNotice("release"),false);assert.equal(defaultNotice("forum_reply"),true);
});
test("preferences CAS avoids stale overwrites and isolate accounts",async()=>{
  const {client}=make(),a=client("alex"),b=client("sam");
  assert.deepEqual(await a.setPreference("forum_reply",false,"0"),{kind:"forum_reply",enabled:false,revision:"1",status:"applied"});
  assert.equal((await a.setPreference("forum_reply",true,"0")).status,"conflict");
  assert.equal((await b.preferences()).find(x=>x.kind==="forum_reply").enabled,true);
});
test("notification read idempotent and only owner's inbox",async()=>{
  const {client}=make(),a=client("alex"),b=client("sam");
  const p=await a.notices();assert.equal(p.unread,"3");assert.equal((await b.notices()).items.length,0);
  assert.equal((await b.markRead(p.items[0].id)).status,"not_found");
  const r=await a.markRead(p.items[0].id);assert.deepEqual(await a.markRead(p.items[0].id),r);
  assert.equal((await a.notices({unreadOnly:true})).unread,"2");
});
test("notification pagination preserves keyset cursor and exact unread count",async()=>{
  const {client}=make(),a=client("alex");
  const p=await a.notices({limit:1}),q=await a.notices({cursor:p.next,limit:1});assert.notEqual(p.items[0].id,q.items[0].id);assert.equal(p.unread,q.unread);
});
test("private group membership isolates; outsider cannot list or post",async()=>{
  const {client,op}=make();const b=client("sam"),d=client("noa");
  assert.equal((await b.groups()).items[0].id,demoGroup);assert.equal((await d.groups()).items[0].id,otherGroup);
  await assert.rejects(d.forumPage(demoGroup),/UNAVAILABLE/);
  await assert.rejects(d.write(demoGroup,op(),"thread",{title:"Fake",body:"Fake"}),/UNAVAILABLE/);
});
test("user cannot impersonate another account in a raw RPC",async()=>{
  const {backend}=make();const {error}=await backend.client(demoPeople.sam.id).rpc("festibolt_notification_preferences",{p_account_id:demoPeople.alex.id});assert.ok(error);
});
test("new thread includes initial message, never exposes author IDs",async()=>{
  const {client,op}=make(),a=client("alex"),b=client("sam");
  const t=await a.write(demoGroup,op(),"thread",{title:"Meetup",body:"Synthetic plan"});
  const p=await b.forumPage(demoGroup,{threadId:t.threadId});
  assert.equal(p.items[0].body,"Synthetic plan");assert.equal(p.items[0].mine,false);assert.equal(Object.hasOwn(p.items[0],"authorId"),false);
});
test("reply generates exactly one notice for thread owner, no content or recipient ID",async()=>{
  const {client,op}=make(),a=client("alex"),b=client("sam");const operation=op(),payload={threadId:initialThread,body:"Nos vemos"};
  const r=await b.write(demoGroup,operation,"reply",payload);assert.deepEqual(await b.write(demoGroup,operation,"reply",payload),r);
  const notices=(await a.notices()).items.filter(x=>x.kind==="forum_reply");assert.equal(notices.length,1);assert.equal(notices[0].threadId,initialThread);
  assert.equal(Object.hasOwn(notices[0],"body"),false);assert.equal(Object.hasOwn(notices[0],"accountId"),false);
});
test("disabled reply notification and own reply do not emit",async()=>{
  const {client,op}=make(),a=client("alex"),b=client("sam");
  await a.write(demoGroup,op(),"reply",{threadId:initialThread,body:"Own reply"});
  assert.equal((await a.notices()).unread,"3");
  await a.setPreference("forum_reply",false,"0");
  await b.write(demoGroup,op(),"reply",{threadId:initialThread,body:"Reply"});
  assert.equal((await a.notices()).unread,"3");
});
test("cross-group reply and cross-thread report are denied",async()=>{
  const {client,op}=make(),a=client("alex"),d=client("noa");
  await assert.rejects(d.write(otherGroup,op(),"reply",{threadId:initialThread,body:"Denied"}),/UNAVAILABLE/);
  const t=await a.write(demoGroup,op(),"thread",{title:"Another",body:"Text"});
  await assert.rejects(a.write(demoGroup,op(),"report",{threadId:t.threadId,postId:initialPost,reason:"spam"}),/UNAVAILABLE/);
});
test("reports are deduplicated and ordinary members cannot review",async()=>{
  const {client,op}=make(),b=client("sam"),c=client("jo");
  const p={threadId:initialThread,postId:initialPost,reason:"spam"};
  assert.equal((await b.write(demoGroup,op(),"report",p)).status,"applied");
  assert.equal((await b.write(demoGroup,op(),"report",p)).status,"duplicate");
  await assert.rejects(b.reports(demoGroup),/UNAVAILABLE/);
  const r=(await c.reports(demoGroup)).items;assert.equal(r.length,1);assert.equal(Object.hasOwn(r[0],"reporter"),false);
});
test("moderator hides reported post, stale second decision conflicts, member cannot moderate",async()=>{
  const {client,op}=make(),b=client("sam"),c=client("jo"),a=client("alex");
  await b.write(demoGroup,op(),"report",{threadId:initialThread,postId:initialPost,reason:"spam"});
  const r=(await c.reports(demoGroup)).items[0];
  await assert.rejects(b.write(demoGroup,op(),"moderate",{reportId:r.id,decision:"hide"}),/UNAVAILABLE/);
  assert.equal((await c.write(demoGroup,op(),"moderate",{reportId:r.id,decision:"hide"})).status,"applied");
  assert.equal((await a.forumPage(demoGroup,{threadId:initialThread})).items.length,0);
  assert.equal((await a.write(demoGroup,op(),"moderate",{reportId:r.id,decision:"dismiss"})).status,"conflict");
});
test("dismissing leaves content visible",async()=>{
  const {client,op}=make(),b=client("sam"),c=client("jo");
  await b.write(demoGroup,op(),"report",{threadId:initialThread,postId:null,reason:"other"});
  const r=(await c.reports(demoGroup)).items[0];await c.write(demoGroup,op(),"moderate",{reportId:r.id,decision:"dismiss"});
  assert.equal((await b.forumPage(demoGroup)).items.length,1);
});
test("hiding thread hides conversation and scoped notification",async()=>{
  const {client,op}=make(),a=client("alex"),b=client("sam"),c=client("jo");
  await b.write(demoGroup,op(),"reply",{threadId:initialThread,body:"Test"});
  assert.equal((await a.notices()).unread,"4");
  await b.write(demoGroup,op(),"report",{threadId:initialThread,reason:"spam"});
  const r=(await c.reports(demoGroup)).items[0];await c.write(demoGroup,op(),"moderate",{reportId:r.id,decision:"hide"});
  assert.equal((await a.notices()).unread,"3");
  await assert.rejects(b.forumPage(demoGroup,{threadId:initialThread}),/UNAVAILABLE/);
});
test("membership revocation denies reads and identical receipt replay",async()=>{
  const {client,backend,op}=make(),b=client("sam");const id=op(),p={threadId:initialThread,body:"Example"};
  await b.write(demoGroup,id,"reply",p);backend.revokeMembership(demoPeople.sam.id,demoGroup);
  await assert.rejects(b.forumPage(demoGroup),/UNAVAILABLE/);
  await assert.rejects(b.write(demoGroup,id,"reply",p),/UNAVAILABLE/);
});
test("revoked admission denies personal inbox",async()=>{
  const {client,backend}=make();backend.revokeAdmission(demoPeople.alex.id);await assert.rejects(client("alex").notices(),/UNAVAILABLE/);
});
test("reuse mutation UUID with different content rejected",async()=>{
  const {client,op}=make(),b=client("sam");const id=op();
  await b.write(demoGroup,id,"reply",{threadId:initialThread,body:"one"});
  await assert.rejects(b.write(demoGroup,id,"reply",{threadId:initialThread,body:"two"}),/UNAVAILABLE/);
});
test("rate limit blocks thirteenth accepted operation; retries logged once",async()=>{
  const {client,op}=make(),b=client("sam"),first=op(),payload={threadId:initialThread,body:"one"};
  await b.write(demoGroup,first,"reply",payload);await b.write(demoGroup,first,"reply",payload);
  for(let i=0;i<11;i++)await b.write(demoGroup,op(),"reply",{threadId:initialThread,body:"message "+i});
  await assert.rejects(b.write(demoGroup,op(),"reply",payload),/UNAVAILABLE/);
});
test("forum validation rejects invalid fields, blank body, injected role",()=>{
  for(const p of [{title:" ",body:"X"},{title:"a",body:" "},{title:"a",body:"X",role:"owner"},{title:"a\nb",body:"X"}])assert.throws(()=>forumPayload("thread",p),/INVALID/);
  assert.deepEqual(forumPayload("thread",{title:" A  ",body:"  <script>literal</script> "}),{title:"A",body:"<script>literal</script>"});
});
test("adapter rejects invalid arguments before calling RPC",async()=>{
  let called=0;const api=createCommunityClient({async rpc(){called++;return {data:null}}},{accountId:demoPeople.alex.id,projectRef:"lab",isCurrent:()=>true});
  await assert.rejects(api.notices({limit:51}),/INVALID/);await assert.rejects(api.setPreference("made_up",true,"0"),/INVALID/);assert.equal(called,0);
});
test("session change during request rejects stale response",async()=>{
  let current=true,end;const api=createCommunityClient({rpc:()=>new Promise(r=>end=r)},{accountId:demoPeople.alex.id,projectRef:"lab",isCurrent:()=>current});
  const pending=api.notices();current=false;end({data:{items:[],hasMore:false,unread:"0"}});await assert.rejects(pending,/SESSION_CHANGED/);
});
test("malformed notice response and inconsistent preference updates rejected",async()=>{
  const api=createCommunityClient({async rpc(name){return name.endsWith("list")?{data:{items:[],hasMore:true,unread:"0"}}:{data:{status:"applied",kind:"forum_reply",enabled:true,revision:"3"}}}},{accountId:demoPeople.alex.id,projectRef:"lab",isCurrent:()=>true});
  await assert.rejects(api.notices(),/INVALID_COMMUNITY_RESPONSE/);
  await assert.rejects(api.setPreference("forum_reply",true,"0"),/INVALID_COMMUNITY_RESPONSE/);
});
test("cursor retains microseconds without conversion to JavaScript Date",async()=>{
  const time="2026-12-28T09:00:00.123456+00:00",id=initialPost,calls=[];
  const api=createCommunityClient({async rpc(name,args){calls.push(args);return {data:{items:[{id,kind:"lineup",createdAt:time,readAt:null,groupId:null,threadId:null}],hasMore:true,unread:"1"}}}},{accountId:demoPeople.alex.id,projectRef:"lab",isCurrent:()=>true});
  const p=await api.notices({limit:1});await api.notices({limit:1,cursor:p.next});assert.equal(calls[1].p_before,time);
});
