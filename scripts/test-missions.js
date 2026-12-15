#!/usr/bin/env node
/* node scripts/test-missions.js · 独立临时库。经工作台接口驱动任务，所有模型响应均为测试桩。 */
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore, verifyAudit } = require('../marvis/store');
const { handle } = require('../marvis/studio');

const goal = '演示任务，准备周末跑步训练营招募文案及现场签到流程。';
const replies = [
  JSON.stringify({ steps: [
    { worker: 1, title: '起草招募稿', instruction: '说明报名方式和集合地点。' },
    { worker: 2, title: '复核文案', instruction: '核对上一步的文案并补充签到流程。' }
  ] }),
  JSON.stringify({ result: '周末跑团，集合点待确认。', note: '请补充签到安排。' }),
  JSON.stringify({ result: '志愿者核对报名编号，现场确认签到。', note: '请汇总招募稿和签到流程。' }),
  '招募与签到方案（测试输出）'
];

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'achen-missions-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = await createStore(dir).init();
  const owner = store.db.users.find(u => u.role === 'owner');
  const viewer = store.db.users.find(u => u.role === 'viewer');
  const member = { id: 'mission_member', name: '测试学员', role: 'member', status: 'active', workspaceId: owner.workspaceId };
  store.db.users.push(member);
  const other = { ...owner, workspaceId: 'ws_demo' };
  const ws = store.db.workspaces.find(w => w.id === owner.workspaceId);
  const gateway = {
    available: m => m.provider === 'mock',
    approxTokens: s => Math.ceil(s.length / 3),
    invoke: () => assert.fail('不能绕过任务模型网关')
  };
  const calls = [];
  const deepseek = {
    model: { id: 'studio_deepseek', name: 'DeepSeek Flash', provider: 'deepseek' },
    available: user => user.role === 'owner',
    source: user => user.role === 'owner' ? 'server' : '',
    async invoke(req) {
      calls.push(req);
      return { text: replies[calls.length - 1], tokens: 17, inputTokens: 11, outputTokens: 6, cost: null, modelId: 'studio_deepseek' };
    }
  };
  const blocked = t.mock.method(globalThis, 'fetch', async () => assert.fail('任务测试禁止访问网络'));
  t.after(() => assert.equal(blocked.mock.callCount(), 0));

  async function call(user, body, expected = 200, source = store) {
    const { status, result } = await handle({
      store: source, user, gateway, deepseek, missionDelay: 0, method: body ? 'POST' : 'GET', body,
      send(status, result) { return { status, result }; }
    });
    assert.equal(status, expected, [body?.action || 'GET', status, result.code, result.error].join(' '));
    return structuredClone(result);
  }
  const get = async (user = owner) => (await call(user)).studio;
  const post = async (body, expected = 200, user = owner) => {
    const { version } = await get(user);
    return call(user, { version, requestId: randomUUID(), ...body }, expected);
  };
  const initial = await get();
  const project = initial.projects[0];
  const start = {
    action: 'missionStart', title: '跑步营筹备', goal, leadId: project.agentIds[0], projectId: project.id, provider: 'mock'
  };
  const external = { ...start, provider: 'deepseek', allowExternal: true };
  async function waitFor(id, state) {
    const deadline = Date.now() + 4000;
    let current;
    do {
      current = (await get()).missions.find(m => m.id === id);
      if (current?.status === state) return current;
      if (current && current.status !== 'running') break;
      await new Promise(resolve => setTimeout(resolve, 10));
    } while (Date.now() < deadline);
    assert.fail(['任务未达到目标状态', state, current?.status, current?.error].join(' '));
  }
  return { dir, store, ws, owner, other, viewer, member, deepseek, calls, get, post, call, start, external, initial, waitFor };
}

test('团队可改名并更换主智能体，按账号和工作区隔离，校验名称、成员及版本', async t => {
  const { initial, get, post, member, other, viewer } = await setup(t);
  const team = { action: 'team', teamName: '周末跑团', leadId: initial.agents[1].id };
  await post(team, 403, viewer);
  await post({ ...team, teamName: '   ' }, 422);
  await post({ ...team, leadId: 'missing' }, 404);
  const changed = await post(team);
  assert.equal(changed.studio.teamName, team.teamName);
  assert.equal(changed.studio.leadId, team.leadId);
  assert.equal((await post({ ...team, version: initial.version }, 409)).code, 'VERSION_CONFLICT');
  for (const user of [member, other]) {
    const studio = await get(user);
    assert.notEqual(studio.teamName, team.teamName);
    assert.notEqual(studio.leadId, team.leadId);
    await post(team, 404, user);
  }
  assert.deepEqual(await get(), changed.studio);
});

