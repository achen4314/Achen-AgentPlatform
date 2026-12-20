// Sites 网关负责验证身份并覆盖身份头。禁止将此 Worker 裸挂到未验证身份的代理。
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'};
const reply=(status,extra={},body=null)=>new Response(body,{status,headers:{...headers,...extra}});
const max=7*1024*1024;
async function vault(req,env,url){
  const id=req.headers.get('oai-authenticated-user-id');
  if(!id)return reply(401);
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode((url.pathname==='/api/sync-check'?'achen-check-v1:':'achen-v1:')+id));
  const owner=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  const path='vault/v1/'+owner;
  if(req.method==='HEAD')return reply(204,{'X-Owner':owner});
  if(req.method==='GET'){
    const file=await env.BUCKET.get(path);
    return file?reply(200,{'X-Owner':owner,'X-Version':file.etag,'Content-Type':'application/octet-stream'},file.body):reply(204,{'X-Owner':owner});
  }
  if(req.method!=='POST')return reply(405);
  if(req.headers.get('Origin')!==url.origin||req.headers.get('X-Owner')!==owner||
     req.headers.get('Content-Type')!=='application/octet-stream')return reply(403);
  const version=req.headers.get('X-Version');
  if(version!=='new'&&!/^[a-f0-9]{32}$/i.test(version||''))return reply(400);
  const size=Number(req.headers.get('content-length'));
  if(!Number.isInteger(size)||size<46||size>max)return reply(413);
  const bytes=new Uint8Array(await req.arrayBuffer());
  if(bytes.length!==size||bytes[0]!==1)return reply(400);
  const file=await env.BUCKET.put(path,bytes,{onlyIf:version==='new'?new Headers({'If-None-Match':'*'}):{etagMatches:version}});
  return file?reply(204,{'X-Version':file.etag}):reply(409);
}
export default {async fetch(req,env){
  const url=new URL(req.url);
  if(['/api/vault','/api/sync-check'].includes(url.pathname)){
    try{return await vault(req,env,url)}catch{return reply(503)}
  }
  const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
  if(!Object.hasOwn(assets,name)||!['GET','HEAD'].includes(req.method))return reply(404);
  const type={js:'text/javascript',css:'text/css',html:'text/html',svg:'image/svg+xml'}[name.split('.').pop()];
  return reply(200,{'Content-Type':type+'; charset=utf-8','Referrer-Policy':'no-referrer'},req.method==='HEAD'?null:assets[name]);
}};
