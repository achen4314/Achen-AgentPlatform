/* Achen • 账号隔离的智能体工作台。仅视图状态驻留浏览器，业务记录使用服务端版本。 */
(() => {
'use strict';
const $ = (selector,root=document) => root.querySelector(selector);
const app = $('#app'), dialog = $('#modal'), toast = $('#toast');
const guest=window.AchenGuest,cloud=window.AchenCloud;
const esc = x => String(x ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const join = (arr,fn) => arr.map(fn).join('');
const by = (arr,key) => arr.find(x=>x.id===key);
const states = {idle:'空闲',working:'工作中',review:'待审批',break:'休息',offline:'离线'};
const stages = {todo:'待办',doing:'进行中',done:'已完成'};
const icons = {
 walk:'M13 3a1.6 1.6 0 1 0 0 .1M6 12l2-4 4-1 4 5 4 1M12 7l-2 7 5 3 1 5M10 14l-2 5-4 2',
 spark:'M9 5l2 6 6 2-6 2-2 6-2-6-6-2 6-2Zm10-3v6m-3-3h6',
 handoff:'M3 7h17l-5-5m6 15H4l5 5',
 plus:'M5 12h14M12 5v14', team:'M15 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0M16 4a3.5 3.5 0 0 1 0 7M17 14a5 5 0 0 1 5 5v1',
 folder:'M3 5h7l2 2h9v13H3z', open:'M3 19V5h7l2 2h8v3M3 19l3-9h16l-3 9H3',
 down:'M6 9l6 6 6-6', right:'M9 6l6 6-6 6', up:'M6 15l6-6 6 6',back:'M13 6l-6 6 6 6M7 12h13',
 tasks:'M3 6l2 2 3-4M11 6h9M3 12l2 2 3-4M11 12h9M3 18l2 2 3-4M11 18h9',
 chat:'M4 4h16q1 0 1 1v11q0 1-1 1H9l-5 4v-4H3V5q0-1 1-1Z',
 apps:'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 15h7v6h-7z',
 panel:'M3 4h18v16H3zM10 4v16',file:'M5 3h9l5 5v13H5zM14 3v5h5M8 12h8m-8 4h6',
 pause:'M8 5v14M16 5v14',play:'M6 4v16l13-8Z',box:'M3 6h18v4H3zM5 10v10h14V10M10 14h4',
 close:'M6 6l12 12M6 18L18 6',edit:'M16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1 1-5zM14 6l4 4',
 model:'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
 gym:'M2 10v4m3-8v12m3-10v8m-3-4h14m-3-4v8m3-10v12m3-8v4',
 arrow:'M6 18L18 6M7 6h11v11',book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14',
 clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l4 2',
 menu:'M3 5h18M3 12h18M3 19h18',download:'M4 16v4h16v-4M12 3v12m-5-5 5 5 5-5',
 office:'M3 4h18v13H3zM12 17v3m-5 0h10',exit:'M9 4H4v16h5M8 12h13m-5-5 5 5-5 5'
};
const ic = name => name ? '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[name]+'"/></svg>' : '';
const btn = (action,label,icon='',cls='',id='',extra='') => '<button type="button" class="'+cls+'" data-act="'+action+'" data-id="'+esc(id)+'" '+extra+'>'+ic(icon)+label+'</button>';
const iconBtn=(act,title,icon,id='',cls='')=>btn(act,'',icon,'icon '+cls,id,'aria-label="'+title+'" title="'+title+'"');
const link = (href,text,icon,cls='row') => guest&&!href.startsWith('#/')?'':'<a class="'+cls+'" href="'+esc(href)+'">'+ic(icon)+'<span class="clip">'+esc(text)+'</span></a>';
const nowKey = () => Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(36)).join('_');
const when=at=>at ? new Date(at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}) : '';
const pick=(val,options)=>join(Object.entries(options),([v,label])=>'<option value="'+esc(v)+'" '+(val===v?'selected':'')+'>'+esc(label)+'</option>');
const empty=msg=>'<div class="empty">'+esc(msg)+'</div>';
const roleName={owner:'管理员',developer:'开发者',member:'学员',viewer:'观察员'};
const mark='<a class="mark" href="#/team"><img src="/achen.svg" alt="">ACHEN <span style="font-weight:500;letter-spacing:0">Agent</span></a>';
let data, models, user, writable, selected, mode='office', page, key, sceneEnd, timer, pending=false;
let paused=matchMedia('(prefers-reduced-motion:reduce)').matches, panel='team', projectOpen=true, historyOpen=false, tasksOpen=false;
let editState, target='', taskFilter='', lastAttempt;
const drafts=new Map();
const active=()=>data.agents.filter(a=>!a.archived);
const agent=id=>by(data.agents,id);
const selectedAgent=()=>agent(selected)||active()[0];
const project=id=>by(data.projects,id);
const currentRoom=()=>page==='chat'?by(data.rooms,key):null;
const roomsOf=id=>data.rooms.filter(r=>r.projectId===id);
const last=r=>r.messages.at(-1);
const recent=()=>[...data.rooms].sort((a,b)=>(last(b)?.at||'').localeCompare(last(a)?.at||''));
const workingId=()=>data.missions.find(m=>m.status==='running')?.activeId;
const activeIds=m=>m?.status==='running'?(m.activeIds||[m.activeId]):[];
const status=a=>{
  const value=activeIds(currentMission()).includes(a.id)?'working':a.status;
  return '<span class="state '+value+'">'+states[value]+'</span>';
};
const face=(a,cls='')=>'<img class="portrait '+cls+(a.avatar?' custom':'')+'" alt="" src="'+esc(a.avatar||StudioArt.avatar(a.look))+'">';
const modelName=id=>by(models,id)?.name.replace('Mock · ','本地模拟 · ')||'模型不可用';
const write=(...args)=>writable?btn(...args):'';
const unread=n=>n?'<span class="count">'+n+'</span>':'';
const msgError=e=>e.message==='Failed to fetch'?'网络连接失败，请检查服务后重试。':e.message;
function notice(text){
  clearTimeout(timer);toast.textContent=text;toast.hidden=false;
  timer=setTimeout(()=>toast.hidden=true,3100);
}
function showError(e){
  const box=dialog.open?$('.err',dialog):$('.err',app);
  if(box){box.textContent=msgError(e);box.scrollIntoView({block:'nearest'});}
  else notice(msgError(e));
}
async function request(payload){
  const res=guest?await guest.request(payload?{...payload,scope}:undefined):
    await fetch('/api/marvis/studio',payload?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,scope})}:{cache:'no-store'});
  if(res.status===401){location.replace('/marvis.html');throw Error('请先登录');}
  const out=await res.json();
  if(out.code==='SCOPE_MISMATCH'||(scope&&out.scope&&scope!==out.scope)){location.reload();throw Error('登录账号已切换');}
  if(!res.ok)throw Object.assign(Error(out.error||'暂时无法保存'),{code:out.code});
  return out;
}
function accept(out){
  keyInfo=out.deepseek||{};
  keySource=out.deepseek?.source||'';
  data=out.studio;models=out.models;user=out.user;writable=user.role!=='viewer';
  if(!active().some(a=>a.id===selected))selected=active()[0]?.id;
}
async function save(body){
  if(pending)throw Error('正在保存，请稍候');
  pending=true;
  const signature=JSON.stringify(body);
  if(lastAttempt?.signature!==signature)lastAttempt={signature,requestId:nowKey()};
  const payload={...body,requestId:lastAttempt.requestId,version:data.version};
  const host=dialog.open?dialog:app;
  const submit=host.querySelector('button[type=submit]');
  const label=submit?.textContent;
  if(submit){submit.disabled=true;submit.textContent=body.action==='send'?'回复中…':'保存中…';}
  try{
    let out;
    try{out=await request(payload);}
    catch(e){
      if(e.code==='VERSION_CONFLICT'){
        const previous=data,fresh=await request();
        accept(fresh);
        const before=by(previous.missions,body.id),now=by(data.missions,body.id);
        if(body.action==='missionStart'||body.action==='missionResume'){
          lastAttempt=null;
          if(body.action==='missionStart'){
            draftMission={...body,allowExternal:false};
            missionForm();
          }else if(now)missionDetail(now);
          else {dialog.close();render();}
          throw Error('其他窗口已更新工作台，请重新核对成员、任务和本轮授权。');
        }
        if(before&&now&&before.attempt===now.attempt&&(
          (body.action==='missionStop'&&now.status==='running')||
          (body.action==='missionEdit'&&now.title===before.title&&now.goal===before.goal))){
          const saved=await request({...payload,version:data.version});
          accept(saved);lastAttempt=null;return saved;
        }
        // 不让旧编辑器在第二次提交时借用新版本号覆盖别人刚改过的记录。
        const kind=body.action==='remove'?body.kind:body.action;
        const list=({agent:'agents',file:'files',task:'tasks',project:'projects',memory:'memories',room:'rooms',handoff:'tasks',missionEdit:'missions'})[kind];
        if(body.id&&list&&JSON.stringify(by(previous[list],body.id))!==JSON.stringify(by(data[list],body.id))&&submit?.isConnected){
          const f=submit.form;
          if(f){
            f.dataset.stale='true';
            const del=$('[data-act="remove"]',f);
            if(del)del.disabled=true;
            if(host===dialog)dialog.addEventListener('close',()=>{if(page!=='edit')render();},{once:true});
            throw Error('这条记录已在其他窗口更新。请复制需要保留的修改，退出编辑后重新打开，以查看最新内容。');
          }
        }
        if(!dialog.open && page!=='edit')render();
        throw Error('另一个页面已保存改动。请核对内容后再提交。');
      }
      if(e.code!=='EXTERNAL_CONFIRM'||body.action!=='send')throw e;
      if(!confirm('将向所选外部模型发送本次问题、此会话中该成员与同一供应商最近最多 4 轮外部问答、工牌、角色记忆和项目简介，可能产生费用。确认发送？'))throw Error('已取消外部调用，草稿已保留。');
      out=await request({...payload,allowExternal:true});
    }
    accept(out);lastAttempt=null;return out;
  } finally{
    pending=false;
    if(submit){submit.disabled=submit.form?.dataset.stale==='true';submit.textContent=label;}
  }
}
const go=route=>{closePanels();dialog.close();if(location.hash==='#/'+route)routeChanged();else location.hash='/'+route;};
function closePanels(){document.body.classList.remove('menuOpen','props');}
function projectHref(p){const r=roomsOf(p.id).find(x=>x.main);return r?'#/chat/'+r.id:'#/projects';}
function rail(){
  const nav=(act,icon,title,opened,isActive=false,add='')=>btn(act,'<span class="clip">'+title+'</span>'+add+(opened==null?'':ic(opened?'down':'right')),icon,'nav'+(isActive?' active':''),'','title="'+title+'"');
  const p=currentRoom()?.projectId;
  return '<div class="pair brand">'+mark+iconBtn('fold','折叠或展开导航','panel','','desktop')+iconBtn('dismiss','收起导航','close','','mobile')+'</div>'+
    (writable?btn('newRoom','<span>新会话</span>','plus','nav new','','title="新会话"'):'')+
    nav('team','team','智能体团队',null,['team','edit','warehouse'].includes(page))+
    nav('missions','spark','团队任务',null,page==='missions',data.missions.some(m=>m.status==='running')?'<span class="runDot"></span>':'')+
    nav('projects','folder','项目',projectOpen,!!p||page==='projects')+
    (projectOpen?'<div class="branches">'+join(data.projects,x=>link(projectHref(x),x.name,'folder',p===x.id?'active':''))+write('addProject','新建项目','plus','muted')+'</div>':'')+
    nav('tasks','tasks','工作台',tasksOpen,page==='tasks')+
    (tasksOpen?'<div class="branches">'+link('#/tasks','全部任务','tasks')+link('/workbench#/plans','我的训练计划','book')+'</div>':'')+
    nav('history','chat','会话记录',historyOpen,page==='history'||(page==='chat'&&!p),unread(data.rooms.reduce((n,r)=>n+r.unread,0)))+
    (historyOpen?'<div class="branches">'+join(recent().slice(0,5),r=>link('#/chat/'+r.id,r.name,'chat'))+link('#/history','全部会话','clock')+'</div>':'')+
    nav('apps','apps','应用中心',null,page==='apps')+link('/workbench','学员工作台','gym','nav')+
    btn('assistant',face(active()[0])+'<span class="buddyName">消息与助手</span>'+unread(data.rooms.reduce((s,x)=>s+x.unread,0)),'','buddy','','aria-label="消息与助手" title="消息与助手"')+
    '<div class="profile"><div class="identity">'+btn('me','<span class="self">'+esc(user.name.slice(0,1))+'</span><div class="grow"><b class="clip">'+esc(user.name)+'</b><small>个人空间</small></div>'+ic('up'),'','full','','title="个人空间"')+'</div></div>';
}
function badge(a,live=false){
  const meta=[['模型',modelName(a.modelId)],['语言风格',a.style||'未填写'],['Skills',a.skills.join('、')||'未分配']];
  return '<article class="badge" '+(live?'':'tabindex="0" role="button" data-act="details" aria-label="查看成员记忆与项目关系"')+'><div class="ribbon"><span>ACHEN AGENT</span><span>智能体工牌</span></div><div class="badgeBody"><div class="badgePerson">'+face(a)+'<strong>'+esc(a.name||'新成员')+'</strong><span>'+esc(a.role||'角色待定')+'</span>'+status(a)+'</div><dl>'+join(meta,([name,v])=>'<dt>'+name+'</dt><dd title="'+esc(v)+'">'+esc(v)+'</dd>')+'</dl><div class="code"><span class="bars"></span>LV · '+String(a.serial).padStart(3,'0')+'</div></div></article>';
}
// 本机与访客版共用调度器和状态结构，视图只订阅已经保存的进度。
let keyInfo={},keySource='', draftMission, focusedMission='';
const missionById=id=>by(data.missions,id);
const currentMission=()=>data.missions.find(m=>m.status==='running')||missionById(focusedMission)||data.missions[0];
const stageNames={plan:'拆解目标',work:'执行分工',review:'交叉检查',revise:'修订成果',summary:'汇总成果',done:'已交付'};
const missionStates={done:'已交付',failed:'执行失败',interrupted:'执行中断',stopped:'已停止'};
const providerName=m=>m.provider==='deepseek'?'DeepSeek Flash':'本地演示';
const progressText=m=>m.status==='running'?stageNames[m.phase]:missionStates[m.status];
const sampleGoal='为虚构的周末跑步训练营制定完整方案，包括招募文案、签到流程、人员分工、物资清单、天气预案和复盘表。请互审后修订，保留时间地点和人数待填项。';
const missionSettings=()=>user.role==='owner'?btn('deepseek','DeepSeek 设置','model','outline'):'';
const localKeyPage=()=>['localhost','127.0.0.1','[::1]'].includes(location.hostname);
function teamSettings(){
  const people=active().filter(onDuty);
  if(!people.length)return notice('请先在成员工牌将至少一位成员设为在岗。');
  form('编辑团队','team',input('teamName','团队名称',data.teamName,48,true)+
    select('leadId','默认主智能体',data.leadId,optionsFor(people))+
    '<p class="hint">修改后用于新任务，正在执行的任务保留原来的主智能体。</p>'+missionSettings());
}
function deepseekSettings(){
  if(user.role!=='owner')return;
  if(!guest&&!localKeyPage())return modal('DeepSeek 设置','<p class="copy">请在运行服务的电脑上通过本机地址配置和使用密钥。</p>');
  const source=({vault:'个人空间密钥',keychain:'已存于 Mac 钥匙串',temporary:'已临时配置',server:'服务端已配置'})[keySource]||'未配置';
  const durable=!guest&&keyInfo.canRemember;
  const hint=cloud?'保存后，密钥会随个人空间加密同步。浏览器直连 DeepSeek，费用由你的账户承担。确认顶部已同步后再关闭。':guest?'仅使用你自己的 Key，费用由你的 DeepSeek 账户承担。密钥仅保存在本页内存，调用时由浏览器直连 api.deepseek.com。刷新或关闭页面后需要重新输入。':
    durable?'勾选后保存在这台 Mac 的登录钥匙串，按工作区和账号隔离，重新登录或重启服务后仍可用。取消勾选可仅本次使用。':
    '当前仅支持临时使用，退出登录或服务重启后失效。永久保存需要在 Mac 上安装命令行开发工具并解锁登录钥匙串。';
  modal('DeepSeek 设置','<form id="keyForm" class="form" autocomplete="off" method="dialog">'+
    '<div class="line">'+ic('model')+'<b>DeepSeek Flash</b><span class="pill">'+source+'</span></div>'+
    '<label class="field">你的 DeepSeek API Key<input type="password" name="credential" required maxlength="258" autocomplete="new-password" spellcheck="false" placeholder="只粘贴密钥，不加 Bearer 前缀"></label>'+
    (durable?'<label class="check"><input type="checkbox" name="remember" checked>保存在本机钥匙串'+(keyInfo.remembered?'（替换已保存的密钥）':'')+'</label>':'')+
    '<p class="hint">'+hint+' 保存只检查格式，不会发起付费验证。</p>'+
    '<div class="dialogFoot">'+(cloud&&keySource?btn('forgetKey','删除个人密钥','','danger'):keySource==='temporary'?btn('forgetKey','清除临时密钥','','danger'):'')+
    (keyInfo.remembered?btn('eraseKey','删除钥匙串密钥','','danger'):'')+
    btn('close','取消','','outline')+'<button type="submit" class="primary">'+(cloud?'加密保存':guest?'在本页使用':'保存设置')+'</button></div></form>');
}
async function setKey(f,forget=false){
  if(pending)return;
  if((!guest&&!localKeyPage())||user.role!=='owner')throw Error('仅限所有者在本机设置密钥。');
  const field=f?.elements.credential;
  const body=field?{key:field.value.trim(),remember:!!f.elements.remember?.checked,scope}:{clear:true,forget,scope};
  if(field)field.value='';
  pending=true;
  try{
    const res=guest?await guest.configure(body):await fetch('/api/marvis/studio/deepseek',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const out=await res.json();
    if(res.status===401||out.code==='SCOPE_MISMATCH')return location.reload();
    if(!res.ok)throw Error(out.error||'未能设置，请稍后重试。');
    keySource=out.source;
    accept(await request());
    dialog.close();render();
    if(draftMission)missionForm();
    notice(cloud?(field?'已配置，请查看顶部同步状态。':'已清除，请等待同步完成。'):field?(body.remember?'已保存在 Mac 登录钥匙串。':'已临时配置，首次调用后才能验证。'):(forget?'已删除本机保存的密钥。':'临时密钥已清除。'));
  }finally{pending=false;}
}
function missionForm(copy){
  if(data.missions.some(m=>m.status==='running'))return watchMission(currentMission());
  const projects=data.projects.filter(p=>actors(p).length>=2);
  if(!projects.length)return modal('下达任务','<p>需要一个至少有两位在岗成员的项目。</p>'+btn('addProject','新建项目','plus','primary mt'));
  const draft=copy||draftMission||{};
  const lead=draft.leadId||data.leadId;
  const p=by(projects,draft.projectId)||projects.find(p=>p.agentIds.includes(lead))||projects[0];
  const options=Object.fromEntries(projects.map(p=>[p.id,p.name]));
  const provider=keySource?(draft.provider||'deepseek'):'mock';
  modal('下达团队任务','<form id="missionForm" class="form">'+
    '<div class="pair"><div class="line grow" id="leadIntro"></div>'+btn('sampleMission','填入示例','spark','outline')+'</div>'+
    area('goal','交给主智能体',draft.goal||'',4000,true,4,'一句话说明目标、限制和你希望收到的成果')+
    '<div class="two">'+select('projectId','所属项目',p.id,options)+select('leadId','主智能体',lead,optionsFor(actors(p)))+'</div>'+
    '<details class="missionOptions"><summary>'+ic('right')+'<span id="teamCount"></span></summary>'+
      input('title','任务名称（选填）',draft.title||'',120,false,'默认取目标首行，可随时改名')+
      '<p class="hint">选择 1 至 5 位候选成员，主智能体根据角色分配工作。</p><div class="chips" id="workerList"></div></details>'+
    '<div class="pair wrap">'+select('provider','执行模型',provider,{mock:'本地演示 · 无费用',...(keySource?{deepseek:'DeepSeek Flash'}:{})})+missionSettings()+'</div>'+
    '<p id="mockNote" class="hint">免费演示使用本地模板，按目标拆解、并行执行、双人互审和修订。'+(keySource?'':'点击「DeepSeek 设置」可使用自己的密钥。')+'</p>'+
    '<div id="budget" class="budget">'+select('maxCalls','本轮调用上限',String(draft.maxCalls||16),{6:'6 次 · 最多 1 项',12:'12 次 · 最多 4 项',16:'16 次 · 最多 6 项',20:'20 次 · 最多 8 项',28:'28 次 · 最多 12 项'})+
    '<p class="hint">主智能体按目标复杂度分工，最多 3 人并行。预留两次互审、必要的修订和最终汇总。按实际调用计费。</p></div>'+
    '<label id="consent" class="check consent"><input name="allowExternal" type="checkbox"><span>同意将任务目标、成员姓名、角色、技能、风格、成果及互审意见发给 DeepSeek，最多 <b id="callLimit"></b> 次，费用由我的账号承担。请勿填写真实学员资料。</span></label>'+
    '<div class="dialogFoot">'+btn('close','取消','','outline')+'<button type="submit" class="primary">开始执行</button></div></form>');
  const f=$('#missionForm'),els=f.elements;
  const workers=()=>{
    const list=actors(project(els.projectId.value)).filter(a=>a.id!==els.leadId.value);
    const main=agent(els.leadId.value);
    $('#leadIntro').innerHTML=face(main,'smallPic')+'<b class="clip">'+esc(main.name)+' · 主智能体</b>';
    const valid=draft.workerIds?.filter(k=>list.some(a=>a.id===k));
    $('#workerList').innerHTML=join(list,(a,i)=>'<label class="check"><input type="checkbox" name="workerIds" value="'+a.id+'" '+((valid?.length?valid.includes(a.id):i<5)?'checked':'')+'>'+esc(a.name)+'</label>');
    count();
  };
  function count(){
    els.allowExternal.checked=false;
    $('#teamCount').textContent='名称与分工 · '+f.querySelectorAll('[name=workerIds]:checked').length+' 位候选成员';
  }
  function selectProvider(){
    const real=els.provider.value==='deepseek';
    $('#consent').hidden=!real;els.allowExternal.checked=false;els.allowExternal.required=real;
    $('#budget').hidden=!real;$('#callLimit').textContent=els.maxCalls.value;
    $('#mockNote').hidden=real;
  }
  els.projectId.onchange=()=>{els.leadId.innerHTML=pick(lead,optionsFor(actors(project(els.projectId.value))));workers();};
  els.leadId.onchange=workers;
  $('#workerList').onchange=count;
  els.provider.onchange=selectProvider;
  els.maxCalls.onchange=selectProvider;
  els.goal.oninput=()=>{els.allowExternal.checked=false;};
  workers();selectProvider();
  els.goal.focus();
}
function readMission(f){
  const fd=new FormData(f);
  const b={...Object.fromEntries(fd),workerIds:fd.getAll('workerIds'),allowExternal:fd.has('allowExternal'),collaborative:true,maxCalls:Number(fd.get('maxCalls'))};
  if(!b.title.trim())delete b.title;
  return b;
}
async function startMission(f){
  const b=readMission(f);
  if(!b.workerIds.length||b.workerIds.length>5)throw Error('请在「名称与分工」中勾选 1 至 5 位成员。');
  const out=await save({action:'missionStart',...b});
  draftMission=null;
  watchMission(missionById(out.id));
}
function watchMission(m){
  if(!m)return;
  focusedMission=m.id;panel='mission';selected=m.leadId;
  go('team/'+m.leadId+'?mode='+mode);
}
function missionBar(){
  const m=currentMission();
  if(!m)return '';
  const live=m.status==='running', actor=agent((live&&m.activeId)||m.leadId);
  const workers=activeIds(m).map(agent).filter(Boolean);
  const subtitle=live?stageNames[m.phase]+' · '+workers.map(a=>a.name).join('、'):m.error||m.title;
  const count=m.steps.filter(x=>x.result).length;
  return '<div class="missionBar '+esc(m.status)+'">'+(workers.length>1?'<div class="workingFaces">'+join(workers,a=>face(a,'smallPic'))+'</div>':face(actor,'smallPic'))+
    '<div class="grow" aria-live="polite"><div class="line"><b class="clip">'+esc(live?m.title:progressText(m))+'</b><small>'+providerName(m)+'</small></div><span class="clip">'+esc(subtitle)+'</span></div>'+
    (live&&m.steps.length?'<span class="metric">'+count+' / '+m.steps.length+'</span>':'')+
    (live?write('missionStop','停止','','outline',m.id):'')+
    btn('missionDetail',m.status==='done'?'查看成果':live?'进度':'详情','','outline',m.id)+'</div>';
}
function missionReview(m,small=false){
  if(!m.collaborative)return '';
  const live=m.status==='running',phase=live?m.phase:m.status==='done'?'done':null;
  const phases=['plan','work','review','revise','summary'];
  const flow='<div class="progressPhases">'+join(phases,(key,i)=>{
    const cls=phase===key?'here':phase==='done'||phases.indexOf(phase)>i?'passed':'';
    return '<span class="'+cls+'">'+['拆解','执行','互审','修订','汇总'][i]+'</span>';
  })+'</div>';
  const stats=[m.steps.length+' 项分工',m.reviews.length+' 份互审',m.steps.filter(t=>t.revisedAt).length+' 项修订'];
  const focus=activeIds(m).map(id=>agent(id).name).join('、');
  const detail=live?(focus+' · '+progressText(m)):stats.join('　');
  const reviews=join(m.reviews,r=>'<article class="peer"><div class="line">'+face(agent(r.agentId),'smallPic')+
    '<b>'+esc(agent(r.agentId).name)+'</b><small>复核意见</small></div><p>'+esc(r.comment)+'</p>'+
    (small?'':join(r.changes,c=>'<p class="suggestion"><b>第 '+(c.index+1)+' 项 · '+esc(m.steps[c.index].title)+'</b><br>'+esc(c.instruction)+'</p>'))+'</article>');
  return flow+'<p class="flowCaption">'+esc(detail)+'</p>'+(small&&phase!=='review'&&phase!=='revise'?'':reviews);
}
function missionSteps(m,small=false){
  return '<div class="missionSteps">'+join(m.steps,(s,i)=>{
    const member=agent(s.agentId),t=by(data.tasks,s.taskId);
    const busy=m.status==='running'&&(m.activeIndexes?m.activeIndexes.includes(i):s===m.steps.find(x=>!x.result));
    const needsEdit=m.reviews?.some(r=>r.changes.some(c=>c.index===i));
    const state=busy?(m.phase==='revise'?'修订中':'执行中'):s.revisedAt?'已修订':needsEdit?'待修订':s.result?'已提交':'待处理';
    const deps=s.dependsOn?.length?'衔接第 '+s.dependsOn.map(v=>v+1).join('、')+' 项':'';
    const title=t?.title||s.title;
    const edited=s.result&&t&&(title!==s.title||t.instruction!==s.instruction);
    return '<article class="step '+(busy?'executing':s.result?'delivered':'')+'"><div class="line">'+face(member,'smallPic')+
      '<div class="grow"><b>'+(i+1)+'. '+esc(title)+'</b><div><small>'+esc(member.name)+' · '+state+(deps&&!small?' · '+deps:'')+'</small></div></div>'+
      (!small&&t&&writable?iconBtn('taskEdit','编辑子任务 '+(i+1),'edit',s.taskId):'')+'</div>'+
      (small?'':'<p class="hint">'+esc(t?.instruction||s.instruction)+'</p>'+
        (edited?'<p class="hint">看板已编辑。交付时的任务为「'+esc(s.title)+'」，要求为「'+esc(s.instruction)+'」。</p>':''))+
      (s.note&&!small?'<p class="stepNote">'+esc(s.note)+'</p>':'')+
      (s.revisedAt&&!small?'<details data-draft="old'+i+'"><summary>'+ic('right')+'查看原稿</summary><div class="report">'+StudioReport.render(s.originalResult)+'</div></details>':'')+
      (s.result&&!small?'<details data-draft="result'+i+'"><summary>'+ic('right')+(s.revisedAt?'查看修订稿':'查看提交内容')+'</summary><div class="report">'+StudioReport.render(s.result)+'</div></details>':'')+'</article>';
  })+'</div>';
}
function missionSide(){
  const m=currentMission();
  if(!m)return '';
  return '<div class="missionSide"><div class="pair"><span class="pill">'+progressText(m)+'</span><small>'+providerName(m)+'</small></div>'+
    '<h2>'+esc(m.title)+'</h2><small>'+esc(agent(m.leadId).name)+' · 主智能体</small>'+
    (m.error?'<p class="err">'+esc(m.error)+'</p>':'')+
    missionReview(m,true)+(m.steps.length?missionSteps(m,true):'<p class="hint">'+(m.status==='running'?'主智能体正在分解目标，选择执行成员。':'尚未产生分工。')+'</p>')+
    btn('missionDetail',m.summary?'查看完整成果':'任务详情','file','primary full',m.id)+link('#/missions','全部团队任务','tasks')+'</div>';
}
function missionList(){
  return header('团队任务',write('missionNew','下达任务','plus','primary'),'主智能体指令与团队交付')+
    '<div class="stack">'+(join(data.missions,m=>'<article class="item card missionItem"><div class="pair"><h3 class="grow">'+esc(m.title)+'</h3><span class="pill">'+progressText(m)+'</span></div>'+
      '<small>'+esc(project(m.projectId)?.name)+' · '+esc(agent(m.leadId).name)+' · '+providerName(m)+' · '+esc(new Date(m.createdAt).toLocaleString('zh-CN'))+'</small><p class="brief">'+esc(m.goal)+'</p>'+
      '<div class="line wrap">'+btn('missionDetail',m.summary?'查看成果':'详情','file','primary',m.id)+write('missionEdit','编辑','edit','outline',m.id)+
      (m.status==='running'?btn('watchMission','回到现场','play','outline',m.id):write('repeatMission','重新发起','play','outline',m.id))+'</div></article>')||
      empty('在「下达任务」里写下目标，主智能体会分工、跟进并汇总成果。'))+'</div>';
}
function missionDetail(m){
  const live=m.status==='running';
  const room=data.rooms.find(r=>r.messages.some(v=>v.missionId===m.id));
  modal(m.title,'<div class="missionDetail" data-mission="'+m.id+'"><div class="pair wrap"><span class="pill">'+progressText(m)+'</span>'+
    '<small>'+esc(agent(m.leadId).name)+' · '+providerName(m)+(m.provider==='deepseek'?' · 已发起 '+m.calls+' 次 · 已回报 '+m.tokens+' tokens':'')+'</small></div>'+
    '<p class="copy">'+esc(m.goal)+'</p>'+(m.originalGoal!==m.goal?'<p class="hint">本次原始指令为「'+esc(m.originalGoal)+'」。修改后的目标仅用于重新发起。</p>':'')+
    (m.error?'<p class="err">'+esc(m.error)+'</p>':'')+
    (m.summary?'<div class="pair wrap"><h3>主智能体汇总</h3><div class="line wrap">'+
      (room&&!workingId()?btn('missionReplay','回放协作','play','outline',m.id):'')+
      btn('downloadMission','导出 Markdown','download','outline',m.id)+'</div></div><section class="report">'+StudioReport.render(m.summary)+'</section>':'')+
    '<h3>执行与交接</h3>'+missionReview(m)+(m.steps.length?missionSteps(m):'<p class="hint">'+(live?'正在拆解目标…':'暂无分工')+'</p>')+
    (room?link('#/chat/'+room.id,'查看项目群与回放','chat','row'):'')+
    '<div class="dialogFoot">'+write('missionEdit','编辑任务','edit','outline',m.id)+
    (live?write('missionStop','停止任务','','danger',m.id):
      (m.status!=='done'&&m.originalGoal===m.goal?write('missionResume','继续执行','play','primary',m.id):'')+
      write('repeatMission','重新发起','plus','outline',m.id))+'</div></div>');
}
function missionEdit(m){
  form('编辑团队任务','missionEdit',input('title','任务名称',m.title,120,true)+
    (m.status==='running'?'<p class="hint">可随时改名。修改目标前请先停止当前执行。</p>':
      area('goal','任务目标',m.goal,4000,true,5)+'<p class="hint">历史成果与原始指令保留。修改目标后可重新发起。</p>'),m.id);
}
function downloadMission(m){
  const body=['# '+m.title,m.originalGoal,'## 主智能体汇总',m.summary,'## 协作记录',
    ...(m.reviews||[]).flatMap(r=>['### 互审 · '+agent(r.agentId).name,r.comment,...r.changes.map(c=>'第 '+(c.index+1)+' 项 · '+c.instruction)]),
    ...m.steps.flatMap((s,i)=>['### '+(i+1)+'. '+s.title+' · '+agent(s.agentId).name,s.instruction,
      ...(s.revisedAt?['#### 原稿',s.originalResult,s.originalNote,'#### 修订稿']:[]),s.result,s.note])].join('\n\n');
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([body],{type:'text/markdown;charset=utf-8'}));
  a.download=m.title.slice(0,80).replace(/[\\/:*?"<>|]/g,'_')+'.md';
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

function teamSide(){
  const a=selectedAgent();
  const tabs='<h3>团队</h3>'+btn('tabTeam','智能体管理','','nav '+(panel==='team'?'active':''))+(currentMission()?btn('tabMission','团队任务进度','spark','nav '+(panel==='mission'?'active':'')):'')+btn('tabModel','模型与工具','','nav '+(panel==='models'?'active':''));
  if(panel==='mission'&&currentMission())return tabs+missionSide();
  if(panel==='models')return tabs+missionSettings()+'<div class="section">对话模型</div>'+join(models,m=>'<div class="item card"><b>'+esc(modelName(m.id))+'</b><br><small>'+(m.available?(m.provider==='mock'?'本地可用':'已配置'):'暂不可用')+'</small></div>')+
    '<div class="section">工作台工具</div>'+link('/workbench#/knowledge','知识检索','book')+link('#/tasks','任务跟踪','tasks')+(user.role!=='member'?link('/marvis.html#/models','模型控制台','model')+link('/marvis.html#/tools','体育工具','gym'):'')+'<p class="hint">在成员工牌中切换对话模型。外部模型须在发送前确认。</p>';
  return tabs+badge(a)+write('edit','编辑成员','','outline full',a.id)+
    '<div class="separator"></div>'+btn('memory','记忆管理'+ic('panel'),'file','row',a.id)+btn('relations','项目关系'+ic('panel'),'folder','row',a.id)+
    write('talk','发起会话','chat','row',a.id);
}
function memberRow(a){
  return btn('select',face(a)+'<span class="grow"><strong class="clip">'+esc(a.name)+'</strong><span class="clip muted">'+esc(a.role)+'</span></span>'+status(a),'','member '+(a.id===selected?'chosen':''),a.id,'aria-pressed="'+(a.id===selected)+'" title="'+esc(a.name+' · '+a.role)+'"');
}
function header(title,actions='',sub=''){
  return '<div class="pair top"><div class="grow"><h1>'+esc(title)+'</h1>'+(sub?'<div class="muted">'+esc(sub)+'</div>':'')+'</div>'+actions+'</div>';
}
function team(){
  const list=active(),num=Math.floor(list.findIndex(a=>a.id===selected)/8);
  return '<div class="pair top teamHead"><div class="line grow"><h1 class="clip" title="'+esc(data.teamName)+'">'+esc(data.teamName)+'</h1>'+
    (writable?iconBtn('teamEdit','编辑团队名称和主智能体','edit'):'')+'</div>'+
    write('addAgent','新增成员','','outline')+write('missionNew','下达任务','spark','primary')+'</div>'+
    (guest?'<div class="visitorLine"><div class="grow"><b>'+(cloud?'个人工作台':'访客工作台')+'</b><small>'+(cloud?'团队、项目和任务加密同步':guest.temporary?'存储不可用，刷新前请导出':'任务仅保存在本标签页')+'</small></div>'+
      (keySource?btn('deepseek','已配置个人 Key','model','outline'):btn('deepseek','使用自己的 Key','model','outline'))+'</div>':'')+
    '<div id="missionBar">'+missionBar()+'</div>'+
    '<div class="pair wrap"><div class="label"><h2>工作场景</h2><small>'+list.length+' 位成员</small></div><div class="line controls">'+
    btn('mode',mode==='office'?'健身房':'办公室',mode==='office'?'gym':'office')+btn('pause',paused?'继续动画':'暂停动画')+btn('warehouse','智能体仓')+'</div></div>'+
    '<section class="scenePanel '+(list.length>6?'largeTeam':'')+'"><div id="scene"></div><div id="sceneActions">'+sceneActions()+'</div></section><div id="sceneNews">'+sceneNews()+'</div>'+(list.length>8?'<div class="centered">'+join(Array.from({length:Math.ceil(list.length/8)}),(_,i)=>btn('select','第 '+(i+1)+' 组','',i===num?'active':'',list[i*8].id))+'</div>':'')+
    '<div class="pair"><h2>团队成员</h2><small class="guide">双击角色或工牌查看记忆与项目关系</small>'+btn('props','查看工牌','panel','mobile contextBtn')+'</div><div class="members">'+join(list,memberRow)+'</div>';
}
// 场景由个人工牌和已保存的会话驱动。舞台动作永远不直接修改任务。
let roaming=true,shownIds=[],nextEvent,scope,stream,latestVersion=0,updateTimer,syncing=false;
const onDuty=a=>a&&!a.archived&&!['offline','break'].includes(a.status);
const actors=r=>r.agentIds.map(agent).filter(onDuty);
const optionsFor=list=>Object.fromEntries(list.map(a=>[a.id,a.name+' · '+a.role]));
const transferable=t=>!!(t.projectId&&t.status!=='done'&&missionById(t.missionId)?.status!=='running'&&onDuty(agent(t.agentId))&&project(t.projectId)?.agentIds.includes(t.agentId));
function eventFor(r,m){
  if(!r||!m?.eventId)return null;
  const [one,two]=r.messages.filter(x=>x.eventId===m.eventId);
  if(!one||!two)return null;
  return {id:m.eventId,roomId:r.id,fromId:one.agentId,toId:two.agentId,kind:m.kind,first:one.text,second:two.text,missionId:m.missionId};
}
function eventById(id){
  if(!id)return null;
  for(const r of data.rooms){
    const e=eventFor(r,r.messages.find(m=>m.eventId===id));
    if(e)return e;
  }
}
// 实时与回放使用同一批群聊记录。回放只排动画，不提交任务或调用模型。
function missionEvents(room,match){
  const played=new Set(),events=[];
  for(const msg of room.messages){
    if(!msg.missionId||!match(msg))continue;
    if(msg.eventId){
      if(!played.has(msg.eventId))events.push(eventFor(room,msg));
      played.add(msg.eventId);
    }else if(msg.agentId!==missionById(msg.missionId)?.leadId){
      events.push({kind:'handoff',single:true,toId:msg.agentId,second:msg.text,roomId:room.id});
    }
  }
  return events.filter(Boolean);
}
function replayMission(m){
  if(workingId())return notice('当前正在执行团队任务，完成后可回放。');
  const events=data.rooms.flatMap(r=>missionEvents(r,msg=>msg.missionId===m.id));
  const cast=[...new Set(events.flatMap(e=>[e.fromId,e.toId]).filter(Boolean))];
  if(!events.length||cast.some(id=>!agent(id)||agent(id).archived))throw Error('部分角色或记录已归档，请在项目群查看原文。');
  nextEvent={events,cast,leadId:m.leadId,title:m.title};
  watchMission(m);
}
function sceneActions(){
  const a=selectedAgent();
  const hint=mode==='gym'?'点器械旁的哑铃可调整动作':'点空地让成员走过去，或直接拖动人物';
  return '<div class="stageTools"><div class="whoNow">'+face(a)+'<div class="grow"><b class="clip">'+esc(a.name)+'</b><small class="clip">'+esc(a.role)+'</small></div></div>'+
    '<div class="sceneOps">'+btn('walk','走动','walk','outline',a.id,'title="走到前排，再点一次返回"')+
    (mode==='gym'?btn('gear','器械','gym','outline',a.id):currentMission()?.status==='running'?btn('tabMission','分工','tasks','outline'):btn('ambient',roaming?'漫游中':'已驻足','spark',roaming?'lit':'outline','','aria-pressed="'+roaming+'" title="开关空闲成员的自动走动和问候"'))+
    write('exchange','交流','chat','outline')+write('handoff','交接','handoff','primary')+'</div></div>'+
    '<div class="stageNote"><span>'+hint+'</span><span id="liveState" class="liveState" role="status"></span></div>';
}
function sceneNews(){
  const r=recent().find(r=>r.messages.length&&last(r).agentId);
  if(!r)return '';
  const m=last(r),e=eventFor(r,m);
  return '<div class="stageNews">'+face(agent(m.agentId),'smallPic')+
    '<a class="grow" href="#/chat/'+r.id+'"><b class="clip">'+esc(project(r.projectId)?.name||r.name)+' · '+esc(e?(e.kind==='handoff'?'任务交接':'成员交流'):agent(m.agentId).name)+'</b>'+
    '<span class="clip">'+esc(Array.from(m.text).slice(0,120).join(''))+'</span></a>'+btn('replay',e?'回放':'看气泡','play','outline',m.id)+'</div>';
}
function refreshStrip(){
  const tools=$('#sceneActions');
  if(!tools)return;
  tools.innerHTML=sceneActions();
  $('#sceneNews').innerHTML=sceneNews();
  pingLabel();
}
function draw(ev){
  sceneEnd?.();
  const list=active(),offset=Math.floor(list.findIndex(a=>a.id===selected)/8)*8;
  const seats=list.slice(offset,offset+8);
  const mission=currentMission();
  if(mission?.status==='running'||ev?.cast){
    const cast=ev?.cast||[mission.leadId,...mission.workerIds];
    for(const id of cast){
      if(!agent(id)||agent(id).archived||seats.some(a=>a.id===id))continue;
      if(seats.length===8)seats.splice(seats.findLastIndex(a=>!cast.includes(a.id)&&a.id!==selected),1);
      seats.push(agent(id));
    }
  }
  if(ev)for(const id of [ev.fromId,ev.toId]){
    if(!agent(id)||agent(id).archived||seats.some(a=>a.id===id))continue;
    if(seats.length===8)seats.splice(seats.findLastIndex(a=>![ev.fromId,ev.toId,selected].includes(a.id)),1);
    seats.push(agent(id));
  }
  shownIds=seats.map(a=>a.id);
  const live=currentMission()?.status==='running';
  sceneEnd=StudioArt.scene($('#scene'),{agents:seats,selectedId:selected,paused,mode,ambient:roaming&&!live,
    onSelect:id=>choose(id,true),onOpen:id=>{choose(id,true);details();},onNotice:notice,
    onRoom:id=>go('chat/'+id),onEquipment:(id,state)=>{choose(id,true);notice(StudioLife.stationNames[state.station]+'已应用，仅演示动作。');}});
  sceneEnd.setWorker(activeIds(mission));
  if(ev?.events){
    ev.events.forEach(showEvent);
    sceneEnd.deliver(ev.leadId,ev.title);
    notice(paused?'已载入回放，点「继续动画」观看。':'正在回放分工与交接，不会再次调用模型。');
  }else if(ev)showEvent(ev);
  else if(live)sceneEnd.say(currentMission().activeId,progressText(currentMission())+'中…');
  pingLabel();
}
function choose(id,fromScene=false){
  if(!agent(id)||agent(id).archived)return;
  selected=id;panel='team';
  history.replaceState(null,'','#/team/'+id+'?mode='+mode);
  $('.context').innerHTML=side();
  document.querySelectorAll('.member').forEach(el=>{
    el.classList.toggle('chosen',el.dataset.id===id);el.setAttribute('aria-pressed',el.dataset.id===id);
  });
  if(!fromScene&&!shownIds.includes(id))return render();
  sceneEnd?.select(id);
  refreshStrip();
}
function showEvent(ev){
  if(!ev||!sceneEnd)return;
  if(ev.kind==='success'){
    if(!sceneEnd.celebrate(ev.toId,ev.title))notice('成员正在交流，稍后可以在看板查看庆祝。');
    else if(paused)notice('点击「继续动画」观看庆祝。');
  }
  else if(ev.kind==='message')sceneEnd.say(ev.toId,ev.second,ev.roomId);
  else if(!sceneEnd.play(ev))notice('成员已归档，可在会话记录查看原文。');
}
function toScene(ev){
  if(!ev)return notice('本次记录已不可用。');
  if([ev.fromId,ev.toId].filter(Boolean).some(id=>!agent(id)||agent(id).archived))return notice('成员已归档，请在会话记录查看原文。');
  selected=ev.toId;
  if(page==='team'){
    dialog.close();closePanels();choose(selected,true);
    if([ev.fromId,ev.toId].filter(Boolean).every(id=>shownIds.includes(id)))showEvent(ev);
    else draw(ev);
    $('.rail').innerHTML=rail();
    $('#scene').scrollIntoView({block:'nearest'});
  }else{
    nextEvent=ev;go('team/'+selected+'?mode='+mode);
  }
}
function replay(id){
  for(const r of data.rooms){
    const m=r.messages.find(m=>m.id===id);
    if(m)return toScene(eventFor(r,m)||{kind:'message',roomId:r.id,toId:m.agentId,second:m.text});
  }
  notice('找不到原始消息。');
}
function transferLog(t){
  const rows=[...(t.history||[])].reverse();
  modal('交接记录','<h3>'+esc(t.title)+'</h3><p class="hint">当前负责人 · '+esc(agent(t.agentId)?.name||'未指派')+'</p><div class="stack mt">'+
    join(rows,h=>'<article class="item card"><div class="pair wrap"><b>'+esc(h.fromName)+' → '+esc(h.toName)+'</b>'+
      btn('replayEvent','回放','play','outline',h.id)+'</div><small>'+esc(new Date(h.at).toLocaleString('zh-CN'))+' · '+esc(h.actorName)+' · '+esc(stages[h.status])+'</small>'+
      '<p class="copy">'+esc(h.text||'未填写备注')+'</p>'+link('#/chat/'+h.roomId,'查看总任务群','chat')+'</article>')+'</div>');
}
function pairImages(a,b){
  const person=m=>'<div>'+face(m)+'<b class="clip">'+esc(m.name)+'</b><small class="clip">'+esc(m.role)+'</small></div>';
  return a&&b?person(a)+ic('arrow')+person(b):'';
}
function collaboration(kind,preselect=''){
  const hand=kind==='handoff';
  const rooms=data.rooms.filter(r=>!r.frozen&&actors(r).length>=2);
  const tasks=data.tasks.filter(t=>transferable(t)&&project(t.projectId).agentIds.map(agent).filter(onDuty).length>=2);
  const title=hand?'交接任务':'成员交流';
  if(hand&&!tasks.length){
    return modal(title,'<p class="hint">需要一项未完成的项目任务，并指派一位在岗成员。项目内至少要有两位在岗成员。</p>'+
      '<div class="dialogFoot mt">'+link('#/tasks','任务看板','tasks','button outline')+
      (data.projects.length?btn('prepareTask','新建项目任务','plus','primary'):btn('addProject','新建项目','plus','primary'))+'</div>');
  }
  if(!hand&&!rooms.length)return modal(title,'<p class="hint">请先把至少两位在岗成员加入同一会话。</p><div class="dialogFoot mt">'+btn('newRoom','新建会话','plus','primary')+'</div>');
  const task=by(tasks,preselect)||tasks.find(t=>t.agentId===selected)||tasks[0];
  if(hand&&preselect&&task?.id!==preselect)return notice('该任务需要两位在岗项目成员，请核对项目关系和状态。');
  const room=by(rooms,preselect)||rooms.find(r=>r.agentIds.includes(selected))||rooms[0];
  const src=hand?
    select('id','项目任务',task.id,Object.fromEntries(tasks.map(t=>[t.id,project(t.projectId).name+' · '+t.title]))):
    select('roomId','会话',room.id,Object.fromEntries(rooms.map(r=>[r.id,[project(r.projectId)?.name,r.name].filter(Boolean).join(' · ')])));
  modal(title,'<form id="collabForm" data-kind="'+kind+'" class="form"><div class="pairPortraits"></div>'+src+
    '<div class="two">'+select('fromId',hand?'当前负责人':'发起人','',{})+select('toId',hand?'接收人':'交流对象','',{})+'</div>'+
    area('text',hand?'交接备注（选填）':'想讨论什么？','',500,!hand,3,hand?'例如 周五前确认动作清单':'例如 我们还有哪些任务没完成？')+
    '<p class="hint">'+(hand?'确认后立即变更负责人，保留进度，交接记录同步到项目总任务群。':'按所选角色、任务和资料在本地生成回复。双方消息将保存在该会话，不调用外部模型。')+'</p>'+
    '<div class="dialogFoot">'+btn('close','取消','','outline')+'<button class="primary" type="submit">'+(hand?'确认交接':'开始交流')+'</button></div></form>');
  const f=$('#collabForm'),els=f.elements,from=els.fromId,to=els.toId;
  const channel=hand?els.namedItem('id'):els.roomId;
  const available=()=>hand?project(by(tasks,channel.value).projectId).agentIds.map(agent).filter(onDuty):actors(by(rooms,channel.value));
  const showPair=()=>{$('.pairPortraits',f).innerHTML=pairImages(agent(from.value),agent(to.value));};
  function receive(){
    to.innerHTML=pick(to.value,optionsFor(available().filter(a=>a.id!==from.value)));
    showPair();
  }
  function change(){
    const current=hand?by(tasks,channel.value).agentId:selected;
    from.innerHTML=pick(current,optionsFor(available()));
    from.disabled=hand;receive();
  }
  channel.onchange=change;from.onchange=receive;to.onchange=showPair;change();
}
async function commitPair(f){
  const b={action:f.dataset.kind,...Object.fromEntries(new FormData(f)),fromId:f.elements.fromId.value};
  const hand=b.action==='handoff';
  if(!hand&&!b.text.trim())throw Error('请填写交流内容。');
  const targetRoom=hand?roomsOf(by(data.tasks,b.id)?.projectId).find(r=>r.main):by(data.rooms,b.roomId);
  if(targetRoom?.messages.length>498){
    const err=$('.err',dialog);
    err.innerHTML=targetRoom.main?'总任务群已满，请先存档。'+link('#/chat/'+targetRoom.id,'打开总任务群','chat','button outline'):'当前会话已满，请选择其他会话。';
    err.scrollIntoView({block:'nearest'});return;
  }
  const {eventId}=await save(b);
  const ev=eventById(eventId);
  if(!ev){dialog.close();render();return notice('操作已保存，请在会话中查看。');}
  const r=by(data.rooms,ev.roomId);
  if(!dialog.open||!f.isConnected){if(page!=='edit')render();return;}
  toScene(ev);
  notice((hand?'任务已交给 '+agent(b.toId).name:'交流已保存到「'+r.name+'」')+(paused?'，继续动画即可观看。':'。'));
}
function pingLabel(){
  const el=$('#liveState');
  if(!el)return;
  const live=!!guest||stream?.readyState===1;
  el.textContent=cloud?'个人空间':guest?'本页独立运行':live?'实时同步':!navigator.onLine?'网络已断开':'连接中';
  el.classList.toggle('live',live);
}
function syncMission(prev){
  const m=currentMission(),prior=m&&by(prev.missions,m.id);
  const live=m?.status==='running';
  if(live&&prior?.status!=='running'){
    focusedMission=m.id;panel='mission';draw();
  }
  if(!live&&prior?.status==='running')sceneEnd?.setAmbient(roaming);
  if(activeIds(m).join()!==activeIds(prev.missions.find(x=>x.status==='running')).join()){
    sceneEnd?.setWorker(activeIds(m));
    document.querySelectorAll('.members .member').forEach(el=>{
      const a=agent(el.dataset.id);
      if(a)el.querySelector('.state').outerHTML=status(a);
    });
  }
  $('#missionBar').innerHTML=missionBar();
  $('.context').innerHTML=side();
}
const pauseSync=()=>pending||page==='edit'||!!document.querySelector('dialog[open]:not(:has(.missionDetail)):not(.pixel-viewer)');
// 事件流只传本人工作台版本，数据始终从需要登录的接口重新读取。
function scheduleSync(delay=100){
  clearTimeout(updateTimer);
  if(!data||latestVersion<=data.version)return;
  updateTimer=setTimeout(refreshRemote,delay);
}
async function refreshRemote(){
  if(latestVersion<=data.version||syncing||document.hidden)return;
  if(pauseSync())return scheduleSync(900);
  if(page==='history'&&$('#filter')?.value)return scheduleSync(1500);
  syncing=true;
  let retry=400;
  try{
    const prev=data,out=await request();
    if(prev!==data||pauseSync())return;
    if(out.scope!==scope)return location.reload();
    if(out.studio.version<=data.version)return;
    accept(out);
    const visibleMission=dialog.open&&$('.missionDetail',dialog)?.dataset.mission;
    if(visibleMission){
      const pos=dialog.scrollTop;
      const open=new Set([...dialog.querySelectorAll('details[open]')].map(d=>d.dataset.draft));
      missionDetail(missionById(visibleMission));
      dialog.querySelectorAll('details').forEach(d=>d.open=open.has(d.dataset.draft));
      dialog.scrollTop=pos;
    }
    const r=recent().find(r=>last(r)?.agentId&&last(r).id!==by(prev.rooms,r.id)?.messages.at(-1)?.id);
    const ev=r&&(eventFor(r,last(r))||{kind:'message',toId:last(r).agentId,second:last(r).text,roomId:r.id});
    if(page==='team'&&prev.teamName===data.teamName&&JSON.stringify(prev.agents)===JSON.stringify(data.agents)){
      $('.rail').innerHTML=rail();refreshStrip();
      syncMission(prev);
      for(const room of data.rooms){
        const previous=by(prev.rooms,room.id);
        if(previous?.messages.at(-1)?.id===last(room)?.id)continue;
        const known=new Set(previous?.messages.map(v=>v.id));
        missionEvents(room,msg=>!known.has(msg.id)).forEach(showEvent);
      }
      const finished=data.missions.find(x=>x.status==='done'&&by(prev.missions,x.id)?.status==='running');
      if(finished){
        sceneEnd?.deliver(finished.leadId,finished.title);
        notice('主智能体已完成汇总，点击「查看成果」阅读或导出。');
      }
      if(r&&last(r)?.missionId)return;
      if(ev&&[ev.fromId,ev.toId].filter(Boolean).every(id=>shownIds.includes(id)))showEvent(ev);
      else if(!paused){
        const done=data.tasks.find(t=>t.status==='done'&&by(prev.tasks,t.id)?.status!=='done'&&shownIds.includes(t.agentId)&&onDuty(agent(t.agentId)));
        if(done)sceneEnd?.celebrate(done.agentId,done.title);
      }
    }else{
      const entry=$('#compose textarea');
      const caret=entry===document.activeElement&&[entry.selectionStart,entry.selectionEnd];
      render();
      const restored=$('#compose textarea');
      if(caret&&restored){restored.focus();restored.setSelectionRange(...caret);}
    }
  }catch{retry=3600;}
  finally{syncing=false;scheduleSync(retry);}
}
function connect(){
  if(guest){
    guest.subscribe(info=>{latestVersion=Math.max(latestVersion,info.version);scheduleSync();});
    return;
  }
  stream?.close();
  stream=new EventSource('/api/marvis/studio/events');
  stream.onopen=pingLabel;
  stream.onmessage=e=>{
    const info=JSON.parse(e.data);
    if(scope!==info.scope)return location.reload();
    latestVersion=Math.max(latestVersion,info.version);
    scheduleSync();
  };
  stream.onerror=()=>{
    pingLabel();
    if(stream.readyState===2&&!document.hidden)request().then(out=>{
      if(out.scope!==scope)return location.reload();
      latestVersion=Math.max(latestVersion,out.studio.version);scheduleSync();
      setTimeout(()=>{if(!document.hidden&&stream?.readyState===2)connect();},4000);
    }).catch(()=>{});
  };
}
window.addEventListener('pagehide',()=>{stream?.close();clearTimeout(updateTimer);});
window.addEventListener('pageshow',e=>{if(e.persisted&&data)connect();});
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden&&data){
    if(window.EventSource&&stream?.readyState===2)connect();
    request().then(out=>{latestVersion=Math.max(latestVersion,out.studio.version);scheduleSync();}).catch(pingLabel);
  }
});