test('演示指令一次提交即拆解、分配、交接和汇总，刷新与重启可读，重放不重复执行', async t => {
  const { dir, store, owner, other, member, calls, get, post, start, initial, waitFor } = await setup(t);
  const payload = { ...start, version: initial.version, requestId: randomUUID() };
  const { id } = await post(payload);
  assert.ok(id);
  const m = await waitFor(id, 'done');
  assert.equal(m.provider, 'mock');
  assert.equal(m.goal, goal);
  assert.ok(m.summary.trim());
  assert.ok(m.steps.length >= 2 && m.steps.length <= 3);
  assert.ok(new Set(m.steps.map(s => s.agentId)).size >= 2);
  const studio = await get();
  const tasks = studio.tasks.filter(x => x.missionId === m.id);
  assert.equal(tasks.length, m.steps.length);
  for (const s of m.steps) {
    assert.ok(initial.projects[0].agentIds.includes(s.agentId) && s.agentId !== start.leadId);
    assert.ok(s.result.trim() && s.note.trim());
    const item = tasks.find(x => x.id === s.taskId);
    assert.equal(item.status, 'done');
    assert.equal(item.title, s.title);
    assert.equal(item.projectId, start.projectId);
    assert.equal(item.agentId, s.agentId);
    assert.equal(item.instruction, s.instruction);
    assert.equal(item.result, s.result);
  }
  const room = studio.rooms.find(r => r.main && r.projectId === start.projectId);
  const messages = room.messages.filter(x => x.missionId === id);
  assert.ok(messages.some(x => x.kind === 'handoff'));
  assert.ok(messages.some(x => x.agentId === start.leadId));
  assert.ok(m.steps.every(s => messages.some(x => x.agentId === s.agentId)));
  assert.ok(studio.rooms.every(r => r === room || r.messages.length === 0));
  assert.equal((await post(payload)).id, id);
  await post({ ...payload, goal: '另一项任务' }, 409);
  assert.deepEqual(await get(), studio);
  assert.equal(calls.length, 0);
  assert.equal(store.db.usage.length, 0);
  for (const user of [member, other]) {
    assert.ok(!(await get(user)).missions?.length);
    await post({ action: 'missionEdit', id, title: '越权修改' }, 404, user);
    await post({ action: 'missionStop', id }, 404, user);
    await post({ action: 'missionResume', id }, 404, user);
    await post({ action: 'task', id: m.steps[0].taskId, title: '越权改名' }, 404, user);
  }
  const reloaded = await createStore(dir).init();
  assert.deepEqual(reloaded.db.studios[0].studio, studio);
  assert.ok(verifyAudit(reloaded.db, owner.workspaceId).ok);
  assert.ok(!JSON.stringify(reloaded.db.audits).includes(goal));
});

test('拒绝重复、非项目或离岗的协作者，明确指派单个成员时不派发给其他成员', async t => {
  const { start, initial, post, get, waitFor } = await setup(t);
  const [, worker, inactive] = initial.projects[0].agentIds;
  const outsider = initial.agents.find(a => !initial.projects[0].agentIds.includes(a.id));
  await post({ action: 'agent', ...initial.agents.find(a => a.id === inactive), status: 'break' });
  for (const workerIds of [[], [start.leadId], [worker, worker], [outsider.id], [inactive], ['unknown']]) {
    await post({ ...start, workerIds }, 422);
  }
  assert.equal((await get()).missions.length, 0);
  const { id } = await post({ ...start, workerIds: [worker] });
  const job = await waitFor(id, 'done');
  assert.ok(job.steps.length >= 2 && job.steps.every(step => step.agentId === worker));
  assert.ok((await get()).tasks.every(task => task.agentId === worker));
});

