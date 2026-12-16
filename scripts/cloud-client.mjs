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
const diagnostic=typeof location!=='undefined'&&location.search==='?sync-check';
const endpoint=diagnostic?'/api/sync-check':'/api/vault';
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
        const res=await fetch(endpoint,{method:'POST',mode:'same-origin',referrerPolicy:'same-origin',redirect:'error',headers:{'Content-Type':'application/octet-stream','X-Owner':owner,'X-Version':version},
          body:pending.body,signal:AbortSignal.timeout(20000)});
        // 首次创建必须重新读取同一账号的完整密文，避免误把本地初始化当作云端成功。
        if(res.status===409||(version==='new'&&res.status===204)){

          const read=await fetch(endpoint,{cache:'no-store',signal:AbortSignal.timeout(20000)});
          if(read.status!==200||read.headers.get('X-Owner')!==owner)throw Error();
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
    }catch{show('未同步，5 秒后重试，请勿关闭页面');retry=setTimeout(flush,5000)}
    finally{busy=false}
  }
  return {dirty,save(value){current=JSON.stringify(value);return flush()},retry:flush};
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
  if(diagnostic)return checkRestore(app,owner,version,bytes,status);
  app.innerHTML='<section class="vault"><img width="48" src="/achen.svg" alt=""><h1>'+(bytes?'解锁个人空间':'创建个人空间')+'</h1>'+
    '<p>'+(bytes?'输入首次设置的同步口令，恢复智能体、项目、历史任务和已保存的密钥。':'工作区在浏览器加密后上传。请保存独立的同步口令，换设备或刷新时需要输入。忘记口令无法恢复数据。访客内容不会自动导入。')+'</p>'+
    '<form><label>同步口令<input required type="password" minlength="12" maxlength="256" placeholder="至少 12 位字符" autocomplete="'+(bytes?'current':'new')+'-password"></label>'+
    (bytes?'':'<label>确认口令<input required type="password" autocomplete="new-password"></label>')+
    '<p role="alert"></p><button class="primary">'+(bytes?'解锁工作台':'创建并进入')+'</button></form><a class="purple" href="/?sync-check" target="_blank" rel="noopener">检查云端同步（独立测试空间）</a></section>';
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
    const queue=syncQueue(owner,version||'new',vault.seal,msg=>{
      status(msg);
      if(!bytes&&app.contains(form)){
        if(msg.startsWith('已加密同步'))run().catch(()=>error.textContent='已保存，请刷新并解锁');
        else {
          error.textContent=msg;
          if(msg.startsWith('未同步')){
            btn.disabled=false;
            btn.textContent='立即重试';
            btn.type='button';
            btn.onclick=()=>{btn.disabled=true;queue.retry()};
          }
        }
      }
    });
    window.AchenCloud={state:vault.state,save:queue.save};
    addEventListener('beforeunload',event=>{if(queue.dirty()){event.preventDefault();event.returnValue=true}});
    if(!bytes){
      form[0].disabled=form[1].disabled=true;
      btn.textContent='正在核对云端保存';
      vault.state.scope='visitor_'+crypto.randomUUID().replaceAll('-','');
      vault.state.studios=[];
      queue.save(vault.state);
    }
    const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('achen-lock'):null;
    if(channel)channel.onmessage=()=>location.reload();
    bar.querySelector('a').onclick=e=>{
      if(queue.dirty()){e.preventDefault();alert('还有内容未同步，请等待同步或先导出并刷新。');return}
      channel?.postMessage('lock');
    };
    const lock=document.createElement('button');
    lock.textContent='锁定';lock.onclick=()=>location.reload();bar.firstChild.after(lock);
    if(!bytes)return;
    status('已解锁 · '+owner.slice(0,6));
    try{await run()}catch{error.textContent='加载失败，请刷新重试'}
  };
}
if(typeof document!=='undefined')start().catch(()=>{
  document.querySelector('#app').innerHTML='<div class="empty">个人空间暂时不可用，<a href="/">重新连接</a></div>';
});

// 独立存储路径和测试口令。仅生成虚构任务，绝不装载个人空间或调用外部模型。
async function checkRestore(app,owner,version,bytes,status){
  app.innerHTML='<section class="vault"><h1>云端同步检查</h1><p>独立测试空间会保存一支虚构团队和一条免费演示任务，然后自动刷新并核对结果。不会修改个人空间。</p><p role="status"></p><button class="primary">开始检查</button><a href="/">返回个人空间</a></section>';
  const out=app.querySelector('[role=status]'),button=app.querySelector('button');
  const key='achen-check-v1';
  const previous=sessionStorage.getItem(key);
  const pause=()=>new Promise(resolve=>setTimeout(resolve,200));
  const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(value))))).join('.');
  async function test(restore){
    button.disabled=true;
    const {pass,hash}=restore?JSON.parse(previous):{pass:crypto.randomUUID()};
    const vault=await unlock(pass,owner,restore?bytes:null);
    const queue=syncQueue(owner,version||'new',vault.seal,status);
    window.AchenCloud={state:vault.state,save:queue.save};
    if(restore&&!vault.state.scope)throw Error();
    await script('/guest.js');
    const read=async()=> (await window.AchenGuest.request()).json();
    const initial=await read();
    if(restore){
      if(await digest(initial.studio)!==hash)throw Error();
      out.textContent='通过 · 刷新后团队名称、主智能体、任务历史、交接记录与汇总均与保存前一致。';
      status('已从云端恢复测试数据');
      button.hidden=true;
      return;
    }
    async function post(payload){
      const {scope,studio}=await read();
      const result=await window.AchenGuest.request({...payload,scope,version:studio.version,requestId:crypto.randomUUID()});
      if(!result.ok)throw Error();
    }
    const leadId=initial.studio.agents[1].id;
    out.textContent='正在修改测试团队并执行本地演示任务…';
    await post({action:'team',teamName:'同步测试团队',leadId});
    await post({action:'missionStart',title:'同步验收',goal:'为虚构跑步营准备签到流程、岗位分工、物资清单、天气预案和复盘表，互审后汇总。',projectId:initial.studio.projects[0].id,leadId,provider:'mock',collaborative:true});
    for(let i=0;i<300;i++){
      await pause();
      const {studio}=await read(),m=studio.missions[0];
      if(m.status==='running'||queue.dirty())continue;
      if(m.status!=='done'||!m.summary||studio.teamName!=='同步测试团队'||studio.leadId!==leadId||
         !studio.rooms.some(r=>r.messages.some(x=>x.kind==='handoff'&&x.missionId===m.id)))throw Error();
      sessionStorage.setItem(key,JSON.stringify({pass,hash:await digest(studio)}));
      location.reload();
      return;
    }
    throw Error();
  }
  function failed(){out.textContent='检查未通过，请查看顶部同步状态。个人数据未改动。'}
  button.onclick=()=>test(false).catch(failed);
  if(previous){sessionStorage.removeItem(key);await test(true).catch(failed)}
}
