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
  const pendingRevisions = m => new Set(m.reviews.flatMap(r=>r.changes.map(c=>c.index))
    .filter(i=>!m.steps[i].revisedAt));
  // 授权上限覆盖最坏情况。两位审稿人对同一稿件的意见合并为一次修订。
  function resumeCalls(m) {
    if(!m.steps.length)return m.maxCalls;
    const work=m.steps.filter(s=>!s.result).length;
    const reviews=2-m.reviews.length;
    return work+reviews+(reviews?m.steps.length:pendingRevisions(m).size)+1;
  }
  function chooseReviewers(m) {
    const authored=key=>m.steps.filter(s=>s.agentId===key).length;
    // 主智能体核对整体目标，另一位优先选没有参与撰稿的人，否则选已写稿件最少的成员。
    const peer=m.workerIds.slice().sort((a,b)=>authored(a)-authored(b))[0];
    return [m.leadId,peer];
  }
  function nextBatch(s,m) {
    let phase='plan',ids=[m.leadId],indices=[];
    if(m.steps.length){
      if(m.steps.some(t=>!t.result))phase='work';
      else if(m.collaborative&&m.reviews.length<2){
        phase='review';
        m.reviewerIds??=chooseReviewers(m);
        ids=m.reviewerIds.filter(k=>!m.reviews.some(r=>r.agentId===k));
      }else if(m.collaborative&&pendingRevisions(m).size)phase='revise';
      else phase='summary';
    }
    if(phase==='work'||phase==='revise'){
      ids=[];
      const revise=phase==='revise'?pendingRevisions(m):null;
      for(const [index,step] of m.steps.entries()){
        const ready=revise?revise.has(index):!step.result&&
          (!m.collaborative||step.dependsOn.every(i=>m.steps[i].result));
        if(!ready||ids.includes(step.agentId))continue;
        ids.push(step.agentId);indices.push(index);
        item(s.tasks,step.taskId,'子任务').status='doing';
        if(ids.length===(m.collaborative?3:1))break;
      }
    }
    check(ids.length,'没有可执行的步骤，请核对子任务依赖。',409);
    Object.assign(m,{phase,activeId:ids[0],activeIds:ids,activeIndexes:indices});
    if(m.collaborative)m.resumeCalls=resumeCalls(m);
  }
  function pauseBatch(s,m) {
    m.activeId='';m.activeIds=[];m.activeIndexes=[];
    if(m.collaborative)m.resumeCalls=resumeCalls(m);
    for(const t of s.tasks)if(t.missionId===m.id&&t.status==='doing')t.status='todo';
  }

  function active(store,lock) {
    if(!controllers.has(store))controllers.set(store,new Map());
    return controllers.get(store).get(lock);
  }
  // 兼容原版 JSON。只读访问不迁移文件，也不改版本。
  function view(s,store,lock) {
    let tasks=s.tasks;
    const missions = (s.missions||[]).map(m=>{
      if(m.status!=='running'||active(store,lock)?.id===m.id)return m;
      const paused={...m,status:'interrupted',
        error:'服务曾中断。已完成的成果仍在，请核对用量后决定是否继续。'};
      // 重启后不再有在途工作。任务看板和场景一起暂停，保留其他任务的手工状态。
      tasks=tasks.map(t=>t.missionId===m.id?{...t}:t);
      pauseBatch({tasks},paused);
      return paused;
    });
    return {...s,tasks,missions,teamName:s.teamName||'智能体团队',leadId:s.leadId||s.agents.find(onDuty)?.id||''};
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
    check(m.steps.length||s.tasks.length<=MAX.tasks-(m.maxSteps||3),'任务看板空间不足，请先整理。',409);
    const reserve=m.collaborative?125000+45000*(m.steps.length||m.maxSteps):140000;
    check(Buffer.byteLength(JSON.stringify(s))<MAX_BYTES-reserve,'工作台存储空间不足，请先整理资料。',413);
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
      check(b.collaborative===undefined||typeof b.collaborative==='boolean','协作模式无效');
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
      if(b.collaborative)Object.assign(m,{collaborative:true,reviews:[]});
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
        pauseBatch(s,m);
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
    if(m.collaborative){
      const real=m.provider==='deepseek';
      const needed=m.steps.length?resumeCalls(m):6;
      const fallback=m.steps.length?needed:m.maxCalls??16;
      const limit=real?(b.maxCalls===undefined?fallback:b.maxCalls):28;
      check(Number.isInteger(limit)&&limit>=needed&&limit<=28,'本轮模型调用上限不足或无效。');
      m.maxCalls=limit;
      if(!m.steps.length)m.maxSteps=Math.floor((limit-4)/2);
      if(real)m.budgetEnd=m.calls+limit;
    }else if(m.provider==='deepseek'){
      const limit=b.maxCalls??5;
      const needed=m.steps.length?m.steps.filter(t=>!t.result).length+1:4;
      check(Number.isInteger(limit)&&limit>=needed&&limit<=5,'本轮模型调用上限不足或无效。');
      m.budgetEnd=m.calls+limit;
    }
    const people=validate(s,m);
    m.status='running';m.error='';m.updatedAt=nowISO();m.attempt++;
    nextBatch(s,m);
    // 只复制本轮参与者已确认的工牌字段。留在执行器内存中，续跑经重新授权后再取新版本。
    const profiles=structuredClone(people.map(({id,name,role,skills,style})=>({id,name,role,skills,style})));
    return {key:m.id,after:()=>launch(ctx,m,profiles)};
  }

  function guard(s,b) {
    const m=running(s);
    if(!m)return;
    // 此轮最多产生 10 条消息。保留剩余名额，避免已产生费用后因群满丢失产物。
    const room=roomOf(s,m);
    if((b.action==='send'&&b.id===room.id)||(b.action==='exchange'&&b.roomId===room.id)||
       (b.action==='handoff'&&s.tasks.some(t=>t.id===b.id&&t.projectId===m.projectId))){
      const sent=room.messages.filter(x=>x.missionId===m.id).length;
      check(room.messages.length+2+Math.max(0,10-sent)<=500,'总任务群正在为团队任务保留消息空间，请先存档。',409);
    }
    if(b.action==='task'&&!b.id&&!m.steps.length)check(s.tasks.length<MAX.tasks-(m.maxSteps||3),
      '看板需为运行中的任务预留位置，请先整理。',409);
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
  function advance(s,m,slot,res) {
    const {agentId,index,phase}=slot,at=nowISO();
    // 每项完成后立即保存。同批内的其他成员可能仍在执行，不能因一个响应乱序而切换阶段。
    const pos=m.activeIds.indexOf(agentId);
    check(m.phase===phase&&pos>=0,'执行阶段已变化，请核对任务。',409);
    m.activeIds.splice(pos,1);
    m.activeIndexes.splice(pos,1);
    m.activeId=m.activeIds[0]||'';
    if(phase==='plan'){
      check(!m.collaborative||res.length<=m.maxSteps,'步骤数量超过本轮授权。',409);
      m.steps=res.map(entry=>{
        const task={id:id('st'),...entry,projectId:m.projectId,missionId:m.id,status:'todo'};
        check(s.tasks.length<MAX.tasks,'任务看板已满。',409);
        s.tasks.push(task);
        return {...entry,taskId:task.id};
      });
      const first=m.steps[0];
      publish(s,m,m.leadId,first.agentId,'已拆成 '+m.steps.length+' 项。先请你负责「'+first.title+'」。',
        '收到，先处理「'+first.title+'」。','exchange');
    } else if(phase==='work'||phase==='revise'){
      const step=m.steps[index];
      const task=item(s.tasks,step.taskId,'子任务');
      if(phase==='work'){
        if(m.collaborative)Object.assign(step,{originalResult:res.result,originalNote:res.note});
        step.finishedAt=at;
      }else step.revisedAt=at;
      Object.assign(step,res);
      Object.assign(task,{result:res.result,status:'done'});
      const next=m.steps.find(t=>!t.result);
      if(!m.collaborative){
        publish(s,m,step.agentId,next?.agentId||m.leadId,res.note,
          next?'我接着完成「'+next.title+'」。':'收到全部成果，我来汇总。','handoff');
      }else if(phase==='work'&&!next){
        m.reviewerIds=chooseReviewers(m);
        const reviewer=m.reviewerIds.find(k=>k!==step.agentId);
        publish(s,m,step.agentId,reviewer,res.note,'初稿已齐，我会核对全部 '+m.steps.length+' 项成果。','handoff');
      }else if(phase==='revise'&&!pendingRevisions(m).size){
        publish(s,m,step.agentId,null,'已修订「'+step.title+'」。'+res.note);
      }
    } else if(phase==='review'){
      m.reviews.push({agentId,comment:res.comment,changes:res.changes,at});
      // 固定展示顺序，避免网络快慢改变后续修订的意见顺序。
      m.reviews.sort((a,b)=>m.reviewerIds.indexOf(a.agentId)-m.reviewerIds.indexOf(b.agentId));
      const first=res.changes[0],target=first&&m.steps[first.index];
      const to=target?.agentId||(agentId!==m.leadId?m.leadId:m.steps[0].agentId);
      const discussion=res.comment+(first?'\n「'+target.title+'」'+first.instruction:'');
      publish(s,m,agentId,to,discussion,target?'收到，我会结合两份意见修订「'+target.title+'」。':'收到，保留这份复核意见。','exchange');
    } else {
      Object.assign(m,{summary:res,status:'done',finishedAt:at,phase:'done'});
      if(m.collaborative)m.resumeCalls=0;
      publish(s,m,m.leadId,null,'「'+m.title+'」已完成。\n\n'+res);
      return;
    }
    if(!m.activeIds.length)nextBatch(s,m);
    else if(m.collaborative)m.resumeCalls=resumeCalls(m);
  }

  // 每个步骤至多派一次请求。先持久化调用意图，再从最新版本合并成果，保留并行写入和用户改名。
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
      try{notify?.();}catch{} // 已落盘的调用不能因通知失败而重复计量。
    }

    let reserved=0;
    async function perform(state,slot) {
      let usage,hold=0;
      if(!live())return;
      const {agentId,index,phase}=slot;
      const method=phase==='summary'?'summarize':phase;
      const db=store.db, fresh=current().studio;
      const auth=db.users.find(u=>u.id===user.id&&u.workspaceId===user.workspaceId);
      check(auth&&auth.status!=='disabled'&&['owner','developer','member'].includes(auth.role),'工作台访问权限已变更。',403);
      participants(fresh,state);
      const call=state.provider==='deepseek'?async(messages,json)=>{
        // 每次派发都重读同批其他成员已占用的额度和次数，不能使用批次开始时的旧快照。
        const latest=current().studio, target=job(latest,m.id);
        check(live()&&target.calls<target.budgetEnd,'本轮授权调用次数已用完。',409);
        check(auth.role==='owner'&&deepseek.available(auth),'DeepSeek 未配置或权限已变更。',403);
        const ws=item(db.workspaces,user.workspaceId,'工作区');
        const maxTokens=method==='summarize'?4096:method==='plan'?(state.collaborative?4000:1600):2800;
        const requested=maxTokens+Buffer.byteLength(JSON.stringify(messages));
        check(ws.usedTokens+reserved+requested<=ws.quotaTokens,'工作区可用额度不足。',429);
        const minute=Date.now()-60000;
        const count=latest.missions.reduce((n,x)=>n+(x.callTimes||[]).filter(t=>Date.parse(t)>minute).length,0);
        const rate=state.collaborative?36:6;
        check(count<rate,'团队模型调用已达每分钟 '+rate+' 次，请稍后继续。',429);
        update('missionCalling',(_,x)=>{
          x.calls++;
          (x.callTimes??=[]).push(nowISO());
        });
        hold=requested;reserved+=hold;
        usage=await deepseek.invoke({user:auth,messages,json,maxTokens,signal:controller.signal});
        return usage.text;
      }:undefined;
      try {
        const maxSteps=state.collaborative?state.maxSteps:(state.budgetEnd-state.calls===4?2:3);
        const steps=call?state.steps.map((t,i)=>({...t,title:titles[i]})):state.steps;
        const reviewer=phase==='review'&&[lead,...workers].find(a=>a.id===agentId);
        const result=await brain[method]({goal:state.originalGoal,lead,workers,steps,index,call,maxSteps,
          collaborative:state.collaborative,reviewer,reviews:state.reviews});
        if(!live())return;
        if(method==='plan')titles=result.map(t=>t.title);
        update('missionStep',(studio,target)=>advance(studio,target,slot,result),usage);
      } catch(e) {
        // 即使格式校验失败，供应商明确返回的用量也按该次请求记录。其他人的成果独立提交。
        if(live()&&(usage||e.usage))update('missionUsage',()=>{},usage||e.usage);
        throw e;
      } finally {
        reserved-=hold;
      }
    }
    async function run() {
      const delay=missionDelay??(m.provider==='mock'?(m.collaborative?2600:4350):300);
      try{
        while(live()){
          await sleep(delay,undefined,{signal:controller.signal});
          if(!live())return;
          const state=job(current().studio,m.id);
          const batch=state.activeIds.map((agentId,i)=>({agentId,index:state.activeIndexes[i],phase:state.phase}));
          // 同批任务共享相同的输入快照。失败不触发自动重试，等待其他在途响应提交后再暂停。
          const results=await Promise.allSettled(batch.map(slot=>perform(state,slot)));
          const failure=results.find(r=>r.status==='rejected');
          if(failure)throw failure.reason;
        }
      } catch(e) {
        if(!live())return;
        const safe=e.code==='INVALID_MODEL_OUTPUT'||e.code==='INVALID_MISSION_INPUT'||
          e.code?.startsWith('DEEPSEEK_')||e.name==='StudioError';
        update('missionFailed',(s,x)=>{
          x.status='failed';x.error=safe?e.message:'执行未完成，未自动重试。请核对模型状态、用量和存储。';
          pauseBatch(s,x);
        });
      } finally {
        if(map.get(lock)===token)map.delete(lock);
      }
    }
    // 磁盘持续不可写时仍保留上一份快照，后续读取显示中断，禁止静默重新计费。
    run().catch(()=>{try{notify?.();}catch{}});
  }
  return {commands,view,running,edit,guard,syncTask};
};
