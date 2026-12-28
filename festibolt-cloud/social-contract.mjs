// Pure policy/scoring contract for synthetic LAB fixtures. Server enforcement is required.
// Do not use client decisions as authorization.
const uid = v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const active=(id,admitted)=>uid(id)&&admitted instanceof Set&&admitted.has(id);
const pair=(f,a,b)=>f&&((f.requesterId===a&&f.recipientId===b)||(f.requesterId===b&&f.recipientId===a));
export function acceptedFriend(a,b,links,admitted){
  return active(a,admitted)&&active(b,admitted)&&a!==b&&Array.isArray(links)&&
    links.filter(f=>pair(f,a,b)).length===1&&links.some(f=>pair(f,a,b)&&f.status==="accepted");
}
export function profilePermissions(actor,profile,links,admitted){
  const own=active(actor,admitted)&&actor===profile?.accountId;
  return {read:own||(profile?.visibility==="friends"&&acceptedFriend(actor,profile.accountId,links,admitted)),update:own};
}
export function groupPermissions(actor,group,members,admitted){
  const deny={read:false,post:false,moderate:false,manageMembers:false};
  if(!active(actor,admitted)||!active(group?.ownerId,admitted)||group.archived===true)return deny;
  if(actor===group.ownerId)return {read:true,post:true,moderate:true,manageMembers:true};
  if(!Array.isArray(members))return deny;
  const relevant=members.filter(m=>m.groupId===group.id&&m.accountId===actor);
  if(relevant.length!==1||relevant[0].status!=="active"||!["member","moderator"].includes(relevant[0].role))return deny;
  return {read:true,post:true,moderate:relevant[0].role==="moderator",manageMembers:false};
}
export function canReadFriendPlan(actor,plan,links,grants,admitted){
  if(!active(actor,admitted)||!active(plan?.ownerId,admitted)||plan.archived===true)return false;
  if(actor===plan.ownerId)return true;
  if(!acceptedFriend(actor,plan.ownerId,links,admitted)||!Array.isArray(grants))return false;
  const matches=grants.filter(g=>g.planId===plan.id&&g.recipientId===actor);
  return matches.length===1&&matches[0].revokedAt===null;
}
export function transitionFriend(actor,link,action,admitted){
  if(!active(actor,admitted)||!active(link?.requesterId,admitted)||!active(link?.recipientId,admitted)||
     link.requesterId===link.recipientId||![link.requesterId,link.recipientId].includes(actor))throw Error("FRIEND_DENIED");
  if(link.status==="pending"&&actor===link.recipientId&&["accept","decline"].includes(action))return action==="accept"?"accepted":"declined";
  if(action==="revoke"&&["pending","accepted"].includes(link.status))return "revoked";
  throw Error("FRIEND_TRANSITION_DENIED");
}
export function validatePredictionPicks(picks){
  if(!Array.isArray(picks)||picks.length<1||picks.length>20||
     picks.some(p=>!uid(p?.artistId))||new Set(picks.map(p=>p.artistId)).size!==picks.length)
    throw Error("INVALID_PREDICTION_PICKS");
  return picks.map(p=>({artistId:p.artistId}));
}
function instant(s){
  if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(s))return null;
  const ms=Date.parse(s),canonical=s.includes(".")?s:s.replace("Z",".000Z");
  return Number.isFinite(ms)&&new Date(ms).toISOString()===canonical?ms:null;
}
// Lock time and announcements are trusted server evidence, never imported browser timestamps.
// An announcement with unknown/unverified date cannot award points.
export function scoreVerifiedPrediction({picks,lockedAt,announcements,serverLockVerified}){
  const entries=validatePredictionPicks(picks),lock=instant(lockedAt);
  if(serverLockVerified!==true||lock===null||!Array.isArray(announcements))throw Error("PREDICTION_LOCK_UNVERIFIED");
  const results=entries.map(({artistId})=>{
    const matches=announcements.filter(a=>a.artistId===artistId);
    const valid=matches.map(a=>a.verified===true?instant(a.announcedAt):null);
    if(valid.some(t=>t!==null&&t<=lock))return {artistId,status:"excluded",points:0};
    if(matches.some((_,i)=>valid[i]===null))return {artistId,status:"pending_evidence",points:0};
    if(valid.some(t=>t>lock))return {artistId,status:"hit",points:10};
    return {artistId,status:"pending",points:0};
  });
  return {results,points:results.reduce((n,r)=>n+r.points,0)};
}
