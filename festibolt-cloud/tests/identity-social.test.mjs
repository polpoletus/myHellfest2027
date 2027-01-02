import test from "node:test";
import assert from "node:assert/strict";
import {buildArtistDirectory,normalizeProviderIdentity} from "../artist-identity.mjs";
import {acceptedFriend,profilePermissions,groupPermissions,canReadFriendPlan,transitionFriend,validatePredictionPicks,scoreVerifiedPrediction} from "../social-contract.mjs";
const A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",B="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",C="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const S="ABCDEF0123456789abcdef",S2="abcdef0123456789abcdef";
const directory=()=>buildArtistDirectory({
  artists:[{id:A,name:"Echo"},{id:B,name:"Echo"}],
  externalLinks:[{provider:"spotify",value:S,artistId:A,verified:true},{provider:"spotify",value:S2,artistId:B,verified:true},{provider:"musicbrainz",value:B,artistId:B,verified:true}],
  legacyLinks:[{source:"festibolt",scope:"f2027",key:"42",artistId:A,verified:true}]
});
const base={source:"festibolt",scope:"f2027",key:"42",name:"Echo"};
test("homonyms remain separate and name alone never resolves",()=>{
  assert.equal(directory().search(" ECHO ").length,2);
  assert.equal(directory().resolve({...base,key:"unknown"}).reason,"ambiguous_name");
});
test("verified scoped legacy link, never reuse same key across scopes",()=>{
  assert.deepEqual(directory().resolve(base),{status:"resolved",artistId:A});
  assert.equal(directory().resolve({...base,scope:"f2028"}).status,"unresolved");
});
test("Spotify stays case-sensitive, MusicBrainz normalized",()=>{
  assert.equal(directory().resolve({...base,key:"other",providerIds:[{provider:"spotify",value:S2}]}).artistId,B);
  assert.deepEqual(normalizeProviderIdentity("musicbrainz",B.toUpperCase()),{provider:"musicbrainz",value:B});
});
test("conflicting verified links and unknown evidence do not merge",()=>{
  assert.equal(directory().resolve({...base,providerIds:[{provider:"spotify",value:S2}]}).status,"conflict");
  assert.equal(directory().resolve({...base,providerIds:[{provider:"spotify",value:"0000000000000000000000"}]}).status,"unresolved");
  assert.equal(directory().resolve({...base,providerIds:[{provider:"spotify",value:S},{provider:"spotify",value:S2}]}).status,"conflict");
});
test("invalid or duplicate catalog links rejected",()=>{
  const artists=[{id:A,name:"Echo"},{id:B,name:"Echo"}],row={provider:"spotify",value:S,artistId:A,verified:true};
  assert.throws(()=>buildArtistDirectory({artists,externalLinks:[row,{...row,artistId:B}]}),/CONFLICT/);
  assert.throws(()=>buildArtistDirectory({artists,externalLinks:[row,{...row,value:S2}]}),/CONFLICT/);
  assert.throws(()=>buildArtistDirectory({artists,externalLinks:[{...row,verified:false}]}),/UNVERIFIED/);
});
const admitted=new Set([A,B,C]),link={requesterId:A,recipientId:B,status:"accepted"};
test("profile is private unless friendship accepted AND preference enabled",()=>{
  const p={accountId:A,visibility:"private"};
  assert.deepEqual(profilePermissions(A,p,[link],admitted),{read:true,update:true});
  assert.equal(profilePermissions(B,p,[link],admitted).read,false);
  assert.deepEqual(profilePermissions(B,{...p,visibility:"friends"},[link],admitted),{read:true,update:false});
  assert.equal(profilePermissions(C,{...p,visibility:"friends"},[link],admitted).read,false);
});
test("pending, revoked, duplicate and unadmitted friendships deny",()=>{
  assert.equal(acceptedFriend(A,B,[{...link,status:"pending"}],admitted),false);
  assert.equal(acceptedFriend(A,B,[{...link,status:"revoked"}],admitted),false);
  assert.equal(acceptedFriend(A,B,[link,link],admitted),false);
  assert.equal(acceptedFriend(A,B,[link],new Set([A])),false);
});
test("only recipient accepts or declines; either side may revoke",()=>{
  const pending={...link,status:"pending"};
  assert.throws(()=>transitionFriend(A,pending,"accept",admitted),/DENIED/);
  assert.equal(transitionFriend(B,pending,"accept",admitted),"accepted");
  assert.equal(transitionFriend(A,link,"revoke",admitted),"revoked");
});
test("friend plans require explicit non-revoked scoped grant",()=>{
  const p={id:"plan",ownerId:A},g={planId:"plan",recipientId:B,revokedAt:null};
  assert.equal(canReadFriendPlan(A,p,[],[],admitted),true);
  assert.equal(canReadFriendPlan(B,p,[link],[g],admitted),true);
  assert.equal(canReadFriendPlan(B,p,[link],[],admitted),false);
  assert.equal(canReadFriendPlan(B,p,[link],[{...g,revokedAt:"now"}],admitted),false);
  assert.equal(canReadFriendPlan(B,p,[{...link,status:"revoked"}],[g],admitted),false);
});
test("group member role, moderators, invitations, revoked membership",()=>{
  const group={id:"g",ownerId:A},m={groupId:"g",accountId:B,role:"member",status:"active"};
  assert.deepEqual(groupPermissions(A,group,[],admitted),{read:true,post:true,moderate:true,manageMembers:true});
  assert.deepEqual(groupPermissions(B,group,[m],admitted),{read:true,post:true,moderate:false,manageMembers:false});
  assert.equal(groupPermissions(B,group,[{...m,role:"moderator"}],admitted).moderate,true);
  for(const s of ["invited","revoked"])assert.equal(groupPermissions(B,group,[{...m,status:s}],admitted).read,false);
  assert.equal(groupPermissions(B,group,[m,m],admitted).read,false);
  assert.equal(groupPermissions(A,{...group,archived:true},[],admitted).read,false);
});
test("prediction limits, duplicates and valid IDs",()=>{
  assert.throws(()=>validatePredictionPicks([]),/INVALID/);
  assert.throws(()=>validatePredictionPicks([{artistId:A},{artistId:A}]),/INVALID/);
  assert.throws(()=>validatePredictionPicks(Array.from({length:21},(_,i)=>({artistId:"aaaaaaaa-aaaa-4aaa-8aaa-"+String(i).padStart(12,"0")}))),/INVALID/);
  assert.deepEqual(validatePredictionPicks([{artistId:A}]),[{artistId:A}]);
});
test("prediction scoring requires server lock and verified chronological evidence",()=>{
  const p={picks:[{artistId:A},{artistId:B},{artistId:C}],lockedAt:"2026-12-28T12:00:00Z",serverLockVerified:true,
    announcements:[{artistId:A,verified:true,announcedAt:"2026-12-28T13:00:00Z"},{artistId:B,verified:true,announcedAt:"2026-12-28T12:00:00Z"},{artistId:C,verified:false,announcedAt:"2026-12-29T12:00:00Z"}]};
  assert.deepEqual(scoreVerifiedPrediction(p).results.map(x=>x.status),["hit","excluded","pending_evidence"]);
  assert.equal(scoreVerifiedPrediction(p).points,10);
  assert.throws(()=>scoreVerifiedPrediction({...p,serverLockVerified:false}),/UNVERIFIED/);
  assert.throws(()=>scoreVerifiedPrediction({...p,lockedAt:"2026-02-30T12:00:00Z"}),/UNVERIFIED/);
});
