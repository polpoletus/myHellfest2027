// Memory-store contract for local quarantine archival. No external traffic.
import assert from 'node:assert/strict';
import {createMemoryOutboxStore} from '../../myFestival/import-outbox.js';
import {createSyncEngine} from '../../myFestival/sync-engine.js';
const projectRef='local-r62',accountId='72000000-0000-4000-8000-000000000001',epoch='72000000-0000-4000-8000-000000000002',other='72000000-0000-4000-8000-000000000003';
const scope={projectRef,accountId},prefix='fb.pending.'+accountId+'.'+epoch+'.';
const recordKey='name:synthetic',kind='artist_preference',stamp='restore:synthetic-restore';
let networkWrites=0,remoteEpoch=epoch,active=scope,failArchive=false;
const memory=createMemoryOutboxStore();
const store={transact:(key,mutate)=>memory.transact(key,s=>{const out=mutate(s);if(failArchive&&out.next.restoreArchives?.length)throw Error('SYNTHETIC_STORAGE_FAILURE');return out})};
const transport={...scope,recoveryEpoch:epoch,currentEpoch:async()=>remoteEpoch,
 pull:async()=>({items:[],next_cursor:'0',has_more:false}),
 write:async()=>{networkWrites++;throw Error('response lost')}};
const e=createSyncEngine({store,transport,...scope,getActiveScope:()=>active});
const run=async(name,fn)=>{await fn();console.log('PASS',name)};
await e.pullPage();await e.stage({kind,recordKey,payload:{favorite:true},reviewedRevision:'0'},{confirmed:true});
const initial=(await e.inspect()).queue,pending=[[prefix+JSON.stringify([kind,recordKey]),'{"rating":8}']];
const request={stamp,expectedQueue:initial,pending,confirmed:true};
await run('requires explicit confirmation and exact scope for every raw patch',async()=>{
 await assert.rejects(e.archiveRestoreQueue({...request,confirmed:false}),/ARCHIVE_INVALID/);
 await assert.rejects(e.archiveRestoreQueue({...request,pending:[[prefix+'x','{}'],[prefix+'x','{}']]}),/ARCHIVE_INVALID/);
 await assert.rejects(e.archiveRestoreQueue({...request,pending:[['fb.pending.'+other+'.'+epoch+'.x','{}']]}),/ARCHIVE_INVALID/);
 assert.deepEqual((await e.inspect()).queue,initial);
});
await run('changed queue cannot be archived from stale review',async()=>{
 await assert.rejects(e.archiveRestoreQueue({...request,expectedQueue:[]}),/REVIEW_STALE/);
 assert.deepEqual((await e.inspect()).queue,initial);
});
await run('epoch and active account revalidated',async()=>{
 remoteEpoch=other;await assert.rejects(e.archiveRestoreQueue(request),/EPOCH_CHANGED/);remoteEpoch=epoch;
 active={projectRef,accountId:other};await assert.rejects(e.archiveRestoreQueue(request),/SCOPE_CHANGED/);active=scope;
 assert.deepEqual((await e.inspect()).queue,initial);
});
await run('simulated transaction abort preserves unarchived queue exactly',async()=>{
 failArchive=true;await assert.rejects(e.archiveRestoreQueue(request),/STORAGE_FAILURE/);failArchive=false;
 const s=await e.inspect();assert.deepEqual(s.queue,initial);assert.equal(s.restoreArchives,undefined);
});
await run('archive commits full original metadata atomically and never writes cloud',async()=>{
 const entry=await e.archiveRestoreQueue(request);
 assert.deepEqual(entry.queue,initial);assert.deepEqual(entry.pending,pending);
 const s=await e.inspect();assert.deepEqual(s.restoreArchives,[entry]);assert.deepEqual(s.queue,[]);assert.equal(networkWrites,0);
 await assert.rejects(e.archiveRestoreQueue({...request,expectedQueue:[],pending:[]}),/ARCHIVE_EMPTY/);
});
await run('new operations remain independent; uncertain operation is neither archived nor resent',async()=>{
 await e.stage({kind,recordKey,payload:{favorite:false},reviewedRevision:'0'},{confirmed:true});
 await e.sendNext();const s=await e.inspect();assert.equal(s.queue[0].status,'uncertain');
 await assert.rejects(e.archiveRestoreQueue({...request,expectedQueue:s.queue}),/ARCHIVE_UNCERTAIN/);
 assert.deepEqual(await e.inspect(),s);assert.equal(networkWrites,1);
});
await run('archive scoped to original account and epoch',async()=>{
 const otherScope={projectRef,accountId:other};
 const otherEngine=createSyncEngine({store,transport:{...transport,...otherScope},...otherScope,getActiveScope:()=>otherScope});
 assert.equal((await otherEngine.inspect()).restoreArchives,undefined);
});
