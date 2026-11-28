import express from 'express';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiError,equalSecret,integer,videoId } from './core.js';
import { acquire,status,shutdown } from './media.js';
const app=express();
app.disable('x-powered-by');
const secret=process.env.API_KEY;
if(!secret || secret.length<24) throw new Error('API_KEY debe contener al menos 24 caracteres.');
const catalogPath=process.env.CATALOG_PATH || 'authorized.json';
const raw:unknown=JSON.parse(await readFile(catalogPath,'utf8'));
if(!Array.isArray(raw))throw new Error('authorized.json debe ser un arreglo.');
type Item={id:string;title:string};
const catalog:Item[]=raw.map(x=>{if(!x || typeof x.title!=='string'||typeof x.id!=='string'||!/^\w[\w-]{10}$|^-[\w-]{10}$/.test(x.id))throw new Error('Entrada inválida del catálogo.');return {id:x.id,title:x.title.slice(0,200)};});
const allowed=new Set(catalog.map(x=>x.id));
const rate=integer('REQUESTS_PER_MINUTE',45,1,1000);
const maxClients=integer('MAX_CLIENTS',12,1,100);
let windowStart=Date.now(), count=0, clients=0;
app.use((req,res,next)=>{
  res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'"});next();
});
app.get('/status',(_req,res)=>res.json({status:true,service:'Yae Media API',version:'1.0.0',...status()}));
app.use(['/dl','/search'],(req,res,next)=>{
  res.set('Cache-Control','no-store');
  const auth=req.get('x-api-key') || req.get('authorization')?.replace(/^Bearer /i,'') || '';
  if(!equalSecret(auth,secret)) return next(new ApiError(401,'UNAUTHORIZED','API_KEY incorrecta o ausente.'));
  if(Date.now()-windowStart>=60000){windowStart=Date.now();count=0;}
  if(++count>rate){res.set('Retry-After','60');return next(new ApiError(429,'RATE_LIMIT','Límite de solicitudes alcanzado.'));}
  next();
});
app.get('/search',(req,res,next)=>{
  const q=req.query.q;
  if(typeof q!=='string'||!q.trim()||q.length>150)return next(new ApiError(400,'INVALID_QUERY','Usa q con entre 1 y 150 caracteres.'));
  const norm=(s:string)=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
  const result=catalog.filter(x=>norm(x.title+' '+x.id).includes(norm(q.trim()))).slice(0,15).map(x=>({...x,url:'https://www.youtube.com/watch?v='+x.id,thumbnail:'https://i.ytimg.com/vi/'+x.id+'/hqdefault.jpg'}));
  res.json({status:true,result});
});
for(const format of ['mp3','mp4'] as const)app.get('/dl/yt'+format,async(req,res,next)=>{
  let release:(()=>void)|undefined;
  if(clients>=maxClients){res.set('Retry-After','5');return next(new ApiError(429,'BUSY','Demasiadas conexiones.'));}
  clients++; let finished=false;
  const cleanup=()=>{if(!finished){finished=true;clients--;release?.();}};
  res.once('close',cleanup);res.once('finish',cleanup);
  try{
    const id=videoId(req.query.url);
    if(!allowed.has(id))throw new ApiError(403,'NOT_AUTHORIZED','El video no pertenece al catálogo autorizado.');
    const lease=await acquire(id,format);release=lease.release;
    if(finished){release();return;}
    res.set({'X-Yae-Cache':lease.hit?'HIT':'MISS','Content-Type':format==='mp3'?'audio/mpeg':'video/mp4'});
    res.download(lease.entry.path,'yae-'+id+'.'+format,{acceptRanges:true,cacheControl:false},err=>{if(err){if(!res.headersSent)next(err);else res.destroy();}});
  }catch(e){if(!res.destroyed)next(e);}
});
app.use(express.static(join(process.cwd(),'public'),{index:'index.html'}));
app.use((_req,_res,next)=>next(new ApiError(404,'NOT_FOUND','Ruta inexistente.')));
app.use((err:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
  if(res.headersSent){res.destroy();return;}
  const e=err instanceof ApiError?err:new ApiError(500,'INTERNAL','Error interno.');
  if(e.code==='BUSY')res.set('Retry-After','5');
  res.status(e.status).json({status:false,error:{code:e.code,message:e.message}});
});
const port=integer('PORT',10000,1,65535);
const server=app.listen(port,'0.0.0.0',()=>console.log('Yae API listening on '+port));
server.requestTimeout=15000;server.headersTimeout=10000;server.keepAliveTimeout=5000;
let closing=false;
for(const signal of ['SIGTERM','SIGINT'] as const)process.on(signal,()=>{if(closing)return;closing=true;server.close();const guard=setTimeout(()=>{server.closeAllConnections();process.exit(1);},25000);guard.unref();void shutdown().finally(()=>{server.closeAllConnections();process.exit(0);});});
