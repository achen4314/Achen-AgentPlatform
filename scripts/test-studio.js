#!/usr/bin/env node
/* node scripts/test-studio.js · 临时 JSON 库，模型网关由测试注入，不读取任何供应商配置。 */
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createStore, verifyAudit } = require('../marvis/store');
const { handle } = require('../marvis/studio');

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'achen-studio-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = await createStore(dir).init();
  const owner = store.db.users.find(x => x.role === 'owner');
  const viewer = store.db.users.find(x => x.role === 'viewer');
  const member = { id: 'test_member', name: '测试成员', role: 'member', workspaceId: owner.workspaceId };
  const gateway = {
    available: m => m.status === 'active',
    approxTokens: s => Math.ceil(s.length / 3),
    invoke: () => { throw new Error('本地模拟不应发起外部调用'); }
  };
  function call(user, body, expected = 200) {
    return handle({
      store, user, gateway, method: body ? 'POST' : 'GET', body,
      send(status, result) { return { status, result }; }
    }).then(({ status, result }) => {
      assert.equal(status, expected, (body?.action || 'GET') + ' 返回 ' + status + '，预期 ' + expected);
      return result;
    });
  }
  return { dir, store, owner, viewer, member, gateway, call, post: (b, status) => call(owner, b, status) };
}

test('权限和数据隔离覆盖工作区、登录账号、工牌、项目与群聊', async t => {
  const { store, owner, viewer, member, call, post } = await setup(t);
  const { studio, models } = await post();
  assert.equal(studio.agents.length, 6);
  assert.equal(studio.projects.length, 2);
  assert.ok(studio.rooms.every(r => r.messages.length === 0));
  assert.deepEqual(await post().then(r => r.studio), studio);
  assert.ok(models.every(m => !('baseUrl' in m) && !('apiKeyEnv' in m)));
  assert.ok((await call(member)).models.every(m => m.provider === 'mock'));
  await call(viewer, { action: 'project', name: '测试' }, 403);
  await call({ ...member, role: 'unknown' }, null, 403);
  assert.ok(!store.db.studios?.length);
  const otherWorkspace = { ...owner, workspaceId: 'ws_demo' };
  const privateCard = { ...studio.agents[0], name: '私有工牌' };
  await post({ action: 'agent', ...privateCard });
  assert.equal(store.db.agents[0].name, 'Atlas');
  for (const user of [member, otherWorkspace]) {
    const view = await call(user);
    assert.ok(view.studio.agents.every(a => a.name !== privateCard.name));
    await call(user, { action: 'archive', id: privateCard.id, archived: true }, 404);
    await call(user, { action: 'room', projectId: studio.projects[0].id, name: '越权' }, 404);
    await call(user, { action: 'read', id: studio.rooms[0].id }, 404);
    await call(user, { action: 'memory', agentId: privateCard.id, text: '越权' }, 404);
  }
  const { studio: copy } = await call(member, { action: 'task', title: '自己的待办', userId: owner.id });
  assert.equal(copy.tasks.length, 1);
  assert.equal((await post()).studio.tasks.length, 0);
  await post({ action: 'remove', kind: 'task', id: copy.tasks[0].id }, 404);
});

test('工牌校验、归档恢复、总群与子群同步，拒绝非项目成员', async t => {
  const { post } = await setup(t);
  const card = { action: 'agent', name: '计时员', role: '赛事保障', look: 7, status: 'review', skills: ['进度跟踪'] };
  for (const patch of [{ name: ' ' }, { status: 'unknown' }, { skills: [42] }, { look: -1 },
    { avatar: 'data:image/png;base64,abcd' }, { avatar: 'https://example.invalid/a.png' }]) {
    await post({ ...card, ...patch }, 422);
  }
  await post({ ...card, modelId: '不存在' }, 404);
  const first = await post(card);
  const x = first.id, y = first.studio.agents[0].id, z = first.studio.agents[1].id;
  assert.equal(first.studio.agents.at(-1).serial, 7);
  await post(card, 409);
  const project = { action: 'project', name: '赛事时间表', agentIds: [x, y] };
  const { id: projectId } = await post(project);
  const group = { action: 'room', name: '起点', projectId, agentIds: [x, y] };
  await post({ ...group, agentIds: [x, z] }, 422);
  await post({ ...group, agentIds: [] }, 422);
  await post({ ...group, agentIds: [x, x] }, 422);
  const subgroup = await post(group);
  const { studio } = await post({ ...project, id: projectId, agentIds: [y, z] });
  const main = studio.rooms.find(r => r.projectId === projectId && r.main);
  assert.deepEqual(main.agentIds, [y, z]);
  assert.deepEqual(studio.rooms.find(r => r.id === subgroup.id).agentIds, [y]);
  await post({ action: 'send', id: main.id, agentId: x, text: '测试', requestId: 'sample_no_access' }, 404);
  await post({ action: 'remove', kind: 'room', id: main.id }, 422);
  await post({ action: 'archive', id: x, archived: true });
  await post({ action: 'room', name: '测试', agentIds: [x] }, 422);
  const restored = await post({ action: 'archive', id: x, archived: false });
  assert.equal(restored.studio.agents.find(a => a.id === x).archived, false);
  assert.equal(restored.studio.agents.find(a => a.id === x).serial, 7);
});

