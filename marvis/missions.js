/* 每个个人工作台最多有一条在执行的流水线。磁盘保留进度和产物，进程只保留取消信号。
   启动时不接管上次未知结果的模型请求，用户确认后才从首个缺失的产物继续。 */
'use strict';

const { setTimeout: sleep } = require('node:timers/promises');
const { id, nowISO } = require('./store');
const brain = require('./mission-brain');

module.exports = function createMissions({ check, field, item, choice, onDuty, commit, MAX_BYTES, MAX }) {
  const controllers = new WeakMap();
  const commands = new Set(['team','missionStart','missionEdit','missionStop','missionResume']);
  const running = s => s.missions?.find(m=>m.status==='running');
  const roomOf = (s,m) => s.rooms.find(r=>r.main && r.projectId===m.projectId);
  const agent = (s,key) => item(s.agents,key,'成员');
  const job = (s,key) => item(s.missions,key,'团队任务');
  const roster = (s,m) => [m.leadId,...m.workerIds].map(k=>agent(s,k));
  const actor = m => !m.steps.length ? m.leadId : m.steps.find(t=>!t.result)?.agentId || m.leadId;
  const stage = m => !m.steps.length ? 'plan' : m.steps.some(t=>!t.result) ? 'work' : 'summary';

  function active(store,lock) {
    if(!controllers.has(store))controllers.set(store,new Map());
    return controllers.get(store).get(lock);
  }
  // 兼容原版 JSON。只读访问不迁移文件，也不改版本。
  function view(s,store,lock) {
    const missions = (s.missions||[]).map(m=>{
      if(m.status!=='running'||active(store,lock)?.id===m.id)return m;
      return {...m,status:'interrupted',error:'服务曾中断。已完成的成果仍在，请核对用量后决定是否继续。'};
    });
    return {...s,missions,teamName:s.teamName||'智能体团队',leadId:s.leadId||s.agents.find(onDuty)?.id||''};
  }
  function authorize(user,m,b,deepseek) {
    if(m.provider!=='deepseek')return;
    check(user.role==='owner'&&user.status!=='disabled','仅所有者可使用 DeepSeek',403);
    check(deepseek.available(user),'请先在模型设置中配置 DeepSeek 密钥',409);
    check(b.allowExternal===true,'请确认发送任务和角色信息，并授权本轮模型调用。',409,'EXTERNAL_CONFIRM');
  }
  function participants(s,m) {
    const project=item(s.projects,m.projectId,'项目');
    const people=roster(s,m);
    check(people.length>=2&&people.every(a=>project.agentIds.includes(a.id)&&onDuty(a)),
      '主智能体和协作者都需要在岗并属于该项目。',409);
    return people;
  }
  function validate(s,m) {
    const people=participants(s,m);
    check(m.steps.every(t=>s.tasks.some(x=>x.id===t.taskId&&x.missionId===m.id&&x.agentId===t.agentId&&x.projectId===m.projectId)),
      '关联任务已移除或转交，请用新任务重新执行。',409);
    const room=roomOf(s,m);
    check(room&&room.messages.length<=490,'总任务群空间不足，请先在群内存档。',409);
    check(m.steps.length||s.tasks.length<=MAX.tasks-3,'任务看板空间不足，请先整理。',409);
    check(Buffer.byteLength(JSON.stringify(s))<MAX_BYTES-140000,'工作台存储空间不足，请先整理资料。',413);
    return people;
  }
  function edit(s,b,ctx) {
    const {user,deepseek}=ctx;
    if(b.action==='team'){
      const lead=agent(s,b.leadId);
      check(onDuty(lead),'请选择在岗的主智能体');
      s.leadId=lead.id;
      s.teamName=field(b.teamName,'团队名称',48,true);
      return {key:lead.id};
    }
    let m;
    if(b.action==='missionStart'){
      const project=item(s.projects,b.projectId,'项目');
      const leadId=b.leadId||s.leadId;
      const eligible=project.agentIds.filter(k=>k!==leadId&&onDuty(agent(s,k)));
      const workers=b.workerIds===undefined?eligible.slice(0,5):b.workerIds;
      check(Array.isArray(workers)&&workers.length>=1&&workers.length<=5&&new Set(workers).size===workers.length&&
        workers.every(k=>eligible.includes(k)),'请选择 1 至 5 位不同的在岗项目成员作为协作者');
      const goal=field(b.goal,'任务目标',4000,true,true).trim();
      const title=b.title===undefined?Array.from(goal.split(/\r?\n/)[0]).slice(0,36).join(''):b.title;
      m={id:id('mission'),title:field(title,'任务名称',120,true),goal,originalGoal:goal,leadId,projectId:project.id,
        workerIds:workers.slice(),provider:choice(b.provider,['mock','deepseek'],'执行方式'),
        steps:[],summary:'',tokens:0,calls:0,createdAt:nowISO(),attempt:0};
      s.missions.unshift(m);
    } else {
      m=job(s,b.id);
      if(b.action==='missionEdit'){
        if(b.title!==undefined)m.title=field(b.title,'任务名称',120,true);
        if(b.goal!==undefined&&b.goal!==m.goal){
          check(m.status!=='running','修改执行目标前请先停止任务',409);
          m.goal=field(b.goal,'任务目标',4000,true,true).trim();
        }
        return {key:m.id};
      }
      if(b.action==='missionStop'){
        check(['running','interrupted'].includes(m.status),'任务已经结束',409);
        m.status='stopped';m.updatedAt=nowISO();m.error='';
        for(const t of s.tasks)if(t.missionId===m.id&&t.status==='doing')t.status='todo';
        return {key:m.id,after:()=>{
          const token=active(ctx.store,ctx.lock);
          if(token?.id===m.id){
            controllers.get(ctx.store).delete(ctx.lock);
            token.controller.abort();
          }
        }};
      }
      check(['stopped','interrupted','failed'].includes(m.status),'当前状态不能继续执行',409);
      check(m.goal===m.originalGoal,'目标已修改，请按新目标重新发起，原成果保持不变。',409);
    }
    check(!running(s)&&!active(ctx.store,ctx.lock),'已有团队任务在执行，请先等待或停止。',409);
    authorize(user,m,b,deepseek);
    const people=validate(s,m);
    if(m.provider==='deepseek'){
      const limit=b.maxCalls??5;
      const needed=m.steps.length?m.steps.filter(t=>!t.result).length+1:4;
      check(Number.isInteger(limit)&&limit>=needed&&limit<=5,'本轮模型调用上限不足或无效。');
      m.budgetEnd=m.calls+limit;
    }
    m.status='running';m.error='';m.phase=stage(m);m.activeId=actor(m);m.updatedAt=nowISO();m.attempt++;
    const next=m.steps.find(t=>!t.result);
    if(next)item(s.tasks,next.taskId,'任务').status='doing';
    // 只复制本轮参与者已确认的工牌字段。留在执行器内存中，续跑经重新授权后再取新版本。
    const profiles=structuredClone(people.map(({id,name,role,skills,style})=>({id,name,role,skills,style})));
    return {key:m.id,after:()=>launch(ctx,m,profiles)};
  }

  function guard(s,b) {
    const m=running(s);
    if(!m)return;
    if(b.action==='project'&&m.projectId===b.id&&Array.isArray(b.agentIds)){
      check([m.leadId,...m.workerIds].every(k=>b.agentIds.includes(k)),'执行期间不能移除本次协作成员。',409);
    }
    if(['agent','archive'].includes(b.action)&&[m.leadId,...m.workerIds].includes(b.id)){
      check(b.action==='agent'&&onDuty(b),'执行期间不能让协作成员离岗。',409);
    }
    const step=m.steps.find(t=>t.taskId===b.id);
    if(!step)return;
    const task=item(s.tasks,step.taskId,'子任务');
    check(b.action==='task'&&['agentId','projectId','instruction','status'].every(k=>b[k]===undefined||b[k]===task[k]),
      '执行中可以改名。请先停止任务再修改要求、负责人或进度。',409);
  }
  function syncTask(s,task) {
    if(!task.missionId)return;
    const m=job(s,task.missionId);
    const step=m.steps.find(t=>t.taskId===task.id);
    if(!step||step.result)return; // 已交付步骤保留当时的执行快照
    step.title=field(task.title,'子任务名称',120,true);
    step.instruction=field(task.instruction,'子任务要求',1000,true,true);
    if(m.workerIds.includes(task.agentId))step.agentId=task.agentId;
  }

  function publish(s,m,fromId,toId,first,second,kind) {
    const room=roomOf(s,m),at=nowISO();
    const pair=toId&&fromId!==toId;
    const extra=pair?{eventId:id('evt'),kind}:{};
    const say=(agentId,text)=>{
      check(room.messages.length<500,'总任务群已满，请先存档。',409);
      room.messages.push({id:id('msg'),agentId,at,text,missionId:m.id,provider:'mission',
        model:m.provider==='mock'?'团队演示':'团队协作 · DeepSeek',...extra});
      room.unread++;
    };
    say(fromId,first);
    if(pair)say(toId,second);
    m.roomId=room.id;
  }
  function advance(s,m,res) {
    if(m.phase==='plan'){
      m.steps=res.map((entry,i)=>{
        const task={id:id('st'),...entry,projectId:m.projectId,missionId:m.id,status:i===0?'doing':'todo'};
        check(s.tasks.length<MAX.tasks,'任务看板已满。',409);
        s.tasks.push(task);
        return {...entry,taskId:task.id};
      });
      const first=m.steps[0];
      publish(s,m,m.leadId,first.agentId,'已拆成 '+m.steps.length+' 项。先请你负责「'+first.title+'」。',
        '收到，先处理「'+first.title+'」。','exchange');
    } else if(m.phase==='work'){
      const step=m.steps.find(t=>!t.result);
      const task=item(s.tasks,step.taskId,'子任务');
      Object.assign(step,res,{finishedAt:nowISO()});
      Object.assign(task,{result:res.result,status:'done'});
      const next=m.steps.find(t=>!t.result);
      if(next)item(s.tasks,next.taskId,'下一项任务').status='doing';
      publish(s,m,step.agentId,next?.agentId||m.leadId,res.note,
        next?'我接着完成「'+next.title+'」。':'收到全部成果，我来汇总。','handoff');
    } else {
      m.summary=res;m.status='done';m.finishedAt=nowISO();m.activeId='';m.phase='done';
      publish(s,m,m.leadId,null,'「'+m.title+'」已完成。\n\n'+res);
      return;
    }
    m.phase=stage(m);m.activeId=actor(m);
  }


  // 每轮只派一次请求。先持久化调用意图，拿到结果后重读最新版本合并，避免覆盖用户改名等操作。
  function launch(ctx,m,[lead,...workers]) {
    const {store,lock,user,notify,deepseek,missionDelay}=ctx;
    // 看板支持运行中改名。发给模型的标题沿用本轮拆解结果或确认续跑时的版本。
    let titles=m.steps.map(t=>t.title);
    const controller=new AbortController();
    const token={id:m.id,controller};
    const map=controllers.get(store);
    map.set(lock,token);
    const current=()=>store.db.studios.find(r=>r.workspaceId===user.workspaceId&&r.userId===user.id);
    const live=()=>map.get(lock)===token&&!controller.signal.aborted&&running(current().studio)?.id===m.id;
    function update(action,apply,usage) {
      if(!live())return;
      const record=current(),s=structuredClone(record.studio),target=job(s,m.id);
      apply(s,target);
      if(usage)target.tokens+=usage.tokens;
      target.updatedAt=nowISO();s.version++;
      check(Buffer.byteLength(JSON.stringify(s))<=MAX_BYTES,'存储不足，请先清理工作台资料。',413);
      commit(store,user,{...record,studio:s},action,m.id,usage,{phase:target.phase,attempt:target.attempt});
      notify?.();
    }
    async function run() {
      let usage;
      const delay=missionDelay??(m.provider==='mock'?4350:300);
      try{
        while(live()){
          await sleep(delay,undefined,{signal:controller.signal});
          if(!live())return;
          const db=store.db, s=current().studio, state=job(s,m.id);
          const auth=db.users.find(u=>u.id===user.id&&u.workspaceId===user.workspaceId);
          check(auth&&auth.status!=='disabled'&&['owner','developer','member'].includes(auth.role),'工作台访问权限已变更。',403);
          participants(s,state); // 实时检查在岗状态和项目归属，不能依赖工牌快照。
          const index=state.steps.findIndex(t=>!t.result);
          const method=state.phase==='summary'?'summarize':state.phase;
          const call=state.provider==='deepseek'?async(messages,json)=>{
            check(state.calls<state.budgetEnd,'本轮授权调用次数已用完。',409);
            check(auth.role==='owner'&&deepseek.available(auth),'DeepSeek 未配置或权限已变更。',403);
            const ws=item(db.workspaces,user.workspaceId,'工作区');
            const maxTokens=method==='summarize'?4096:method==='plan'?1600:2800;
            check(ws.usedTokens+maxTokens+Buffer.byteLength(JSON.stringify(messages))<=ws.quotaTokens,'工作区可用额度不足。',429);
            const minute=Date.now()-60000;
            const count=s.missions.reduce((n,x)=>n+(x.callTimes||[]).filter(t=>Date.parse(t)>minute).length,0);
            check(count<6,'团队模型调用已达每分钟 6 次，请稍后继续。',429);
            update('missionCalling',(_,x)=>{
              x.calls++;
              (x.callTimes??=[]).push(nowISO());
            });
            const answer=await deepseek.invoke({user:auth,messages,json,maxTokens,signal:controller.signal});
            usage=answer;
            return answer.text;
          }:undefined;
          const maxSteps=state.budgetEnd-state.calls===4?2:3;
          const steps=call?state.steps.map((t,i)=>({...t,title:titles[i]})):state.steps;
          const result=await brain[method]({goal:state.originalGoal,lead,workers,steps,index,call,maxSteps});
          if(!live())return;
          if(method==='plan')titles=result.map(t=>t.title);
          update('missionStep',(studio,target)=>advance(studio,target,result),usage);
          usage=undefined;
        }
      } catch(e) {
        if(!live())return;
        const safe=e.code==='INVALID_MODEL_OUTPUT'||e.code==='INVALID_MISSION_INPUT'||
          e.code?.startsWith('DEEPSEEK_')||e.name==='StudioError';
        update('missionFailed',(s,x)=>{
          x.status='failed';x.error=safe?e.message:'执行未完成，未自动重试。请核对模型状态、用量和存储。';
          for(const t of s.tasks)if(t.missionId===m.id&&t.status==='doing')t.status='todo';
        },usage||e.usage);
      } finally {
        if(map.get(lock)===token)map.delete(lock);
      }
    }
    // 磁盘持续不可写时仍保留上一份快照，后续读取显示中断，禁止静默重新计费。
    run().catch(()=>{try{notify?.();}catch{}});
  }
  return {commands,view,running,edit,guard,syncTask};
};
