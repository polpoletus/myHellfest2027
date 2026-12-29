// Test the actual validator extracted from index.html, not a second implementation.
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const html=readFileSync('myFestival/index.html','utf8');
const take=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i);assert(i>=0&&j>i);return html.slice(i,j)};
const genre=take('const FB_GENRE_FAMILIES=','function fbGenreFamilies(');
const country=take('const FB_COUNTRY_CODES=','const FB_EUROPE_CODES=');
const validation=take('function fbProfileValidate(p)','function fbProfileCity(');
const ctx=vm.createContext({TextEncoder});
vm.runInContext(genre+country+'\nconst fbObject=p=>p!==null&&typeof p==="object"&&!Array.isArray(p);\n'+validation,ctx);
const base={done:true,genres:['family:metal'],artists:[],city:'Barcelona',country:'ES',radius:'250'};
const oversized={...base,artists:Array.from({length:50},(_,i)=>'name:'+i+':'+ '€'.repeat(280))};
const size=p=>Buffer.byteLength(JSON.stringify(p))+11+Math.max(0,p.genres.length-1)+Math.max(0,p.artists.length-1);
const boundary={...base,city:'A "quote" \ slash 😀',artists:Array.from({length:50},(_,i)=>'name:'+i+':'+ '€'.repeat(125))};
for(let i=0;size(boundary)<20000;i=(i+1)%boundary.artists.length)boundary.artists[i]+='a';
assert.equal(size(boundary),20000);
const overflow={...boundary,artists:boundary.artists.map((x,i)=>i===0?x+'a':x)};
const checks=[
 ['normal',base,true],['city 120 units',{...base,city:'😀'.repeat(60)},true],['city 122 units',{...base,city:'😀'.repeat(61)},false],
 ['artist 300 units',{...base,artists:['😀'.repeat(150)]},true],['artist 302 units',{...base,artists:['😀'.repeat(151)]},false],
 ['UTF-8 exactly 20,000 bytes',boundary,true],['UTF-8 20,001 bytes',overflow,false],['oversized UTF-8 envelope',oversized,false],['NUL',{...base,city:'bad\0city'},false],['unpaired surrogate',{...base,city:'\uD800'},false],
 ['well-formed supplementary character',{...base,city:'A😀B'},true]
];
for(const [label,p,expected] of checks){
 ctx.p=p;
 let accepted=true;
 try{vm.runInContext('fbProfileValidate(p); if(typeof fbProfileWireValidate==="function")fbProfileWireValidate(p);',ctx);}catch{accepted=false}
 assert.equal(accepted,expected,label);
 console.log('PASS',label);
}

if(process.env.FESTIBOLT_TEST_SQL==='1'){
 const {openProfileLab}=await import('./profile_sql_fixture.mjs');
 const db=await openProfileLab();
 try{
  for(const [label,p,expected] of checks.filter(([label])=>label.startsWith('UTF-8 ')||label==='oversized UTF-8 envelope')){
   const actual=(await db.query('select octet_length($1::jsonb::text) as bytes',[JSON.stringify(p)])).rows[0].bytes;
   assert.equal(actual,size(p),label+' JSONB size');
   let accepted=true;
   try{await db.query('select festibolt_private.music_profile_validate($1::jsonb)',[JSON.stringify(p)])}catch(e){if(e.code!=='22023')throw e;accepted=false}
   assert.equal(accepted,expected,label+' SQL validator');
   console.log('PASS actual SQL wire agreement',label,actual);
  }
 }finally{await db.close()}
}
