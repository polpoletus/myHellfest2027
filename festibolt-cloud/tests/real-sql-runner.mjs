import {createRequire} from "node:module";
import {fileURLToPath, pathToFileURL} from "node:url";
import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";
const testDeps=process.env.FESTIBOLT_TEST_DEPS??path.join(os.tmpdir(),"festibolt-real-lab");
const require=createRequire(path.join(path.resolve(testDeps),"package.json"));
const root=path.resolve(process.argv[2]??fileURLToPath(new URL("..",import.meta.url)));
const {PGlite}=await import(pathToFileURL(require.resolve("@electric-sql/pglite")).href);
const db=new PGlite();
const bootstrap=`
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY, aud text, role text, email text UNIQUE, email_confirmed_at timestamptz);
  create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id) on delete cascade,created_at timestamptz,not_after timestamptz);
  create function auth.jwt() returns jsonb language sql stable set search_path='' as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,jsonb_build_object('session_id',nullif(current_setting('request.jwt.claim.sub',true),''))) $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE SET search_path=''
AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon,authenticated,service_role;
`;
try{
 await db.waitReady;console.log("ENGINE",JSON.stringify((await db.query("SELECT version()")).rows));await db.exec(bootstrap);
 for(const dir of ["migrations","tests","../qa"]){
  const files=(await fs.readdir(path.join(root,"supabase",dir))).filter(f=>f.endsWith(".sql")).sort();
  for(const name of files){
   const file=path.join(root,"supabase",dir,name);
   try{const results=await db.exec(await fs.readFile(file,"utf8"));console.log("PASS",dir,name,JSON.stringify(results.flatMap(r=>r.rows??[]).filter(r=>r.result)));}
   catch(e){console.error("FAIL",dir,name,e.message,"CODE",e.code,"DETAIL",e.detail,"POSITION",e.position,"WHERE",e.where);await db.exec("rollback").catch(()=>{});process.exitCode=1;break}
  }
  if(process.exitCode)break;
 }
 const rows=(await db.query("select count(*)::int tables,count(*) filter(where relrowsecurity)::int rls from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='festibolt_private' and c.relkind='r'")).rows;
 const base=(await db.query("select (select count(*) from auth.users)::int users,(select count(*) from festibolt_private.catalog_entries)::int entries,(select generation::int from festibolt_private.catalog_control) gen")).rows[0];
 if(base.users!==0||base.entries!==0||base.gen!==0)throw new Error("SQL fixtures did not roll back");
 console.log("TABLES",JSON.stringify(rows));
 if(rows[0].tables!==32||rows[0].rls!==32)process.exitCode=1;
}finally{await db.close()}