test('完成后可改任务名、目标和步骤内容，不篡改已出具的汇总与执行结果', async t => {
  const { start, post, get, waitFor } = await setup(t);
  const { id } = await post(start);
  const m = await waitFor(id, 'done');
  const edit = { action: 'missionEdit', id, title: '第二期筹备', goal: '修改下期的签到预案。' };
  await post({ ...edit, title: '' }, 422);
  await post(edit);
  const s = m.steps[0];
  await post({ action: 'task', id: s.taskId, title: '更新签到稿', instruction: '在新一期增加应急联系人。' });
  const studio = await get();
  const updated = studio.missions.find(x => x.id === id);
  assert.equal(updated.title, edit.title);
  assert.equal(updated.goal, edit.goal);
  assert.equal(updated.summary, m.summary);
  const task = studio.tasks.find(x => x.id === s.taskId);
  assert.equal(task.title, '更新签到稿');
  assert.equal(task.instruction, '在新一期增加应急联系人。');
  assert.equal(task.result, s.result);
  await post({ action: 'missionResume', id }, 409);
});

test('外部任务首先验证授权，确认后按顺序调用模型，交接传入前序成果并累计实际用量', async t => {
  const { post, get, member, viewer, ws, deepseek, external, calls, waitFor, store } = await setup(t);
  await post(external, 403, viewer);
  const project = (await get(member)).projects[0];
  await post({ ...external, leadId: project.agentIds[0], projectId: project.id }, 403, member);
  assert.equal((await post({ ...external, allowExternal: false }, 409)).code, 'EXTERNAL_CONFIRM');
  assert.equal(calls.length, 0);
  await post({ action: 'memory', agentId: external.leadId, text: '与本任务无关的个人记忆' });
  await post({ action: 'file', projectId: external.projectId, name: '内部.md', text: '与本任务无关的文档内容' });
  const payload = { ...external, requestId: randomUUID() };
  const { id } = await post(payload);
  const result = await waitFor(id, 'done');
  assert.equal(result.summary, replies.at(-1));
  assert.equal(result.provider, deepseek.model.provider);
  assert.equal(result.calls, replies.length);
  assert.equal(result.tokens, 17 * replies.length);
  assert.equal(ws.usedTokens, result.tokens);
  assert.equal(store.db.usage.reduce((sum, item) => sum + item.tokens, 0), result.tokens);
  assert.deepEqual(calls.map(c => c.json), [true, true, true, false]);
  const inputs = calls.map(c => JSON.stringify(c.messages));
  for (const input of inputs) assert.doesNotMatch(input, /无关的个人记忆|无关的文档内容/);
  assert.ok(inputs[0].includes(goal));
  assert.match(inputs[2], /周末跑团，集合点待确认/);
  assert.match(inputs[3], /周末跑团，集合点待确认/);
  assert.match(inputs[3], /志愿者核对报名编号/);
  assert.equal((await post(payload)).id, id);
  assert.equal(calls.length, replies.length);
});

test('供应商出错时中止并保存失败状态，不泄漏异常原文或自动重试', async t => {
  const { post, get, deepseek, external, waitFor } = await setup(t);
  let attempts = 0;
  deepseek.invoke = async () => {
    attempts++;
    throw new Error('上游响应不应回传');
  };
  const payload = { ...external, requestId: randomUUID() };
  const { id } = await post(payload);
  const m = await waitFor(id, 'failed');
  assert.ok(m.error);
  assert.ok(!m.summary);
  assert.doesNotMatch(JSON.stringify(await get()), /上游响应不应回传/);
  assert.equal((await post(payload)).id, id);
  assert.equal(attempts, 1);
  assert.equal((await post({ action: 'missionResume', id }, 409)).code, 'EXTERNAL_CONFIRM');
  assert.equal(attempts, 1);
});