function editor(){
  const a=editState;
  return header(a.id?'编辑成员':'新增成员',btn('returnTeam','返回工作场景','back'))+
    '<div class="editor"><div id="preview">'+badge(a,true)+'</div><div class="centered">'+btn('portrait','更换头像','plus','outline')+'</div><p class="hint" style="text-align:center;margin:10px 0 24px">支持 PNG、WebP，建议使用方形图片</p>'+
    '<form id="agentForm" class="form"><div class="two">'+input('name','名称',a.name,24,true,'成员名称')+
    input('role','角色',a.role,48,true,'例如 跑步教练')+
    '<label class="field">模型<select name="modelId">'+join(models,m=>'<option value="'+esc(m.id)+'" '+(a.modelId===m.id?'selected':'')+(!m.available&&a.modelId!==m.id?' disabled':'')+'>'+esc(modelName(m.id))+(m.available?'':'（未配置）')+'</option>')+'</select></label>'+
    select('status','状态',a.status,states)+'</div>'+area('style','语言风格',a.style,500,false,3,'例如 简洁直接，引用证据时写明来源')+
    input('skills','Skills',a.skills.join('、'),500,false,'用逗号或顿号分隔，最多 12 项')+
    '<div class="chips">'+join(['retrieval','review','plan.solve','metric.contract','task.decompose'],s=>btn('skill',s,'plus','outline',s))+'</div><small>技能将参与回复和成员分工。添加 retrieval 可启用本地知识检索。</small>'+
    '<div class="err" role="alert"></div><div class="foot">'+(a.id?btn('archive','移入智能体仓','box','danger',a.id):'')+'<span class="grow"></span>'+btn('returnTeam','取消','','outline')+'<button class="primary" type="submit">'+(a.id?'保存修改':'创建成员')+'</button></div></form></div>';
}
function updateBadge(){
  const values=Object.fromEntries(new FormData($('#agentForm')));
  Object.assign(editState,values,{skills:values.skills.split(/[,，、;；\n]/).map(s=>s.trim()).filter(Boolean)});
  $('#preview').innerHTML=badge(editState,true);
}
function roomLine(r){
  const m=last(r);
  return '<a href="#/chat/'+r.id+'" class="thread '+(r.id===key?'active':'')+'">'+ic('chat')+'<div class="grow"><div class="pair"><b class="clip">'+esc(r.name)+'</b><time>'+when(m?.at)+'</time></div><div class="line"><small class="clip">'+(m?esc((agent(m.agentId)?.name||'我')+' · '+m.text):r.agentIds.length+' 位成员')+'</small>'+unread(r.unread)+'</div></div></a>';
}
function contextChat(r){
  const p=project(r.projectId);
  const title=p?'<h3>项目属性</h3><h2>'+esc(p.name)+'</h2><span class="hint">'+esc(p.path||p.description||'未设置项目简介')+'</span>'+
    btn('overview','项目概览'+ic('right'),'panel','row',p.id):'<h3>独立会话</h3>'+write('roomEdit','编辑会话','edit','row',r.id);
  let body=title+'<div class="section">'+(p?'项目群聊':'最近会话')+'</div>'+join(p?roomsOf(p.id):recent().filter(x=>!x.projectId).slice(0,12),roomLine)+
    (p?write('newGroup','新建群聊','plus','row',p.id):write('newRoom','新会话','plus','row'));
  if(!p)return body+'<div class="section">会话成员</div>'+join(r.agentIds,id=>btn('openAgent',face(agent(id),'smallPic')+esc(agent(id).name),'','row',id));
  const files=data.files.filter(f=>f.projectId===p.id);
  const folderIds=[...new Set([...p.agentIds,...files.map(f=>f.agentId)])];
  body+='<div class="pair section">文件与资料'+(writable?iconBtn('fileNew','新建资料','plus',p.id):'')+'</div>';
  for(const id of folderIds){
    const a=agent(id),list=files.filter(f=>f.agentId===id);
    body+='<details '+(list.length?'open':'')+'><summary>'+ic('right')+ic(list.length?'open':'folder')+'<b class="clip">'+esc(a?.name||'共享资料')+'</b><small class="clip">'+esc(a?.role)+'</small></summary>'+
      join(list,f=>btn('file', '<span class="clip">'+esc(f.name)+'</span>',/wiki/i.test(f.name)?'book':'file','fileRow',f.id))+
      write('fileAgent','新建文档','plus','fileRow muted',id)+'</details>';
  }
  return body+write('wiki','项目 Wiki','book','row',p.id)+'<div class="section">项目管理</div>'+
    btn('overview','项目成员'+ic('right'),'team','row',p.id)+link('#/tasks/'+p.id,'项目任务','tasks')+(!r.main&&!r.frozen?write('roomEdit','编辑群聊','edit','row',r.id):'');
}
function roster(ids){
  return '<div class="centered">'+join(ids.slice(0,8),id=>face(agent(id)))+'</div>';
}
function chat(r){
  const p=project(r.projectId);
  const heading='<div class="pair chatHead"><div class="grow"><h1>'+esc(r.name)+'</h1><div class="muted clip">'+esc(p?.name||'独立会话')+' · '+r.agentIds.length+' 位成员</div></div>'+(!r.frozen&&actors(r).length>=2&&r.messages.length<=498?write('exchange','成员交流','chat','outline',r.id):'')+btn('context','会话上下文')+'</div>';
  const messages=join(r.messages,m=>{
    const who=agent(m.agentId);
    return '<article class="bubbleRow '+(who?'':'own')+'">'+(who?face(who):'<span class="self">我</span>')+
      '<div class="body"><header><b>'+esc(who?.name||user.name)+'</b><time title="'+esc(m.at)+'">'+when(m.at)+'</time>'+(m.model?'<small>'+esc(m.provider==='mock'?'本地模拟':m.model)+'</small>':'')+'</header><div class="bubble">'+esc(m.text)+'</div>'+
      (who&&!who.archived&&(!m.eventId||m.id===r.messages.findLast(x=>x.eventId===m.eventId)?.id)?btn('replay',m.eventId?'现场回放':'查看气泡','play','replayLink',m.id):'')+'</div></article>';
  });
  const blank='<div class="starter" style="text-align:center">'+roster(r.agentIds)+'<h2>'+esc(p?.name||'新会话')+'</h2><p class="hint">'+esc(p?.description||'选择一位成员，开始你的第一条消息。')+'</p></div>';
  const draft=drafts.get(r.id)||{text:'',agentId:''};target=draft.agentId;
  const prompt=(!r.messages.length&&writable)?'<div class="centered mt">'+join(['梳理下一步任务','列出项目资料','检索训练负荷的证据'],s=>btn('suggest',s,'','outline',s))+'</div>':'';
  const composer='<form id="compose" class="compose"><textarea name="text" maxlength="4000" placeholder="写消息，或选择 @ 成员…" aria-label="写消息" rows="3">'+esc(draft.text)+'</textarea><div class="pair"><div class="line grow">'+btn('mention','@','','icon','','aria-label="选择成员"')+
    '<span id="mentionName" class="clip purple">'+(target?'@'+esc(agent(target)?.name):'')+'</span>'+
    (p?btn('taskNew','建任务','plus','muted',p.id):'')+'</div><button type="submit" class="primary">发送</button></div>'+
    '<div class="card mention" hidden>'+join(r.agentIds,id=>{const a=agent(id);return btn('mentionSelect',face(a)+'<span class="clip">'+esc(a.name)+'</span>'+status(a),'','row',id,(a.archived||['offline','break'].includes(a.status))?'disabled':'');})+'</div></form>';
  let foot=writable?composer:'<p class="hint">观察员账号只能查看会话。</p>';
  if(r.frozen)foot='<div class="pair wrap"><span class="hint">只读存档 · 可回放历史消息</span>'+link(projectHref(p),'返回总任务群','chat','button outline')+'</div>';
  else if(writable&&r.main&&r.messages.length>=490){
    foot='<div class="pair wrap"><span class="hint">已用 '+r.messages.length+' / 500 条。存档后可继续对话和交接。</span>'+btn('archiveMessages','存档并继续','folder','outline',r.id)+'</div>'+foot;
  }
  return heading+'<div class="scroll" role="log">'+(messages||blank+prompt)+'</div><div class="err" role="alert"></div>'+foot;
}
function allRooms(){
  return header('会话记录',write('newRoom','新会话','plus','primary'))+
    '<input type="search" id="filter" class="search" placeholder="搜索会话名称、项目和消息…" aria-label="搜索会话"><div class="stack mt">'+
    join(recent(),r=>'<a class="history card item" href="#/chat/'+r.id+'" data-room="'+r.id+'"><div class="pair"><h3>'+esc(r.name)+'</h3><small>'+esc(project(r.projectId)?.name||'独立会话')+' '+when(last(r)?.at)+'</small></div><div class="line"><span class="clip grow muted">'+esc(last(r)?.text||'还没有消息')+'</span>'+unread(r.unread)+'</div></a>')+
    '<p id="noMatches" class="empty" '+(data.rooms.length?'hidden':'')+'>没有匹配的会话</p></div>';
}
function tasks(){
  const p=project(key);
  const list=data.tasks.filter(t=>(!p||p.id===t.projectId)&&(!taskFilter||taskFilter===t.status));
  return header(p?.name||'工作台',write('taskNew','新建任务','plus','primary',p?.id||''),'任务看板')+
    '<div class="chips">'+join(Object.entries({'':'全部',...stages}),([k,v])=>btn('filterTask',v,'',taskFilter===k?'active':'outline',k))+link('#/missions','团队任务','spark','button outline')+'</div><div class="stack mt">'+
    (list.length?join(list,t=>'<article class="item card"><div class="pair"><div class="grow"><h3>'+esc(t.title)+'</h3><small>'+esc(project(t.projectId)?.name||'个人待办')+' · '+esc(agent(t.agentId)?.name||'未指派')+'</small></div><span class="pill">'+stages[t.status]+'</span>'+write('taskEdit','编辑','','outline',t.id)+'</div>'+
      (t.instruction?'<p class="hint mt">'+esc(t.instruction)+'</p>':'')+
      (t.result?'<details><summary>'+ic('right')+'执行结果</summary><p class="copy">'+esc(t.result)+'</p></details>':'')+
      '<div class="taskExtras">'+(t.missionId?btn('missionDetail','团队任务详情','spark','outline',t.missionId):'')+(transferable(t)?write('handoff','交接任务','handoff','outline',t.id):'')+
      (t.status==='done'&&onDuty(agent(t.agentId))?btn('celebrate','看庆祝','spark','outline',t.id):'')+
      (t.history?.length?btn('transferLog','交接记录 · '+t.history.length,'clock','outline',t.id):'')+'</div></article>'):empty('暂无符合条件的任务'))+'</div>';
}
function apps(){
  if(guest)return header('应用中心')+'<div class="stack">'+link('#/team?mode=office','像素办公室','office')+link('#/team?mode=gym','像素健身房','gym')+link('#/missions','团队任务','spark')+link('#/tasks','任务看板','tasks')+link('#/history','会话记录','chat')+missionSettings()+'</div>';
  const links=[['/workbench','训练工作台','提问、计划与每日打卡','gym'],['/workbench#/knowledge','运动知识库','检索证据与来源','book'],['#/tasks','任务看板','任务分配与进度','tasks'],['#/history','会话记录','检索讨论内容','chat']];
  if(user.role!=='member')links.push(['/gym','健身工位','多角色训练方案协作','gym'],['/office','办公工位','工位分配与任务交接','office'],['/marvis.html','平台控制台','模型、工具与评测','model'],['/marvis.html#/runs','运行记录','流程、用量与成本','clock']);
  return header('应用中心')+'<div class="two">'+join(links,([url,title,sub,i])=>'<a href="'+url+'" class="appLink card">'+ic(i)+'<div class="grow"><h3>'+title+'</h3><small>'+sub+'</small></div>'+ic('arrow')+'</a>')+'</div>';
}
function side(){
  const r=currentRoom();
  let html;
  if(r)html=contextChat(r);
  else if(page==='edit')html='<h3>工牌设置</h3><p class="hint">左侧工牌会随输入实时更新。保存后，成员只加入你的个人工作台。</p>'+
    '<div class="section">可选模型</div>'+join(models,m=>'<div class="item card"><b>'+esc(modelName(m.id))+'</b><br><small>'+(m.available?(m.provider==='mock'?'本地模拟 · 无需密钥':'已配置 · 发送前确认'):'暂不可用')+'</small></div>')+
    '<div class="section">工作状态</div><p class="hint">离线和休息中的成员暂停回复。待审批是人工标记，审批结果由你确认。</p>';
  else if(page==='team'||page==='warehouse')html=teamSide();
  else html='<h3>快捷入口</h3>'+link('#/team','智能体团队','team')+link('#/projects','全部项目','folder')+link('#/history','会话记录','chat')+link('/workbench','训练工作台','gym')+'<div class="section">项目任务</div>'+link('#/tasks','全部任务','tasks')+join(data.projects,p=>link('#/tasks/'+p.id,p.name,'folder'));
  return '<div class="mobile contextBtn" style="justify-content:flex-end">'+iconBtn('dismiss','收起详情','close')+'</div>'+html;
}
function render(){
  const pos=$('.rail')?.scrollTop||0;
  sceneEnd?.();sceneEnd=null;
  const r=currentRoom();
  let content;
  if(page==='team')content=team();
  else if(page==='missions')content=missionList();
  else if(page==='edit')content=editor();
  else if(r)content=chat(r);
  else if(page==='history')content=allRooms();
  else if(page==='apps')content=apps();
  else if(page==='tasks')content=tasks();
  else if(page==='warehouse'){
    const archived=data.agents.filter(a=>a.archived);
    content=header('智能体仓',btn('returnTeam','返回工作场景','back'),'已归档的成员可恢复至团队')+
      '<div class="stack">'+(join(archived,a=>'<div class="pair item card">'+face(a)+'<div class="grow"><strong>'+esc(a.name)+'</strong><p>'+esc(a.role)+'</p></div>'+write('restore','恢复到团队','','outline',a.id)+'</div>')||empty('仓内暂无成员，可从成员编辑页移入。'))+'</div>';
  }else if(page==='projects')content=header('项目',write('addProject','新建项目','plus','primary'))+'<div class="stack">'+join(data.projects,p=>'<div class="card item"><div class="pair"><h2>'+esc(p.name)+'</h2>'+btn('overview','项目概览','','outline',p.id)+'</div><p class="hint">'+esc(p.description)+'</p>'+join(roomsOf(p.id),roomLine)+'</div>')+'</div>';
  else content=empty('此页面已不存在')+link('#/team','返回团队','back');
  const mobileTitle=r?'项目详情':page==='team'?'成员工牌':'更多';
  app.innerHTML='<div class="shell"><nav class="rail" aria-label="主导航">'+rail()+'</nav><main class="center"><div class="mobileBar mobile">'+iconBtn('menu','主导航','menu','','mobile')+mark+btn('props',mobileTitle,'panel','outline')+'</div><div class="inner '+(r?'chat':'')+'">'+content+'</div></main><aside class="context" aria-label="详情">'+side()+'</aside>'+btn('dismiss','','','shade','','aria-label="关闭侧栏"')+
'</div>';
  $('.rail').scrollTop=pos;
  if(page==='team'){draw(nextEvent);nextEvent=null;}
  if(r){
    const log=$('.scroll');log.scrollTop=log.scrollHeight;
    if(r.unread&&writable&&!pending&&!document.hidden)markRead(r);
  }
  document.title=($('main h1')?.textContent||'工作台')+' · Achen AgentPlatform';
}
async function markRead(r){
  // 已读操作完成前不阻塞下一次编辑，版本冲突留给下次刷新同步。
  try{
    const v=data.version;
    const res=await request({action:'read',id:r.id,version:v});
    if(data.version!==v)return;
    accept(res);$('.rail').innerHTML=rail();$('.context').innerHTML=side();
    const count=$('.buddy .count');if(count){const n=data.rooms.reduce((s,x)=>s+x.unread,0);if(n)count.textContent=n;else count.remove();}
  }catch{}
}
function routeChanged(){
  if(!data)return;
  closePanels();dialog.close();
  const [path,params]=location.hash.slice(2).split('?');
  [page,key]=path.split('/');page=page||'team';
  if(page==='team'){
    const m=new URLSearchParams(params).get('mode');
    if(m==='gym'||m==='office')mode=m;
    if(key&&active().some(a=>a.id===key))selected=key;
    panel=focusedMission||currentMission()?.status==='running'?'mission':'team';
  }
  if(page==='edit'){
    if(!writable||key&&!agent(key))return go('team');
    editState=key?structuredClone(agent(key)):{name:'',role:'',modelId:'m_mock_balanced',style:'',skills:[],avatar:'',look:data.agents.length%8,status:'idle',serial:data.agents.length+1};
  }
  if(page==='chat'&&currentRoom()?.projectId)projectOpen=true;
  render();
}

