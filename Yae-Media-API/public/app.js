const $ = id => document.getElementById(id);
fetch('/status').then(r=>{if(!r.ok)throw Error();return r.json()}).then(()=>{$('health').textContent='Operativa'}).catch(()=>{$('health').textContent='Sin conexión'});
let lastUrl;
$('form').addEventListener('submit',async e=>{
  e.preventDefault();const btn=e.currentTarget.querySelector('button');btn.disabled=true;$('download').hidden=true;if(lastUrl)URL.revokeObjectURL(lastUrl);
  const route=$('route').value, search=route==='search';
  const path=search?'/search?q=':'/dl/'+route+'?url=';
  $('result').textContent='Procesando…';
  try{
    const r=await fetch(path+encodeURIComponent($('query').value),{headers:{'x-api-key':$('key').value}});
    if(!r.ok||search){$('result').textContent=JSON.stringify(await r.json(),null,2);return;}
    const blob=await r.blob();lastUrl=URL.createObjectURL(blob);const link=$('download');link.href=lastUrl;link.download='yae.'+(route==='ytmp3'?'mp3':'mp4');link.hidden=false;$('result').textContent='Listo · '+(blob.size/1048576).toFixed(2)+' MB · '+(r.headers.get('x-yae-cache')||'');
  }catch{ $('result').textContent='No se pudo completar la solicitud.'; }finally{btn.disabled=false;}
});
