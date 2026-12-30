// Real ephemeral SQL + real client and sync engine, synthetic identities.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {openProfileLab} from './profile_sql_fixture.mjs';
import {createPilotTransport} from '../../myFestival/pilot-client.js';
import {reviewRecoveredQueue} from '../../myFestival/recovery-client.js';
import {createSyncEngine} from '../../myFestival/sync-engine.js';
import {createMemoryOutboxStore} from '../../myFestival/import-outbox.js';
const db=await openProfileLab();
const a='63000000-0000-4000-8000-000000000001',b='63000000-0000-4000-8000-000000000002',sa='63000000-0000-4000-8000-000000000011',sb='63000000-0000-4000-8000-000000000012';
const projectRef='r63-lab',scope={projectRef,accountId:a};
let writes=0,lookups=0,lose='',reader=a,session=sa;
const run=async(name,fn)=>{await fn();console.log('PASS R63',name)};
const recipient='uuid,uuid,uuid,text,text,bigint,boolean,jsonb';
const rpcArgs=['p_account_id','p_epoch','p_operation_id','p_kind','p_record_key','p_expected_revision','p_delete','p_payload'];
const sig='$1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::bigint,$7::boolean,$8::jsonb';
const calls={
 festibolt_recovery_epoch:['$1::uuid',['p_account_id']],
 festibolt_pilot_pull_v2:['$1::uuid,$2::uuid,$3::bigint,$4::integer',['p_account_id','p_epoch','p_after','p_limit']],
 festibolt_pilot_write_v2:[sig,rpcArgs],festibolt_pilot_receipt_v2:[sig,rpcArgs]
};
const rows=async()=>JSON.stringify((await db.query("select (select jsonb_agg(to_jsonb(r) order by account_id,kind,record_key) from festibolt_private.records r) records,(select jsonb_agg(to_jsonb(r) order by account_id,operation_id) from festibolt_private.receipts r) receipts,(select jsonb_agg(to_jsonb(r) order by account_id) from festibolt_private.pilot_accounts r) accounts")).rows);
async function rpc(name,args){
 const isWrite=name.endsWith('write_v2');
 if(isWrite){writes++;if(lose==='before')throw Error('request lost before commit')}
 if(name.endsWith('receipt_v2'))lookups++;
 const [sig,keys]=calls[name],params=keys.map(k=>k==='p_payload'&&args[k]!==null?JSON.stringify(args[k]):args[k]);
 try{
  await db.exec('begin; set local role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",[reader,JSON.stringify({sub:reader,role:'authenticated',session_id:session})]);
  const data=(await db.query('select public.'+name+'('+sig+') result',params)).rows[0].result;
  await db.exec('commit');
  if(isWrite&&lose==='after')throw Error('response lost after commit');
  return {data};
 }catch(error){await db.exec('rollback');return {error}}
}
try{
 await db.exec(await readFile('supabase/receipt-review-candidate.sql','utf8'));
 for(const [id,s] of [[a,sa],[b,sb]]){
  await db.query("insert into auth.users(id,aud,role,email,email_confirmed_at) values($1,'authenticated','authenticated',$2,now())",[id,id+'@example.invalid']);
  await db.query("insert into auth.sessions(id,user_id,created_at) values($1,$2,clock_timestamp())",[s,id]);
  await db.query("insert into festibolt_private.pilot_allowlist values($1,true)",[id]);
 }
 const epoch=(await db.query('select epoch from festibolt_private.recovery_control where singleton')).rows[0].epoch;
 const t=createPilotTransport({rpc},a,{projectRef,recoveryEpoch:epoch});
 const op=(n,key='name:synthetic',rev='0',payload={favorite:true})=>({operationId:'63000000-0000-4000-8000-'+String(n).padStart(12,'0'),kind:'artist_preference',recordKey:key,expectedRevision:rev,deleted:payload===null,payload});
 await run('ACL authenticated only, no direct receipt SELECT',async()=>{
  for(const role of ['anon','service_role','authenticated']){
   const p=(await db.query("select has_function_privilege($1,$2,'EXECUTE') as allowed,has_table_privilege($1,'festibolt_private.receipts','SELECT') as direct",[role,'public.festibolt_pilot_receipt_v2('+recipient+')'])).rows[0];
   assert.equal(p.allowed,role==='authenticated');assert.equal(p.direct,false);
  }
 });
 await run('absent receipt is unknown and makes no changes; writing same absent UUID DOES mutate',async()=>{
  let before=await rows();assert.deepEqual(await t.receipt(op(100)),{status:'unknown'});assert.equal(await rows(),before);
  assert.equal((await t.write(op(100))).status,'applied');assert.notEqual(await rows(),before);
 });
 await run('exact applied/conflict/delete receipts, no mutations or sequence changes',async()=>{
  const applied=await t.write(op(101,'name:second'));
  const conflict=await t.write(op(102,'name:second'));
  const deleted=await t.write(op(103,'name:second','1',null));
  assert.equal(conflict.status,'conflict');assert.equal(deleted.deleted,true);
  const before=await rows();
  for(const [o,r] of [[op(101,'name:second'),applied],[op(102,'name:second'),conflict],[op(103,'name:second','1',null),deleted]])
   assert.deepEqual(await t.receipt(o),{status:'found',outcome:r});
  assert.equal(await rows(),before);
 });
 await run('digest mismatch and invalid input fail closed',async()=>{
  const before=await rows();
  for(const o of [op(100,'name:other'),op(100,'name:synthetic','1'),op(100,'name:synthetic','0',{favorite:false}),op(100,'name:synthetic','0',null)])
   await assert.rejects(t.receipt(o),/OPERATION_ID_REUSED/);
  await assert.rejects(t.receipt({...op(100),recordKey:''}),/Invalid pilot record/);assert.equal(await rows(),before);
 });
 await run('account isolation, stale epoch, revoked/expired sessions and inactive allowlist',async()=>{
  const before=await rows();reader=b;session=sb;
  await assert.rejects(t.receipt(op(100)),/AUTH_REQUIRED/);
  const tb=createPilotTransport({rpc},b,{projectRef,recoveryEpoch:epoch});
  assert.deepEqual(await tb.receipt(op(100)),{status:'unknown'});
  reader=a;session=sa;
  const old=createPilotTransport({rpc},a,{projectRef,recoveryEpoch:b});
  await assert.rejects(old.receipt(op(100)),/RECOVERY_EPOCH_CHANGED/);
  await db.query("update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=$1",[sa]);
  await assert.rejects(t.receipt(op(100)),/AUTH_REQUIRED/);
  await db.query("update auth.sessions set not_after=null where id=$1",[sa]);
  await db.query("update festibolt_private.pilot_allowlist set active=false where account_id=$1",[a]);
  await assert.rejects(t.receipt(op(100)),/AUTH_REQUIRED/);
  await db.query("update festibolt_private.pilot_allowlist set active=true where account_id=$1",[a]);
  session=sb;await assert.rejects(t.receipt(op(100)),/AUTH_REQUIRED/);session=sa;
  assert.equal(await rows(),before);
 });
 const store=createMemoryOutboxStore(),e=createSyncEngine({store,transport:t,...scope,getActiveScope:()=>scope});
 await e.pullPage();
 const request=(queue,reviews)=>({stamp:'restore:r63',expectedQueue:queue,pending:[],reviewedReceipts:reviews,confirmed:true});
 await run('committed lost response: exact historical receipt, independently checked archive and fresh pull, no resend',async()=>{
  await e.stage({kind:'artist_preference',recordKey:'name:lost',payload:{favorite:true},reviewedRevision:'0'},{confirmed:true});
  lose='after';await e.sendNext();lose='';
  const old=await e.inspect();assert.equal(old.queue[0].status,'uncertain');
  await assert.rejects(e.amendPending(old.queue[0].operationId,{favorite:false},{confirmed:true}),/REVIEW_STALE/);
  assert.deepEqual(await e.inspect(),old);
  await t.write(op(104,'name:lost','1',{favorite:false})); // later external change
  const before=await rows(),w=writes,l=lookups;
  const reviews=await e.reviewRestoreReceipts({expectedQueue:old.queue});
  assert.equal(reviews[0].outcome.revision,'1');
  assert.deepEqual(await e.inspect(),old);
  await assert.rejects(e.archiveRestoreQueue(request(old.queue,[{...reviews[0],outcome:{...reviews[0].outcome,seq:'999'}}])),/ARCHIVE_UNCERTAIN/);
  const entry=await e.archiveRestoreQueue(request(old.queue,reviews));
  assert.deepEqual(entry.receiptReviews,reviews);assert.deepEqual(entry.queue,old.queue);
  assert.equal(lookups-l,3);assert.equal(writes,w);assert.equal(await rows(),before);
  await e.pullPage();const fresh=await e.inspect();
  assert.equal(fresh.remote.find(x=>x.record_key==='name:lost').payload.favorite,false);
  assert.equal(fresh.remote.find(x=>x.record_key==='name:lost').revision,'2');
 });
 await run('newer local edits retain original SQL receipt and reject stale choices',async()=>{
  const key='name:r81',confirmed=true;
  await t.write(op(810,key,'0',{favorite:false,rating:1}));await e.pullPage();
  const first=await e.stage({kind:'artist_preference',recordKey:key,payload:{favorite:false,rating:9},reviewedRevision:'1'},{confirmed});
  await e.amendPending(first.operationId,{rating:5},{confirmed});
  const [next]=(await e.inspect()).queue;
  assert.notEqual(first.operationId,next.operationId);
  await t.write(op(811,key,'1',{favorite:true,rating:1}));
  assert.equal((await e.sendNext()).status,'conflict');await e.pullPage();
  const id=next.operationId,review=await e.reviewConflict(id);
  assert.equal(review.local.rating,5);
  await e.amendPending(id,{rating:6},{confirmed});
  const state=await e.inspect(),w=writes;
  assert.equal(state.queue[0].payload.rating,5);
  assert.equal(state.queue[0].draft.rating,6);
  assert.equal((await e.reviewRestoreReceipts({expectedQueue:state.queue}))[0].outcome.status,'conflict');
  const recovered=reviewRecoveredQueue(state,{...state,queue:[],scope:JSON.stringify(['festibolt-sync-v2',projectRef,a,b])});
  assert.equal(recovered[0].local.rating,6);
  const choice={confirmed,choice:'remote',reviewedRemoteRevision:review.remoteRevision,reviewedLocal:review.local};
  await assert.rejects(e.resolveConflict(id,choice),/REVIEW_STALE/);
  assert.equal(writes,w);assert.deepEqual(await e.inspect(),state);
  const fresh=await e.reviewConflict(id);
  await e.resolveConflict(id,{...choice,choice:'merge',reviewedLocal:fresh.local});
  assert.equal((await e.sendNext()).status,'applied');await e.pullPage();
  assert.equal(writes,w+1);
  assert.deepEqual((await e.inspect()).remote.find(r=>r.record_key===key).payload,{favorite:true,rating:6});
 });
 await run('uncommitted lost request: unknown and forged receipt cannot archive; original queue intact',async()=>{
  await e.stage({kind:'artist_preference',recordKey:'name:not-sent',payload:{favorite:true},reviewedRevision:'0'},{confirmed:true});
  lose='before';await e.sendNext();lose='';
  const old=await e.inspect(),before=await rows(),w=writes;
  const reviews=await e.reviewRestoreReceipts({expectedQueue:old.queue});
  assert.deepEqual(reviews,[{operationId:old.queue[0].operationId,status:'unknown'}]);
  await assert.rejects(e.archiveRestoreQueue(request(old.queue,reviews)),/ARCHIVE_UNCERTAIN/);
  await assert.rejects(e.archiveRestoreQueue(request(old.queue,[{operationId:old.queue[0].operationId,status:'found',outcome:{status:'applied',revision:'1',seq:'999',deleted:false}}])),/ARCHIVE_UNCERTAIN/);
  assert.deepEqual(await e.inspect(),old);assert.equal(writes,w);assert.equal(await rows(),before);
 });
}finally{await db.close()}