test('消息定向、上下文、资料、记忆、任务、已读、重试去重及重启读取', async t => {
  const { dir, post, owner } = await setup(t);
  const { studio } = await post();
  const room = studio.rooms[0];
  const projectId = room.projectId, agentId = room.agentIds[1];
  const memory = await post({ action: 'memory', agentId, text: '录入结果时标明单位' });
  const task = await post({ action: 'task', projectId, agentId, title: '整理训练日志' });
  await post({ action: 'task', id: task.id, status: 'doing' });
  const file = await post({ action: 'file', name: '会议.md', text: '文档测试内容', projectId, agentId });
  await post({ action: 'file', name: '../文件', projectId }, 422);
  await post({ action: 'file', name: '日志', text: '行'.repeat(50001), projectId }, 422);
  const payload = { action: 'send', id: room.id, text: '@Vega 总结记忆、任务进度和文档 会议.md', requestId: 'chat_once', version: file.studio.version };
  await post({ ...payload, requestId: '' }, 422);
  const result = await post(payload);
  assert.equal(result.studio.version, file.studio.version + 1);
  const reply = result.studio.rooms[0].messages[1];
  assert.equal(reply.agentId, agentId);
  assert.equal(reply.provider, 'mock');
  assert.match(reply.text, /整理训练日志/);
  assert.match(reply.text, /标明单位/);
  assert.match(reply.text, /文档测试内容/);
  assert.equal(result.studio.rooms[0].unread, 1);
  assert.deepEqual(await post(payload), result);
  await post({ ...payload, text: '内容不同' }, 409);
  await post({ ...payload, requestId: 'different_version' }, 409);
  const read = await post({ action: 'read', id: room.id });
  assert.equal(read.studio.rooms[0].unread, 0);
  const reloaded = await createStore(dir).init();
  assert.deepEqual(reloaded.db.studios[0].studio, read.studio);
  assert.ok(verifyAudit(reloaded.db, owner.workspaceId).ok);
  assert.ok(!JSON.stringify(reloaded.db.audits).includes('标明单位'));
  const greeting = await post({ action: 'send', id: room.id, agentId, text: '请介绍你的技能', requestId: 'hello_skills' });
  assert.match(greeting.studio.rooms[0].messages.at(-1).text, /metric.contract/);
  assert.doesNotMatch(greeting.studio.rooms[0].messages.at(-1).text, /标明单位/);
  for (const [kind, x] of [['memory', memory], ['task', task], ['file', file]]) {
    await post({ action: 'remove', kind, id: x.id });
  }
  const personal = await post({ action: 'room', name: '新会话', agentIds: [agentId] });
  const sent = await post({ action: 'send', id: personal.id, text: '个人场景', requestId: 'chat_personal' });
  assert.equal(sent.studio.rooms.at(-1).name, '个人场景');
  assert.doesNotMatch(sent.studio.rooms.at(-1).messages[1].text, /标明单位/);
  await post({ action: 'remove', kind: 'room', id: personal.id });
});

