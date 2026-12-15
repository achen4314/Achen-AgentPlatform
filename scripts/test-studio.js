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
