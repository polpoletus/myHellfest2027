// Explicit epoch selection. Old IndexedDB scopes remain intact for manual reconciliation.
// Never replace a pinned epoch automatically or reuse pending operations in a new epoch.
import {createPilotTransport} from "./pilot-client.js";
import {reviewThreeWay} from "./sync-engine.js";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export function createRecoveryTransport(supabase,accountId,projectRef,pinnedEpoch){
 if(typeof pinnedEpoch!=="string"||!uuid.test(pinnedEpoch))throw Error("RECOVERY_EPOCH_CONFIRMATION_REQUIRED");
 return createPilotTransport(supabase,accountId,{projectRef,recoveryEpoch:pinnedEpoch});
}
export async function discoverRecoveryEpoch(supabase,accountId,projectRef){
 const epoch=await createPilotTransport(supabase,accountId,{projectRef}).currentEpoch();
 if(typeof epoch!=="string"||!uuid.test(epoch))throw Error("RECOVERY_EPOCH_INVALID");
 return epoch;
}
// New snapshot must be read from zero and entirely downloaded before comparison.
// User must explicitly stage a NEW operation on the new engine after review.
export function reviewRecoveredQueue(oldState,newState){
 if(!oldState||!newState?.initialized||!Array.isArray(oldState.queue)||!Array.isArray(newState.remote)
 || !Array.isArray(newState.queue)||newState.queue.length)throw Error("RECOVERY_FRESH_SNAPSHOT_REQUIRED");
 const oldScope=JSON.parse(oldState.scope), newScope=JSON.parse(newState.scope);
 if(oldScope[1]!==newScope[1]||oldScope[2]!==newScope[2]||oldState.scope===newState.scope||newScope[0]!=="festibolt-sync-v2")
  throw Error("RECOVERY_SCOPE_INVALID");
 return oldState.queue.map(op=>{
  const r=newState.remote.find(row=>row.kind===op.kind&&row.record_key===op.recordKey);
  const remote=r&&!r.deleted?r.payload:null;
  return {operationId:op.operationId,kind:op.kind,recordKey:op.recordKey,base:structuredClone(op.base),local:structuredClone(op.draft??op.payload),remote:structuredClone(remote),
   remoteRevision:r?.revision??"0",remoteDeleted:r?.deleted??false,...reviewThreeWay({kind:op.kind,recordKey:op.recordKey,base:op.base,local:op.draft??op.payload,remote})};
 });
}

