#!/usr/bin/env node
/* node scripts/test-program.js · 在临时库测试真实编排、内置 mock、运动工具和训练任务。 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// The program tests must never read local model credentials, even on a developer's machine.
const secrets = require.resolve('../marvis/secrets');
require.cache[secrets] = { loaded: true, exports: {} };
const { createStore } = require('../marvis/store');
const { createTraining } = require('../marvis/training');
const { createOrchestrator } = require('../marvis/orchestrator');
const { invoke } = require('../marvis/sports');

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'achen-program-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = await createStore(dir).init();
  store.db.models = store.db.models.filter(m => m.provider === 'mock');
  const user = store.db.users.find(u => u.role === 'owner');
  const training = createTraining(store);
  const orch = createOrchestrator(store);
  const ask = (question, profile = {}) => orch.run({
    scenarioId: 'sc_gym_qa', teamId: 'tm_core', workspaceId: user.workspaceId, actorId: user.id,
    task: question, input: { question, profile: { ...training.athlete(user), ...profile } }
  });
  return { user, training, ask, dir, store };
}

test('跑步目标、仅有器材和单次预算覆盖默认档案，进计划后仍有 12 节与每节 3 个阶段', async t => {
  const { user, training, ask, dir } = await setup(t);
  const run = await ask('备战 5 公里跑步，每周 3 练，每次 30 分钟，只有跑步机');
  assert.equal(run.status, 'completed', run.error);
  assert.equal(run.usage.cost, 0);
  assert.deepEqual(run.steps.filter(s => s.type === 'agent').map(s => s.provider), Array(4).fill('mock'));
  const { program, parsed, text } = run.output;
  assert.equal(program.goal, 'running');
  assert.deepEqual(parsed.equipment, ['treadmill']);
  assert.equal(program.days.length, 3);
  assert.equal(program.weeks, 4);
  assert.doesNotMatch(JSON.stringify(program) + text, /杠铃|深蹲|1RM|卧推|减量周|\d+:\d+\s*\/km/);
  for (const d of program.days) {
    assert.match(d.title, /跑步机/);
    assert.equal(d.minutes, 30);
    assert.deepEqual(d.exercises.map(e => e.reps), ['5 分钟', '20 分钟', '5 分钟']);
  }
  const task = training.createTask(user, { sourceRunId: run.id, program }).task;
  assert.equal(task.steps.length, 12);
  assert.deepEqual(task.steps[0].exercises, program.days[0].exercises);
  const reopened = createTraining(await createStore(dir).init());
  assert.deepEqual(reopened.getTask(user, task.id).steps[11].exercises, program.days[2].exercises);
  assert.equal(reopened.athlete(user).goal, 'strength');
});

test('不把目标比赛用时当成训练时长，支持半小时、小时和分钟，户外跑不需要跑步机', async t => {
  const { ask } = await setup(t);
  const run = await ask('5K 比赛目标 25 分钟，8 周备赛，每周跑两次，每次 1 小时 10 分钟，户外跑', { equipment: ['treadmill'] });
  assert.equal(run.status, 'completed', run.error);
  assert.equal(run.output.program.days.length, 2);
  assert.equal(run.output.program.weeks, 8);
  assert.equal(run.output.program.days[0].minutes, 70);
  assert.doesNotMatch(run.output.program.title, /跑步机/);
  const half = await ask('慢跑，每次半小时');
  assert.equal(half.output.program.days[0].minutes, 30);
  const race = await ask('跑步，5 公里目标 25 分钟', { minutesPerSession: 42 });
  assert.equal(race.output.program.days[0].minutes, 42);
});

test('力量仍走原模板，本次只有哑铃不能安排杠铃', async t => {
  const { ask } = await setup(t);
  const run = await ask('提升力量，每周 3 练，每次 45 分钟，只有哑铃', { goal: 'running' });
  assert.equal(run.status, 'completed', run.error);
  assert.equal(run.output.program.goal, 'strength');
  assert.deepEqual(run.output.parsed.equipment, ['dumbbell']);
  assert.ok(run.output.program.days.every(d => d.minutes === 45));
  const names = run.output.program.days.flatMap(d => d.exercises.map(e => e.name)).join();
  assert.doesNotMatch(names, /杠铃|壶铃|弹力带|引体向上|绳索/);
  assert.match(names, /哑铃地板卧推/);
});

test('跑步档案保存所有 8 种器材，恢复不足时不套用力量技术日', async t => {
  const { ask, training, user } = await setup(t);
  const equipment = ['barbell', 'rack', 'bench', 'dumbbell', 'machine', 'cable', 'bodyweight', 'treadmill'];
  training.updateAthlete(user, { goal: 'running', equipment, minutesPerSession: 37 });
  const run = await ask('昨晚没睡好，怎么安排？');
  assert.equal(run.status, 'completed', run.error);
  assert.deepEqual(run.output.parsed.equipment, equipment);
  const p = run.output.program;
  assert.equal(p.readiness, 'low');
  assert.match(p.days[0].title, /跑步机.*轻松走/);
  assert.equal(p.days[0].minutes, 37);
});

test('旧库重开只补齐跑步参数，已有设置保留且重复启动不重复写入枚举', async t => {
  const { store, dir } = await setup(t);
  const tool = store.db.tools.find(x => x.name === 'sports.program.build');
  // Seed entries may share the default schema reference. Mutate only this test's copy.
  tool.inputSchema = JSON.parse(JSON.stringify(tool.inputSchema));
  const props = tool.inputSchema.properties;
  props.goal.enum = props.goal.enum.filter(x => x !== 'running');
  props.custom = { type: 'string' };
  delete props.equipment;
  delete props.minutesPerSession;
  store.save();
  for (let retry = 0; retry < 2; retry++) {
    const db = (await createStore(dir).init()).db;
    const saved = db.tools.find(x => x.id === tool.id).inputSchema.properties;
    assert.equal(saved.goal.enum.filter(x => x === 'running').length, 1);
    assert.ok(saved.equipment.items.enum.includes('treadmill'));
    assert.equal(saved.minutesPerSession.minimum, 20);
    assert.deepEqual(saved.custom, { type: 'string' });
  }
});

test('器材或时长不适用、伤病和运动限制均明确拦截，不创建可打卡处方', async t => {
  const { ask } = await setup(t);
  for (const [q, profile] of [
    ['跑步膝痛，只有跑步机'], ['跑步', { injuries: ['ankle'] }], ['慢跑', { restrictions: ['禁止跑步'] }],
    ['跑步，每次 99999 分钟'], ['跑步，每次 0 分钟'], ['跑步，每周 8 次'], ['练力量，只有跑步机']
  ]) {
    const run = await ask(q, profile);
    assert.equal(run.status, 'failed', q);
    assert.equal(run.errorCode, 422);
    assert.equal(run.output, null);
  }
});

test('工具边界，异常数字拒绝，所有有效整分钟预算不漂移', () => {
  const build = args => invoke('sports.program.build', { goal: 'running', ...args });
  for (const args of [{ daysPerWeek: 0 }, { weeks: 13 }, { minutesPerSession: null }, { minutesPerSession: 30.5 },
    { minutesPerSession: '' }, { minutesPerSession: Infinity }, { constraints: 'knee' }, { equipment: 'treadmill' }]) {
    assert.throws(() => build(args), { code: 422 });
  }
  for (let minutes = 20; minutes <= 150; minutes++) {
    const { program: p, programVersion } = build({ minutesPerSession: minutes, daysPerWeek: 7, weeks: 12 });
    assert.equal(p.version, programVersion);
    assert.equal(p.days.length, 7);
    assert.equal(p.days.filter(d => /跑走/.test(d.title)).length, 3);
    for (const d of p.days) {
      const total = d.exercises.reduce((sum, e) => sum + parseInt(e.reps, 10) * e.sets, 0);
      assert.equal(total, minutes);
      assert.equal(total, d.minutes);
    }
  }
});
