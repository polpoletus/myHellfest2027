// Memory-only SQL engine. No network, hosted services or credentials.
// Usage: FESTIBOLT_PGLITE_MODULE=/absolute/path/to/pglite/dist/index.js FESTIBOLT_MIGRATIONS=/absolute/path/to/verified/migrations node tests/qa/profile_sql_lab.mjs
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {openProfileLab} from './profile_sql_fixture.mjs';
const db=await openProfileLab();
async function exec(label,sql){
 try{const results=await db.exec(sql);console.log('PASS',label,JSON.stringify(results.flatMap(r=>r.rows??[]).filter(r=>r.result)));return results;}
 catch(e){console.error('FAIL',label,e.message,'CODE',e.code,'DETAIL',e.detail,'WHERE',e.where);await db.exec('rollback').catch(()=>{});throw e;}
}
try{
 await exec('original contract',await readFile('supabase/profile-sync-contract-test.sql','utf8'));
 for(const path of process.argv.slice(2)) await exec(path,await readFile(path,'utf8'));
 const base=(await db.query("select (select count(*) from auth.users)::int users,(select count(*) from festibolt_private.music_profiles)::int profiles,(select count(*) from festibolt_private.pilot_allowlist)::int allowlist")).rows[0];
 assert.deepEqual(base,{users:0,profiles:0,allowlist:0});
 console.log('PASS all fixtures rolled back',JSON.stringify(base));
}finally{await db.close()}
