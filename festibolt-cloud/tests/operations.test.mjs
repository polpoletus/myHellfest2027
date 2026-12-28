import test from "node:test";
import assert from "node:assert/strict";
import {createOperationsClient,fetchCatalogSnapshot,previewCatalogChanges,normalizeProposal,validateOnboarding} from "../operations-contract.mjs";
import {createDemoOperations,demoPeople,fixtureArtist,fixtureEdition,fixtureAppearance} from "../lab/demo-operations.mjs";
const uuid=n=>"73000000-0000-4000-8000-"+String(n).padStart(12,"0");
const sourceUrl="https://example.invalid/fixture";
function setup(){const backend=createDemoOperations();return {backend,c:role=>createOperationsClient(backend.client(demoPeople[role].id),{accountId:demoPeople[role].id,projectRef:"lab",isCurrent:()=>true})}}
const artist=(id=uuid(10),rev="0",name="Fictional artist")=>({kind:"artist",id,expectedRevision:rev,data:{name,country:"ES",genre:"metal"},sourceUrl});
const edition={kind:"edition",id:uuid(11),expectedRevision:"0",data:{festivalKey:"new-fixture",year:2027,name:"Festival",country:null,timezone:"Europe/Madrid"},sourceUrl};
const appearance={kind:"appearance",id:uuid(12),expectedRevision:"0",data:{editionId:edition.id,artistId:uuid(10),legacyKey:"day-1",stage:"A",startsAt:"2027-06-10T23:30:00Z",endsAt:"2027-06-11T00:30:00Z",status:"confirmed"},sourceUrl};
test("catalog pages form coherent generation and preserve ids",async()=>{const {c}=setup();const s=await fetchCatalogSnapshot(c("user"),{limit:1});assert.equal(s.rows.length,3);assert.equal(s.generation,"1");assert.equal(new Set(s.rows.map(r=>r.id)).size,3)});
test("draft preflight rejects duplicate identities, missing references, stale revisions",async()=>{
 const {c}=setup(),s=await fetchCatalogSnapshot(c("editor"));
 assert.throws(()=>previewCatalogChanges(s,"0",[artist()]),/GENERATION/);
 assert.throws(()=>previewCatalogChanges(s,"1",[artist(fixtureArtist)]),/REVISION/);
 assert.throws(()=>previewCatalogChanges(s,"1",[appearance]),/REFERENCE/);
 assert.throws(()=>normalizeProposal([artist(),artist()]),/DUPLICATE/);
});
test("catalog plans allow artist homonyms and cross-midnight appearance, referentially closed batch",async()=>{
 const {c}=setup(),s=await fetchCatalogSnapshot(c("editor"));
 const r=previewCatalogChanges(s,"1",[appearance,edition,artist(uuid(10),"0","Aurora Sintética")]);assert.equal(r.length,3);assert.equal(r.every(x=>x.action==="create"),true);
});
test("invalid times, invalid timezone, bad source and kind are rejected",()=>{
 for(const r of [{...appearance,data:{...appearance.data,startsAt:"2027-02-30T12:00:00Z"}},{...appearance,data:{...appearance.data,endsAt:"2027-06-10T22:00:00Z"}},{...edition,data:{...edition.data,timezone:"Made/Up"}},{...artist(),sourceUrl:"http://example.invalid"},{...artist(),sourceUrl:"https://person@example.invalid"},{...artist(),data:{...artist().data,role:"admin"}}])assert.throws(()=>normalizeProposal([r]));
});
test("edition and appearance stable identities cannot be rewritten",async()=>{
 const {c}=setup(),s=await fetchCatalogSnapshot(c("editor")),e=s.rows.find(r=>r.id===fixtureEdition),a=s.rows.find(r=>r.id===fixtureAppearance);
 assert.throws(()=>previewCatalogChanges(s,"1",[{kind:e.kind,id:e.id,expectedRevision:e.revision,data:{...e.data,year:2028},sourceUrl}]),/IMMUTABLE/);
 assert.throws(()=>previewCatalogChanges(s,"1",[{kind:a.kind,id:a.id,expectedRevision:a.revision,data:{...a.data,legacyKey:"another"},sourceUrl}]),/IMMUTABLE/);
});
test("editor stages without publishing, independent reviewer publishes batch, idempotent retry",async()=>{
 const {c}=setup(),ed=c("editor"),rv=c("reviewer"),u=c("user"),changes=[appearance,edition,artist()];
 const p=await ed.submit(uuid(20),"1",changes);assert.equal(p.status,"submitted");assert.deepEqual(await ed.submit(uuid(20),"1",changes),p);
 assert.equal((await fetchCatalogSnapshot(u)).rows.length,3);await assert.rejects(ed.decide(p.id,"publish"),/UNAVAILABLE/);
 assert.equal((await rv.decide(p.id,"publish")).status,"published");assert.equal((await rv.decide(p.id,"publish")).status,"published");
 const s=await fetchCatalogSnapshot(u);assert.equal(s.generation,"2");assert.equal(s.rows.length,6);
});
test("user cannot submit/review, revoked role and impersonation denied",async()=>{
 const {c,backend}=setup();await assert.rejects(c("user").submit(uuid(20),"1",[artist()]),/UNAVAILABLE/);
 await assert.rejects(c("user").proposals(),/UNAVAILABLE/);
 const r=await backend.client(demoPeople.user.id).rpc("festibolt_catalog_proposals",{p_account_id:demoPeople.reviewer.id,p_after:null,p_limit:10});assert.ok(r.error);
 backend.revoke(demoPeople.editor.id);await assert.rejects(c("editor").submit(uuid(20),"1",[artist()]),/UNAVAILABLE/);
});
test("stale second batch cannot update newer generation and rejects inconsistent page",async()=>{
 const {c}=setup(),ed=c("editor"),rv=c("reviewer"),u=c("user");const first=await u.catalogPage({limit:1});
 await ed.submit(uuid(20),"1",[artist()]);await ed.submit(uuid(21),"1",[artist(uuid(15))]);
 await rv.decide(uuid(20),"publish");assert.equal((await rv.decide(uuid(21),"publish")).status,"stale");
 assert.equal((await u.catalogPage({generation:first.generation,cursor:first.next,limit:1})).status,"restart_required");
});
test("rejected batch never reaches readers",async()=>{
 const {c}=setup();await c("editor").submit(uuid(20),"1",[artist()]);assert.equal((await c("reviewer").decide(uuid(20),"reject")).status,"rejected");assert.equal((await fetchCatalogSnapshot(c("user"))).generation,"1");
});
test("onboarding optional and private with CAS; no unknown artist or precise location",async()=>{
 const {c}=setup(),u=c("user"),e=c("editor");
 assert.equal((await u.onboarding()).data.recommendations,false);
 const data={genres:["metal"],artistIds:[fixtureArtist],country:"ES",recommendations:true};
 assert.equal((await u.saveOnboarding("0",data)).status,"applied");assert.equal((await e.onboarding()).revision,"0");assert.equal((await u.saveOnboarding("0",data)).status,"conflict");
 assert.throws(()=>validateOnboarding({...data,location:"address"}));assert.throws(()=>validateOnboarding({...data,genres:["rock","rock"]}));await assert.rejects(u.saveOnboarding("1",{...data,artistIds:[uuid(99)]}),/UNAVAILABLE/);
});
test("privacy request dedup, scope and safe cancellation, acknowledgement is not deletion",async()=>{
 const {c}=setup(),u=c("user"),e=c("editor"),p=c("privacy");
 const r=await u.privacyRequest(uuid(31),"delete");assert.equal(r.status,"pending");assert.equal((await u.privacyRequest(uuid(32),"delete")).id,r.id);
 assert.deepEqual(await e.privacyRequests(),[]);await assert.rejects(e.cancelPrivacy(r.id),/UNAVAILABLE/);await assert.rejects(u.privacyQueue(),/UNAVAILABLE/);
 assert.equal((await p.privacyQueue())[0].id,r.id);assert.equal((await p.acknowledgePrivacy(r.id)).status,"in_review");assert.equal((await u.cancelPrivacy(r.id)).status,"cancelled");assert.deepEqual(await p.privacyQueue(),[]);
 assert.equal((await u.onboarding()).revision,"0");
});
test("session changes after RPC block stale account responses",async()=>{
 let active=true,release;const c=createOperationsClient({rpc:()=>new Promise(r=>release=r)},{accountId:demoPeople.user.id,projectRef:"lab",isCurrent:()=>active});
 const req=c.privacyRequests();active=false;release({data:[]});await assert.rejects(req,/SESSION_CHANGED/);
});
