// Synthetic, local, in-memory recovery drill. Never connects to Supabase.
// Install @electric-sql/pglite@0.3.15 (PG17) or @0.6.4 (PG19) in a disposable prefix.
// FESTIBOLT_TEST_DEPS=/path/to/prefix node festibolt-cloud/qa/restore-local.mjs
// Default checks the physical snapshot and reports application risks.
// Add --strict to exit 2 when the restored state is unsafe for automatic sync.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFile,readdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL,fileURLToPath} from "node:url";
import {createMemoryOutboxStore} from "../import-outbox.mjs";
import {createSyncEngine,reviewThreeWay} from "../sync-engine.mjs";

const prefix=resolve(process.env.FESTIBOLT_TEST_DEPS ?? join(tmpdir(),"festibolt-real-lab"));
const localRequire=createRequire(join(prefix,"package.json"));
const {PGlite}=await import(pathToFileURL(localRequire.resolve("@electric-sql/pglite")).href);
const migrations=fileURLToPath(new URL("../supabase/migrations/",import.meta.url));
const id=n=>"fbc50000-0000-4000-8000-"+String(n).padStart(12,"0");
const [A,B,C]=[1,2,3].map(id);
const kind="artist_preference", key="fixture-main", projectRef="snapshot-lab";
const bootstrap=`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin;
  create schema auth;
  create table auth.users(id uuid primary key, aud text, role text, email text unique, email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable set search_path=''
    as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth to anon,authenticated,service_role;
  grant execute on function auth.uid() to anon,authenticated,service_role;
`;
let db;
const risks=[];
function risk(message) {
  risks.push(message);
  console.warn("REVIEW",message);
}
// Use an actual PostgreSQL transaction and SQL role. Auth claims are synthetic.
async function rpc(user,sql,params=[]) {
  return db.transaction(async tx=>{
    await tx.exec(user?"set local role authenticated":"set local role anon");
    if (user) await tx.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",
      [user,JSON.stringify({sub:user,role:"authenticated"})]);
    const result=await tx.query(sql,params);
    return result.rows[0]?.out;
  });
}
const pull=(user,after=0,limit=100,owner=user)=>
  rpc(user,"select public.festibolt_pilot_pull($1,$2,$3) as out",[owner,after,limit]);
const write=(user,operationId,recordKey,revision,payload,owner=user)=>
  rpc(user,"select public.festibolt_pilot_write($1,$2,$3,$4,$5,$6,$7::jsonb) as out",
    [owner,operationId,kind,recordKey,revision,payload===null,payload===null?null:JSON.stringify(payload)]);
