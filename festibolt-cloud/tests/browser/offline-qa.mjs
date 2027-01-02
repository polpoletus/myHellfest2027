// Run with the external test dependencies listed in docs/validation-real-lab.md:
// FESTIBOLT_TEST_DEPS="$LAB" node festibolt-cloud/tests/browser/offline-qa.mjs
// Optional FESTIBOLT_TEST_PG="$PG17" to use the alternate SQL engine.
// Two temporary Chromium profiles, one in-memory SQL engine. Loopback only.
// The HTTP adapter emulates two PostgREST endpoints and Auth, with serialized SQL.
// This exercises the LAB modules, not the public app, hosted Auth or physical devices.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const deps=process.env.FESTIBOLT_TEST_DEPS??path.join(os.tmpdir(),"festibolt-real-lab");
const require=createRequire(path.join(path.resolve(deps),"package.json"));
const {chromium:pw}=require("playwright-core");
const {default:chromium}=await import(pathToFileURL(require.resolve("@sparticuz/chromium")).href);
const pgRequire=createRequire(path.join(path.resolve(process.env.FESTIBOLT_TEST_PG??deps),"package.json"));
const {PGlite}=await import(pathToFileURL(pgRequire.resolve("@electric-sql/pglite")).href);
const root=fileURLToPath(new URL("../../",import.meta.url));
const dir=await fs.mkdtemp(path.join(os.tmpdir(),"festibolt-qa-"));
const db=new PGlite();
const uid="72000000-0000-4000-8000-000000000033";
const project="loopback";
const results=[],errors=[],writes=[];
const profiles=new Set();
let origin,hold,drop=false;
const recordKey="offline-test";
const key="artist_preference";
const mod=new Set(["/sync-engine.mjs","/import-outbox.mjs","/pilot-client.mjs","/backup-import.mjs","/operations-contract.mjs"]);

