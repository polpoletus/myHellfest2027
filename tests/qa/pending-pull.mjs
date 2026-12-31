// A delayed receipt must not make an unseen remote update the local edit's base.
import assert from 'node:assert/strict';
import {createMemoryOutboxStore} from '../../myFestival/import-outbox.js';
import {createSyncEngine} from '../../myFestival/sync-engine.js';

const scope={accountId:crypto.randomUUID(),projectRef:'pending-lab'};
const kind='artist_preference',recordKey='test-artist';
let pending=false,original;
const transport={...scope,
 async pull(cursor){
  if(cursor==='0')return {items:[{kind,record_key:recordKey,revision:'2',seq:'2',deleted:false,payload:{rating:5}}],next_cursor:'2',has_more:false};
  assert.equal(cursor,'2');
  return {items:[{kind,record_key:recordKey,revision:'4',seq:'4',deleted:false,payload:{rating:6}}],next_cursor:'4',has_more:false};
 },
 async write(op){
  if(!original){original=structuredClone(op);pending=true;throw Error('response lost')}
  if(op.operationId===original.operationId){
   assert.deepEqual(op,original);
   return {status:'applied',revision:'3',seq:'3',deleted:false};
  }
  assert.equal(op.expectedRevision,'3');
  return {status:'conflict',revision:'4',deleted:false};
 }
};
const engine=createSyncEngine({...scope,transport,store:createMemoryOutboxStore(),getActiveScope:()=>scope});
const stage=(rating,reviewedRevision)=>engine.stage({kind,recordKey,payload:{rating},reviewedRevision},{confirmed:true});
const guard=(k,key)=>pending&&k===kind&&key===recordKey;
await engine.pullPage(100,guard);
await stage(8,'2');
assert.equal((await engine.sendNext()).status,'uncertain');
assert.equal((await engine.retryUncertain(original.operationId)).status,'applied');
const before=await engine.inspect();
assert.equal((await engine.pullPage(100,guard)).status,'local_pending');
assert.deepEqual(await engine.inspect(),before);
const next=await stage(9,before.remote[0].revision);
pending=false;
assert.equal((await engine.sendNext()).status,'conflict');
assert.equal((await engine.pullPage(100,guard)).status,'pulled');
const review=await engine.reviewConflict(next.operationId);
assert.deepEqual([review.local.rating,review.remote.rating,review.status],[9,6,'conflict']);
console.log('PASS delayed receipt preserves the base and presents both ratings');
