/* 仅由 build-guest.js 拼接。访客在各自标签页运行原有工作台，站点不接收密钥或工作区数据。 */
const makeId=kind=>kind+'_'+Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16).padStart(8,'0')).join('');
const stateKey='achen-guest-session-v1';
const cloud=window.AchenCloud;
let saved=cloud?.state||null,temporary=false;
if(!cloud)try{
  saved=JSON.parse(sessionStorage.getItem(stateKey)||'null');
  sessionStorage.setItem(stateKey,JSON.stringify(saved));
}catch{temporary=true;}
const scope=saved?.scope||makeId('visitor');
const user={id:scope,workspaceId:scope,name:cloud?'个人空间':'访客',role:'owner'};
const db={studios:saved?.studios||[],audits:[],usage:[],agents:[],knowledge:[],users:[user],
  workspaces:[{id:scope,quotaTokens:1e9,usedTokens:0}],models:seed.MODELS};
const store={db,save(){
  // 请求回执只在当前实例去重。刷新时不自动恢复任何正在执行的付费请求。
  const snapshot={scope,studios:db.studios.map(r=>({...r,requests:[]}))};
  if(cloud)cloud.save({...snapshot,secret});
  else if(!temporary)sessionStorage.setItem(stateKey,JSON.stringify(snapshot));
}};
const bytes={
  byteLength:s=>new TextEncoder().encode(s).length,
  from(s,type){
    if(type!=='base64')throw Error('仅允许图片');
    const data=Uint8Array.from(atob(s),v=>v.charCodeAt(0));
    const view=new DataView(data.buffer);
    data.readUInt32BE=i=>view.getUint32(i);
    data.readUInt32LE=i=>view.getUint32(i,true);
    data.readUInt16LE=i=>view.getUint16(i,true);
    data.toString=(enc,from,to)=>{
      const part=data.slice(from,to);
      if(enc==='hex')return Array.from(part,x=>x.toString(16).padStart(2,'0')).join('');
      let out='';
      for(let i=0;i<part.length;i+=8192)out+=String.fromCharCode(...part.subarray(i,i+8192));
      return enc==='base64'?btoa(out):out;
    };
    return data;
  }
};
function sleep(ms,_,{signal}={}){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted)return reject(signal.reason);
    const stop=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',stop);resolve();},ms);
    signal?.addEventListener('abort',stop,{once:true});
  });
}
// 种子使用随机工作区标识，请求回执直接比较原始序列，不用作鉴权。
const libs={
  './store':{...seed,id:makeId,nowISO:()=>new Date().toISOString(),appendAudit:()=>{},
    sha256:s=>s===JSON.stringify([scope,scope])?scope.slice(-16):s},
  'node:timers/promises':{setTimeout:sleep},
  './sports':{invoke:()=>({results:[]})}
};
function loadModule(name){
  if(Object.hasOwn(libs,name))return libs[name];
  if(!Object.hasOwn(modules,name))throw Error('访客模式不可用');
  const mod={exports:{}};
  modules[name](mod,loadModule,bytes);
  return libs[name]=mod.exports;
}
const studio=loadModule('./studio'),client=loadModule('./deepseek-client');
const subscriber=new Set();
const notify=()=>subscriber.forEach(fn=>fn({scope,version:db.studios[0]?.studio.version||0}));
const response=(status,out)=>new Response(JSON.stringify({...out,scope}),{status,headers:{'Content-Type':'application/json'}});
let secret=cloud?saved.secret||'':'';
if(cloud&&!saved.scope)store.save();
const deepseek={
  model:client.model,source:()=>secret?(cloud?'vault':'temporary'):'',available:()=>!!secret,
  invoke:({messages,json,maxTokens,signal})=>client.invoke({key:secret,userId:scope.slice(-32),messages,json,maxTokens,signal})
};
window.addEventListener?.('pagehide',()=>{secret='';});
window.addEventListener?.('pageshow',e=>{if(e.persisted)window.location.reload();});
window.AchenGuest=Object.freeze({
  temporary,
  subscribe(fn){subscriber.add(fn);return ()=>subscriber.delete(fn);},
  async configure(body){
    if(body.scope&&body.scope!==scope)return response(409,{error:'访客身份已更新'});
    if(body.clear!==true&&db.studios[0]?.studio.missions?.some(m=>m.status==='running'&&deepseek.source()))return response(409,{error:'请先停止当前任务再切换密钥。'});
    const next=body.clear===true?'':client.cleanKey(body.key);
    if(!next&&body.clear!==true)return response(422,{error:'请检查 DeepSeek API Key 格式。'});
    secret=next;
    if(cloud)store.save();
    return response(200,{source:deepseek.source()});
  },
  async request(payload){
    if(payload&&payload.scope!==scope)return response(409,{code:'SCOPE_MISMATCH',error:'访客身份已更新'});
    return studio.handle({store,user,method:payload?'POST':'GET',body:payload?structuredClone(payload):undefined,
      send(status,out){
        // 让新账号的初始团队与项目随快照保存，防止模板更新后发生变化。
        if(status===200&&cloud&&!payload&&!db.studios.length){
          db.studios.push({workspaceId:scope,userId:scope,studio:structuredClone(out.studio),requests:[]});
          store.save();
        }
        if(status===200&&payload)notify();
        return response(status,out);
      },gateway:{available:m=>m.provider==='mock',approxTokens:s=>bytes.byteLength(s)},deepseek,notify});
  },
  reset(){if(cloud)return;secret='';if(!temporary)sessionStorage.removeItem(stateKey);window.location.replace('/');}
});
