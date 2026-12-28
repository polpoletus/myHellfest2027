// Local only. Requires @electric-sql/pglite@0.3.15 in FESTIBOLT_TEST_DEPS.
// Run: FESTIBOLT_TEST_DEPS=/tmp/festibolt-real-lab-pg17 node festibolt-cloud/qa/scale-catalog.mjs
// Each call uses a separate transaction in one disposable, in-memory PostgreSQL engine.
// Auth claims and the RPC transport are simulated. No network or hosted credentials.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readdir, readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {createOperationsClient, fetchCatalogSnapshot} from "../operations-contract.mjs";

const deps = process.env.FESTIBOLT_TEST_DEPS ?? join(tmpdir(), "festibolt-real-lab-pg17");
const require = createRequire(resolve(deps, "package.json"));
const {PGlite} = await import(pathToFileURL(require.resolve("@electric-sql/pglite")).href);
const migrations = fileURLToPath(new URL("../supabase/migrations/", import.meta.url));
const db = new PGlite();
const makeId = (prefix, i) => prefix + "-0000-4000-8000-" + String(i).padStart(12, "0");
const [editor, reviewer, reader] = [1, 2, 3].map(i => makeId("cafe0000", i));

async function setup() {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin;
    create schema auth;
    create table auth.users(id uuid primary key, aud text, role text, email text unique, email_confirmed_at timestamptz);
  create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id) on delete cascade,created_at timestamptz,not_after timestamptz);
  create function auth.jwt() returns jsonb language sql stable set search_path='' as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,jsonb_build_object('session_id',nullif(current_setting('request.jwt.claim.sub',true),''))) $$;
    create function auth.uid() returns uuid language sql stable set search_path=''
    as $$ select (current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.uid() to anon, authenticated, service_role;
  `);
  for (const file of (await readdir(migrations)).filter(f => f.endsWith(".sql")).sort()) {
    await db.exec(await readFile(join(migrations, file), "utf8"));
  }
  for (const id of [editor, reviewer, reader]) {
    await db.query("insert into auth.users values ($1,'authenticated','authenticated',$2,now())", [id, id+"@example.invalid"]);
    await db.query("insert into auth.sessions(id,user_id,created_at) values($1,$1,clock_timestamp())",[id]);
    await db.query("insert into festibolt_private.pilot_allowlist(account_id,active) values($1,true)", [id]);
  }
  await db.query("insert into festibolt_private.operator_roles values($1,'catalog_editor'),($2,'catalog_reviewer')", [editor, reviewer]);
}

function operations(accountId) {
  const projectRef = "local-scale";
  const rpc = (name, args) => db.transaction(async tx => {
    assert.equal(args.p_account_id, accountId);
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({sub:accountId,session_id:accountId, role:"authenticated"})]);
    const [sql, params] = {
      festibolt_catalog_submit: ["select public.festibolt_catalog_submit($1,$2,$3,$4) as data",
        [accountId, args.p_proposal_id, args.p_base_generation, JSON.stringify(args.p_changes)]],
      festibolt_catalog_decide: ["select public.festibolt_catalog_decide($1,$2,$3) as data",
        [accountId, args.p_proposal_id, args.p_decision]],
      festibolt_catalog_page: ["select public.festibolt_catalog_page($1,$2,$3,$4,$5) as data",
        [accountId, args.p_generation, args.p_after_kind, args.p_after_id, args.p_limit]]
    }[name];
    return (await tx.query(sql, params)).rows[0];
  });
  return createOperationsClient({rpc}, {accountId, projectRef, isCurrent:(id, ref) => id===accountId && ref===projectRef});
}

try {
  await db.waitReady;
  const engine = (await db.query("select version() as engine")).rows[0].engine;
  assert.match(engine, /^PostgreSQL 17\.5\b/);
  await setup();
  const [writer, checker, viewer] = [editor, reviewer, reader].map(operations);
  const size = 8000, batchSize = 100;
  const source = Array.from({length:size}, (_,i) => ({
    id:makeId("caff0000", i+1), kind:"artist", expectedRevision:"0",
    data:{name:"QA Núcleo "+(i%4000), country:["ES","FR",null][i%3], genre:["rock","metal","folk",null][i%4]},
    sourceUrl:"https://example.invalid/artists/"+(i+1)
  }));
  const expected = source.map(({id, kind, data, sourceUrl}) => ({id,kind,revision:"1",data,sourceUrl}));
  const start = performance.now();
  for (let i=0; i<size; i+=batchSize) {
    const id = makeId("cb000000",i/batchSize+1), base = String(i/batchSize);
    const batch = source.slice(i,i+batchSize).reverse();
    assert.equal((await writer.submit(id,base,batch)).status,"submitted");
    assert.equal((await checker.decide(id,"publish")).status,"published");
  }
  const published = performance.now();
  let pages = 0;
  const snapshot = await fetchCatalogSnapshot({
    async catalogPage(params) {
      const page = await viewer.catalogPage(params);
      const offset = pages++ * batchSize;
      assert.deepEqual(page.items,expected.slice(offset,offset+batchSize));
      assert.equal(page.generation,String(size/batchSize));
      assert.equal(page.next===null, offset+batchSize===size);
      return page;
    }
  },{limit:batchSize});
  const read = performance.now();
  assert.equal(pages,size/batchSize);
  assert.equal(new Set(snapshot.rows.map(row => row.id)).size,size);
  assert.deepEqual(snapshot.rows,expected);
  const rows = (await db.query("select id, name from festibolt_private.artists order by id")).rows;
  assert.deepEqual(rows,source.map(({id,data}) => ({id,name:data.name})));
  const stats=(await db.query(`select count(*)::int as publications from festibolt_private.catalog_proposals
    where status='published' and author_id=$1 and reviewer_id=$2 and jsonb_array_length(changes)=$3`,
    [editor,reviewer,batchSize])).rows[0];
  assert.equal(stats.publications,size/batchSize);
  console.log(JSON.stringify({result:"PASS",environment:"local-only",engine,artists:rows.length,
    batchSize,publications:stats.publications,pages,generation:snapshot.generation,
    submitAndPublishMs:Math.round(published-start),readAndCheckPagesMs:Math.round(read-published),
    fullCheckMs:Math.round(performance.now()-start)}));
} finally {
  await db.close();
}