const mainRating=rows=>rows.find(r=>r.record_key===key)?.payload.rating;
const rejected=(promise,code,message)=>assert.rejects(promise,e=>e.code===code&&(!message||e.message===message));
async function contents() {
  const snapshot={};
  // This database was initialized entirely in memory by this script.
  for(const name of ["auth.users","festibolt_private.pilot_accounts","festibolt_private.pilot_allowlist",
                     "festibolt_private.records","festibolt_private.receipts","festibolt_private.privacy_requests",
                     "festibolt_private.operator_roles"]) {
    snapshot[name]=(await db.query("select to_jsonb(t) as data from "+name+" t order by to_jsonb(t)")).rows;
  }
  return snapshot;
}
async function checkRoles(){
  await rejected(pull(null,0,100,A),"42501");
  await rejected(pull(C),"42501");
  await rejected(pull(B,0,100,A),"42501");
  await rejected(write(B,id(56),key,1,{rating:3},A),"42501");
  await rejected(rpc(A,"select 1 from festibolt_private.records"),"42501");
  await rejected(rpc(A,"select public.festibolt_privacy_queue($1) as out",[A]),"42501");
  assert.deepEqual(await rpc(B,"select public.festibolt_privacy_queue($1) as out",[B]),
    [{id:id(60),kind:"export",status:"pending"}]);
  assert.equal(mainRating((await pull(B)).items),2);
}
try {
  db=new PGlite();
  await db.waitReady;
  console.log("ENGINE",(await db.query("show server_version")).rows[0].server_version);
  await db.exec(bootstrap);
  for(const file of (await readdir(migrations)).filter(f=>f.endsWith(".sql")&&!f.includes("recovery_guard")).sort())
    await db.exec(await readFile(join(migrations,file),"utf8"));
  for (const [i,user] of [A,B,C].entries()) {
    await db.query("insert into auth.users values($1,'authenticated','authenticated',$2,now())",
      [user,"fixture-"+i+"@example.invalid"]);
    await db.query("insert into festibolt_private.pilot_allowlist values ($1,$2)",[user,user!==C]);
  }
  await db.query("insert into festibolt_private.operator_roles values ($1,'privacy_operator')",[B]);
  await rpc(A,"select public.festibolt_privacy_request($1,$2,'export') as out",[A,id(60)]);
  const receipt=await write(A,id(10),key,0,{rating:4});
  assert.equal(receipt.status,"applied");
  await write(A,id(11),"fixture-removed",0,{favorite:true});
  await write(A,id(12),"fixture-removed",1,null);
  await write(B,id(10),key,0,{rating:2});
  const pre=await pull(A);
  assert.equal(pre.next_cursor,"3");
  assert.equal(mainRating(pre.items),4);
  assert.equal(pre.items[1].deleted,true);
  assert.equal(pre.items[1].payload,null);
  await checkRoles();
  const before=await contents();
  const snapshot=await db.dumpDataDir("gzip");
  assert.ok(snapshot.size>0);
  console.log("SNAPSHOT",snapshot.size,"bytes");
  // A device receives a later version, then edits it while offline.
  assert.equal((await write(A,id(13),key,1,{rating:8})).seq,"4");
  const transport={accountId:A,projectRef,
    pull:(after,limit)=>pull(A,after,limit),
    write:op=>write(A,op.operationId,op.recordKey,op.expectedRevision,op.payload)};
  const client=createSyncEngine({store:createMemoryOutboxStore(),accountId:A,projectRef,transport,
    getActiveScope:async()=>({accountId:A,projectRef})});
  assert.equal((await client.pullPage()).cursor,"4");
  assert.equal(mainRating((await client.inspect()).remote),8);
  assert.equal((await client.stage({kind,recordKey:key,payload:{rating:9},reviewedRevision:"2"},
    {confirmed:true})).status,"queued");
  const pending=(await client.inspect()).queue[0];
  const quarantined={kind:pending.kind,recordKey:pending.recordKey,base:pending.base,local:pending.payload};
  await db.query("update festibolt_private.pilot_allowlist set active=false where account_id=$1",[B]);
  await rejected(pull(B),"42501");
  await db.close();
  db=null;
  // No bootstrap or migrations are applied to this fresh instance.
  db=new PGlite({loadDataDir:snapshot});
  await db.waitReady;
  assert.deepEqual(await contents(),before);
  assert.deepEqual(await pull(A),pre);
  await checkRoles();
  console.log("PASS restored seven tables, reads, tombstone, role isolation and operator queue");
  risk("B was revoked after the snapshot but is admitted again after restore. Reconcile revocations before resuming.");
  await db.query("update festibolt_private.pilot_allowlist set active=false where account_id=$1",[B]);
  await rejected(pull(B),"42501");
  assert.deepEqual(await write(A,id(10),key,0,{rating:4}),receipt);
  await rejected(write(A,id(10),key,0,{rating:8}),"22023","FESTIBOLT_OPERATION_ID_REUSED");
  assert.deepEqual(await pull(A),pre);
  await rejected(client.pullPage(),"22023","FESTIBOLT_CURSOR_AHEAD");
  assert.equal((await client.inspect()).queue.length,1);
  assert.equal((await write(A,id(15),key,2,{rating:7})).status,"conflict");
  assert.deepEqual(await pull(A),pre);
  console.log("PASS receipt replay, changed UUID content rejected, future cursor rejected, ahead revision conflicts");

  // A different edit after recovery reaches the old cursor and revision again.
  const second=await write(A,id(16),key,1,{rating:6});
  assert.equal(second.status,"applied");
  assert.equal(mainRating((await pull(A)).items),6);
  const delta=await client.pullPage();
  const old=mainRating((await client.inspect()).remote);
  if(delta.count===0 && old!==6)
    risk("Cursor collision: client sees no change at cursor "+delta.cursor+" and keeps "+old+" while server has 6.");
  const retry=await client.sendNext();
  const final=mainRating((await pull(A)).items);
  if(retry.status==="applied" && final===9 && old!==6)
    risk("Queued edit based on rating 8 replaced restored rating 6 with 9 without a conflict at revision 2.");
  else assert.ok(retry.status==="conflict" || old===6,"Unexpected stale edit outcome");
  console.log("RESULT",JSON.stringify({physicalRestore:"PASS",postRestoreRisks:risks.length,
    reissuedCursor:second.seq,clientCopy:old,queuedOperation:retry.status,finalRating:final}));
  // Rehearsal in a SECOND isolated clone. No client can connect while it is being
  // prepared. The external readmission decision here is a fixture, not an actual ledger.
  await db.close();
  db=new PGlite({loadDataDir:snapshot});
  await db.waitReady;
  await db.exec(`
    begin;
    update festibolt_private.pilot_allowlist set active=false;
    revoke execute on function public.festibolt_pilot_write(uuid,uuid,text,text,bigint,boolean,jsonb) from authenticated;
    commit;
  `);
  await rejected(pull(B),"42501");
  await rejected(pull(A),"42501");
  await rejected(rpc(B,"select public.festibolt_privacy_queue($1) as out",[B]),"42501");
  // Exercise an independently reviewed read-only reopening for A. The fixture
  // replays a *known* newer server value locally before closing writes again.
  await db.query("update festibolt_private.pilot_allowlist set active=true where account_id=$1",[A]);
  await db.exec("grant execute on function public.festibolt_pilot_write(uuid,uuid,text,text,bigint,boolean,jsonb) to authenticated");
  assert.equal((await write(A,id(16),key,1,{rating:6})).seq,"4");
  await db.exec("revoke execute on function public.festibolt_pilot_write(uuid,uuid,text,text,bigint,boolean,jsonb) from authenticated");
  await rejected(write(A,id(17),key,2,{rating:9}),"42501");
  await rejected(pull(B),"42501");
  const fresh=createSyncEngine({store:createMemoryOutboxStore(),accountId:A,projectRef,transport,
    getActiveScope:async()=>({accountId:A,projectRef})});
  assert.equal((await fresh.pullPage()).cursor,"4");
  const recovered=(await fresh.inspect()).remote.find(r=>r.record_key===key);
  assert.equal(recovered.payload.rating,6);
  const review=reviewThreeWay({...quarantined, remote:recovered.payload});
  assert.equal(review.status,"conflict");
  assert.deepEqual(review.fields,["rating"]);
  assert.equal((await fresh.inspect()).queue.length,0);
  assert.equal(mainRating((await pull(A)).items),6);
  console.log("PASS isolated recovery drill: B denied, old write blocked, fresh pull preserved 6, queued 9 flagged for review");
  if(risks.length && process.argv.includes("--strict")) process.exitCode=2;
} finally {
  if(db) await db.close();
}
