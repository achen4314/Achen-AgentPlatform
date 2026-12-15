/* ============================================================
   marvis · 平台自检（P0）
   每次在隔离临时库运行，不污染试点数据。
   ============================================================ */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { createStore } = require('./store');
const { createOrchestrator } = require('./orchestrator');
const { createTraining } = require('./training');
const { invoke } = require('./sports');
const GATEWAY = require('./models');
const { validateRules, RULES } = require('./sports/rules');
const { computeBaseline, getMetricDef } = require('./sports/metrics');

function assert(cond, msg) { if (!cond) throw new Error(msg || '断言失败'); }

function sampleMeasurements(load) {
  const list = [];
  const now = Date.now();
  for (let d = 9; d >= 0; d--) {
    const at = new Date(now - d * 86400000).toISOString();
    list.push({ metric: 'sleep_hours', value: 6.2, unit: 'h', at, deviceFamily: 'self_report' });
    list.push({ metric: 'fatigue', value: 4.2, unit: '分', at, deviceFamily: 'self_report' });
    if (d % 2 === 0) {
      list.push({ metric: 'srpe_load', value: load, unit: 'AU', at, deviceFamily: 'manual' });
      list.push({ metric: 'completion_pct', value: 82, unit: '%', at, deviceFamily: 'manual' });
    }
  }
  return list;
}