test('手动交接原子变更负责人，保留任务状态、历史快照、双方群消息及可去重的回执', async t => {
  const { dir, store, owner, post, gateway } = await setup(t);
  const { studio } = await post();
  const [from, to] = studio.agents;
  const main = studio.rooms[0];
  let calls = 0;
  gateway.invoke = () => { calls++; throw new Error('禁止调用'); };
  await post({ action: 'agent', ...to, modelId: 'm_zhipu_flash' });
  const task = await post({ action: 'task', projectId: main.projectId, agentId: from.id, title: '核对清单', status: 'doing' });
  const payload = {
    action: 'handoff', id: task.id, fromId: from.id, toId: to.id, text: '先核对进场时间',
    version: task.studio.version, requestId: 'handoff_once', allowExternal: true
  };
  const auditSize = store.db.audits.length;
  const save = store.save;
  store.save = () => { throw new Error('模拟写盘失败'); };
  await post(payload, 503);
  assert.deepEqual((await post()).studio, task.studio);
  assert.equal(store.db.audits.length, auditSize);
  store.save = save;
  const result = await post(payload);
  assert.equal(result.id, task.id);
  assert.equal(result.studio.version, payload.version + 1);
  const updated = result.studio.tasks[0], room = result.studio.rooms[0];
  assert.equal(updated.agentId, to.id);
  assert.equal(updated.status, 'doing');
  assert.equal(updated.history.length, 1);
  const entry = updated.history[0];
  assert.ok(result.eventId && result.eventId === entry.id);
  assert.ok(Number.isFinite(Date.parse(entry.at)));
  assert.deepEqual(entry, {
    id: entry.id, at: entry.at, projectId: main.projectId, roomId: main.id, title: updated.title, status: 'doing',
    fromId: from.id, fromName: from.name, toId: to.id, toName: to.name, text: payload.text,
    actorId: owner.id, actorName: owner.name
  });
  assert.equal(room.unread, 2);
  assert.deepEqual(room.messages.map(m => m.agentId), [from.id, to.id]);
  assert.ok(room.messages.every(m => m.kind === 'handoff' && m.eventId === entry.id &&
    m.provider === 'local' && m.model === '本地协作' && m.taskId === task.id));
  assert.match(room.messages[0].text, /先核对进场时间/);
  assert.match(room.messages[1].text, /进行中/);
  assert.ok(result.studio.rooms.slice(1).every(r => !r.messages.length));
  assert.deepEqual(await post(payload), result);
  assert.equal(store.db.audits.length, auditSize + 1);
  const log = store.db.audits.at(-1);
  assert.equal(log.action, 'studio.handoff');
  assert.equal(log.meta.eventId, entry.id);
  assert.equal(log.meta.toId, to.id);
  assert.ok(!JSON.stringify(log).includes(payload.text));
  await post({ ...payload, text: '修改备注' }, 409);
  const stale = await post({ ...payload, requestId: 'other_request' }, 409);
  assert.equal(stale.code, 'VERSION_CONFLICT');
  await post({ ...payload, requestId: 'wrong_assignee', version: result.studio.version }, 409);
  const renamed = await post({ action: 'agent', ...to, name: '新称呼' });
  const back = await post({
    ...payload, fromId: to.id, toId: from.id, version: renamed.studio.version, requestId: 'handoff_back', text: ''
  });
  assert.equal(back.studio.tasks[0].history[0].toName, to.name);
  assert.equal(back.studio.tasks[0].history[1].fromName, '新称呼');
  assert.equal(back.studio.tasks[0].agentId, from.id);
  const retried = await post(payload);
  assert.equal(retried.eventId, result.eventId);
  assert.notEqual(retried.eventId, back.eventId);
  assert.deepEqual(retried.studio, back.studio);
  const done = await post({ action: 'task', id: task.id, status: 'done', history: [] });
  assert.equal(done.studio.tasks[0].history.length, 2);
  await post({ ...payload, version: done.studio.version, requestId: 'already_done' }, 409);
  assert.equal(calls, 0);
  assert.equal(store.db.usage.length, 0);
  const reloaded = await createStore(dir).init();
  assert.deepEqual(reloaded.db.studios[0].studio, done.studio);
  assert.equal(reloaded.db.studios[0].requests.find(r => r.requestId === payload.requestId).eventId, result.eventId);
  assert.ok(verifyAudit(reloaded.db, owner.workspaceId).ok);
});

