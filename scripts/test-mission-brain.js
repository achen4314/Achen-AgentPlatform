#!/usr/bin/env node
/* node scripts/test-mission-brain.js · 只注入函数回执，无网络、无模型凭据。 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { plan, work, review, revise, summarize } = require('../marvis/mission-brain');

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

const group = { ...team, collaborative: true, maxSteps: 12,
  goal: '为虚构的周末跑步训练营制定完整方案，包括招募文案、签到流程、人员分工、物资清单、天气预案和复盘表。请互审后修订，保留时间地点和人数待填项。' };
const reply = value => async () => JSON.stringify(value);

test('本地协作按复杂度拆分，单项、六项并行、合并要求与十二项上限都有效', async () => {
  assert.equal((await plan({ ...group, goal: '给跑团起草招募文案。' })).length, 1);
  const templates = await plan(group);
  assert.equal(templates.length, 7);
  assert.deepEqual(templates.slice(0, 6).map(s => s.dependsOn), [[], [], [], [], [], []]);
  assert.deepEqual(templates[6].dependsOn, [0, 1, 2, 3, 4, 5]);
  assert.equal(new Set(templates.slice(0, 3).map(s => s.agentId)).size, 3);
  const one = await plan({ ...group, maxSteps: 1 });
  assert.equal(one.length, 1);
  for (const s of templates.slice(0, 6)) assert.ok(one[0].instruction.includes(s.instruction));
  const many = Array.from({ length: 12 }, (_, i) => '交付物' + i).join('、');
  assert.equal((await plan({ ...group, goal: many })).length, 12);
  for (const maxSteps of [0, -1, 13, 1.5, '3', null]) await assert.rejects(plan({ ...group, maxSteps }), invalidInput);
});

test('本地不同成员并行互审后加入候补规则和签到去重，汇总使用两份修订稿', async () => {
  const steps = await plan(group);
  await assert.rejects(work({ ...group, steps, index: 6 }), invalidInput);
  const task = { ...group, steps };
  const wave = await Promise.all(steps.slice(0, 6).map((_, index) => work({ ...task, index })));
  wave.forEach((draft, i) => Object.assign(steps[i], draft));
  Object.assign(steps[6], await work({ ...task, index: 6 }));
  assert.match(steps[6].result, /第 2 项「现场签到流程」/);
  const reviews = await Promise.all([lead, workers[0]].map(async reviewer =>
    ({ agentId: reviewer.id, ...await review({ ...task, reviewer }) })));
  assert.deepEqual(reviews.map(r => r.changes[0].index), [0, 1]);
  for (const index of [0, 1]) {
    const revised = await revise({ ...task, reviews, index });
    assert.notEqual(revised.result, steps[index].result);
    assert.ok(revised.result.includes(steps[index].result));
    Object.assign(steps[index], revised);
  }
  const summary = await summarize({ ...task, reviews });
  assert.match(summary, /本地演示/);
  assert.match(summary, /时间【待填】.*地点【待填】.*人数【待填】/);
  assert.match(summary, /满额后可登记候补/);
  assert.match(summary, /同一报名编号只计一次/);
  assert.match(summary, /互审意见/);
  assert.ok(summary.length <= 5000);
});

test('模型仅能指定预算内的拓扑顺序和不重复的前置依赖', async () => {
  const raw = Array.from({ length: 12 }, (_, i) =>
    ({ ...first, worker: i % 3 + 1, dependsOn: i ? [i] : [] }));
  const invoke = (steps, maxSteps = 12) => plan({ ...group, maxSteps, call: reply({ steps }) });
  assert.equal((await invoke(raw.slice(0, 1), 1)).length, 1);
  assert.deepEqual((await invoke(raw))[11].dependsOn, [10]);
  await assert.rejects(invoke(raw, 11), invalidModel);
  await assert.rejects(invoke([]), invalidModel);
  for (const dependsOn of [undefined, null, '1', [0], ['1'], [2], [3], [1, 1]]) {
    await assert.rejects(invoke([raw[0], { ...second, dependsOn }]), invalidModel);
  }
});

function drafts() {
  return workers.map((w, i) => ({
    agentId: w.id, title: '步骤' + i, instruction: '要求' + i, dependsOn: i === 2 ? [1] : [],
    result: '产物' + i, note: '交接' + i, originalResult: '旧稿', originalNote: '旧备注'
  }));
}

test('并行工作只读取直接依赖，其他已完成、未完成、旧稿和下游均隔离', async () => {
  const steps = drafts();
  let calls = 0;
  const call = async (messages, json) => {
    calls++;
    assert.equal(json, true);
    const data = JSON.parse(messages[1].content);
    assert.deepEqual(data.previous.map(s => s.result), ['产物1']);
    assert.deepEqual(data.current.dependsOn, [2]);
    assert.equal(data.previous[0].author, workers[1].name);
    assert.doesNotMatch(messages[1].content, /产物0|产物2|旧稿|旧备注|交接0|交接2|private_/);
    return JSON.stringify({ result: '按编号核对。', note: '请确认。' });
  };
  const invoke = () => work({ ...group, index: 2, steps, call });
  await invoke();
  delete steps[0].result;
  await invoke();
  delete steps[1].result;
  await assert.rejects(invoke(), invalidInput);
  steps[2].dependsOn = [2];
  await assert.rejects(invoke(), invalidInput);
  assert.equal(calls, 2);
});

test('互审可看全组提交内容，不能改自己负责的步骤、越界或夹带操作', async () => {
  const task = { ...group, steps: drafts(), reviewer: workers[0] };
  const change = { index: 2, instruction: '补一列到场时间。' };
  const report = { comment: '缺少到场时间。', changes: [change] };
  const accepted = await review({ ...task, call(messages, json) {
    const data = JSON.parse(messages[1].content);
    assert.equal(json, true);
    assert.deepEqual(data.allowed, [2, 3]);
    assert.deepEqual(data.steps.map(s => s.result), ['产物0', '产物1', '产物2']);
    assert.doesNotMatch(messages[1].content, /private_|旧稿|旧备注/);
    return JSON.stringify(report);
  } });
  assert.equal(accepted.changes[0].index, 1);
  const rejected = [
    { comment: '' }, { comment: '字'.repeat(401) }, { action: 'publish' }, { changes: null },
    { changes: [change, change] }, ...[{ index: 0 }, { index: 1 }, { index: 4 }, { index: '2' },
      { instruction: '' }, { instruction: '字'.repeat(501) }, { action: 'run' }]
      .map(patch => ({ changes: [{ ...change, ...patch }] }))
  ];
  for (const patch of rejected) await assert.rejects(review({ ...task, call: reply({ ...report, ...patch }) }), invalidModel);
  await assert.rejects(review({ ...task, reviewer: { id: '无关人员' } }), invalidInput);
  await assert.rejects(review({ ...task, reviews: [{ ...accepted, agentId: workers[1].id }] }), invalidInput);
  assert.deepEqual((await review({ ...task, call: reply({ comment: '已有依据。', changes: [] }) })).changes, []);
});

test('同一稿的意见一次修订，保留改稿隔离，拒绝无意见和原文重交，主智能体看到最终版本', async () => {
  const steps = drafts();
  const reviews = [lead, workers[0], workers[1]].map((a, i) => ({
    agentId: a.id, comment: '问题' + i, changes: [{ index: i === 0 ? 1 : 2, instruction: '要求改进' + i }]
  }));
  const task = { ...group, steps, reviews, index: 2 };
  const revised = await revise({ ...task, call(messages, json) {
    assert.equal(json, true);
    const data = JSON.parse(messages[1].content);
    assert.equal(data.current.result, '产物2');
    assert.deepEqual(data.reviews.map(r => r.comment), ['问题1', '问题2']);
    assert.doesNotMatch(messages[1].content, /private_|问题0|要求改进0|旧稿|旧备注|产物0|产物1/);
    return JSON.stringify({ result: '实质修订稿', note: '已修订两处。' });
  } });
  await assert.rejects(revise({ ...task, index: 0 }), invalidInput);
  await assert.rejects(revise({ ...task, call: reply({ result: ' 产物 2 ', note: '无修改' }) }), invalidModel);
  Object.assign(steps[2], revised);
  const output = await summarize({ ...task, call(messages, json) {
    assert.equal(json, false);
    const data = JSON.parse(messages[1].content);
    assert.equal(data.steps[2].result, '实质修订稿');
    assert.equal(data.reviews.length, 3);
    assert.doesNotMatch(messages[1].content, /private_|旧稿|旧备注|产物2/);
    return '汇总完成。';
  } });
  assert.equal(output, '汇总完成。');
});
