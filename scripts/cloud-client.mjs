const enc=new TextEncoder();
const random=n=>crypto.getRandomValues(new Uint8Array(n));
export async function unlock(pass,owner,bytes){
  if(bytes&&(bytes.length<46||bytes[0]!==1))throw Error('无法读取此版本');
  const salt=bytes?bytes.slice(1,17):random(16);
  const base=await crypto.subtle.importKey('raw',enc.encode(pass),'PBKDF2',false,['deriveKey']);
  const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},base,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const algo=iv=>({name:'AES-GCM',iv,additionalData:enc.encode('achen-v1:'+owner)});
  const state=bytes?JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(algo(bytes.slice(17,29)),key,bytes.slice(29)))):{};
  return {state,async seal(json){
    const iv=random(12);
    const cipher=await crypto.subtle.encrypt(algo(iv),key,enc.encode(json));
    const data=new Uint8Array(29+cipher.byteLength);
    data[0]=1;data.set(salt,1);data.set(iv,17);data.set(new Uint8Array(cipher),29);
    return data;
  }};
}
const endpoint='/api/vault';
const signout='<a href="/signout-with-chatgpt?return_to=%2F" target="_top">退出登录</a>';
const script=src=>new Promise((resolve,reject)=>{
  const el=document.createElement('script');
  el.onload=resolve;el.onerror=reject;el.src=src;document.head.append(el);
});
async function run(){
  await script('/guest.js');
  await script('/studio.js');
}
export function syncQueue(owner,version,seal,status){
  let current='',saved='',busy=false,blocked=false,retry,last='',pending;
  const dirty=()=>!!pending||current!==saved;
  function show(msg){status(msg+(last?' · '+last:''))}
  async function flush(){
    if(busy||blocked||!dirty())return;
    clearTimeout(retry);
    busy=true;show('加密同步中');
    try{
      while(dirty()){
        const next=current;
        // 网络中断时复用密文，核对上次写入是否已经成功。
        pending??={json:next,body:await seal(next)};
        const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Owner':owner,'X-Version':version},
          body:pending.body,signal:AbortSignal.timeout(20000)});
        if(res.status===409){
          const read=await fetch(endpoint,{cache:'no-store',signal:AbortSignal.timeout(20000)});
          if(read.status!==200)throw Error();
          const data=new Uint8Array(await read.arrayBuffer());
          if(data.length!==pending.body.length||!data.every((v,i)=>v===pending.body[i])){
            blocked=true;show('版本冲突，未保存。请导出后刷新');return;
          }
          version=read.headers.get('X-Version');
        }else if([401,403,413].includes(res.status)){
          blocked=true;show(res.status===413?'空间不足，未保存':'登录已变更，未保存');return;
        }else if(res.status!==204)throw Error();
        else version=res.headers.get('X-Version');
        if(!version)throw Error();
        saved=pending.json;pending=null;
        last=new Date().toLocaleTimeString('zh-CN',{hour12:false});
      }
      show('已加密同步');
    }catch{show('未同步，正在重试');retry=setTimeout(flush,5000)}
    finally{busy=false}
  }
  return {dirty,save(value){current=JSON.stringify(value);flush()}};
}
async function start(){
  const app=document.querySelector('#app');
  const bar=document.createElement('div');
  bar.className='cloudBar';
  document.body.prepend(bar);
  const res=await fetch(endpoint,{cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(res.status===401){
    bar.innerHTML='<span>访客模式 · 登录后可创建独立空间</span><a target="_top" href="/signin-with-chatgpt?return_to=%2F">注册 / 登录</a>';
    return run();
  }
  const owner=res.headers.get('X-Owner'),version=res.headers.get('X-Version');
  if(!owner||![200,204].includes(res.status)||res.status===200&&!version)throw Error();
  const bytes=version?new Uint8Array(await res.arrayBuffer()):null;
  bar.innerHTML='<span role="status">个人空间 · '+owner.slice(0,6)+'</span>'+signout;
  const status=msg=>bar.firstChild.textContent=msg;
  app.innerHTML='<section class="vault"><img width="48" src="/achen.svg" alt=""><h1>'+(bytes?'解锁个人空间':'创建个人空间')+'</h1>'+
    '<p>'+(bytes?'输入首次设置的同步口令，恢复智能体、项目、历史任务和已保存的密钥。':'工作区在浏览器加密后上传。请保存独立的同步口令，换设备或刷新时需要输入。忘记口令无法恢复数据。访客内容不会自动导入。')+'</p>'+
    '<form><label>同步口令<input required type="password" minlength="12" maxlength="256" placeholder="至少 12 位字符" autocomplete="'+(bytes?'current':'new')+'-password"></label>'+
    (bytes?'':'<label>确认口令<input required type="password" autocomplete="new-password"></label>')+
    '<p role="alert"></p><button class="primary">'+(bytes?'解锁工作台':'创建并进入')+'</button></form></section>';
  const form=app.querySelector('form'),btn=form.querySelector('button'),error=form.querySelector('p');
  form.onsubmit=async e=>{
    e.preventDefault();
    if(btn.disabled)return;
    const pass=form[0].value;
    if(!bytes&&(pass!==form[1].value||pass.trim().length<12)){error.textContent='请确认两次口令一致，去掉首尾空格后至少 12 位';return}
    btn.disabled=true;error.textContent='正在处理…';
    let vault;
    try{vault=await unlock(pass,owner,bytes)}
    catch{btn.disabled=false;error.textContent='口令错误或数据损坏，原数据已保留。';return}
    form.reset();
    const queue=syncQueue(owner,version||'new',vault.seal,status);
    window.AchenCloud={state:vault.state,save:queue.save};
    addEventListener('beforeunload',event=>{if(queue.dirty()){event.preventDefault();event.returnValue=true}});
    const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('achen-lock'):null;
    if(channel)channel.onmessage=()=>location.reload();
    bar.querySelector('a').onclick=e=>{
      if(queue.dirty()){e.preventDefault();alert('还有内容未同步，请等待同步或先导出并刷新。');return}
      channel?.postMessage('lock');
    };
    const lock=document.createElement('button');
    lock.textContent='锁定';lock.onclick=()=>location.reload();bar.firstChild.after(lock);
    status('已解锁 · '+owner.slice(0,6));
    try{await run()}catch{error.textContent='加载失败，请刷新重试'}
  };
}
if(typeof document!=='undefined')start().catch(()=>{
  document.querySelector('#app').innerHTML='<div class="empty">个人空间暂时不可用，<a href="/">重新连接</a></div>';
});
