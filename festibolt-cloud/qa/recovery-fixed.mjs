// Synthetic, local, in-memory recovery drill. Never connects to Supabase.
// Install @electric-sql/pglite@0.3.15 (PG17) or @0.6.4 (PG19) in a disposable prefix.
// FESTIBOLT_TEST_DEPS=/path/to/prefix node festibolt-cloud/qa/restore-local.mjs
// Fixed recovery regression. Restore only in isolation.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFile,readdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL,fileURLToPath} from "node:url";
import {createMemoryOutboxStore} from "../import-outbox.mjs";
import {createSyncEngine} from "../sync-engine.mjs";

import {createRecoveryTransport,reviewRecoveredQueue,discoverRecoveryEpoch} from "../recovery-client.mjs";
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
  create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id) on delete cascade,created_at timestamptz,not_after timestamptz);
  create function auth.jwt() returns jsonb language sql stable set search_path='' as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,jsonb_build_object('session_id',nullif(current_setting('request.jwt.claim.sub',true),''))) $$;
  create function auth.uid() returns uuid language sql stable set search_path=''
    as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth to anon,authenticated,service_role;
  grant execute on function auth.uid() to anon,authenticated,service_role;
`;

let db;
function api(user) {return {rpc:async(name,args)=>{
  try {const data=await db.transaction(async tx=>{
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[user]);
    const entries=Object.entries(args);
    assert.ok(/^festibolt_[a-z0-9_]+$/.test(name)&&entries.every(([k])=>/^p_[a-z_]+$/.test(k)));
    const r=await tx.query("select public."+name+"("+entries.map(([k],i)=>k+" => $"+(i+1)).join(",")+") as data",entries.map(([,v])=>v!==null&&typeof v==="object"?JSON.stringify(v):v));
    return r.rows[0].data;
  });return {data}}catch(error){return {error}}
}}}
const store=createMemoryOutboxStore();
const engine=epoch=>createSyncEngine({store,transport:createRecoveryTransport(api(A),A,projectRef,epoch),projectRef,accountId:A,getActiveScope:async()=>({accountId:A,projectRef})});
const write=(epoch,user,op,rev,rating)=>createRecoveryTransport(api(user),user,projectRef,epoch).write({operationId:id(op),kind,recordKey:key,expectedRevision:String(rev),payload:{rating}});
const epoch=()=>discoverRecoveryEpoch(api(A),A,projectRef);
try{
 db=new PGlite();await db.waitReady;console.log("ENGINE",(await db.query("show server_version")).rows[0].server_version);
 await db.exec(bootstrap);
 for(const file of (await readdir(migrations)).filter(f=>f.endsWith(".sql")).sort())await db.exec(await readFile(join(migrations,file),"utf8"));
 for(const user of [A,B,C]){await db.query("insert into auth.users(id,email_confirmed_at) values($1,now())",[user]);await db.query("insert into auth.sessions(id,user_id,created_at) values($1,$1,clock_timestamp())",[user]);await db.query("insert into festibolt_private.pilot_allowlist values($1,$2)",[user,user!==C]);}
 await db.query("insert into festibolt_private.operator_roles values($1,'privacy_operator')",[B]);
 const e1=await epoch();
 await write(e1,A,10,0,4);await write(e1,B,20,0,2);
 const snapshot=await db.dumpDataDir("gzip");
 await write(e1,A,11,1,8);
 const old=engine(e1);assert.equal((await old.pullPage()).cursor,"2");
 await old.stage({kind,recordKey:key,payload:{rating:9},reviewedRevision:"2"},{confirmed:true});
 await db.query("update festibolt_private.pilot_allowlist set active=false where account_id=$1",[B]);
 await assert.rejects(discoverRecoveryEpoch(api(B),B,projectRef),/FESTIBOLT_AUTH_REQUIRED/);
 // Capture the current admission decision OUTSIDE the rollback domain.
 const manifest=(await db.query("select account_id from festibolt_private.pilot_allowlist where active order by account_id")).rows.map(r=>r.account_id);
 assert.deepEqual(manifest,[A]);
 await db.close();db=new PGlite({loadDataDir:snapshot});await db.waitReady;
 // This clone has no client access while admin performs the mandatory fence.
 const e2=(await db.query("select festibolt_private.recovery_begin() e")).rows[0].e;
 assert.notEqual(e2,e1);
 await assert.rejects(epoch(),/FESTIBOLT_AUTH_REQUIRED/);
 await db.query("select festibolt_private.recovery_finish($1,$2::uuid[])",[e2,"{"+manifest.join(",")+"}"]);
 await assert.rejects(discoverRecoveryEpoch(api(B),B,projectRef),/FESTIBOLT_AUTH_REQUIRED/);
 await assert.rejects(epoch(),/FESTIBOLT_AUTH_REQUIRED/);
 await db.query("update auth.sessions set created_at=clock_timestamp() where user_id=$1",[A]);
 assert.equal((await db.query("select count(*)::int n from festibolt_private.operator_roles")).rows[0].n,0);
 console.log("PASS restored denied account stays denied, old operator role removed");
 // Deliberately reproduce equal cursor/revision on a different history.
 assert.equal((await write(e2,A,12,1,6)).seq,"2");
 await assert.rejects(old.pullPage(),/FESTIBOLT_RECOVERY_EPOCH_CHANGED/);
 await assert.rejects(old.sendNext(),/FESTIBOLT_RECOVERY_EPOCH_CHANGED/);
 const pending=await old.inspect();
 assert.equal(pending.queue[0].payload.rating,9);assert.equal(pending.queue[0].status,"queued");
 assert.equal(pending.remote[0].payload.rating,8);
 await assert.rejects(write(e1,A,13,2,9),/FESTIBOLT_RECOVERY_EPOCH_CHANGED/);
 const fresh=engine(e2);await fresh.pullPage();
 assert.equal((await fresh.inspect()).remote[0].payload.rating,6);
 const review=reviewRecoveredQueue(pending,await fresh.inspect());
 assert.equal(review[0].status,"conflict");assert.deepEqual(review[0].fields,["rating"]);
 assert.equal((await fresh.inspect()).queue.length,0);
 assert.equal((await old.inspect()).queue.length,1);
 console.log("PASS equal revision/cursor, old write denied, old queue retained, fresh value 6 and visible conflict");
 await fresh.stage({kind,recordKey:key,payload:{rating:7},reviewedRevision:"2"},{confirmed:true});
 assert.equal((await fresh.sendNext()).status,"applied");assert.equal((await fresh.inspect()).remote[0].payload.rating,7);
 console.log("PASS explicit new operation with new epoch");
 console.log("PASS recovery-fixed");
} finally{if(db)await db.close()}
