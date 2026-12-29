// Run after changing any core script and before testing the candidate build.
// node tools/r57-manifest.mjs --write     or     node tools/r57-manifest.mjs
import {readFileSync as read,writeFileSync as write} from 'node:fs';
import {createHash} from 'node:crypto';
const sw='myFestival/sw.js',s=read(sw,'utf8');
const inventory=JSON.parse(s.match(/const FILES=(\[[^\]]+\])/)[1]);
const build=s.match(/const BUILD="([^"]+)"/)?.[1];
const html=read('myFestival/index.html','utf8');
if(!build||html.match(/name="festibolt-build" content="([^"]+)"/)?.[1]!==build||html.match(/const FB_BUILD="([^"]+)"/)?.[1]!==build)
 throw Error('Marcadores de versión HTML, app y worker incompatibles');
const scripts=inventory.filter(x=>x.endsWith('.js'));
const expected=Object.fromEntries(scripts.map(path=>[path,createHash('sha256').update(read('myFestival/'+path)).digest('hex')]));
const pattern=/const EXPECTED_JS=\{[^;]*\};/;
if(!scripts.length||!pattern.test(s))throw Error('Inventario JS ausente');
const updated=s.replace(pattern,'const EXPECTED_JS='+JSON.stringify(expected,null,2)+';');
if(s!==updated){
 if(!process.argv.includes('--write'))throw Error('Recalcula el manifiesto con --write y repite las pruebas antes de cambiar de versión.');
 write(sw,updated)
}
console.log('PASS inventario de '+scripts.length+' módulos');
