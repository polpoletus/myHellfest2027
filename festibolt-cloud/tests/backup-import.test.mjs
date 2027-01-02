import test from "node:test";
import assert from "node:assert/strict";
import {prepareBackupImport,classifyImport,recordIdentity,pullInventory} from "../backup-import.mjs";

const sample=()=>({
  schema:"myFestival.backup.v1",createdAt:"2026-12-28T07:00:00Z",
  preferences:{artists:{"id:artist-1":{seen:true,favorite:false,rating:0,songs:["Title"],artistNotes:"PRIVATE NOTE"},
    "name:another":{wishlist:true},"name:notes-only":{artistNotes:"KEEP LOCAL"}},
    events:{"fest:one":{"appearance:two":{priority:"must",notes:"KEEP LOCAL"}}},
    fbPorras:{p:{}},travelPlans:{x:{}},fbFriends:{f:{}},fbAttendance:{one:{}},fbConcertDrafts:{draft:{}}},
  catalog:{fest:{name:"Custom"}},manualArtists:{"id:manual":{name:"Manual"}},
  concerts:[{id:"local-1",title:"Synthetic show",date:"2027-03-10",artists:["id:artist-1"],status:"ticket",rating:null,
    venue:"Room",city:"City",notes:"DON'T SEND"}],recoveryConcerts:[{id:"broken"}]
});
const parse=b=>prepareBackupImport(JSON.stringify(b));
const remote=(r,seq="1",revision="1")=>({kind:r.kind,record_key:r.recordKey,payload:r.payload,seq,revision,deleted:false});
test("real backup schema; extracts supported data without mutating source or leaking notes",()=>{
  const b=sample(), original=JSON.stringify(b);const p=prepareBackupImport(original);
  assert.equal(p.records.length,4); assert.equal(p.rejected.length,0); assert.equal(p.skipped.length,1);
  assert.equal(p.omittedFields.artist_preference,2);assert.equal(p.omittedFields.event_preference,1);assert.equal(p.omittedFields.concert,1);
  assert.equal(p.excludedSections["preferences.fbPorras"],1);assert.equal(p.excludedSections["backup.catalog"],1);
  const a=p.records.find(x=>x.recordKey==="id:artist-1");assert.deepEqual(a.payload,{seen:true,favorite:false,rating:0,songs:["Title"]});
  assert.equal(p.records.find(x=>x.kind==="event_preference").recordKey,'["fest:one","appearance:two"]');
  assert.equal(JSON.stringify(b),original);
  assert.ok(!JSON.stringify(p.records).includes("PRIVATE NOTE"));assert.ok(!JSON.stringify(p.records).includes("KEEP LOCAL"));
  assert.ok(!JSON.stringify(p.records).includes("DON'T SEND"));assert.ok(!JSON.stringify(p.records).includes("Manual"));
});
test("composite event keys never collide and exact legacy IDs are preserved",()=>{
  const b=sample();b.preferences.events={"a:b":{c:{priority:"yes"}},a:{"b:c":{priority:"maybe"}}};
  b.preferences.artists={"name:Bánd":{seen:true},"name:band":{seen:false}};
  const p=parse(b);
  assert.equal(new Set(p.records.map(r=>recordIdentity(r.kind,r.recordKey))).size,p.records.length);
  assert.equal(p.records.filter(x=>x.kind==="event_preference").length,2);
  assert.ok(p.records.some(x=>x.recordKey==="name:Bánd"));
});
test("invalid date, duplicate concert ID, invalid field and oversized keys fail closed",()=>{
  const b=sample();b.concerts=[...b.concerts,{...b.concerts[0]},{...b.concerts[0],id:"local-2",date:"2027-02-29"}];
  b.preferences.artists["id:artist-1"].rating=Infinity; // JSON encodes null; use explicit invalid string
  b.preferences.artists["id:artist-1"].rating="9";
  b.preferences.artists["id:"+"x".repeat(230)]={seen:true};
  const p=parse(b);assert.equal(p.records.filter(x=>x.kind==="concert").length,0);
  assert.equal(p.rejected.length,5);assert.ok(!p.records.some(x=>x.recordKey==="id:artist-1"));
});
test("rejects prototype keys and malformed structural input",()=>{
  const b=sample();Object.defineProperty(b.preferences.artists,"__proto__",{enumerable:true,value:{seen:true}});
  const p=parse(b);assert.ok(p.rejected.some(x=>x.recordKey==="__proto__"));
  assert.equal({}.seen,undefined);
  assert.throws(()=>prepareBackupImport("broken"),/INVALID_JSON/);
  assert.throws(()=>parse({schema:"other"}),/UNSUPPORTED_FORMAT/);
  assert.throws(()=>parse({...sample(),concerts:{}}),/UNSUPPORTED_FORMAT/);
});
test("cloud preview distinguishes new, identical, conflict, and remote deletion",()=>{
  const p=parse(sample());const [a,b,c,d]=p.records;
  const r=classifyImport(p,[{...remote(a),payload:Object.fromEntries(Object.entries(a.payload).reverse())},
    {...remote(b,"2"),payload:{notSame:true}},
    {...remote(c,"3"),deleted:true,payload:null}]);
  assert.deepEqual(r.map(x=>x.eligibility),["identical","conflict","deleted_remotely","new"]);
  assert.equal(r[3].recordKey,d.recordKey);
  assert.equal(r[3].remoteRevision,"0");assert.equal(r[0].remoteRevision,"1");
});
test("reject duplicate remote identities and invalid revision/cursor data",()=>{
  const p=parse(sample()),a=remote(p.records[0]);
  assert.throws(()=>classifyImport(p,[a,a]),/DUPLICATE_REMOTE_RECORD/);
  assert.throws(()=>classifyImport(p,[{...a,revision:"0"}]),/INVALID_REMOTE_RECORD/);
});
test("incremental inventory keeps newest row across pages, no writes",async()=>{
  const [a,b]=parse(sample()).records;let calls=[];
  const t={async pull(cursor,limit){calls.push([cursor,limit]);return cursor==="0"?
      {items:[remote(a)],next_cursor:"1",has_more:true}:
      cursor==="1"?{items:[remote(b,"2")],next_cursor:"2",has_more:true}:
      {items:[{...remote(a,"3","2"),payload:{seen:false}}],next_cursor:"3",has_more:false}}};
  const rows=await pullInventory(t,{limit:1});
  assert.deepEqual(calls,[["0",1],["1",1],["2",1]]);assert.equal(rows.length,2);
  assert.equal(rows.find(r=>r.record_key===a.recordKey).revision,"2");
});
test("pull fails rather than treating truncated inventory as empty",async()=>{
  const r=remote(parse(sample()).records[0]);
  await assert.rejects(pullInventory({pull:async()=>({items:[r],next_cursor:"0",has_more:true})},{limit:1}),/INVALID_REMOTE_PAGE/);
  await assert.rejects(pullInventory({pull:async()=>({items:[r],next_cursor:"1",has_more:true})},{limit:1,maxPages:1}),/REMOTE_PAGE_LIMIT/);
  await assert.rejects(pullInventory({pull:async()=>({items:[{...r,seq:"2"}],next_cursor:"1",has_more:false})}),/INVALID_REMOTE_SEQUENCE/);
});