async function init(){
  await db.waitReady;
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, aud text, role text, email text UNIQUE, email_confirmed_at timestamptz);
  create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id) on delete cascade,created_at timestamptz,not_after timestamptz);
  create function auth.jwt() returns jsonb language sql stable set search_path='' as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,jsonb_build_object('session_id',nullif(current_setting('request.jwt.claim.sub',true),''))) $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE SET search_path=''
    AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon,authenticated,service_role;`);
  const folder=path.join(root,"supabase/migrations");
  for(const name of (await fs.readdir(folder)).filter(f=>f.endsWith(".sql")).sort())
    await db.exec(await fs.readFile(path.join(folder,name),"utf8"));
  await db.query("insert into auth.users(id,email_confirmed_at) values($1,now())",[uid]);
  await db.query("insert into auth.sessions(id,user_id,created_at) values($1,$1,clock_timestamp())",[uid]);
  await db.query("insert into festibolt_private.pilot_allowlist values ($1,true)",[uid]);
}

async function rpc(write,a){
  return db.transaction(async tx=>{
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[uid]);
    const q=write
      ? await tx.query("select public.festibolt_pilot_write($1,$2,$3,$4,$5,$6,$7::jsonb) d",
        [a.p_account_id,a.p_operation_id,a.p_kind,a.p_record_key,a.p_expected_revision,a.p_delete,
         a.p_payload===null?null:JSON.stringify(a.p_payload)])
      : await tx.query("select public.festibolt_pilot_pull($1,$2,$3) d",[a.p_account_id,a.p_after,a.p_limit]);
    return q.rows[0].d;
  });
}

const server=createServer(async(req,res)=>{
  try{
    res.setHeader("Cache-Control","no-store");
    if(req.url==="/"){
      res.setHeader("Content-Security-Policy","default-src 'self'; connect-src 'self'; object-src 'none'");
      res.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><title>Offline QA</title>");
    }else if(mod.has(req.url)){
      const body=await fs.readFile(path.join(root,req.url.slice(1)));
      res.writeHead(200,{"Content-Type":"text/javascript"}).end(body);
    }else if(req.method==="POST"&&req.headers.origin===origin&&
              ["/festibolt_pilot_write","/festibolt_pilot_pull"].includes(req.url)){
      let body="";
      for await(const chunk of req)body+=chunk;
      const write=req.url.endsWith("_write"),args=JSON.parse(body);
      const data=await rpc(write,args);
      if(write){
        writes.push({args,data});
        if(drop){
          drop=false;
          // Sending the first byte first prevents a transparent retry on a stale keep-alive socket.
          res.writeHead(200,{"Content-Type":"application/json","Content-Length":Buffer.byteLength(JSON.stringify({data}))});
          res.write("{",()=>res.destroy());
          return;
        }
        if(hold){const ready=hold;hold=null;ready(res);return}
      }
      res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify({data}));
    }else res.writeHead(404).end();
  }catch(e){errors.push(e.message);res.writeHead(500).end()}
});
async function open(name){
  const mobile=name==="mobile";
  const context=await pw.launchPersistentContext(path.join(dir,name),{
    headless:true,executablePath:await chromium.executablePath(),
    viewport:mobile?{width:390,height:844}:{width:1366,height:900},
    isMobile:mobile,hasTouch:mobile,serviceWorkers:"block"
  });
  profiles.add(context);
  await context.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.abort());
  const page=context.pages()[0]??await context.newPage();
  page.setDefaultTimeout(7500);
  page.on("pageerror",e=>errors.push(e.message));
  async function boot(){
    await page.evaluate(async({accountId,projectRef})=>{
      const {openIndexedDBOutbox}=await import("/import-outbox.mjs");
      const {createPilotTransport}=await import("/pilot-client.mjs");
      const {createSyncEngine}=await import("/sync-engine.mjs");
      const transport=createPilotTransport({
        async rpc(method,args){
          const res=await fetch("/"+method,{method:"POST",headers:{"Content-Type":"application/json"},
            body:JSON.stringify(args),signal:AbortSignal.timeout(10000)});
          if(!res.ok)throw Error("HTTP "+res.status);
          return res.json();
        }
      },accountId,{projectRef});
      const store=await openIndexedDBOutbox({name:"offline-qa"});
      window.engine=createSyncEngine({store,transport,projectRef,accountId,getActiveScope:async()=>({accountId,projectRef})});
    },{accountId:uid,projectRef:project});
  }
  await page.goto(origin+"/");
  await boot();
  const call=(method,...args)=>page.evaluate(([method,args])=>window.engine[method](...args),[method,args]);
  return {
    page,call,context,
    close:async()=>{await context.close();profiles.delete(context)},
    inspect:()=>call("inspect"),
    reload:async()=>{await page.reload();await boot()},
    offline:async offline=>{
      await context.setOffline(offline);
      await page.waitForFunction(value=>navigator.onLine!==value,offline);
    },
    stage:(payload,reviewedRevision,kind=key,id=recordKey)=>call("stage",
      {kind,recordKey:id,reviewedRevision,payload},{confirmed:true}),
    pull:(limit=100)=>call("pullPage",limit),
    send:()=>call("sendNext"),
    retry:id=>call("retryUncertain",id),
    resolve:(id,revision,choice)=>call("resolveConflict",id,
      {choice,reviewedRemoteRevision:revision,confirmed:true})
  };
}
async function check(name,run){
  await run();
  assert.deepEqual(errors,[]);
  results.push(name);
  console.log("PASS",name);
}
async function audit(id){
  const result=await db.query(`select (select count(*)::int from festibolt_private.receipts where operation_id=$1) as receipts,
    (select revision::text from festibolt_private.records where record_key=$2) as revision`,[id,recordKey]);
  return result.rows[0];
}
try{
  await init();
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  origin="http://127.0.0.1:"+server.address().port;
  let m=await open("mobile"),p=await open("desktop");
  console.log("Chromium",p.context.browser()?.version(),(await db.query("show server_version")).rows[0]);
  const base={favorite:false,seen:false,rating:5};
  let offlineId,merged;
  await check("Dos perfiles independientes con la misma cuenta y una base común en revisión 1",async()=>{
    assert.equal((await p.pull()).count,0);
    await p.stage(base,"0");
    assert.equal((await p.send()).revision,"1");
    assert.equal((await m.inspect()).initialized,false);
    assert.equal((await m.pull()).count,1);
    assert.deepEqual((await m.inspect()).remote[0].payload,base);
  });
  await check("Corte en móvil, edición en IndexedDB, envío sin entrega y ordenador aún conectado",async()=>{
    await m.offline(true);
    offlineId=(await m.stage({...base,favorite:true},"1")).operationId;
    assert.equal((await p.inspect()).queue.length,0);
    assert.equal((await m.send()).status,"uncertain");
    assert.equal((await m.pull()).status,"blocked");
    assert.equal(writes.length,1);
    assert.deepEqual(await audit(offlineId),{receipts:0,revision:"1"});
    await p.stage({...base,seen:true},"1");
    assert.equal((await p.send()).revision,"2");
  });
  await check("Reconexión y recarga conservan la operación sin enviarla por su cuenta",async()=>{
    await m.offline(false);
    await m.reload();
    const [queued]=(await m.inspect()).queue;
    assert.equal(queued.status,"uncertain");
    assert.equal(queued.operationId,offlineId);
    assert.equal(queued.payload.favorite,true);
    assert.equal((await m.send()).status,"uncertain_pending");
    assert.equal(writes.length,2);
  });
  await check("Conflicto al reintentar, conciliación explícita de campos distintos y convergencia",async()=>{
    assert.equal((await m.retry(offlineId)).status,"conflict");
    await m.pull();
    const review=await m.call("reviewConflict",offlineId);
    merged={...base,seen:true,favorite:true};
    assert.equal(review.status,"merge_available");
    assert.deepEqual(review.merged,merged);
    assert.notEqual((await m.resolve(offlineId,"2","merge")).operationId,offlineId);
    assert.equal((await m.send()).revision,"3");
    await p.pull();
    assert.deepEqual((await p.inspect()).remote[0].payload,merged);
  });
  await check("Socket cerrado tras confirmar en SQL, mismo UUID tras recarga y un único recibo",async()=>{
    const {operationId}=await p.stage({...merged,rating:6},"3");
    drop=true;
    assert.equal((await p.send()).status,"uncertain");
    assert.deepEqual(await audit(operationId),{receipts:1,revision:"4"});
    await p.reload();
    assert.equal((await p.retry(operationId)).revision,"4");
    assert.deepEqual(writes.at(-1),writes.at(-2));
    assert.deepEqual(await audit(operationId),{receipts:1,revision:"4"});
    assert.equal((await p.inspect()).queue.length,0);
    await m.pull();
  });
  await check("Cierre del proceso de navegador con respuesta retenida y recuperación desde perfil persistente",async()=>{
    const {operationId}=await m.stage({...merged,rating:7},"4");
    const committed=new Promise(resolve=>{hold=resolve});
    const pending=m.send().catch(()=>null);
    const timeout=AbortSignal.timeout(8000);
    const socket=await Promise.race([committed,new Promise((_,reject)=>
      timeout.addEventListener("abort",()=>reject(Error("Timed out waiting for commit")),{once:true}))]);
    try{
      assert.deepEqual(await audit(operationId),{receipts:1,revision:"5"});
      await m.close();
      await pending;
    }finally{socket.destroy()}
    m=await open("mobile");
    const [row]=(await m.inspect()).queue;
    assert.equal(row.operationId,operationId);
    assert.equal(row.status,"in_flight");
    assert.equal((await m.call("recoverInterrupted",{confirm:true})).count,1);
    assert.equal((await m.retry(operationId)).revision,"5");
    assert.deepEqual(writes.at(-1),writes.at(-2));
    assert.deepEqual(await audit(operationId),{receipts:1,revision:"5"});
    await p.pull();
  });
  await check("Dos peticiones desde perfiles distintos sobre el mismo campo exigen revisión manual",async()=>{
    const qa=await m.stage({...merged,rating:8},"5"),qb=await p.stage({...merged,rating:9},"5");
    const [a,b]=await Promise.all([m.send(),p.send()]);
    assert.deepEqual([a.status,b.status].sort(),["applied","conflict"]);
    const [loser,id]=a.status==="conflict"?[m,qa.operationId]:[p,qb.operationId];
    await loser.pull();
    assert.deepEqual((await loser.call("reviewConflict",id)).fields,["rating"]);
    await assert.rejects(loser.resolve(id,"6","merge"),/SYNC_MANUAL_CONFLICT/);
    assert.equal((await loser.resolve(id,"6","remote")).status,"kept_remote");
    assert.deepEqual((await m.inspect()).remote[0].payload,(await p.inspect()).remote[0].payload);
  });
  await check("El borrado remoto se conserva frente a una modificación obsoleta",async()=>{
    const {operationId}=await m.stage({...merged,rating:1},"6");
    await p.stage(null,"6");
    assert.equal((await p.send()).revision,"7");
    assert.equal((await m.send()).status,"conflict");
    await m.pull();
    await assert.rejects(m.resolve(operationId,"7","local"),/SYNC_TOMBSTONE_NO_RESURRECTION/);
    assert.equal((await m.resolve(operationId,"7","remote")).status,"kept_remote");
    assert.equal((await m.inspect()).remote[0].deleted,true);
  });
  await check("Evento y concierto en páginas sucesivas, cursor durable tras el corte y la recarga",async()=>{
    const event={priority:"must"},concert={title:"Fixture",date:"2027-01-03",artists:["demo"]};
    await p.stage(event,"0","event_preference",JSON.stringify(["fest","artist"]));
    await p.stage(concert,"0","concert","concert-demo");
    assert.equal((await p.send()).status,"applied");
    assert.equal((await p.send()).status,"applied");
    const page=await m.pull(1);
    assert.equal(page.hasMore,true);
    await m.offline(true);
    await assert.rejects(m.pull(1),/Failed to fetch/);
    await m.offline(false);
    await m.reload();
    assert.equal((await m.inspect()).cursor,page.cursor);
    assert.equal((await m.pull(1)).hasMore,false);
    const state=await m.inspect();
    assert.equal(state.remote.length,3);
    assert.deepEqual(state.remote.find(row=>row.kind==="event_preference").payload,event);
    assert.deepEqual(state.remote.find(row=>row.kind==="concert").payload,concert);
    assert.equal((await m.pull()).count,0);
    assert.equal(state.queue.length,0);
    assert.equal((await p.inspect()).queue.length,0);
  });
  const sql=(await db.query("select count(*)::int as records,count(*) filter(where deleted)::int as deleted,(select count(*)::int from festibolt_private.receipts) as receipts,max(seq)::int as seq from festibolt_private.records")).rows[0];
  assert.deepEqual(sql,{records:3,deleted:1,receipts:12,seq:9});
  assert.equal(writes.length,14);
  console.log("RESULT",JSON.stringify({passed:results.length,sql,writeRequests:writes.length,errors}));
}finally{
  await Promise.all([...profiles].map(c=>c.close().catch(()=>{})));
  if(server.listening){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
  await db.close();
  await fs.rm(dir,{recursive:true,force:true});
}