test('本地交流只使用当前会话和项目，回复依据任务与角色，后续外部会话不携带本地交流', async t => {
  const { post, gateway, store } = await setup(t);
  const { studio } = await post();
  const [from, to] = studio.agents;
  const room = studio.rooms[0];
  await post({ action: 'agent', ...to, modelId: 'm_zhipu_flash' });
  await post({ action: 'task', title: '隔离的私人事项', agentId: to.id });
  await post({ action: 'task', title: '核对计时记录', agentId: to.id, projectId: room.projectId });
  const initial = await post({ action: 'file', name: '项目清单.md', text: '私密正文', projectId: room.projectId });
  const payload = {
    action: 'exchange', roomId: room.id, fromId: from.id, toId: to.id, text: '本地讨论一下进度',
    requestId: 'exchange_once', version: initial.studio.version
  };
  const exchanged = await post(payload);
  assert.equal(exchanged.id, room.id);
  const messages = exchanged.studio.rooms[0].messages;
  assert.ok(exchanged.eventId && exchanged.eventId === messages[0].eventId);
  assert.deepEqual(messages.map(m => m.agentId), [from.id, to.id]);
  assert.ok(messages.every(m => m.provider === 'local' && m.model === '本地协作' &&
    m.kind === 'exchange' && m.eventId === messages[0].eventId && m.taskId === ''));
  assert.match(messages[1].text, /核对计时记录.*单位/);
  assert.doesNotMatch(messages[1].text, /隔离的私人事项/);
  assert.deepEqual(exchanged.studio.tasks, initial.studio.tasks);
  assert.deepEqual(await post(payload), exchanged);
  assert.equal(store.db.audits.at(-1).action, 'studio.exchange');
  const next = await post({
    ...payload, requestId: 'exchange_file', text: '项目有哪些文件？', version: exchanged.studio.version
  });
  assert.match(next.studio.rooms[0].messages.at(-1).text, /项目清单.md/);
  assert.doesNotMatch(next.studio.rooms[0].messages.at(-1).text, /私密正文/);
  const replay = await post(payload);
  assert.equal(replay.eventId, exchanged.eventId);
  assert.notEqual(replay.eventId, next.eventId);
  assert.deepEqual(replay.studio, next.studio);
  assert.equal(store.db.usage.length, 0);
  let input;
  gateway.invoke = async ({ messages, model }) => {
    input = JSON.stringify(messages);
    return { text: '网关模拟结果', tokens: 1, cost: 0, modelId: model.id };
  };
  await post({ action: 'send', id: room.id, agentId: to.id, text: '新消息', requestId: 'real_confirmed', allowExternal: true });
  assert.doesNotMatch(input, /本地讨论一下进度|项目清单.md|核对计时记录/);
  const personal = await post({ action: 'room', name: '独立会话', agentIds: [from.id, to.id] });
  const separate = await post({ ...payload, roomId: personal.id, version: personal.studio.version, requestId: 'private_pair' });
  assert.doesNotMatch(separate.studio.rooms.at(-1).messages.at(-1).text, /隔离的私人事项|核对计时记录/);
});

test('外部上下文只复用同成员同供应商的问答，不外发本地提问、文件和其他成员的记忆', async t => {
  const { post, gateway } = await setup(t);
  const { studio } = await post();
  const [local, external] = studio.agents;
  const room = studio.rooms[0];
  await post({ action: 'agent', ...external, modelId: 'm_zhipu_flash' });
  await post({ action: 'file', projectId: room.projectId, name: '分组.md', text: '未公开的分组表' });
  await post({ action: 'memory', agentId: local.id, text: '仅本角色的记忆' });
  const send = (agent, requestId, text) => post({
    action: 'send', id: room.id, agentId: agent.id, requestId, text, allowExternal: true
  });
  const query = await send(local, 'only_local', '本地查看记忆和文件 分组.md');
  const answer = query.studio.rooms[0].messages.at(-1);
  assert.equal(answer.provider, 'mock');
  assert.match(answer.text, /未公开的分组表/);
  assert.match(answer.text, /仅本角色的记忆/);
  const seen = [];
  gateway.invoke = async ({ messages, model }) => {
    seen.push(JSON.stringify(messages));
    return { text: '供应商回复' + seen.length, modelId: model.id, tokens: 1, cost: 0 };
  };
  await send(external, 'external_first', '常规提问');
  await send(external, 'external_followup', '后续讨论');
  assert.match(seen[1], /常规提问/);
  assert.match(seen[1], /供应商回复1/);
  await post({ action: 'agent', ...external, modelId: 'm_openai_mini' });
  await send(external, 'other_provider', '切换服务');
  await post({ action: 'agent', ...local, modelId: 'm_zhipu_flash' });
  await send(local, 'other_agent', '另一位成员');
  assert.equal(seen.length, 4);
  for (const input of seen.slice(0, 3)) assert.doesNotMatch(input, /分组|本地查看|仅本角色的记忆/);
  for (const input of seen.slice(2)) assert.doesNotMatch(input, /常规提问|供应商回复|后续讨论/);
});

