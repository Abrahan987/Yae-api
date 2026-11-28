import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
test('HTTP: documentación, estado, autenticación, catálogo y validación',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'yae-test-')), catalog=join(dir,'catalog.json');
 await writeFile(catalog,JSON.stringify([{id:'Abc_123-xyz',title:'Música autorizada'}]));
 const listener=createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;await new Promise(r=>listener.close(r));
 const key='integration-test-secret-123456';
 const app=spawn(process.execPath,['dist/server.js'],{env:{...process.env,PORT:String(port),API_KEY:key,CATALOG_PATH:catalog,REQUESTS_PER_MINUTE:'30'},stdio:'ignore'});
 const root='http://127.0.0.1:'+port, auth={'x-api-key':key};
 try{
   let status;for(let i=0;i<50;i++){try{status=await fetch(root+'/status');if(status.ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
   assert.equal(status?.status,200);assert.equal((await status.json()).status,true);
   assert.match(await (await fetch(root)).text(),/YAE/);
   assert.equal((await fetch(root+'/search?q=musica')).status,401);
   let res=await fetch(root+'/search?q=musica',{headers:auth});assert.equal(res.status,200);assert.equal((await res.json()).result[0].id,'Abc_123-xyz');
   res=await fetch(root+'/dl/ytmp3?url=https%3A%2F%2Fevil.test',{headers:auth});assert.equal(res.status,400);assert.equal((await res.json()).error.code,'INVALID_URL');
   res=await fetch(root+'/dl/ytmp4?url=12345678901',{headers:auth});assert.equal(res.status,403);assert.equal((await res.json()).error.code,'NOT_AUTHORIZED');
   assert.equal((await fetch(root+'/search',{headers:auth})).status,400);
   assert.equal((await fetch(root+'/no-route')).status,404);
 }finally{if(app.exitCode===null){const done=once(app,'exit');app.kill();await done;}await rm(dir,{recursive:true,force:true});}
});