test('执行中改名不被异步回写覆盖，停止撤销后续调用，迟到结果不能复活任务', { timeout: 6000 }, async t => {
  const { deepseek, post, get, external, waitFor } = await setup(t);
  const invoke = deepseek.invoke.bind(deepseek);
  let unblock, entered;
  const waiting = new Promise(resolve => { unblock = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  let n = 0;
  deepseek.invoke = async req => {
    if (++n === 2) {
      entered(req);
      // 故意忽略中断信号，模拟已经生成、停止后才返回的结果。
      await waiting;
    }
    return invoke(req);
  };
  t.after(unblock);
  const { id } = await post(external);
  const { signal } = await started;
  const mission = (await get()).missions.find(x => x.id === id);
  assert.equal(mission.status, 'running');
  assert.equal(mission.steps.length, 2);
  await post(external, 409);
  await post({ action: 'task', id: mission.steps[0].taskId, instruction: '改掉进行中要求' }, 409);
  await post({ action: 'remove', id: mission.steps[0].taskId, kind: 'task' }, 409);
  await post({ action: 'archive', id: mission.steps[0].agentId, archived: true }, 409);
  await post({ action: 'missionEdit', id, title: '换目标', goal: '改变执行中的任务' }, 409);
  const title = '跑团物料整理';
  await post({ action: 'missionEdit', id, title });
  await post({ action: 'task', id: mission.steps[0].taskId, title: '跑团招募初稿' });
  await post({ action: 'missionStop', id });
  assert.equal(signal.aborted, true);
  unblock();
  await new Promise(resolve => setImmediate(resolve));
  const stopped = await waitFor(id, 'stopped');
  assert.equal(stopped.title, title);
  assert.equal(stopped.goal, goal);
  assert.equal(n, 2);
  assert.ok(!stopped.summary && !stopped.steps[0].result);
  const item = (await get()).tasks.find(x => x.id === mission.steps[0].taskId);
  assert.equal(item.title, '跑团招募初稿');
  assert.ok(!item.result);
});

test('本地任务创建写盘失败时回滚，使用原请求编号可安全重试', async t => {
  const { start, post, get, initial, store, waitFor } = await setup(t);
  const payload = { ...start, requestId: randomUUID() };
  const save = store.save;
  store.save = () => { throw new Error('模拟磁盘写入失败'); };
  await post(payload, 503);
  assert.deepEqual(await get(), initial);
  store.save = save;
  const { id } = await post(payload);
  await waitFor(id, 'done');
  assert.equal((await get()).missions.length, 1);
});

test('模型返回越界分工时计入已发生用量，不创建越权子任务、不静默降级为演示', async t => {
  const { post, get, external, waitFor, deepseek, ws, calls } = await setup(t);
  const invoke = deepseek.invoke.bind(deepseek);
  deepseek.invoke = async req => ({
    ...await invoke(req),
    text: JSON.stringify({ steps: [
      { worker: 1, title: '步骤一', instruction: '准备材料' },
      { worker: 99, title: '越权步骤', instruction: '给非团队成员派单' }
    ] })
  });
  const { id } = await post(external);
  const m = await waitFor(id, 'failed');
  assert.equal(calls.length, 1);
  assert.equal(ws.usedTokens, 17);
  assert.equal(m.provider, 'deepseek');
  assert.ok(!m.summary);
  assert.equal((await get()).tasks.length, 0);
});

test('第二步失败后显式续跑，从未完成步骤恢复，不重复拆解、建任务或收取已完成步骤的用量', async t => {
  const { post, get, deepseek, external, waitFor, ws, calls } = await setup(t);
  let attempts = 0;
  const invoke = deepseek.invoke.bind(deepseek);
  deepseek.invoke = async req => {
    if (++attempts === 3) throw new Error('模拟第二个子任务中断');
    return invoke(req);
  };
  const { id } = await post(external);
  const failed = await waitFor(id, 'failed');
  assert.equal(attempts, 3);
  assert.equal(failed.steps[0].result, JSON.parse(replies[1]).result);
  assert.ok(!failed.steps[1].result);
  assert.equal(ws.usedTokens, 34);
  const payload = { action: 'missionResume', id, allowExternal: true, requestId: randomUUID() };
  await post(payload);
  const done = await waitFor(id, 'done');
  assert.equal(done.summary, replies.at(-1));
  assert.equal(done.steps[0].result, failed.steps[0].result);
  assert.equal(done.steps[1].result, JSON.parse(replies[2]).result);
  assert.deepEqual(done.steps.map(s => s.taskId), failed.steps.map(s => s.taskId));
  assert.equal((await get()).tasks.length, failed.steps.length);
  assert.match(JSON.stringify(calls[2].messages), /周末跑团，集合点待确认/);
  await post(payload);
  assert.equal(attempts, 5);
  assert.equal(ws.usedTokens, 68);
});

test('服务重启读取执行中的快照，仅提示中断，不自动重发不确定的外部调用', async t => {
  const { dir, owner, post, call, deepseek, external, waitFor, calls } = await setup(t);
  const restartDir = path.join(dir, 'restart');
  fs.mkdirSync(restartDir);
  const invoke = deepseek.invoke.bind(deepseek);
  deepseek.invoke = async req => {
    // 第一项已完成，第二项尚未收到响应，此时保留一份崩溃前的文件。
    if (calls.length === 2) fs.copyFileSync(path.join(dir, 'marvis.json'), path.join(restartDir, 'marvis.json'));
    return invoke(req);
  };
  const { id } = await post(external);
  await waitFor(id, 'done');
  await new Promise(resolve => setImmediate(resolve));
  const before = calls.length;
  const recovered = await createStore(restartDir).init();
  const snapshot = structuredClone(recovered.db.studios);
  assert.equal(snapshot[0].studio.missions.find(x => x.id === id).status, 'running');
  const { studio } = await call(owner, null, 200, recovered);
  const m = studio.missions.find(x => x.id === id);
  assert.equal(m.status, 'interrupted');
  assert.equal(m.steps[0].result, JSON.parse(replies[1]).result);
  assert.ok(!m.steps[1].result);
  assert.ok(!m.summary);
  const request = { action: 'missionResume', id, version: studio.version, requestId: randomUUID() };
  assert.equal((await call(owner, request, 409, recovered)).code, 'EXTERNAL_CONFIRM');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, before);
  assert.deepEqual(recovered.db.studios, snapshot);
});

test('缺少凭据或额度时不调用模型，恢复额度仍需用户确认后才可继续', async t => {
  const { get, post, deepseek, calls, external, ws, waitFor } = await setup(t);
  const available = deepseek.available;
  deepseek.available = () => false;
  await post(external, 409);
  assert.equal((await get()).missions.length, 0);
  deepseek.available = available;
  const quota = ws.quotaTokens;
  ws.quotaTokens = 0;
  const { id } = await post(external);
  const failure = await waitFor(id, 'failed');
  assert.match(failure.error, /额度/);
  assert.equal(failure.calls, 0);
  assert.equal(calls.length, 0);
  ws.quotaTokens = quota;
  await post({ action: 'missionResume', id }, 409);
  assert.equal(calls.length, 0);
  await post({ action: 'missionResume', id, allowExternal: true });
  await waitFor(id, 'done');
  assert.equal(calls.length, replies.length);
});

test('每步发起外部请求前重新检查权限，工作台权限降级后不再调用模型', async t => {
  const { owner, post, calls, external, waitFor, deepseek } = await setup(t);
  const invoke = deepseek.invoke.bind(deepseek);
  deepseek.invoke = async req => {
    const result = await invoke(req);
    owner.role = 'viewer';
    return result;
  };
  const { id } = await post(external);
  const mission = await waitFor(id, 'failed');
  assert.equal(calls.length, 1);
  assert.match(mission.error, /权限/);
  assert.ok(!mission.summary);
  await post({ action: 'missionResume', id, allowExternal: true }, 403);
  assert.equal(calls.length, 1);
});

test('工牌直连 DeepSeek 只对所有者开放，普通对话也须确认，且重试不重复计量', async t => {
  const { member, owner, call, post, initial, deepseek, calls, ws } = await setup(t);
  const descriptor = deepseek.model;
  const staffView = await call(member);
  assert.ok(!staffView.models.some(x => x.id === descriptor.id));
  await post({ action: 'agent', ...staffView.studio.agents[0], modelId: descriptor.id }, 404, member);
  assert.ok((await call(owner)).models.some(x => x.id === descriptor.id && x.available));
  const a = initial.agents[0];
  await post({ action: 'agent', ...a, modelId: descriptor.id });
  const req = { action: 'send', id: initial.rooms[0].id, text: '测试普通对话', agentId: a.id, requestId: randomUUID() };
  assert.equal((await post(req, 409)).code, 'EXTERNAL_CONFIRM');
  assert.equal(calls.length, 0);
  const approved = { ...req, allowExternal: true };
  const result = await post(approved);
  const reply = result.studio.rooms[0].messages.at(-1);
  assert.equal(reply.provider, 'deepseek');
  assert.equal(reply.text, replies[0]);
  assert.deepEqual(await post(approved), result);
  assert.equal(calls.length, 1);
  assert.equal(ws.usedTokens, 17);
});

test('认证失败后限定 4 次续跑，连同首次失败不超过 5 次，不重试已发出的调用', async t=>{
  const { post, deepseek, external, waitFor, calls }=await setup(t);
  const invoke=deepseek.invoke.bind(deepseek);
  let n=0;
  deepseek.invoke=async req=>{
    if(++n===1)throw Object.assign(new Error('认证失败'),{code:'DEEPSEEK_HTTP_401'});
    return invoke(req);
  };
  const {id}=await post(external);
  const failed=await waitFor(id,'failed');
  assert.equal(failed.calls,1);
  for(const maxCalls of [3,6,4.5,'4']){
    await post({action:'missionResume',id,allowExternal:true,maxCalls},422);
  }
  await post({action:'missionResume',id,allowExternal:true,maxCalls:4});
  const result=await waitFor(id,'done');
  assert.equal(n,5);
  assert.equal(result.calls,5);
  assert.match(JSON.stringify(calls[0].messages),/恰好 2 个/);
  assert.equal(result.tokens,68);
});

test('预算只够两项分工时拒绝越额拆解，保留已上报的用量',async t=>{
  const { post, deepseek, external, waitFor, calls }=await setup(t);
  const invoke=deepseek.invoke.bind(deepseek);
  const {steps}=JSON.parse(replies[0]);
  steps.push({...steps[0],title:'第三项'});
  deepseek.invoke=async req=>({...await invoke(req),text:JSON.stringify({steps})});
  const {id}=await post({...external,maxCalls:4});
  const result=await waitFor(id,'failed');
  assert.equal(result.calls,1);
  assert.equal(result.tokens,17);
  assert.equal(calls.length,1);
  assert.equal(result.steps.length,0);
});

test('同轮模型只接收授权时的工牌和步骤标题，在岗成员后续改名和编辑仍然保留', async t => {
  const { initial, get, post, external, deepseek, calls, waitFor } = await setup(t);
  const [lead, worker, reviewer] = initial.agents;
  const invoke = deepseek.invoke.bind(deepseek);
  deepseek.invoke = async req => {
    const result = await invoke(req);
    if (calls.length === 1) {
      // 拆解响应返回前修改工牌。后面的执行、交接与汇总均须使用原来的授权内容。
      for (const [i, a] of [lead, worker, reviewer].entries()) {
        await post({ action: 'agent', ...a, name: '新姓名' + i, role: '新角色', style: '新风格', skills: ['新技能'] });
      }
    }
    if (calls.length === 2) {
      const m = (await get()).missions[0];
      await post({ action: 'task', id: m.steps[1].taskId, title: '新标题' });
    }
    return result;
  };
  const { id } = await post({ ...external, workerIds: [worker.id, reviewer.id] });
  await waitFor(id, 'done');
  const studio = await get();
  assert.deepEqual(studio.agents.slice(0, 3).map(a => a.name), ['新姓名0', '新姓名1', '新姓名2']);
  assert.ok(studio.tasks.some(a => a.title === '新标题' && a.status === 'done'));
  const sent = calls.map(c => JSON.stringify(c.messages));
  assert.equal(sent.length, 4);
  for (const payload of sent) assert.doesNotMatch(payload, /新姓名|新角色|新风格|新技能|新标题/);
  assert.ok(sent[1].includes(worker.name));
  assert.ok(sent[2].includes(reviewer.name));
  assert.ok(sent[3].includes(lead.name));
  assert.match(sent[3], /复核文案/);
  assert.ok(!JSON.stringify(studio.missions).includes(lead.style), '不将本轮工牌副本写入任务');
});

test('确认续跑采用重新授权的工牌，每次调用前还要检查成员当前是否在岗', async t => {
  const { initial, store, post, external, deepseek, calls, waitFor } = await setup(t);
  const worker = initial.agents[1];
  const invoke = deepseek.invoke.bind(deepseek);
  deepseek.invoke = async () => { throw new Error('演示中断'); };
  const { id } = await post(external);
  await waitFor(id, 'failed');
  await post({ action: 'agent', ...worker, style: '续跑授权风格' });
  deepseek.invoke = async req => {
    const result = await invoke(req);
    // 模拟工牌被其他管理流程停用，绕过前台编辑限制。
    store.db.studios[0].studio.agents.find(a => a.id === worker.id).status = 'offline';
    return result;
  };
  await post({ action: 'missionResume', id, allowExternal: true });
  const failed = await waitFor(id, 'failed');
  assert.match(failed.error, /在岗/);
  assert.equal(calls.length, 1);
  assert.match(JSON.stringify(calls[0].messages), /续跑授权风格/);
});