test('协作动作校验身份、版本、请求号、归属、同群与在岗状态，拒绝时不留下半条记录', async t => {
  const { call, owner, viewer, member, post, store } = await setup(t);
  const { studio } = await post();
  const main = studio.rooms[0], [fromId, toId] = main.agentIds;
  const personal = await post({ action: 'task', title: '个人任务', agentId: fromId });
  const task = await post({ action: 'task', title: '进度清单', projectId: main.projectId, agentId: fromId });
  const common = { fromId, toId, text: '交流', version: task.studio.version, requestId: 'guard_test' };
  const handoff = { ...common, action: 'handoff', id: task.id };
  const exchange = { ...common, action: 'exchange', roomId: main.id };
  const outside = studio.agents.at(-1).id;
  await post({ ...handoff, id: personal.id }, 422);
  await post({ ...exchange, roomId: studio.rooms[1].id }, 422);
  await post({ ...exchange, text: '  ' }, 422);
  for (const payload of [handoff, exchange]) {
    await call(viewer, payload, 403);
    await call(member, { ...payload, version: 0 }, 404);
    await call({ ...owner, workspaceId: 'ws_demo' }, { ...payload, version: 0 }, 404);
    await post({ ...payload, version: undefined }, 422);
    await post({ ...payload, version: 0 }, 409);
    await post({ ...payload, requestId: undefined }, 422);
    await post({ ...payload, text: '字'.repeat(501) }, 422);
    await post({ ...payload, toId: fromId }, 422);
    await post({ ...payload, toId: outside }, 422);
  }
  assert.deepEqual((await post()).studio, task.studio);
  for (const body of [
    { action: 'agent', ...studio.agents[1], status: 'break' },
    { action: 'agent', ...studio.agents[1], status: 'offline' },
    { action: 'agent', ...studio.agents[1], status: 'idle' },
    { action: 'archive', id: fromId, archived: true }
  ]) {
    const { studio: state } = await post(body);
    if (body.status === 'idle') continue;
    for (const payload of [handoff, exchange]) await post({ ...payload, version: state.version }, 409);
    assert.deepEqual((await post()).studio, state);
  }
  const restored = await post({ action: 'archive', id: fromId, archived: false });
  const saved = store.db.studios[0].studio;
  saved.rooms[0].messages = Array.from({ length: 499 }, () => ({ text: '容量测试' }));
  for (const payload of [handoff, exchange]) await post({ ...payload, version: restored.studio.version }, 422);
  assert.equal(saved.rooms[0].messages.length, 499);
  assert.equal(saved.tasks[1].agentId, fromId);
});

