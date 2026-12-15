#!/usr/bin/env node
/* 数据完整性回归：输入边界、全跳过、XP 幂等、版本回滚、归档审计
   用法：node scripts/test-data-integrity.js
   全部在临时库执行，不碰 data/marvis/marvis.json。 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { createStore, verifyAudit } = require('../marvis/store');
const { createTraining } = require('../marvis/training');

let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failures.push({ name, error: e.message }); console.log('  ✗ ' + name + ' :: ' + e.message); }
}

function program(title, days = 1, minutes = 60) {
  return {
    title, goal: 'general', level: 'beginner', weeks: 1,
    days: Array.from({ length: days }, (_, i) => ({
      day: 'D' + (i + 1), title: 'D' + (i + 1), minutes,
      exercises: [{ name: '深蹲', sets: 3, reps: '8', load: 'RPE 7' }]
    })),
    progression: [], safety: [], notes: []
  };
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'achen-test-'));
  const store = await createStore(dir).init();
  const training = createTraining(store);
  const user = store.db.users.find(u => u.role === 'owner');

  console.log('\n数据完整性回归（临时库 ' + dir + '）');

  check('分钟 99999 被拒（422）且步骤原样（接口/内存读回仍 pending）', () => {
    const t = training.createTask(user, { program: program('边界-分钟') }).task;
    const before = JSON.parse(JSON.stringify(store.db.trainingTasks.find(x => x.id === t.id).steps[0]));
    assert.throws(() => training.stepAction(user, t.id, t.steps[0].id, 'complete', { minutes: 99999 }),
      e => e.code === 422);
    /* 必须读内存/接口态：只比对落盘文件测不出「422 已经把内存改了」，
       而内存会在下一次成功 save() 时被固化成非法状态。 */
    const live = store.db.trainingTasks.find(x => x.id === t.id).steps[0];
    assert.strictEqual(live.status, 'pending', '422 之后状态必须仍是 pending');
    assert.strictEqual(live.progress, 0, '422 之后进度必须仍是 0');
    assert.strictEqual(live.completedAt, null, '422 之后不应有完成时间');
    assert.strictEqual(live.startedAt, null, '422 之后不应有开始时间');
    assert.strictEqual(live.actualMinutes, null, '越界值不应落库');
    assert.deepStrictEqual(live, before, '422 之后这一步必须与请求前完全一致');
  });

  check('progress 传越界分钟同样 422，且不把 pending 推进成 doing', () => {
    const t = training.createTask(user, { program: program('边界-进度') }).task;
    assert.throws(() => training.stepAction(user, t.id, t.steps[0].id, 'progress', { progress: 50, minutes: 99999 }),
      e => e.code === 422);
    const live = store.db.trainingTasks.find(x => x.id === t.id).steps[0];
    assert.strictEqual(live.status, 'pending', 'progress 越界不应把步骤推进到 doing');
    assert.strictEqual(live.progress, 0);
    assert.strictEqual(live.actualMinutes, null);
  });

  check('422 之后用合法值仍能正常完成（不留幽灵状态）', () => {
    /* 用 2 步计划、只完成第 1 步：本用例要验证的是「422 没有污染后续操作」，
       不能顺手把整份计划做成 completed——成就与 completedTasks 是用户级的，
       会串到后面的「全跳过」断言上（这正是这套用例共享同一用户的脆弱点）。 */
    const t = training.createTask(user, { program: program('边界-恢复', 2) }).task;
    assert.throws(() => training.stepAction(user, t.id, t.steps[0].id, 'complete', { minutes: 99999 }),
      e => e.code === 422);
    const out = training.stepAction(user, t.id, t.steps[0].id, 'complete', { minutes: 45, rpe: 7 });
    assert.strictEqual(out.step.status, 'done');
    assert.strictEqual(out.step.actualMinutes, 45);
  });

  check('revise 10 轮 +40% 不超过 300 分钟', () => {
    const t = training.createTask(user, { program: program('边界-调量') }).task;
    for (let i = 0; i < 10; i++) training.revise(user, t.id, { minutesPct: 40 });
    const live = store.db.trainingTasks.find(x => x.id === t.id);
    assert.ok(live.steps.every(s => s.minutes <= 300), '存在 >300 的步骤');
  });

  check('客户端 program 的 days 上限 7（422）', () => {
    assert.throws(() => training.createTask(user, { program: program('边界-天数', 20) }),
      e => e.code === 422);
  });

  check('全部跳过 → ended，不算完成、不发成就', () => {
    const t = training.createTask(user, { program: program('全跳过', 2) }).task;
    t.steps.forEach(s => training.stepAction(user, t.id, s.id, 'skip', { reason: '出差' }));
    const live = store.db.trainingTasks.find(x => x.id === t.id);
    assert.strictEqual(live.status, 'ended');
    assert.strictEqual(training.achievements(user).find(a => a.code === 'task_complete').unlocked, false);
    assert.ok(!training.stats(user).completedTasks || training.stats(user).completedTasks === 0);
  });

  check('XP 幂等：连点 start×10 只 +2，progress×10 只 +3', () => {
    const t = training.createTask(user, { program: program('XP') }).task;
    const before = training.profile(user).xp;
    for (let i = 0; i < 10; i++) training.stepAction(user, t.id, t.steps[0].id, 'start', {});
    const afterStart = training.profile(user).xp;
    assert.strictEqual(afterStart - before, 2);
    for (let i = 0; i < 10; i++) training.stepAction(user, t.id, t.steps[0].id, 'progress', { progress: 10 });
    assert.strictEqual(training.profile(user).xp - afterStart, 3);
  });

  check('rollback(v1) 精确恢复分钟，不再漂移', () => {
    const t = training.createTask(user, { program: program('回滚', 1, 60) }).task;
    const original = t.steps[0].minutes;
    training.revise(user, t.id, { minutesPct: 40 });
    training.revise(user, t.id, { minutesPct: -40 });
    const out = training.rollbackTask(user, t.id, 1);
    assert.strictEqual(store.db.trainingTasks.find(x => x.id === t.id).steps[0].minutes, original);
    assert.strictEqual(out.rolledBackTo, 1);
  });

  check('归档写审计，且可反归档', () => {
    const t = training.createTask(user, { program: program('归档') }).task;
    const before = store.db.audits.length;
    training.archiveTask(user, t.id);
    assert.strictEqual(store.db.audits.length, before + 1);
    training.unarchiveTask(user, t.id);
    assert.strictEqual(store.db.trainingTasks.find(x => x.id === t.id).archivedAt, null);
    assert.strictEqual(store.db.audits.length, before + 2);
  });

  check('完成数不因归档而减少', () => {
    const t = training.createTask(user, { program: program('完成-归档', 1, 30) }).task;
    training.stepAction(user, t.id, t.steps[0].id, 'complete', { minutes: 30, rpe: 6 });
    const c1 = training.stats(user).completedTasks;
    training.archiveTask(user, t.id);
    assert.strictEqual(training.stats(user).completedTasks, c1);
  });

  check('依从率按“截至今天应做”计算，而不是整份计划', () => {
    const t = training.createTask(user, { program: { ...program('依从率', 3), weeks: 4 } }).task;
    training.stepAction(user, t.id, t.steps[0].id, 'complete', { minutes: 60, rpe: 7 });
    training.stepAction(user, t.id, t.steps[1].id, 'complete', { minutes: 60, rpe: 7 });
    const dec = training.getTask(user, t.id);
    assert.strictEqual(dec.dueSteps, 3, '第 1 周应有 3 步');
    assert.strictEqual(dec.adherence, 67, '依从率应为 2/3=67，而不是 2/12');
  });

  check('归档后从同一 run 再加入：恢复原任务，不产生第二份', () => {
    const a = training.createTask(user, { sourceRunId: 'run_restore_test', program: program('同源恢复') });
    training.archiveTask(user, a.task.id);
    const b = training.createTask(user, { sourceRunId: 'run_restore_test', program: program('同源恢复') });
    assert.strictEqual(b.task.id, a.task.id);
    assert.strictEqual(b.restored, true);
    const count = store.db.trainingTasks.filter(t => t.sourceRunId === 'run_restore_test').length;
    assert.strictEqual(count, 1);
  });

  check('疼痛查询把 A 级红旗 SP-06 置顶', () => {
    const { invoke } = require('../marvis/sports');
    const r = invoke('sports.knowledge.search', { query: '右膝髌腱偶尔疼还能跑吗' },
      { knowledge: store.db.knowledge });
    assert.ok(r.results.length > 0, '没有结果');
    assert.strictEqual(r.results[0].code, 'SP-06');
    assert.strictEqual(r.results[0].evidenceLevel, 'A');
  });

  check('审计链在 5,001 条后仍可验证', () => {
    const before = store.db.audits.length;
    const { appendAudit } = require('../marvis/store');
    for (let i = 0; i < 5001; i++) appendAudit(store.db, { workspaceId: 'ws_ssp', action: 'test.tick', meta: { i } });
    assert.strictEqual(store.db.audits.length, before + 5001, '审计被截断');
    const v = verifyAudit(store.db, 'ws_ssp');
    assert.strictEqual(v.ok, true, JSON.stringify(v));
  });

  console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败');
  fs.rmSync(dir, { recursive: true, force: true });
  if (failures.length) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
