// Recovery review is read-only. Never replay a previous epoch automatically.
import {canonical,recordIdentity} from './backup-import.js';
import {createRecoveryTransport,discoverRecoveryEpoch,reviewRecoveredQueue} from './recovery-client.js';
import {createSyncEngine} from './sync-engine.js';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const must=(v,m)=>{if(!v)throw Error(m)};
// The queue omits acknowledged writes. Compare the last known server values
// separately. An absent row is not a tombstone, and neither side wins by revision.
function compareSnapshots(old,fresh){
 const byKey=new Map(fresh.remote.map(r=>[recordIdentity(r.kind,r.record_key),r]));
 const value=r=>r?{revision:r.revision,deleted:r.deleted,payload:structuredClone(r.payload)}:null;
 const differences=[];
 for(const previous of old.remote){
  const {kind,record_key:recordKey}=previous;
  const restored=byKey.get(recordIdentity(kind,recordKey));
  if(restored&&previous.deleted===restored.deleted&&canonical(previous.payload)===canonical(restored.payload))continue;
  differences.push({kind,recordKey,previous:value(previous),restored:value(restored)});
 }
 return differences;
}
export function createRecoverySession({supabase,store,projectRef,accountId,getActiveScope}){
 must(uuid.test(accountId)&&/^[a-z0-9-]{1,80}$/.test(projectRef)&&typeof store?.transact==='function'&&typeof getActiveScope==='function','RECOVERY_SCOPE_INVALID');
 const key=JSON.stringify(['festibolt-recovery-session-v1',projectRef,accountId]);
 async function active(){const a=await getActiveScope();must(a?.projectRef===projectRef&&a?.accountId===accountId,'RECOVERY_SCOPE_CHANGED')}
 function meta(fn){return store.transact(key,s=>{s=s??{epoch:null,history:[]};must((s.epoch===null||uuid.test(s.epoch))&&Array.isArray(s.history)&&s.history.every(uuid.test.bind(uuid)),'RECOVERY_METADATA_INVALID');return fn(s)})}
 function engine(epoch){return createSyncEngine({store,transport:createRecoveryTransport(supabase,accountId,projectRef,epoch),projectRef,accountId,getActiveScope})}
 async function status(){await active();const saved=await meta(s=>({next:s,result:s}));const remote=await discoverRecoveryEpoch(supabase,accountId,projectRef);await active();return {saved:saved.epoch,remote,history:saved.history,status:saved.epoch===null?'uninitialized':saved.epoch===remote?'ready':'recovery_required'}}
 async function download(e){for(let i=0;i<201;i++){const p=await e.pullPage(100);must(p.status==='pulled','RECOVERY_SNAPSHOT_BLOCKED');if(!p.hasMore)return e.inspect()}throw Error('RECOVERY_SNAPSHOT_LIMIT')}
 return Object.freeze({status,
  async initialize({confirmed=false}={}){must(confirmed,'RECOVERY_CONFIRMATION_REQUIRED');const s=await status();must(s.status==='uninitialized','RECOVERY_ALREADY_INITIALIZED');await download(engine(s.remote));await active();await meta(m=>{must(m.epoch===null,'RECOVERY_STATE_CHANGED');m.epoch=s.remote;return {next:m,result:null}});return status()},
  async current(){const s=await status();must(s.status==='ready','RECOVERY_REVIEW_REQUIRED');return engine(s.saved)},
  async preview(){
   const s=await status();must(s.status==='recovery_required','RECOVERY_NOT_REQUIRED');
   const old=await engine(s.saved).inspect(),fresh=await download(engine(s.remote));await active();
   return {oldEpoch:s.saved,newEpoch:s.remote,review:reviewRecoveredQueue(old,fresh),
    snapshotDifferences:compareSnapshots(old,fresh)};
  },
  async acknowledge({oldEpoch,newEpoch,review=[],snapshotDifferences=[],confirmed=false}={}){
   must(confirmed,'RECOVERY_CONFIRMATION_REQUIRED');
   // New offline records may change from local-only to conflicting
   // without changing any previously synchronized record.
   const reviewed=canonical({review,snapshotDifferences});
   const p=await this.preview();
   must(p.oldEpoch===oldEpoch&&p.newEpoch===newEpoch&&reviewed===canonical({review:p.review,snapshotDifferences:p.snapshotDifferences}),'RECOVERY_STATE_CHANGED');
   await active();
   await meta(s=>{must(s.epoch===oldEpoch,'RECOVERY_STATE_CHANGED');s.history.push(oldEpoch);s.epoch=newEpoch;return {next:s,result:null}});
   return {status:'reviewed',review:p.review,snapshotDifferences:p.snapshotDifferences};
  },
  async archived(epoch){await active();const m=await meta(s=>({next:s,result:s}));must(m.history.includes(epoch),'RECOVERY_ARCHIVE_UNKNOWN');return engine(epoch).inspect()}
 });
}