test('总任务群存档后原地址可继续交接，消息、未读数、成员和交接链接完整转移且只读', async t => {
  const { dir, post, viewer, call, store } = await setup(t);
  const { studio } = await post();
  const [main, subgroup] = studio.rooms, [fromId, toId] = main.agentIds;
  const task = await post({ action: 'task', projectId: main.projectId, agentId: fromId, title: '核对赛程' });
  const handoff = { action: 'handoff', id: task.id, fromId, toId, version: task.studio.version, requestId: 'before_archive' };
  const first = await post(handoff);
  const archive = { action: 'archiveMessages', id: main.id, requestId: 'archive_main', version: first.studio.version };
  await call(viewer, archive, 403);
  await post({ ...archive, requestId: undefined }, 422);
  await post({ ...archive, version: undefined }, 422);
  await post({ ...archive, version: task.studio.version }, 409);
  await post({ ...archive, id: subgroup.id }, 422);
  const messages = store.db.studios[0].studio.rooms[0].messages;
  const filler = n => ({ id: 'filler_' + n, agentId: '', text: '测试内容', at: new Date().toISOString() });
  while (messages.length < 497) messages.push(filler(messages.length));
  await post(archive, 422);
  messages.push(filler(497));
  const before = structuredClone(store.db.studios[0]);
  const save = store.save;
  store.save = () => { throw new Error('模拟写盘失败'); };
  await post(archive, 503);
  assert.deepEqual(store.db.studios[0], before);
  store.save = save;
  const result = await post(archive);
  assert.deepEqual(await post(archive), result);
  const frozen = result.studio.rooms.find(r => r.id === result.id);
  assert.ok(frozen.frozen && !frozen.main);
  assert.equal(frozen.name, '总任务群 · 存档 1');
  assert.equal(frozen.unread, 2);
  assert.deepEqual(frozen.messages, messages);
  assert.deepEqual(result.studio.rooms[0], main);
  assert.equal(result.studio.tasks[0].history[0].roomId, frozen.id);
  assert.equal(store.db.audits.at(-1).action, 'studio.archiveMessages');
  const invalid = [
    { ...archive, id: frozen.id, requestId: 'archive_frozen', version: result.studio.version },
    { action: 'remove', kind: 'room', id: frozen.id },
    { action: 'room', id: frozen.id, name: '改名', agentIds: [toId] },
    { action: 'send', id: frozen.id, text: '不应写入', requestId: 'send_frozen' },
    { action: 'exchange', roomId: frozen.id, fromId, toId, text: '不应写入',
      requestId: 'exchange_frozen', version: result.studio.version }
  ];
  for (const request of invalid) await post(request, 422);
  assert.deepEqual((await post()).studio, result.studio);
  const after = await post({
    ...handoff, fromId: toId, toId: fromId, version: result.studio.version, requestId: 'after_archive'
  });
  assert.deepEqual(after.studio.tasks[0].history.map(h => h.roomId), [frozen.id, main.id]);
  assert.equal(after.studio.rooms[0].messages.length, 2);
  assert.equal((await post(handoff)).eventId, first.eventId);
  const read = await post({ action: 'read', id: frozen.id });
  assert.equal(read.studio.rooms.find(r => r.id === frozen.id).unread, 0);
  const changed = await post({ action: 'project', ...studio.projects[0], agentIds: [fromId, toId] });
  assert.deepEqual(changed.studio.rooms.find(r => r.id === frozen.id), { ...frozen, unread: 0 });
  const current = store.db.studios[0].studio.rooms[0].messages;
  while (current.length < 500) current.push(filler(500 + current.length));
  const second = await post({ ...archive, requestId: 'archive_full', version: changed.studio.version });
  assert.equal(second.studio.rooms.at(-1).name, '总任务群 · 存档 2');
  assert.deepEqual(second.studio.tasks[0].history.map(h => h.roomId), [frozen.id, second.id]);
  const reopened = await createStore(dir).init();
  assert.deepEqual(reopened.db.studios[0].studio, second.studio);
});

test('会话或工作台容量不足时存档整体回滚，不丢消息或消耗请求号', async t => {
  const { post, store } = await setup(t);
  await post({ action: 'task', title: '初始化' });
  const record = store.db.studios[0], studio = record.studio, main = studio.rooms[0];
  main.messages = Array.from({ length: 500 }, (_, i) => ({ id: 'msg_' + i, text: '示例' }));
  const request = { action: 'archiveMessages', id: main.id, version: studio.version, requestId: 'capacity' };
  const count = studio.rooms.length;
  while (studio.rooms.length < 240) studio.rooms.push({ ...studio.rooms[1], id: 'tmp_' + studio.rooms.length });
  await post(request, 422);
  assert.equal(record.studio.rooms[0].messages.length, 500);
  studio.rooms.length = count;
  // 模拟已有快照距离 6 MiB 上限只剩 1 字节。创建存档群也必须纳入同一容量校验。
  studio.files.push({ id: 'capacity_test', text: '' });
  studio.files[0].text = 'x'.repeat(6 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(studio)) - 1);
  await post(request, 413);
  assert.equal(store.db.studios[0], record);
  assert.equal(studio.rooms[0].messages.length, 500);
  assert.equal(studio.rooms.length, count);
  studio.files.length = 0;
  assert.equal((await post(request)).studio.rooms.at(-1).messages.length, 500);
});

test('写盘失败后恢复内存与审计，重试仍能正常保存', async t => {
  const { store, post } = await setup(t);
  const save = store.save;
  const before = store.db.audits.length;
  const request = { action: 'task', title: '落盘重试', requestId: 'write_once' };
  store.save = () => { throw new Error('模拟写盘失败'); };
  await post(request, 503);
  assert.equal((await post()).studio.tasks.length, 0);
  assert.equal(store.db.audits.length, before);
  store.save = save;
  assert.equal((await post(request)).studio.tasks.length, 1);
  assert.equal((await post(request)).studio.tasks.length, 1);
});

