#!/usr/bin/env node
/* node scripts/test-mission-brain.js · 只注入函数回执，无网络、无模型凭据。 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { plan, work, summarize } = require('../marvis/mission-brain');

const goal = '起草周末跑步训练营招募文案、现场签到流程和开营核对清单';
const lead = { id: 'private_lead', name: '队长', role: '主智能体', skills: ['编排'], avatar: '不公开的头像' };
const workers = ['质量复核', '体育数据', '知识情报'].map((role, i) => ({
  id: 'private_' + i, name: role + '员', role, style: '简明', skills: [role], memories: ['与本次无关的记忆']
}));
const team = { goal, lead, workers };
const first = { worker: 1, title: '报名', instruction: '拟定报名方式。' };
const second = { worker: 2, title: '签到', instruction: '按报名信息安排签到。' };
const planned = JSON.stringify({ steps: [first, second] });
const invalidModel = { code: 'INVALID_MODEL_OUTPUT' };
const invalidInput = { code: 'INVALID_MISSION_INPUT' };

test('一至五位候选人均能生成本地协作样例，各步分工、交接和报告可追溯', async () => {
  const candidates = workers.concat(
    { id: 'd', name: '成员丁', role: '场地' },
    { id: 'e', name: '成员戊', role: '宣传' }
  );
  for (let n = 1; n <= 5; n++) {
    const task = { ...team, workers: candidates.slice(0, n) };
    task.steps = await plan(task);
    assert.equal(task.steps.length, 3);
    assert.equal(new Set(task.steps.map(s => s.agentId)).size, Math.min(n, 3));
    if (n === 3) assert.deepEqual(task.steps.map(s => s.agentId), ['private_2', 'private_1', 'private_0']);
    for (const [index, step] of task.steps.entries()) {
      assert.ok(task.workers.some(a => step.agentId === a.id));
      if (n > 1 && index) assert.notEqual(task.steps[index - 1].agentId, step.agentId);
      Object.assign(step, await work({ ...task, index }));
      const next = task.workers.find(a => a.id === task.steps[index + 1]?.agentId) || lead;
      assert.ok(step.note.includes(next.name) && step.note.length <= 120);
      assert.ok(step.result.startsWith('【本地演示】') && step.result.length <= 2400);
    }
    const report = await summarize(task);
    assert.match(report, /招募中！/);
    assert.match(report, /重复签到/);
    assert.match(report, /□ 主办方确认/);
    assert.ok(task.steps.every(s => report.includes(s.result)));
    assert.ok(report.length <= 5000);
  }
});

test('外部任务每步一次调用，模型只看到必要字段、已修改的指令和本次前序产物', async () => {
  const responses = [planned, JSON.stringify({ result: '报名编号模板', note: '请核对编号。' }),
    JSON.stringify({ result: '现场按编号签到。', note: '请汇总两项安排。' }), '报名后持编号签到。'];
  const calls = [];
  const task = { ...team, async call(messages, json) {
    assert.deepEqual(messages.map(m => m.role), ['system', 'user']);
    assert.doesNotMatch(JSON.stringify(messages), /private_|不公开的头像|无关的记忆|旧稿|旧备注/);
    const data = JSON.parse(messages[1].content);
    assert.equal(data.goal, goal);
    if (json) assert.match(messages[0].content, /JSON/);
    calls.push({ json, data });
    return responses[calls.length - 1];
  } };
  task.steps = await plan(task);
  assert.deepEqual(task.steps.map(s => s.agentId), workers.slice(0, 2).map(w => w.id));
  Object.assign(task.steps[1], { title: '新标题', instruction: '使用编号核对到场名单', result: '旧稿', note: '旧备注' });
  for (const [index, step] of task.steps.entries()) Object.assign(step, await work({ ...task, index }));
  assert.equal(await summarize(task), responses.at(-1));
  assert.deepEqual(calls.map(c => c.json), [true, true, true, false]);
  assert.deepEqual(calls[1].data.previous, []);
  assert.equal(calls[1].data.nextTask, '新标题');
  assert.equal(calls[2].data.current.instruction, '使用编号核对到场名单');
  assert.equal(calls[2].data.previous[0].result, '报名编号模板');
  assert.equal(calls[2].data.previous[0].note, '请核对编号。');
  assert.equal(calls[2].data.next, lead.name);
  assert.deepEqual(calls[3].data.steps.map(s => s.result), task.steps.map(s => s.result));
});

test('越界分派、非法结构与不可见标题均拒绝，解析错误不回显回复原文', async () => {
  const bad = [
    '无法解析的私密原文', null, 'null', '[]', '{"steps":[]}', '{"steps":null}',
    JSON.stringify({ steps: [first] }), JSON.stringify({ steps: [first, second, first, second] }),
    ...[null, { worker: 0 }, { worker: 1.5 }, { worker: 4 }, { worker: '1' },
      { agentId: lead.id }, { title: '跨\n行' }, { title: '\u200b' }, { title: '\ud800' },
      { title: '字'.repeat(121) }, { instruction: ' ' }, { instruction: '字'.repeat(1001) }]
      .map(p => JSON.stringify({ steps: [p && { ...first, ...p }, second] }))
  ];
  for (const raw of bad) await assert.rejects(plan({ ...team, call: async () => raw }), e =>
    e.code === invalidModel.code && !e.message.includes('私密原文'));
});

test('非法成员、空目标、旧表单越界字段和前序缺失在调用模型前拦截', async () => {
  let count = 0;
  const base = { ...team, call: async () => { count++; } };
  for (const patch of [
    { goal: ' ' }, { goal: '字'.repeat(4001) }, { workers: [] }, { workers: [lead] },
    { workers: [...workers, ...workers] }, { workers: [workers[0], workers[0]] },
    { workers: [{ ...workers[0], skills: [1] }] }, { call: false }
  ]) await assert.rejects(plan({ ...base, ...patch }), invalidInput);
  const steps = await plan(team);
  for (const index of [-1, 1, 5, '0']) await assert.rejects(work({ ...base, steps, index }), invalidInput);
  for (const patch of [{ agentId: lead.id }, { title: '字'.repeat(121) }, { instruction: '字'.repeat(1001) }]) {
    const edited = [{ ...steps[0], ...patch }, ...steps.slice(1)];
    await assert.rejects(work({ ...base, steps: edited, index: 0 }), invalidInput);
  }
  await assert.rejects(summarize({ ...base, steps }), invalidInput);
  assert.equal(count, 0);
});

test('执行正文、交接发言和总结按边界校验，拒绝夹带额外操作', async () => {
  const steps = await plan(team);
  const valid = { result: '字'.repeat(2400), note: '字'.repeat(120) };
  const task = { ...team, index: 0, steps };
  assert.deepEqual(await work({ ...task, call: () => JSON.stringify(valid) }), valid);
  for (const patch of [{ result: '' }, { note: [] }, { note: ' ' }, { result: valid.result + '！' },
    { note: valid.note + '！' }, { result: '坏\u0000数据' }, { action: 'remove' }]) {
    await assert.rejects(work({ ...task, call: () => JSON.stringify({ ...valid, ...patch }) }), invalidModel);
  }
  steps.forEach(s => Object.assign(s, valid));
  for (const value of [' ', '字'.repeat(5001), { text: '对象' }, '伪装\u202e文本']) {
    await assert.rejects(summarize({ ...task, call: () => value }), invalidModel);
  }
  assert.equal((await summarize({ ...task, call: () => '字'.repeat(5000) })).length, 5000);
});

test('供应商失败原样交给调度器，不重试、不降级成本地演示', async () => {
  const error = new Error('模拟限流');
  const steps = (await plan(team)).map(s => ({ ...s, result: '前次成果' }));
  for (const fn of [plan, work, summarize]) {
    let calls = 0;
    const call = async () => { calls++; throw error; };
    await assert.rejects(fn({ ...team, steps, index: 0, call }), e => e === error);
    assert.equal(calls, 1);
  }
});
