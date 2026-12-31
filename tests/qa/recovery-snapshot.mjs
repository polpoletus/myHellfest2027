// No network. Simulate a fresh recovery epoch after an older backup was restored.
import assert from 'node:assert/strict';
import {createMemoryOutboxStore} from '../../myFestival/import-outbox.js';
import {createRecoverySession} from '../../myFestival/recovery-session.js';

const scope={accountId:crypto.randomUUID(),projectRef:'snapshot-lab'};
const store=createMemoryOutboxStore();
let epoch=crypto.randomUUID(),items=[],writes=0;
function item(key,n,score,revision='1'){
 return {kind:'artist_preference',record_key:key,seq:String(n),revision,
  deleted:score===null,payload:score===null?null:{rating:score}};
}
const supabase={async rpc(name,args){
 assert.equal(args.p_account_id,scope.accountId);
 if(name==='festibolt_recovery_epoch')return {data:{epoch}};
 if(name!=='festibolt_pilot_pull_v2'){writes++;throw Error('unexpected write')}
 assert.equal(args.p_epoch,epoch);
 const page=items.filter(x=>+x.seq>+args.p_after);
 return {data:{items:structuredClone(page),has_more:false,next_cursor:items.at(-1).seq}};
}};
const session=createRecoverySession({...scope,store,supabase,getActiveScope:()=>scope});
items=[item('rating',1,9,'2'),item('removed',2,null),item('missing',3,6),
 item('same',4,4),item('deleted',5,5),item('equal revision',6,3)];
await session.initialize({confirmed:true});
const old=await (await session.current()).inspect();
epoch=crypto.randomUUID();
items=[item('rating',1,2),item('removed',2,3),item('same',3,4,'2'),
 item('deleted',4,null),item('equal revision',5,8),item('new',6,2)];
const first=await session.preview();
assert.deepEqual(first.review,[]);
assert.ok(first.snapshotDifferences,'An empty queue hid confirmed differences');
assert.deepEqual(first.snapshotDifferences.map(x=>x.recordKey),['rating','removed','missing','deleted','equal revision']);
const [rating,removed,missing,deleted]=first.snapshotDifferences;
assert.equal(rating.previous.payload.rating,9);
assert.equal(rating.restored.payload.rating,2);
assert.equal(removed.previous.deleted,true);
assert.equal(missing.restored,null);
assert.equal(deleted.restored.deleted,true);
const confirm=p=>session.acknowledge({...p,confirmed:true});
await assert.rejects(confirm({...first,snapshotDifferences:[]}),/RECOVERY_STATE_CHANGED/);
items.push(item('rating',7,8,'2'));
await assert.rejects(confirm(first),/RECOVERY_STATE_CHANGED/);
assert.equal((await session.status()).status,'recovery_required');
const fresh=await session.preview();
assert.equal(fresh.snapshotDifferences[0].restored.payload.rating,8);
const outcome=await confirm(fresh);
assert.deepEqual(outcome.snapshotDifferences,fresh.snapshotDifferences);
assert.deepEqual(await session.archived(first.oldEpoch),old);
assert.equal((await (await session.current()).inspect()).queue.length,0);
assert.equal(writes,0);
console.log('PASS restored values, deletions, absent records, stale confirmation, archive, no replay');

// An offline creation has no earlier remote row. A concurrent creation
// after preview changes only the queue review, not snapshotDifferences.
const current=await session.current();
await current.stage({kind:'artist_preference',recordKey:'offline',payload:{rating:7},
 reviewedRevision:'0'},{confirmed:true});
const archived=await current.inspect();
epoch=crypto.randomUUID();
const pending=await session.preview();
assert.equal(pending.review[0].status,'local_only');
assert.deepEqual(pending.snapshotDifferences,[]);
items.push(item('offline',8,4));
const conflict=await session.preview();
assert.equal(conflict.review[0].status,'conflict');
assert.deepEqual(conflict.snapshotDifferences,[]);
await assert.rejects(confirm(pending),/RECOVERY_STATE_CHANGED/);
await assert.rejects(confirm({...conflict,review:[]}),/RECOVERY_STATE_CHANGED/);
assert.equal((await session.status()).status,'recovery_required');
assert.deepEqual((await confirm(conflict)).review,conflict.review);
assert.deepEqual(await session.archived(pending.oldEpoch),archived);
assert.equal(writes,0);
console.log('PASS stale and omitted queue reviews rejected, conflict reviewed, original archived');