test('模拟外部网关验证确认、上下文范围、并发和异常后不重复调用', async t => {
  const { store, owner, post, gateway } = await setup(t);
  const { studio } = await post();
  const agent = studio.agents[0], room = studio.rooms[0];
  const modelId = 'm_zhipu_flash';
  await post({ action: 'agent', ...agent, modelId, style: '简短清晰' });
  await post({ action: 'memory', agentId: agent.id, text: '测试记忆' });
  await post({ action: 'memory', agentId: studio.agents[1].id, text: '无关记忆' });
  await post({ action: 'file', projectId: room.projectId, name: '内部.md', text: '不应发送' });
  const msg = { action: 'send', text: '测试消息', id: room.id, requestId: 'external_once' };
  let calls = 0, unblock, input;
  gateway.invoke = ({ messages, model }) => {
    calls++; input = JSON.stringify(messages);
    return new Promise(resolve => { unblock = () => resolve({ text: '网关模拟结果', tokens: 11, cost: 0, modelId: model.id }); });
  };
  const confirmation = await post(msg, 409);
  assert.equal(confirmation.code, 'EXTERNAL_CONFIRM');
  assert.equal(calls, 0);
  const approved = { ...msg, allowExternal: true };
  const first = post(approved);
  assert.equal(calls, 1);
  await post(approved, 409);
  await post({ action: 'task', title: '并发' }, 409);
  assert.match(input, /简短清晰/);
  assert.match(input, /测试记忆/);
  assert.doesNotMatch(input, /无关记忆|不应发送/);
  unblock();
  const out = await first;
  assert.deepEqual(await post(approved), out);
  assert.equal(calls, 1);
  const ws = store.db.workspaces.find(x => x.id === owner.workspaceId);
  assert.equal(ws.usedTokens, 11);
  assert.equal(store.db.usage.length, 1);
  assert.equal(out.studio.rooms[0].messages[1].provider, 'zhipu');
  gateway.invoke = async () => { calls++; throw new Error('模拟上游错误详情'); };
  const retry = { ...approved, requestId: 'simulate_timeout' };
  assert.doesNotMatch((await post(retry, 502)).error, /上游错误详情/);
  assert.equal((await post(retry, 409)).code, 'CALL_PENDING');
  assert.equal(calls, 2);
  ws.quotaTokens = ws.usedTokens;
  await post({ ...approved, requestId: 'quota_exceeded' }, 429);
  assert.equal(calls, 2);
  ws.quotaTokens = 3000000;
  for (let i = 0; i < 4; i++) await post({ ...approved, requestId: 'frequency_' + i }, 502);
  await post({ ...approved, requestId: 'too_frequent' }, 429);
  assert.equal(calls, 6);
});

// SQLite 同步工具需 Node 22.5+。工作台服务本身沿用项目的 Node 18 支持。
if (require('node:module').isBuiltin('node:sqlite')) {
  test('SQLite 兼容旧数据和重复同步，工作台与回执逐字段一致，错误租户整体回滚', async t => {
    const repo = require('../db/repo');
    const { store, dir, post } = await setup(t);
    const db = repo.openDb(path.join(dir, 'demo.db'));
    try {
      assert.equal(repo.syncAll(db, store.db).studios, 0);
      await post({ action: 'task', title: '同步测试', requestId: 'demo_sync' });
      assert.equal(repo.syncAll(db, store.db).studios, 1);
      assert.equal(repo.syncAll(db, store.db).studios, 1);
      const expected = store.db.studios[0];
      const wrong = { ...store.db, studios: [{ ...expected, workspaceId: 'ws_demo' }] };
      assert.throws(() => repo.syncAll(db, wrong), /FOREIGN KEY/);
      const row = repo.selectOne(db, 'SELECT * FROM studios WHERE workspace_id = ? AND user_id = ?',
        [expected.workspaceId, expected.userId]);
      assert.deepEqual(JSON.parse(row.studio_json), expected.studio);
      assert.deepEqual(JSON.parse(row.requests_json), expected.requests);
    } finally { db.close(); }
  });
}
