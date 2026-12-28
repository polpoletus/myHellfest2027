// Desde la raíz: FB_PUBLISHABLE_KEY=sb_publishable_... node festibolt-cloud/beta-server.mjs
// Abrir en un perfil exclusivo de QA. Solo cuentas de prueba preadmitidas.
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
const key=process.env.FB_PUBLISHABLE_KEY||'';
if(!/^sb_publishable_[\w-]+$/.test(key)) throw Error('Se requiere la clave publicable del LAB');
const files=new Map();
for(const name of ['beta-ui','recovery-session','recovery-client','pilot-client','sync-engine','operations-contract','backup-import','import-outbox']){
 const path=name+'.mjs';
 files.set('/'+path,['text/javascript',readFileSync(new URL(path,import.meta.url))]);
}
const page=readFileSync(new URL('../myFestival/index.html',import.meta.url),'utf8');
if(!page.includes('</body>'))throw Error('Falta el HTML base');
files.set('/',['text/html',page.replace('</body>','<script type="module" src="/beta-ui.mjs" data-key="'+key+'"></script></body>')]);
for(const name of ['festibolt.svg','festibolt-192.png','festibolt-180.png','festibolt-512.png']){
 files.set('/'+name,[name.endsWith('svg')?'image/svg+xml':'image/png',readFileSync(new URL('../myFestival/'+name,import.meta.url))]);
}
createServer((req,res)=>{
 const file=files.get(req.url);
 if(req.headers.host!=='127.0.0.1:4179'||!file||req.method!=='GET'){res.writeHead(404);res.end();return}
 res.writeHead(200,{'Content-Type':file[0]+'; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"worker-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; connect-src 'self' https://wcctmuykerwodgzmxdvl.supabase.co"});
 res.end(file[1]);
}).listen(4179,'127.0.0.1',()=>console.log('FestiBolt QA · http://127.0.0.1:4179'));