function modal(title,html){
  dialog.innerHTML='<div class="pair dialogTitle"><h2 id="modalTitle">'+esc(title)+'</h2>'+iconBtn('close','关闭弹窗','close')+'</div>'+html+'<div class="err" role="alert"></div>';
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
}
function input(name,label,value,max,required=false,placeholder=''){
  return '<label class="field">'+label+'<input name="'+name+'" value="'+esc(value)+'" maxlength="'+max+'" placeholder="'+esc(placeholder)+'" '+(required?'required':'')+'></label>';
}
function area(name,label,value,max,required=false,rows=5,placeholder=''){
  return '<label class="field">'+label+'<textarea name="'+name+'" rows="'+rows+'" maxlength="'+max+'" placeholder="'+esc(placeholder)+'" '+(required?'required':'')+'>'+esc(value)+'</textarea></label>';
}
function select(name,label,value,options){
  return '<label class="field">'+label+'<select name="'+name+'">'+pick(value,options)+'</select></label>';
}
function checks(list,ids){
  return '<div><b>参与成员</b><div class="chips mt">'+join(list,a=>'<label class="check"><input type="checkbox" name="agentIds" value="'+a.id+'" '+(ids.includes(a.id)?'checked':'')+'><span class="clip">'+esc(a.name)+'</span></label>')+'</div></div>';
}
function form(title,action,fields,id='',extra={},remove=false){
  const hidden=join(Object.entries(extra),([k,v])=>'<input type="hidden" name="'+k+'" value="'+esc(v)+'">');
  modal(title,'<form id="modalForm" class="form" data-kind="'+action+'" data-id="'+esc(id)+'">'+hidden+fields+
    '<div class="dialogFoot">'+(remove?btn('remove','删除','','danger',id):'')+'<span class="grow"></span>'+btn('close','取消','','outline')+'<button type="submit" class="primary">'+(id?'保存修改':'保存')+'</button></div></form>');
  $('#modalForm input:not([type=hidden]):not([type=checkbox]),#modalForm textarea',dialog)?.focus();
}
function details(a=selectedAgent(),section='both'){
  const mem=data.memories.filter(m=>m.agentId===a.id);
  const projects=data.projects.filter(p=>p.agentIds.includes(a.id));
  const memory='<div class="pair mt"><h3>记忆管理</h3>'+write('addMemory','新增记忆','plus','outline',a.id)+'</div><div class="stack mt">'+
    (join(mem,m=>'<div class="card item pair"><p class="grow">'+esc(m.text)+'</p>'+write('memoryEdit','编辑','','outline',m.id)+'</div>')||'<p class="hint">暂时没有记忆。写下希望这位成员持续遵循的偏好。</p>')+'</div>';
  const relations='<div class="pair mt"><h3>项目关系</h3>'+write('newRelation','加入项目','plus','outline',a.id)+'</div>'+
    (join(projects,p=>'<div class="pair mt">'+link(projectHref(p),p.name,'folder','row grow')+write('projectEdit','调整成员','','outline',p.id)+'</div>')||'<p class="hint mt">尚未分配项目</p>');
  modal(a.name+' · '+a.role,'<div class="line">'+face(a)+'<div class="grow hint">'+esc(a.style||'未设置语言风格')+'</div>'+status(a)+'</div>'+
    '<div class="chips mt">'+join(a.skills,s=>'<span class="pill">'+esc(s)+'</span>')+'</div>'+
    (section==='relations'?'':memory)+(section==='memory'?'':relations)+
    '<div class="dialogFoot mt">'+write('edit','编辑成员','edit','outline',a.id)+write('talk','发起会话','chat','primary',a.id)+'</div>');
}
function projectForm(id='',extraId=''){
  const p=project(id);
  const ids=p?[...p.agentIds,extraId]:active().map(a=>a.id);
  form(p?'编辑项目':'新建项目','project',input('name','项目名称',p?.name,60,true)+input('path','项目路径（选填）',p?.path,240,false,'仅作标记，不会读取磁盘')+
    area('description','项目简介',p?.description,1500,false,3)+checks(active(),ids),id);
}
function roomForm(pId='',roomId='',forAgent=''){
  const r=by(data.rooms,roomId);
  const p=project(pId);
  const members=active().filter(a=>!p||p.agentIds.includes(a.id));
  const ids=r?r.agentIds:forAgent?[forAgent]:members.map(a=>a.id);
  const name=r?.name||(p?'':forAgent?'与 '+agent(forAgent).name+' 的会话':'新会话');
  form(r?'编辑会话':p?'新建群聊':'新会话','room',input('name',p?'群聊名称':'会话名称',name,60,true)+checks(members,ids),roomId,{projectId:pId},!!r);
  $('input[name=name]',dialog).select();
}
function overview(id){
  const p=project(id);
  const tasks=data.tasks.filter(t=>t.projectId===id);
  modal(p.name,'<p class="hint">'+esc(p.path)+'</p><p class="copy mt">'+esc(p.description)+'</p><h3 class="mt">项目成员</h3><div class="chips mt">'+join(p.agentIds,id=>btn('openAgent',face(agent(id),'smallPic')+esc(agent(id).name),'','outline',id))+'</div>'+
    '<div class="pair mt"><h3>项目群聊</h3>'+write('newGroup','新建群聊','plus','outline',p.id)+'</div>'+join(roomsOf(id),roomLine)+
    link('#/tasks/'+id,'任务完成 '+tasks.filter(t=>t.status==='done').length+' / '+tasks.length,'tasks')+
    '<div class="dialogFoot">'+write('taskNew','新建任务','plus','outline',id)+write('projectEdit','编辑项目','edit','primary',id)+'</div>');
}
function agentOptions(pId,existing=''){
  const p=project(pId);
  return Object.fromEntries([['','未指派'],...data.agents.filter(a=>a.id===existing||(!a.archived&&(!p||p.agentIds.includes(a.id)))).map(a=>[a.id,a.name])]);
}
function fileForm(pId,agentId='',id='',wiki=false){
  const f=by(data.files,id);
  if(!writable&&f)return modal(f.name,'<p class="copy">'+esc(f.text)+'</p>');
  form(f?'编辑资料':'新建资料','file',
    '<div class="two">'+input('name','文件名',f?.name||(wiki?'项目 Wiki.md':''),100,true,'例如 训练目标.md')+
    select('agentId','归属成员',agentId,agentOptions(pId,agentId))+'</div>'+
    area('text','文件内容',f?.text,50000,false,10,'在这里编写文本或 Markdown…')+
    '<div class="pair wrap"><label class="button outline">'+ic('file')+'导入文本<input type="file" id="openFile" accept=".txt,.md,.csv,.json,text/plain,text/markdown" hidden></label>'+
    btn('download','下载文本','download','outline')+'</div><small>最多 5 万字符。保存到个人项目，不会改写本地源文件。</small>',id,{projectId:pId},!!f);
}
function taskForm(pId,id=''){
  const t=by(data.tasks,id);
  if(t&&missionById(t.missionId)?.status==='running'){
    return form('编辑执行中的子任务','task',input('title','任务标题',t.title,120,true)+'<p class="hint">可直接改名。请先停止团队任务再修改执行要求或进度。</p>',id);
  }
  const projects=Object.fromEntries([['','个人待办'],...data.projects.map(p=>[p.id,p.name])]);
  form(t?'编辑任务':'新建任务','task',input('title','任务标题',t?.title,t?.missionId?120:240,true)+
    area('instruction','任务说明',t?.instruction||'',1000,!!t?.missionId,3)+
    select('projectId','所属项目',pId,projects)+select('agentId','负责人',t?.agentId||'',agentOptions(pId,t?.agentId))+
    select('status','进度',t?.status||'todo',stages),id,{},!!t);
}
function facePicker(){
  modal('更换头像','<div class="picker">'+join(Array.from({length:8}),(_,i)=>btn('look',face({look:i}),'',i===editState.look&&!editState.avatar?'active':'',i,'aria-label="像素形象 '+(i+1)+'"'))+
    '</div><div class="dialogFoot mt"><label class="button outline">'+ic('plus')+'上传 PNG 或 WebP<input type="file" hidden id="avatar" accept="image/png,image/webp"></label></div><p class="hint mt">选择 5 MB 以内的图片。保存前会在本机居中裁成方形。</p>');
}
async function readPhoto(file){
  if(!file)return;
  if(!['image/png','image/webp'].includes(file.type)||file.size>5242880)throw Error('请选择 5 MB 以内的 PNG 或 WebP。');
  const image=await createImageBitmap(file);
  const c=document.createElement('canvas');c.width=c.height=192;
  const side=Math.min(image.width,image.height);
  c.getContext('2d').drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,192,192);
  image.close();editState.avatar=c.toDataURL('image/png');updateBadge();dialog.close();
}
function mention(id){
  const field=$('#compose textarea');
  const old=agent(target)?.name;
  if(old&&field.value.startsWith('@'+old+' '))field.value=field.value.slice(old.length+2);
  field.value='@'+agent(id).name+' '+field.value.replace(/@$/,'');target=id;
  $('.mention').hidden=true;$('#mentionName').textContent='@'+agent(id).name;
  field.focus();field.setSelectionRange(field.value.length,field.value.length);
  drafts.set(key,{text:field.value,agentId:target});
}
async function submit(f){
  if(f.dataset.stale==='true')throw Error('请退出编辑并重新打开最新记录。');
  if(f.id==='keyForm')return setKey(f);
  if(f.id==='missionForm')return startMission(f);
  const fd=new FormData(f);
  if(f.matches('#collabForm'))return commitPair(f);
  if(f.id==='agentForm'){
    updateBadge();
    const a=editState;
    const {id}=await save({action:'agent',...a});
    selected=id;
    go('team/'+id+'?mode='+mode);notice('成员工牌已保存');return;
  }
  if(f.id==='compose'){
    const text=String(fd.get('text')).trim();
    if(!text)throw Error('请先输入消息。');
    const id=key;
    const targetId=target;
    $('textarea',f).readOnly=true;
    try{await save({action:'send',id,text,agentId:targetId});}
    finally{$('textarea',f).readOnly=false;}
    drafts.delete(id);
    if(currentRoom()?.id===id){render();$('#compose textarea')?.focus();}
    else if(page!=='edit'){render();notice('已收到一条回复。');}
    return;
  }
  if(f.id!=='modalForm')return;
  const {kind:action,id}=f.dataset;
  const b={action,...Object.fromEntries(fd)};
  if(id)b.id=id;
  if(['project','room'].includes(action))b.agentIds=fd.getAll('agentIds');
  const {id:result}=await save(b);
  dialog.close();closePanels();
  if(action==='project')go(projectHref(project(result)).slice(2));
  else if(action==='room')go('chat/'+result);
  else if(action==='memory')details(agent(b.agentId),'memory');
  else if(action==='missionEdit'){render();missionDetail(missionById(result));}
  else{render();notice('已保存');}
}
function showContext(){
  const r=currentRoom(),p=project(r.projectId);
  modal('会话上下文','<h3>'+esc(r.name)+'</h3><p class="hint mt">'+esc(p?.description||'独立会话')+'</p><div class="stack mt">'+join(r.agentIds,id=>{
    const a=agent(id);
    return '<div class="line">'+face(a,'smallPic')+'<div class="grow"><b>'+esc(a.name)+'</b> · '+esc(a.role)+'<br><small>'+esc(modelName(a.modelId))+' · '+data.memories.filter(m=>m.agentId===id).length+' 条记忆</small></div>'+status(a)+'</div>';
  })+'</div><p class="hint mt">共 '+r.messages.length+' 条消息。外部对话可带入本会话中同一成员与同一供应商最近 4 轮外部问答、成员设定、该成员最近 8 条记忆和项目简介。本地问答、交接消息和项目文档不会自动发送。</p><div class="dialogFoot mt">'+
    (r.frozen?'':r.main?write('projectEdit','管理成员','team','outline',r.projectId):write('roomEdit','编辑会话','edit','outline',r.id))+
    (p?btn('overview','项目概览','folder','primary',p.id):'')+'</div>');
}
async function act(b){
  const {act:action,id}=b.dataset;
  switch(action){
    case 'teamEdit':teamSettings();break;
    case 'missions':go('missions');break;
    case 'missionNew':draftMission=null;missionForm();break;
    case 'missionDetail':missionDetail(missionById(id));break;
    case 'missionEdit':missionEdit(missionById(id));break;
    case 'repeatMission':missionForm(missionById(id));break;
    case 'watchMission':watchMission(missionById(id));break;
    case 'missionReplay':replayMission(missionById(id));break;
    case 'downloadMission':downloadMission(missionById(id));break;
    case 'tabMission':panel='mission';$('.context').innerHTML=side();if(matchMedia('(max-width:990px)').matches)document.body.classList.add('props');break;
    case 'deepseek':{
      const f=$('#missionForm',dialog);
      draftMission=f?readMission(f):null;
      if(draftMission)delete draftMission.provider;
      deepseekSettings();break;
    }
    case 'forgetKey':await setKey(null);break;
    case 'eraseKey':
      modal('删除本机密钥','<p>将从这台 Mac 的钥匙串移除当前账号保存的 DeepSeek Key，同时清除临时配置。已完成的任务仍保留。</p><div class="dialogFoot">'+btn('close','取消','','outline')+btn('confirmErase','确认删除','','danger')+'</div>');break;
    case 'confirmErase':await setKey(null,true);break;
    case 'sampleMission':$('#missionForm textarea').value=sampleGoal;$('#missionForm [name=allowExternal]').checked=false;break;
    case 'missionStop':{
      await save({action:'missionStop',id});
      dialog.close();render();notice('已停止，保留已完成的成果。已发出的模型请求仍可能计费。');break;
    }
    case 'confirmResume':
    case 'missionResume':{
      const m=missionById(id);
      const real=m.provider==='deepseek';
      const maxCalls=m.resumeCalls??(m.steps.length?m.steps.filter(t=>!t.result).length+1:4);
      if(real&&!keySource){deepseekSettings();break;}
      if(real&&action==='missionResume'){
        modal('继续团队任务','<h3>'+esc(m.title)+'</h3><p class="copy">从未完成的步骤继续。本轮将把任务目标、成员角色与已有成果发给 DeepSeek，最多发起 <b>'+maxCalls+' 次</b>可能计费的请求。</p>'+
          '<p class="hint">此前已发起 '+m.calls+' 次请求。如遇中断，请先核对用量。</p>'+
          '<div class="dialogFoot">'+btn('missionDetail','返回','','outline',id)+btn('confirmResume','确认继续','play','primary',id)+'</div>');
        break;
      }
      await save({action:'missionResume',id,allowExternal:real,maxCalls});watchMission(missionById(id));break;
    }
    case 'fold':document.body.classList.toggle('folded');break;
    case 'dismiss':closePanels();break;
    case 'menu':document.body.classList.remove('folded');document.body.classList.add('menuOpen');break;
    case 'props':document.body.classList.add('props');break;
    case 'close':dialog.close();break;
    case 'team':case 'apps':case 'warehouse':go(action);break;
    case 'returnTeam':go('team/'+selected+'?mode='+mode);break;
    case 'projects':
      if(document.body.classList.contains('folded'))return go('projects');
      projectOpen=!projectOpen;$('.rail').innerHTML=rail();break;
    case 'tasks':tasksOpen=!tasksOpen;taskFilter='';go('tasks');break;
    case 'history':historyOpen=!historyOpen;go('history');break;
    case 'select':choose(id);break;
    case 'openAgent':details(agent(id));break;
    case 'details':details();break;
    case 'memory':case 'relations':details(agent(id),action);break;
    case 'pause':paused=!paused;sceneEnd?.pause(paused);b.textContent=paused?'继续动画':'暂停动画';break;
    case 'walk':sceneEnd?.stroll(id);break;
    case 'gear':sceneEnd?.gear(id);break;
    case 'ambient':roaming=!roaming;sceneEnd?.setAmbient(roaming);refreshStrip();break;
    case 'exchange':case 'handoff':collaboration(action,id);break;
    case 'replay':replay(id);break;
    case 'replayEvent':toScene(eventById(id));break;
    case 'celebrate':{
      const t=by(data.tasks,id);
      if(t?.status==='done'&&onDuty(agent(t.agentId)))toScene({kind:'success',toId:t.agentId,title:t.title});
      break;
    }
    case 'transferLog':transferLog(by(data.tasks,id));break;
    case 'prepareTask':{
      const p=data.projects.find(p=>p.agentIds.includes(selected)&&actors(p).length>=2)||data.projects.find(p=>actors(p).length>=2)||data.projects[0];
      taskForm(p.id);
      const field=$('select[name=agentId]',dialog);
      field.value=(actors(p).find(a=>a.id===selected)||actors(p)[0])?.id||'';
      break;
    }
    case 'mode':
      mode=mode==='office'?'gym':'office';
      history.replaceState(null,'','#/team/'+selected+'?mode='+mode);render();break;
    case 'tabTeam':case 'tabModel':panel=action==='tabTeam'?'team':'models';$('.context').innerHTML=side();break;
    case 'addAgent':case 'edit':go('edit/'+id);break;
    case 'skill':{
      const field=$('#agentForm [name=skills]');
      if(!editState.skills.includes(id))field.value=[...editState.skills,id].join('、');
      updateBadge();break;
    }
    case 'portrait':facePicker();break;
    case 'look':editState.avatar='';editState.look=Number(id);dialog.close();updateBadge();break;
    case 'archive':case 'restore':
      if(action==='archive'&&!confirm('将这位成员移入智能体仓？原有会话与项目关系将保留，可随时恢复。'))return;
      await save({action:'archive',id,archived:action==='archive'});
      go('team/'+(action==='restore'?id:selected)+'?mode='+mode);notice(action==='archive'?'成员已移入智能体仓':'成员已恢复');break;
    case 'newRelation':
      modal('选择项目','<p class="hint">在项目成员列表中确认选择后保存。</p>'+join(data.projects,p=>btn('include',esc(p.name),'folder','row',p.id,'data-agent="'+id+'"'))+btn('createWith','新建项目','plus','row',id));break;
    case 'include':projectForm(id,b.dataset.agent);break;
    case 'createWith':projectForm('',id);break;
    case 'talk':roomForm('','',id);break;
    case 'newRoom':roomForm();break;
    case 'newGroup':roomForm(id);break;
    case 'roomEdit':roomForm(by(data.rooms,id).projectId,id);break;
    case 'archiveMessages':{
      if(!confirm('将总任务群的现有消息移入只读存档，保留交接记录和回放。存档后不能移回原群，确定继续？'))return;
      await save({action:'archiveMessages',id});
      render();notice('消息已保存为只读存档，总任务群可以继续使用。');break;
    }
    case 'addMemory':case 'memoryEdit':{
      const m=action==='memoryEdit'?by(data.memories,id):null;
      form(m?'编辑记忆':'新增记忆','memory',area('text','记忆内容',m?.text,2000,true,6,'避免记录账号口令和个人敏感信息。'),m?.id||'',{agentId:m?.agentId||id},!!m);break;
    }
    case 'addProject':case 'projectEdit':projectForm(id);break;
    case 'overview':overview(id);break;
    case 'fileNew':fileForm(id);break;
    case 'fileAgent':fileForm(currentRoom().projectId,id);break;
    case 'wiki':{
      const f=data.files.find(x=>x.projectId===id&&x.name==='项目 Wiki.md');
      fileForm(id,f?.agentId||'',f?.id||'',true);break;
    }
    case 'file':{const f=by(data.files,id);fileForm(f.projectId,f.agentId,id);break;}
    case 'download':{
      const f=$('#modalForm');
      const url=URL.createObjectURL(new Blob([f.elements.text.value],{type:'text/plain;charset=utf-8'}));
      const a=document.createElement('a');a.href=url;a.download=(f.elements.name.value||'项目资料').replace(/[^\w.\u4e00-\u9fff-]/g,'_');
      if(!/\.(txt|md|json|csv)$/i.test(a.download))a.download+='.txt';
      a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);break;
    }
    case 'taskNew':taskForm(id);break;
    case 'taskEdit':taskForm(by(data.tasks,id).projectId,id);break;
    case 'filterTask':taskFilter=id;render();break;
    case 'remove':{
      const kind=$('#modalForm').dataset.kind;
      if(!confirm('确认删除这条记录？删除后无法在页面恢复。'))return;
      await save({action:'remove',kind,id});dialog.close();
      if(kind==='room')go('history');else render();notice('已删除');break;
    }
    case 'mention':$('.mention').hidden=!$('.mention').hidden;break;
    case 'mentionSelect':mention(id);break;
    case 'suggest':$('#compose textarea').value=id;$('#compose textarea').dispatchEvent(new Event('input',{bubbles:true}));$('#compose textarea').focus();break;
    case 'context':showContext();break;
    case 'assistant':modal('消息与助手',join(recent().filter(r=>r.unread),roomLine)||'<p class="hint">暂无未读消息</p>','');
      dialog.insertAdjacentHTML('beforeend','<div class="dialogFoot mt">'+link('#/history','全部会话','chat','button outline')+write('talk','联系 '+esc(active()[0].name),'plus','primary',active()[0].id)+'</div>');break;
    case 'resetGuest':
      if(guest)modal('清空访客工作台','<p>此标签页中的角色、资料、任务和密钥将被清除。请先导出要保留的成果，已经发出的请求仍可能计费。</p><div class="dialogFoot">'+btn('close','取消','','outline')+btn('confirmResetGuest','确认清空','','danger')+'</div>');break;
    case 'confirmResetGuest':guest?.reset();break;
    case 'me':
      if(cloud){modal('个人空间','<p>团队、项目、任务与个人密钥加密同步。请等待顶部显示已同步，再切换设备。正在运行的任务需要保持本页开启。</p>'+missionSettings());break;}
      if(guest){modal('访客工作台','<p class="copy">工作台由当前浏览器独立运行。任务记录只在本标签页中保存，密钥仅在内存中使用，刷新后即清除。请在关闭前导出成果。</p><div class="dialogFoot">'+missionSettings()+btn('resetGuest','清空访客工作台','','danger')+'</div>');break;}
      modal('个人空间','<div class="line"><span class="self">'+esc(user.name.slice(0,1))+'</span><strong>'+esc(user.name)+'</strong><span class="pill">'+roleName[user.role]+'</span></div><div class="separator"></div>'+link('/workbench#/me','训练档案与个人设置','team')+link('/workbench#/plans','我的训练计划','book')+link('#/projects','项目管理','folder')+btn('logout','退出登录','exit','row'));break;
    case 'logout':{
      const out=await fetch('/api/marvis/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
      if(!out.ok)throw Error('退出失败，请重试');
      location.replace('/marvis.html');break;
    }
    case 'reload':location.reload();break;
  }
}
document.addEventListener('click',event=>{
  const b=event.target.closest('[data-act]'),l=event.target.closest('a[href]');
  if(l){closePanels();dialog.close();}
  if(!b)return;
  act(b).catch(showError);
});
document.addEventListener('dblclick',e=>{const el=e.target.closest('.member');if(el)details(agent(el.dataset.id));});
document.addEventListener('submit',e=>{e.preventDefault();if(!pending)submit(e.target).catch(showError);});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){closePanels();if($('.mention'))$('.mention').hidden=true;}
  if(e.key==='Enter'&&!e.isComposing&&e.target.matches('#compose textarea')&&!e.shiftKey&&!matchMedia('(pointer:coarse)').matches){
    e.preventDefault();$('#compose').requestSubmit();
  }
  if([' ','Enter'].includes(e.key)&&e.target.matches('.badge[data-act]')){e.preventDefault();details();}
});
document.addEventListener('input',e=>{
  const t=e.target;
  if(t.closest('#agentForm'))updateBadge();
  if(t.matches('#compose textarea')){
    if(target&&!t.value.startsWith('@'+agent(target).name+' ')){target='';$('#mentionName').textContent='';}
    $('.mention').hidden=!t.value.endsWith('@');drafts.set(key,{text:t.value,agentId:target});
  }
  if(t.id==='filter'){
    const q=t.value.trim().toLowerCase();let n=0;
    document.querySelectorAll('[data-room]').forEach(el=>{
      const r=by(data.rooms,el.dataset.room);
      el.hidden=![r.name,project(r.projectId)?.name||'',...r.messages.map(m=>m.text)].some(v=>v.toLowerCase().includes(q));
      if(!el.hidden)n++;
    });
    $('#noMatches').hidden=n>0;
  }
});
document.addEventListener('change',async e=>{
  const t=e.target;
  try{
    if(t.id==='avatar')await readPhoto(t.files[0]);
    if(t.id==='openFile'&&t.files[0]){
      const f=t.files[0];
      if(f.size>200000||!/\.(txt|md|json|csv)$/i.test(f.name))throw Error('请导入 5 万字符以内的文本文件。');
      const raw=await f.text();
      if(raw.length>50000||raw.includes('\x00'))throw Error('请检查文本编码和长度。');
      const fields=t.form.elements;fields.name.value=f.name;fields.text.value=raw;
    }
    if(t.matches('select[name=projectId]')&&t.form.elements.agentId)t.form.elements.agentId.innerHTML=pick('',agentOptions(t.value));
  }catch(err){showError(err);}
});
dialog.addEventListener('close',()=>{const f=$('#keyForm',dialog);if(f)f.reset();});
window.addEventListener('hashchange',routeChanged);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&currentRoom()?.unread&&writable&&!pending)markRead(currentRoom());});
async function boot(){
  try{const first=await request();scope=first.scope;accept(first);routeChanged();if(guest||window.EventSource)connect();}
  catch(e){app.innerHTML='<div class="empty">'+esc(msgError(e))+' '+btn('reload','重新加载','','outline')+'</div>';}
}
boot();
})();