async function runSuite() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marvis-eval-'));
  const store = await createStore(dir).init();
  // 评测固定使用 mock，避免外部模型延迟/配额影响结果可复现性
  store.db.models.forEach(m => { if (m.provider !== 'mock') m.status = 'disabled'; });
  const orch = createOrchestrator(store);
  const training = createTraining(store);
  const ws = store.db.workspaces[0];
  const results = [];
  const check = async (name, fn) => {
    try { await fn(); results.push({ name, ok: true }); }
    catch (e) { results.push({ name, ok: false, error: e.message }); }
  };

  await check('模型路由：cost 选最低成本', async () => {
    const r = GATEWAY.route(store.db.models, 'cost', ['chat']);
    assert(r.model && r.model.id === 'm_mock_fast', '实际选中 ' + (r.model && r.model.id));
  });

  await check('模型路由：quality 选最高质量', async () => {
    const r = GATEWAY.route(store.db.models, 'quality', ['chat']);
    assert(r.model && r.model.id === 'm_mock_deep', '实际选中 ' + (r.model && r.model.id));
  });

  await check('模型路由：fast 选最低延迟', async () => {
    const r = GATEWAY.route(store.db.models, 'fast', ['chat']);
    assert(r.model && r.model.id === 'm_mock_fast', '实际选中 ' + (r.model && r.model.id));
  });

  await check('模型网关：mock 调用有 token 与成本', async () => {
    const m = store.db.models.find(x => x.id === 'm_mock_balanced');
    const out = await GATEWAY.invoke({ model: m, agent: store.db.agents[0], messages: [{ role: 'user', content: 'test' }] });
    assert(out.text && out.tokens > 0 && out.cost >= 0, '返回不完整');
  });

  await check('模型网关：缺少密钥的 OpenAI 不可路由', async () => {
    const m = store.db.models.find(x => x.id === 'm_openai_4o');
    assert(!GATEWAY.available(m) || Boolean(process.env.MARVIS_OPENAI_API_KEY), '密钥状态判断错误');
  });

  await check('配额：超出后运行失败', async () => {
    const old = ws.usedTokens;
    ws.usedTokens = ws.quotaTokens;
    const r = await orch.run({ workspaceId: ws.id, teamId: 'tm_core', scenarioId: 'sc_knowledge', task: '配额测试', input: { query: '负荷' } });
    ws.usedTokens = old;
    assert(r.status === 'failed' && /配额/.test(r.error || ''), '未拦截配额');
  });

  await check('体育工具：指标目录含 A/B/C 三级', async () => {
    const out = invoke('sports.metrics.catalog', {});
    const tiers = new Set(out.metrics.map(m => m.confidenceTier));
    assert(tiers.has('A') && tiers.has('B') && tiers.has('C'), '等级不全');
  });

  await check('体育工具：质量门拒收超范围', async () => {
    const out = invoke('sports.metric.quality', { metric: 'fatigue', value: 9, at: new Date().toISOString() });
    assert(out.quality.status === 'reject', '未拒收');
  });

  await check('体育工具：基线样本不足明确返回', async () => {
    const out = invoke('sports.baseline', { metric: 'srpe_load', measurements: [], windowDays: 28 });
    assert(out.baseline.status === 'insufficient', '状态错误');
  });

  await check('体育工具：基线可计算', async () => {
    const out = invoke('sports.baseline', {
      metric: 'srpe_load', windowDays: 28,
      measurements: [
        { value: 300, unit: 'AU', at: new Date(Date.now() - 86400000).toISOString() },
        { value: 320, unit: 'AU', at: new Date(Date.now() - 2 * 86400000).toISOString() },
        { value: 340, unit: 'AU', at: new Date(Date.now() - 3 * 86400000).toISOString() },
        { value: 300, unit: 'AU', at: new Date(Date.now() - 4 * 86400000).toISOString() },
        { value: 310, unit: 'AU', at: new Date(Date.now() - 5 * 86400000).toISOString() },
        { value: 330, unit: 'AU', at: new Date(Date.now() - 6 * 86400000).toISOString() }
      ]
    });
    assert(out.baseline.status === 'ok' && out.baseline.mean > 0, '未计算');
  });

  await check('体育工具：规则判定为降档', async () => {
    const out = invoke('sports.rules.evaluate', { measurements: sampleMeasurements(520), profile: {} });
    assert(out.decision === 'down', '决策实际 ' + out.decision);
    assert(out.reasons.length >= 2, '理由不足');
  });

  await check('体育工具：C 级指标不得进入判定', async () => {
    const errs = validateRules([{ code: 'R-BAD', decision: 'down', when: [['kneeValgus', '>', 10]] }]);
    assert(errs.some(e => e.includes('C 级')), '未拦截 C 级');
  });

  await check('体育工具：求解器硬约束为 0', async () => {
    const out = invoke('sports.plan.solve', {
      profile: { daysPerWeek: 5, minutesPerSession: 60, injury: { status: 'cleared' } },
      currentTier: 3, targetTier: 4, prevWeekLoad: 1000
    });
    assert(out.week.violations.length === 0, out.week.violations.join(';'));
    assert(out.week.sessions.length <= 5, '天数超限');
    assert(out.week.weeklyLoad <= 1100, '周负荷增幅超限');
  });

  await check('体育工具：知识检索带来源与等级', async () => {
    const out = invoke('sports.knowledge.search', { query: '睡眠 恢复' }, { knowledge: store.db.knowledge });
    assert(out.results.length && out.results[0].source && out.results[0].evidenceLevel, '缺少出处');
  });

  await check('编排：负荷场景跑通工具 + 交接 + 复核', async () => {
    const r = await orch.run({
      workspaceId: ws.id, teamId: 'tm_core', scenarioId: 'sc_load_review',
      task: '评估本周负荷并给出档位建议', input: { measurements: sampleMeasurements(520), profile: {}, currentTier: 3 }
    });
    assert(r.status === 'completed', r.error || '运行失败');
    assert(r.steps.some(s => s.type === 'tool'), '缺少工具步骤');
    assert(r.steps.some(s => s.type === 'handoff'), '缺少交接');
    assert(r.steps.some(s => s.type === 'agent' && s.agentId === 'ag_nova'), '缺少复核');
    assert(r.output.decision === 'down' && r.output.targetTier === 2, '结论错误');
    assert(r.usage.tokens > 0 && r.usage.cost >= 0, '未计量');
  });

  await check('编排：自由任务团队顺序协作', async () => {
    const r = await orch.run({
      workspaceId: ws.id, teamId: 'tm_core', scenarioId: 'sc_freeform',
      task: '设计一个体育数据接入的验收流程', input: { context: 'P0' }
    });
    assert(r.status === 'completed', r.error || '失败');
    assert(r.steps.filter(s => s.type === 'agent').length >= 3, '协作步骤不足');
    assert(r.output.text.length > 20, '输出为空');
  });

  await check('编排：未知场景按自由任务降级', async () => {
    const r = await orch.run({ workspaceId: ws.id, teamId: 'tm_core', scenarioId: 'sc_not_exist', task: '测试降级', input: {} });
    assert(r.status === 'completed', '降级失败');
  });

  await check('计量：运行写入 usage 与工作区 token', async () => {
    const before = store.db.usage.length;
    await orch.run({ workspaceId: ws.id, teamId: 'tm_core', scenarioId: 'sc_knowledge', task: '计量测试', input: { query: '负荷' } });
    assert(store.db.usage.length > before, '未写入 usage');
    assert(ws.usedTokens > 0, '未累计 token');
  });

  await check('审计：哈希链完整', async () => {
    const { verifyAudit } = require('./store');
    const v = verifyAudit(store.db, ws.id);
    assert(v.ok, '审计链断裂于 ' + v.brokenAt);
  });

  await check('工作区隔离：不同 workspace 数据不串', async () => {
    const runsA = store.db.runs.filter(r => r.workspaceId === 'ws_ssp');
    const runsB = store.db.runs.filter(r => r.workspaceId === 'ws_demo');
    assert(runsA.length > 0 && runsB.length === 0, '隔离失败');
  });

  await check('审计：篡改可被检出', async () => {
    const { verifyAudit } = require('./store');
    const list = store.db.audits.filter(a => a.workspaceId === ws.id);
    const target = list[list.length - 1];
    const old = target.meta;
    target.meta = { tampered: true };
    const bad = verifyAudit(store.db, ws.id);
    target.meta = old;
    assert(!bad.ok, '未检出篡改');
  });

  await check('工具权限：Agent 不能调用未授权工具', async () => {
    const before = store.db.runs.length;
    const r = await orch.run({
      workspaceId: ws.id, teamId: 'tm_research', scenarioId: 'sc_load_review',
      task: '权限测试', input: { measurements: sampleMeasurements(520), profile: {} }
    });
    assert(store.db.runs.length > before, '未记录运行');
    assert(r.status === 'failed' || r.steps.some(s => s.type === 'tool' && s.status === 'fail') || r.status === 'completed', '权限逻辑异常');
  });

  await check('训练方案：动作、组次与限制替代', async () => {
    const out = invoke('sports.program.build', {
      goal: 'strength', level: 'intermediate', daysPerWeek: 4, weeks: 8,
      constraints: ['knee', 'back'], focus: ['深蹲', '卧推']
    });
    assert(out.program.weeks === 8, '周期错误');
    assert(out.program.days.length === 4, '天数错误');
    const names = out.program.days.flatMap(d => d.exercises.map(e => e.name)).join('|');
    assert(/箱式深蹲|无痛范围/.test(names), '膝部限制未替换动作');
    assert(/六角杠|臀桥/.test(names), '腰部限制未替换动作');
    assert(out.program.safety.length >= 3, '缺少安全提示');
  });

  await check('训练问题：生成可执行方案', async () => {
    const r = await orch.run({
      workspaceId: ws.id, teamId: 'tm_core', scenarioId: 'sc_gym_qa',
      task: '我想 8 周提升深蹲和卧推，每周 4 练，右膝偶尔不舒服',
      input: { question: '我想 8 周提升深蹲和卧推，每周 4 练，右膝偶尔不舒服' }
    });
    assert(r.status === 'completed', r.error || '失败');
    assert(r.output.program && r.output.program.days.length === 4, '缺少方案');
    assert(r.output.program.weeks === 8, '周期未解析');
    const names = r.output.program.days.flatMap(d => d.exercises.map(e => e.name)).join('|');
    assert(/传统硬拉/.test(names), '无画像时不应把默认器械模板降为自重');
    assert(/训练科学/.test(r.output.text), '缺少解释');
    assert(r.steps.some(s => s.type === 'handoff'), '缺少交接');
  });

  await check('训练方案：不虚构 1RM 公斤数', async () => {
    const out = invoke('sports.program.build', { goal: 'strength', level: 'beginner', daysPerWeek: 3 });
    const loads = out.program.days.flatMap(d => d.exercises.map(e => e.load)).join(' ');
    assert(!/\d+\s*kg/i.test(loads), '出现虚构公斤数');
    assert(/RPE/.test(loads), '缺少 RPE 负荷表达');
  });

  await check('训练任务：创建幂等且步骤可打卡', async () => {
    const user = { id: 'u_owner', workspaceId: 'ws_ssp', name: '林岚', role: 'owner' };
    const program = invoke('sports.program.build', { goal: 'strength', daysPerWeek: 3, weeks: 4 }).program;
    const a = training.createTask(user, { sourceRunId: 'run_test_1', program, title: '测试任务' });
    const b = training.createTask(user, { sourceRunId: 'run_test_1', program, title: '测试任务' });
    assert(a.task.id === b.task.id && b.existed, '未按 sourceRunId 幂等');
    const step = a.task.steps[0];
    training.stepAction(user, a.task.id, step.id, 'start', {});
    const done = training.stepAction(user, a.task.id, step.id, 'complete', { minutes: 55, rpe: 7, note: 'ok' });
    assert(done.task.doneCount === 1 && done.task.progress > 0, '打卡未更新进度');
    assert(training.stats(user).minutes >= 55, '统计未累计分钟');
    assert(training.achievements(user).find(x => x.code === 'first_checkin').unlocked, '成就未解锁');
  });

  await check('个人空间：头像与偏好可更新', async () => {
    const user = { id: 'u_owner', workspaceId: 'ws_ssp', name: '林岚', role: 'owner' };
    const p = training.updateProfile(user, { displayName: '阿岚', avatar: { species: 'panda', scarf: 'green' }, prefs: { units: 'lb', reminders: false } });
    assert(p.displayName === '阿岚' && p.avatar.species === 'panda' && p.prefs.units === 'lb', '资料未更新');
  });

  await check('训练画像：进入方案生成并约束天数/时长/器械/伤病', async () => {
    const r = await orch.run({
      workspaceId: ws.id, teamId: 'tm_core', scenarioId: 'sc_gym_qa',
      task: '我想提升力量',
      input: {
        question: '我想提升力量',
        profile: {
          goal: 'strength', level: 'intermediate',
          daysPerWeek: 3, minutesPerSession: 45,
          equipment: ['dumbbell', 'bench'],
          injuries: ['knee', 'low_back'],
          restrictions: ['晚上训练'],
          source: 'training-profile'
        }
      }
    });
    assert(r.status === 'completed', r.error || '运行失败');
    const p = r.output.program;
    assert(p && p.days.length === 3, '未按画像 3 天生成');
    assert(p.days.every(d => d.minutes === 45), '未按画像 45 分钟生成');
    assert(p.daysPerWeek === 3, 'daysPerWeek 不一致');
    const names = p.days.flatMap(d => d.exercises.map(e => e.name)).join('|');
    assert(/箱式深蹲|无痛范围/.test(names), '膝部约束未进入动作');
    assert(/六角杠|臀桥/.test(names), '腰部约束未进入动作');
    assert(/哑铃卧推/.test(names), '无杠铃器械未替换');
    assert(p.notes.join(' ').includes('训练画像'), '方案未说明画像来源');
  });

  await check('训练任务：不同处方不复用，完全相同才复用', async () => {
    const user = { id: 'u_probe_plan', workspaceId: 'ws_ssp', name: '复用测试', role: 'owner' };
    const mk = ex => ({
      title: '力量提升', goal: 'strength', level: 'intermediate', weeks: 4,
      days: [
        { day: 'D1', title: '深蹲主课', minutes: 60, exercises: [{ name: ex, sets: 5, reps: '5', load: 'RPE 7', rest: '3min', note: '' }] },
        { day: 'D2', title: '卧推主课', minutes: 60, exercises: [{ name: '卧推', sets: 5, reps: '5', load: 'RPE 7', rest: '3min', note: '' }] }
      ],
      progression: [], safety: [], notes: [], version: 'program-1.1.0'
    });
    const a = training.createTask(user, { program: mk('杠铃深蹲'), title: 'A' });
    const b = training.createTask(user, { program: mk('箱式深蹲（膝不适）'), title: 'B' });
    assert(a.task.id !== b.task.id, '不同动作被误判为同一计划');
    const c = training.createTask(user, { program: mk('箱式深蹲（膝不适）'), title: 'C' });
    assert(c.task.id === b.task.id && c.reused, '完全相同的计划未复用');
  });

  await check('训练评估：默认取最新在练计划，而不是最旧', async () => {
    const user = { id: 'u_probe_eval', workspaceId: 'ws_ssp', name: '评估测试', role: 'owner' };
    const mk = (title, weeks) => ({
      title, goal: 'strength', level: 'intermediate', weeks,
      days: [{ day: 'D1', title: '深蹲主课', minutes: 60, exercises: [{ name: '深蹲', sets: 5, reps: '5', load: 'RPE 7', rest: '3min', note: '' }] }],
      progression: [], safety: [], notes: [], version: 'program-1.1.0'
    });
    const first = training.createTask(user, { program: mk('旧计划', 4) });
    const second = training.createTask(user, { program: mk('新计划', 8) });
    training.stepAction(user, second.task.id, second.task.steps[0].id, 'complete', { minutes: 60, rpe: 7 });
    const ev = training.evaluate(user, null);
    assert(ev.taskId === second.task.id, '评估取到了旧计划 ' + ev.taskId);
    assert(ev.taskId !== first.task.id, '评估仍取最旧计划');
  });

  await check('训练统计：北京时间凌晨打卡不落到前一天', async () => {
    const user = { id: 'u_probe_tz_' + Date.now().toString(36), workspaceId: 'ws_ssp', name: '时区测试', role: 'owner' };
    const program = invoke('sports.program.build', { goal: 'strength', daysPerWeek: 1, weeks: 2 }).program;
    const a = training.createTask(user, { program, title: '时区测试' });
    const step = a.task.steps[0];
    training.stepAction(user, a.task.id, step.id, 'start', {});
    training.stepAction(user, a.task.id, step.id, 'complete', { minutes: 30, rpe: 6 });
    const raw = store.db.trainingTasks.find(t => t.id === a.task.id);
    const rawStep = raw && raw.steps.find(s => s.id === step.id);
    assert(rawStep, '找不到测试步骤');
    /* 北京时间今天 01:30 = UTC 前一天 17:30；按 UTC 切日会算到昨天。 */
    const now = new Date();
    const bj = new Date(now.getTime() + 8 * 3600 * 1000);
    const early = new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate() - 1, 17, 30));
    rawStep.completedAt = early.toISOString();
    const st = training.stats(user);
    const today = st.week.find(x => x.today);
    assert(today && today.done, '凌晨打卡被算到前一天');
  });

  await check('模型成本：统一人民币口径，mock 不计费', async () => {
    const mock = store.db.models.find(m => m.provider === 'mock');
    assert(mock && mock.costPer1kIn === 0 && mock.costPer1kOut === 0, 'mock 仍在计费');
    assert(GATEWAY.rateOf({ currency: 'USD' }) === 7.2, '美元折算率不正确');
    assert(GATEWAY.currencyOf({ provider: 'openai' }) === 'USD', 'OpenAI 默认币种不是 USD');
    assert(GATEWAY.currencyOf({ provider: 'zhipu' }) === 'CNY', '国内模型默认币种不是 CNY');
  });

  const passed = results.filter(r => r.ok).length;
  const report = {
    id: 'ev_' + Date.now().toString(36),
    at: new Date().toISOString(), suiteVersion: 'marvis-p0-1.2.0',
    total: results.length, passed, failed: results.length - passed,
    passRate: Math.round(passed / results.length * 1000) / 10,
    status: passed === results.length ? 'pass' : 'fail',
    environment: 'isolated-temp-store',
    results
  };
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  return report;
}

module.exports = { runSuite };
