import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, stat, rm, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError, integer } from './core.js';

const workers = integer('MAX_CONCURRENT',1,1,4);
const maxBytes = integer('MAX_FILE_MB',48,1,100)*1024*1024;
const maxDuration = integer('MAX_DURATION_SECONDS',600,10,3600);
const ttl = integer('CACHE_TTL_SECONDS',900,30,86400)*1000;
const maxCache = integer('CACHE_MAX_MB',180,1,2000)*1024*1024;
const timeout = integer('JOB_TIMEOUT_SECONDS',120,15,600)*1000;
const binary = process.env.YTDLP_BIN || 'yt-dlp';
const root = await mkdtemp(join(tmpdir(),'yae-'));
const cacheDir = join(root,'cache'); await mkdir(cacheDir);
type Format = 'mp3'|'mp4';
type Entry = { path:string; bytes:number; expires:number; refs:number };
const entries = new Map<string,Entry>();
const pending = new Map<string,Promise<Entry>>();
const children = new Set<ReturnType<typeof spawn>>();
let active = 0, stopping = false;
const base = ['--ignore-config','--no-playlist','--no-progress','--no-warnings','--socket-timeout','15','--retries','1','--fragment-retries','1','--js-runtimes','node'];
const url = (id:string) => 'https://www.youtube.com/watch?v='+id;

async function diskBytes(dir:string):Promise<number> {
  let n=0; for(const f of await readdir(dir,{withFileTypes:true})) if(f.isFile()) n+=(await stat(join(dir,f.name)).catch(()=>({size:0}))).size;
  return n;
}
function kill(c:ReturnType<typeof spawn>){try{if(process.platform!=='win32'&&c.pid)process.kill(-c.pid,'SIGKILL');else c.kill('SIGKILL');}catch{}}
function run(args:string[], deadline:number, dir?:string):Promise<string> {
  return new Promise((resolve,reject)=>{
    if(stopping || deadline<=Date.now()) return reject(new ApiError(504,'TIMEOUT','Tiempo de proceso agotado.'));
    const child=spawn(binary,args,{shell:false,detached:process.platform!=='win32',stdio:['ignore','pipe','ignore'],windowsHide:true});
    children.add(child); let out='', reason:ApiError|undefined, checking=false;
    const stop=(e:ApiError)=>{ if(!reason) reason=e; kill(child); };
    const timer=setTimeout(()=>stop(new ApiError(504,'TIMEOUT','Tiempo de proceso agotado.')),deadline-Date.now());
    const check=dir?setInterval(async()=>{
      if(checking)return; checking=true;
      try { if(await diskBytes(dir)>maxBytes*3) stop(new ApiError(413,'FILE_TOO_LARGE','Límite temporal de almacenamiento.')); } catch {} finally {checking=false;}
    },500):undefined;
    child.stdout?.on('data',(d:Buffer)=>{out+=d.toString(); if(out.length>1_000_000) stop(new ApiError(502,'UPSTREAM','Respuesta inválida de origen.'));});
    child.once('error',()=>{reason=new ApiError(503,'ENGINE_UNAVAILABLE','Motor multimedia no disponible.');});
    child.once('close',code=>{
      clearTimeout(timer); if(check)clearInterval(check); children.delete(child);
      if(reason)reject(reason); else if(code!==0)reject(new ApiError(502,'UPSTREAM','El origen no permitió procesar el video.')); else resolve(out);
    });
  });
}
async function remove(key:string,e:Entry) { if(e.refs || entries.get(key)!==e)return; entries.delete(key); await rm(e.path,{force:true}); }
async function sweep(required=0) {
  for(const [key,e] of entries) if(e.expires<=Date.now()&&!e.refs&&!pending.has(key)) await remove(key,e);
  let total=[...entries.values()].reduce((a,e)=>a+e.bytes,0);
  for(const [key,e] of entries) { if(total+required<=maxCache)break; if(!e.refs&&!pending.has(key)){await remove(key,e);total-=e.bytes;} }
  return total+required<=maxCache;
}
let commit=Promise.resolve();
async function create(id:string,format:Format,key:string):Promise<Entry> {
  const dir=await mkdtemp(join(root,'job-'));
  const deadline=Date.now()+timeout;
  try {
    const info=JSON.parse(await run([...base,'--skip-download','--dump-single-json','--',url(id)],deadline));
    if(info.id!==id || info.is_live || info.was_live || !Number.isFinite(info.duration) || info.duration<=0 || info.duration>maxDuration)
      throw new ApiError(422,'DURATION_LIMIT','Video en vivo, duración desconocida o fuera de límite.');
    const output=join(dir,'media.%(ext)s');
    const options=format==='mp3'?['-f','bestaudio/best','-x','--audio-format','mp3','--audio-quality','128K']:
      ['-f','best[ext=mp4][vcodec^=avc1][acodec^=mp4a][height<=480]/bestvideo[ext=mp4][vcodec^=avc1][height<=480]+bestaudio[ext=m4a][acodec^=mp4a]','--merge-output-format','mp4'];
    await run([...base,'--max-filesize',String(maxBytes),'--match-filter','duration <= '+maxDuration,'-o',output,...options,'--',url(id)],deadline,dir);
    const src=join(dir,'media.'+format);
    const s=await stat(src).catch(()=>{throw new ApiError(422,'NO_MEDIA','No se generó un archivo compatible.');});
    if(!s.size || s.size>maxBytes) throw new ApiError(413,'FILE_TOO_LARGE','Archivo fuera del límite.');
    const dest=join(cacheDir,key+'.'+format);
    const previous=commit; let unlock!:()=>void; commit=new Promise<void>(r=>{unlock=r;}); await previous;
    try {
      if(!(await sweep(s.size)))throw new ApiError(503,'CACHE_FULL','Almacenamiento temporal ocupado.');
      await rename(src,dest);
      const e={path:dest,bytes:s.size,expires:Date.now()+ttl,refs:0}; entries.set(key,e); return e;
    } finally {unlock();}
  } finally {await rm(dir,{recursive:true,force:true}).catch(()=>{});}
}
export async function acquire(id:string,format:Format) {
  if(stopping)throw new ApiError(503,'SHUTDOWN','Servicio reiniciando.');
  const key=id+'-'+format; let e=entries.get(key); let hit=Boolean(e && (e.expires>Date.now()||e.refs));
  if(!hit) {
    let job=pending.get(key);
    if(!job){
      if(active>=workers)throw new ApiError(429,'BUSY','Servicio ocupado. Reintenta en unos segundos.');
      active++; job=(async()=>{try{if(e&&!e.refs)await remove(key,e); return await create(id,format,key);}finally{active--;pending.delete(key);}})();
      pending.set(key,job);
    } else hit=true;
    e=await job;
  }
  if(!e)throw new ApiError(503,'CACHE_MISS','Archivo no disponible.');
  e.refs++; const entry=e; let released=false;
  return {entry,hit,release:()=>{if(!released){released=true;entry.refs--;}}};
}
const interval=setInterval(()=>{const previous=commit; let unlock!:()=>void;commit=new Promise<void>(r=>{unlock=r;});void previous.then(()=>sweep()).catch(()=>{}).finally(unlock);},30000);interval.unref();
export const status=()=>({active,maxConcurrent:workers,cacheEntries:entries.size,maxFileMB:maxBytes/1024/1024,maxDurationSeconds:maxDuration});
export async function shutdown(){stopping=true;clearInterval(interval);for(const c of children)kill(c);await Promise.allSettled([...pending.values()]);await rm(root,{recursive:true,force:true});}


