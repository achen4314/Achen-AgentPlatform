/* ============================================================
   marvis · Agent 团队编排
   顺序协作 + 交接物 + 工具调用 + 模型路由 + 计量。
   场景运行把体育工具串成可复现的 DAG；自由任务走团队顺序协作。
   ============================================================ */
'use strict';

const { invoke: invokeTool } = require('./sports');
const GATEWAY = require('./models');
const { appendAudit, nowISO, id } = require('./store');

function clampTier(t) { return Math.min(5, Math.max(1, Math.round(Number(t) || 3))); }

const INJURY_TO_CONSTRAINT = {
  knee: 'knee',
  low_back: 'back',
  shoulder: 'shoulder',
  wrist: 'wrist',
  ankle: 'ankle'
};

const LIMIT_DEFAULTS = {
  maxSteps: 30,
  maxDurationMs: 120000,
  maxTokens: 30000,
  maxCostCny: 2,
  maxToolCalls: 12
};

function limitError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

function normalizeLimits(input) {
  const src = input && typeof input === 'object' ? input : {};
  const out = Object.assign({}, LIMIT_DEFAULTS);
  Object.keys(LIMIT_DEFAULTS).forEach(k => {
    const n = Number(src[k]);
    if (Number.isFinite(n) && n > 0) out[k] = Math.min(LIMIT_DEFAULTS[k], n);
  });
  out.maxSteps = Math.max(1, Math.round(out.maxSteps));
  out.maxToolCalls = Math.max(1, Math.round(out.maxToolCalls));
  out.maxDurationMs = Math.max(1000, Math.round(out.maxDurationMs));
  return out;
}

// Only duration tied to a session may replace the profile. "5 公里 25 分钟"
// can be a race goal. It is not necessarily a 25-minute training window.
function sessionDuration(q, profileMinutes) {
  const compact = q.replace(/\s+/g, '');
  const m = /(?:每次|每节课?|单次|每回|每堂课?|训练时长)(?:只有|只能|有|最多|不超过|可用|时间|时长|训练|安排|慢跑|跑步|跑|练|约|为|是|:){0,4}(半|一|两|二|-?\d+(?:\.\d+)?)(分钟?|mins?|小时|h)/i.exec(compact);
  if (!m) return Number(profileMinutes) || 60;
  const n = ({ 半: 0.5, 一: 1, 两: 2, 二: 2 })[m[1]] ?? Number(m[1]);
  let minutes = n;
  if (/小时|^h$/i.test(m[2])) {
    const more = /^(半|\d+(?=分钟?|mins?))/i.exec(compact.slice(m.index + m[0].length));
    minutes = n * 60 + (more?.[1] === '半' ? 30 : Number(more?.[1] || 0));
  }
  if (!Number.isInteger(minutes) || minutes < 20 || minutes > 150) {
    throw limitError(422, '当前模板支持每次 20–150 分钟的整数时长，请调整时长或交由教练安排。');
  }
  return minutes;
}

const EQUIPMENT_WORDS = {
  barbell: /杠铃/, rack: /深蹲架|力量架/, bench: /卧推凳|哑铃凳|训练凳/,
  dumbbell: /哑铃/, machine: /固定器械|综合训练器/, cable: /绳索|龙门架/,
  bodyweight: /自重|徒手|无器械/, treadmill: /跑步机|treadmill/i
};

function questionEquipment(q, profileEquipment) {
  const saved = Array.isArray(profileEquipment) ? profileEquipment.slice(0, 8) : undefined;
  for (const clause of q.split(/[,。;！!？?\n]/)) {
    const only = /(?:只(?:有|能用|用|带了|可用)|仅(?:有|用|限|可用))([^,。;]{1,60})/.exec(clause);
    if (only) {
      const words = only[1].split(/没有|不含|不使用/)[0];
      const names = Object.keys(EQUIPMENT_WORDS).filter(k => EQUIPMENT_WORDS[k].test(words));
      if (names.length) return names;
      if (/壶铃|弹力带|跳绳|单车/.test(words)) throw limitError(422, '仅有器械不在模板内，请补充可用器械或请教练确认。');
    }
    if (/无器械|没有(?:任何)?器械|纯徒手/.test(clause)) return ['bodyweight'];
  }
  if (/没有跑步机|不用跑步机|只跑户外|户外跑|路跑/.test(q)) return saved?.filter(k => k !== 'treadmill');
  if (/跑步机|treadmill/i.test(q)) return [...new Set([...(saved || []), 'treadmill'])];
  return saved;
}

function parseTrainingQuestion(question, profile) {
  const q = String(question || '').normalize('NFKC');
  const p = profile && typeof profile === 'object' ? profile : {};
  const equipment = questionEquipment(q, p.equipment);

  /* 画像优先级：问题里明确说出的目标/水平/频率覆盖画像；没说就用画像。 */
  let goal = ['strength', 'hypertrophy', 'fat_loss', 'general', 'running'].includes(p.goal) ? p.goal : 'general';
  const runWords = q.replace(/跑步机|不(?:想|要)?跑步/g, '');
  if (/跑步|跑走|走跑|慢跑|长跑|短跑|户外跑|路跑|越野跑|马拉松|半马|全马|配速|公里跑|千米跑|(?:跑|备战)\s*\d+(?:\.\d+)?\s*(?:公里|千米)|\d+\s*k(?:m)?\b|\brunning\b/i.test(runWords)) goal = 'running';
  else if (/增肌|肌肉|围度|肥大|hypertrophy/i.test(q)) goal = 'hypertrophy';
  else if (/减脂|减重|体脂|瘦|fat\s*loss/i.test(q)) goal = equipment?.length === 1 && equipment[0] === 'treadmill' ? 'running' : 'fat_loss';
  else if (/力量|深蹲|卧推|硬拉|举重|1rm|strength/i.test(q)) goal = 'strength';
  else if (equipment?.length === 1 && equipment[0] === 'treadmill') goal = 'running';

  let level = ['beginner', 'intermediate', 'advanced'].includes(p.level) ? p.level : 'intermediate';
  if (/新手|初学|零基础|beginner/i.test(q)) level = 'beginner';
  else if (/高级|进阶|advanced/i.test(q)) level = 'advanced';

  const daysMatch = /每?周\s*(?:跑步|跑|训练|练)?\s*(\d+|[一二两三四五六七])\s*(?:练|次|天)/.exec(q);
  const weeksMatch = /(\d+)\s*周/.exec(q);
  const profileDays = Number(p.daysPerWeek);
  const profileWeeks = Number(p.weeks);
  const daysPerWeek = daysMatch ? ('一二三四五六七'.indexOf(daysMatch[1].replace('两', '二')) + 1 || Number(daysMatch[1]))
    : (isFinite(profileDays) && profileDays > 0 ? profileDays : goal === 'running' ? 3 : 4);
  const weeks = weeksMatch ? Number(weeksMatch[1]) : (isFinite(profileWeeks) && profileWeeks > 0 ? profileWeeks : 4);

  /* 约束取并集：画像里的伤病是硬约束；问题里再提到就补齐。 */
  const constraints = new Set();
  (Array.isArray(p.constraints) ? p.constraints : []).forEach(x => {
    if (x) constraints.add(String(x));
  });
  (Array.isArray(p.injuries) ? p.injuries : []).forEach(x => {
    const mapped = INJURY_TO_CONSTRAINT[x] || x;
    if (mapped) constraints.add(mapped);
  });
  if (/膝|膝盖|髌|knee/i.test(q)) constraints.add('knee');
  if (/腰|下背|腰椎|背痛|back/i.test(q)) constraints.add('back');
  if (/肩|肩膀|shoulder/i.test(q)) constraints.add('shoulder');
  if (/腕|手腕|wrist/i.test(q)) constraints.add('wrist');
  if (/踝|脚踝|ankle/i.test(q)) constraints.add('ankle');
  if (/睡眠不足|没睡好|疲劳|恢复不足|slept\s*poorly/i.test(q)) constraints.add('low_readiness');

  const focus = [];
  if (/深蹲|squat/i.test(q)) focus.push('深蹲');
  if (/卧推|bench/i.test(q)) focus.push('卧推');
  if (/硬拉|deadlift/i.test(q)) focus.push('硬拉');

  return {
    goal, level, daysPerWeek, weeks,
    constraints: Array.from(constraints),
    focus,
    equipment,
    minutesPerSession: sessionDuration(q, p.minutesPerSession),
    restrictions: Array.isArray(p.restrictions) ? p.restrictions.slice(0, 6) : [],
    profileSource: p.source || 'run-input',
    question: q
  };
}

function brief(obj, n) {
  const s = typeof obj === 'string' ? obj : JSON.stringify(obj);
  return s.length > (n || 240) ? s.slice(0, n || 240) + '…' : s;
}

function createOrchestrator(store) {
  const db = () => store.db;
  /* 正在本进程里执行的运行；用于区分“还能停”与“服务重启后的僵尸 running”。 */
  const active = new Map();

  function workspaceOf(workspaceId) {
    return db().workspaces.find(w => w.id === workspaceId);
  }

  async function callAgent(ws, agent, prompt, ctxLabel) {
    const route = GATEWAY.route(db().models, agent.modelPolicy || 'balanced', ['chat']);
    if (!route.model) {
      const e = new Error('没有可用模型');
      e.code = 503;
      throw e;
    }
    let out;
    try {
      out = await GATEWAY.invoke({ model: route.model, agent, messages: [
        { role: 'system', content: agent.systemPrompt || ('你是 ' + agent.role) },
        { role: 'user', content: prompt }
      ] });
    } catch (e) {
      if (!(db().settings[ws.id] || {}).allowFallback) throw e;
      const fb = db().models.find(m => m.id === 'm_mock_balanced');
      out = await GATEWAY.invoke({ model: fb, agent, fallback: true, messages: [
        { role: 'system', content: agent.systemPrompt || '' },
        { role: 'user', content: prompt }
      ] });
      out.fallback = true;
    }

    if (ws.usedTokens + out.tokens > ws.quotaTokens) {
      const e = new Error('工作区 token 配额不足：' + ws.usedTokens + '/' + ws.quotaTokens);
      e.code = 429;
      throw e;
    }
    ws.usedTokens += out.tokens;
    return out;
  }

  async function run(opts) {
    const ws = workspaceOf(opts.workspaceId);
    if (!ws) { const e = new Error('工作区不存在'); e.code = 404; throw e; }
    const team = db().teams.find(t => t.id === opts.teamId && t.workspaceId === ws.id);
    if (!team) { const e = new Error('团队不存在'); e.code = 404; throw e; }
    const scenario = opts.scenarioId ? db().scenarios.find(s => s.id === opts.scenarioId) : null;
    const task = String(opts.task || (scenario ? scenario.name : '未命名任务')).slice(0, 200);
    const input = opts.input || {};
    const runId = opts.runId || id('run');
    const limits = normalizeLimits(opts.limits);
    const deadline = Date.now() + limits.maxDurationMs;
    const run = {
      id: runId, workspaceId: ws.id, teamId: team.id, teamName: team.name,
      scenarioId: scenario ? scenario.id : null, scenarioName: scenario ? scenario.name : '自由任务',
      task, status: 'running', input, limits, steps: [], output: null,
      budget: { tokens: 0, costCny: 0, toolCalls: 0, steps: 0 },
      usage: { tokensIn: 0, tokensOut: 0, tokens: 0, cost: 0, currency: 'CNY' },
      createdBy: opts.actorId || 'system', startedAt: nowISO(), endedAt: null,
      resumedFrom: opts.resumedFrom || null, cancelRequested: false, cancelRequestedAt: null
    };
    db().runs.unshift(run);
    db().runs = db().runs.slice(0, 100);
    active.set(run.id, run);
    const checkBudget = () => {
      if (Date.now() > deadline) throw limitError('RUN_TIMEOUT', '运行超时（' + Math.round(limits.maxDurationMs / 1000) + 's）');
      if (run.usage.tokens >= limits.maxTokens) throw limitError('BUDGET_EXCEEDED', '运行 Token 预算已用完');
      if (run.usage.cost >= limits.maxCostCny) throw limitError('BUDGET_EXCEEDED', '运行成本预算已用完');
      if (run.budget.toolCalls >= limits.maxToolCalls) throw limitError('BUDGET_EXCEEDED', '运行工具调用次数已用完');
    };
    const checkpoint = () => {
      if (run.cancelRequested) {
        const e = new Error('运行已取消');
        e.cancelled = true;
        throw e;
      }
      checkBudget();
    };

    const agents = db().agents.filter(a => a.workspaceId === ws.id);
    const byId = Object.fromEntries(agents.map(a => [a.id, a]));
    const step = (s) => {
      if (run.steps.length >= limits.maxSteps) throw limitError('STEP_LIMIT', '运行步骤超过上限（' + limits.maxSteps + '）');
      run.steps.push(Object.assign({ idx: run.steps.length + 1, at: nowISO() }, s));
      run.budget.steps = run.steps.length;
      if (typeof opts.onStep === 'function') {
        try { opts.onStep(run); } catch (e) { console.warn('[marvis] onStep', e.message); }
      }
    };

    const toolResults = {};
    const callTool = (name, args, actorAgent) => {
      checkpoint();
      run.budget.toolCalls += 1;
      if (run.budget.toolCalls > limits.maxToolCalls) throw limitError('BUDGET_EXCEEDED', '运行工具调用次数超过上限（' + limits.maxToolCalls + '）');
      const tool = db().tools.find(t => t.name === name && t.workspaceId === ws.id);
      if (!tool) { const e = new Error('工具未注册：' + name); e.code = 404; throw e; }
      if (actorAgent && Array.isArray(actorAgent.tools) && actorAgent.tools.length && !actorAgent.tools.includes(name)) {
        const e = new Error('Agent「' + actorAgent.name + '」没有调用工具 ' + name + ' 的权限'); e.code = 403; throw e;
      }
      const started = Date.now();
      try {
        const out = invokeTool(name, args, {
          knowledge: db().knowledge.filter(k => k.workspaceId === ws.id),
          tools: db().tools.filter(t => t.workspaceId === ws.id)
        });
        toolResults[name] = out;
        checkpoint();
        step({
          type: 'tool', status: 'ok', agentId: actorAgent ? actorAgent.id : null,
          agentName: actorAgent ? actorAgent.name : 'system', tool: name,
          input: brief(args, 800), output: brief(out, 1600), ms: Date.now() - started
        });
        return out;
      } catch (e) {
        if (e.code !== 'STEP_LIMIT') {
          try { step({
            type: 'tool', status: 'fail', agentId: actorAgent ? actorAgent.id : null,
            agentName: actorAgent ? actorAgent.name : 'system', tool: name,
            input: brief(args, 800), error: e.message, ms: Date.now() - started
          }); } catch (_) { /* step limit */ }
        }
        throw e;
      }
    };

    const callStep = async (agent, prompt, label) => {
      checkpoint();
      const out = await callAgent(ws, agent, prompt, label);
      run.usage.tokensIn += out.tokensIn;
      run.usage.tokensOut += out.tokensOut;
      run.usage.tokens += out.tokens;
      run.usage.cost = Math.round((run.usage.cost + out.cost) * 10000) / 10000;
      run.budget.tokens = run.usage.tokens;
      run.budget.costCny = run.usage.cost;
      checkpoint();
      step({
        type: 'agent', status: 'ok', agentId: agent.id, agentName: agent.name,
        role: agent.role, modelId: out.modelId, modelName: out.modelName,
        provider: out.provider, fallback: out.fallback,
        text: out.text, tokens: out.tokens, cost: out.cost, ms: out.latencyMs
      });
      return out;
    };

    const handoff = (from, to, artifact) => {
      checkpoint();
      step({ type: 'handoff', status: 'ok', from: from.name, to: to.name, artifact: brief(artifact, 300) });
    };

    try {
      checkpoint();
      const atlas = byId['ag_atlas'] || agents[0];
      const vega = byId['ag_vega'];
      const orion = byId['ag_orion'];
      const lyra = byId['ag_lyra'];
      const nova = byId['ag_nova'];

      if (scenario && scenario.id === 'sc_gym_qa') {
        const parsed = parseTrainingQuestion(input.question || task, input.profile || {});
        const running = parsed.goal === 'running';
        await callStep(atlas, '用户问题：' + task + '\n请拆解为：目标与限制识别 → 方案生成 → 证据核对 → 解释 → 复核。', 'plan');
        handoff(atlas, vega, parsed);
        const vegaCheck = await callStep(vega,
          '用户问题：' + parsed.question + '\n请以「体育数据」身份检查：这个请求缺少哪些必要数据（' +
          (running ? '近期跑量、训练史、健康限制、比赛目标' : '1RM、动作视频、伤病评估、训练史') +
          '）？在缺失情况下哪些数字不能编造？输出 2–3 条假设。', 'assess');
        handoff(vega, orion, vegaCheck.text);

        const out = callTool('sports.program.build', parsed, orion);
        handoff(orion, lyra, { goal: parsed.goal, days: out.program.days.length, weeks: parsed.weeks });

        const kb = callTool('sports.knowledge.search', {
          query: parsed.question + (running ? ' 跑步 有氧 耐力' : ' ' + parsed.goal + ' 训练 负荷')
        }, lyra);
        handoff(lyra, orion, kb.results.slice(0, 2));

        const explain = await callStep(orion,
          '用户问题：' + parsed.question +
          '\nTOOL_RESULT 训练方案：' + JSON.stringify(out.program).slice(0, 12000) +
          '\nTOOL_RESULT 证据：' + JSON.stringify(kb.results.map(x => ({ code: x.code, claim: x.claim, source: x.source, level: x.evidenceLevel }))) +
          (running ? '\n请按工具结果说明每周安排和各阶段时长，只描述跑走时间框架，保留教练复核提示。不得推算配速、心率、成绩或给出伤病处方。'
            : '\n请用中文给出：目标判断、每周安排、关键动作、进阶规则、注意事项。只引用工具结果，不虚构公斤数。'), 'explain');
        handoff(orion, nova, explain.text);
        const review = await callStep(nova,
          (running ? '请复核跑步时间框架，核对时长、器械与已知限制，指出未经验证的配速、心率、伤病处方或成绩承诺。\n'
            : '请复核这份训练建议：是否越权、是否给出医疗诊断、是否把 RPE 当成精确 1RM、是否遗漏疼痛转出。\n') + explain.text, 'review');

        run.output = {
          text: explain.text + '\n\n' + review.text,
          question: parsed.question,
          parsed,
          program: out.program,
          evidence: kb.results,
          review: review.text
        };
      } else if (scenario && scenario.id === 'sc_load_review') {
        await callStep(atlas, '任务：' + task + '\n请拆解本次体育负荷评估的步骤与交接物。', 'plan');
        handoff(atlas, vega, '需要先过质量门与基线');

        const metrics = Array.from(new Set((input.measurements || []).map(m => m.metric))).slice(0, 4);
        for (const m of metrics) {
          const sample = (input.measurements || []).find(x => x.metric === m);
          callTool('sports.metric.quality', {
            metric: m, value: sample.value, unit: sample.unit, at: sample.at, deviceFamily: sample.deviceFamily
          }, vega);
        }
        const b = callTool('sports.baseline', {
          metric: input.metric || 'srpe_load', measurements: input.measurements || [], windowDays: 28
        }, vega);
        handoff(vega, orion, b);

        const r = callTool('sports.rules.evaluate', { measurements: input.measurements || [], profile: input.profile || {} }, orion);
        const currentTier = clampTier(input.currentTier || 3);
        const targetTier = clampTier(currentTier + (r.delta || 0));
        const plan = callTool('sports.plan.solve', {
          profile: input.profile || {}, currentTier, targetTier, prevWeekLoad: input.prevWeekLoad || 0
        }, orion);
        handoff(orion, lyra, r.reasons);
        const kb = callTool('sports.knowledge.search', { query: (r.reasons[0] || task) + ' 训练 负荷' }, lyra);

        const explain = await callStep(orion,
          '任务：' + task + '\nTOOL_RESULT 基线：' + JSON.stringify(b.baseline) +
          '\nTOOL_RESULT 规则：' + JSON.stringify({ decision: r.decision, reasons: r.reasons, warnings: r.warnings }) +
          '\nTOOL_RESULT 计划：' + JSON.stringify({ tier: plan.week.tier, weeklyLoad: plan.week.weeklyLoad, violations: plan.week.violations }) +
          '\n请只根据以上工具结果解释结论，不得新增数值。', 'explain');
        handoff(orion, nova, explain.text);
        const review = await callStep(nova,
          '请复核以下结论是否越权、是否有工具依据、是否标注不确定性：\n' + explain.text +
          '\n证据：' + JSON.stringify(kb.results.map(x => ({ code: x.code, source: x.source, level: x.evidenceLevel }))), 'review');

        run.output = {
          text: explain.text + '\n\n' + review.text,
          decision: r.decision,
          targetTier,
          metrics: r.metricsUsed,
          baseline: b.baseline,
          plan: plan.week,
          evidence: kb.results,
          review: review.text
        };
      } else if (scenario && scenario.id === 'sc_testing') {
        await callStep(atlas, '任务：' + task + '\n请说明测试报告需要哪些数据校验与基线步骤。', 'plan');
        const metric = input.metric || 'cmj_cm';
        (input.measurements || []).slice(0, 2).forEach(s => callTool('sports.metric.quality', {
          metric, value: s.value, unit: s.unit, at: s.at, deviceFamily: s.deviceFamily
        }, vega));
        const b = callTool('sports.baseline', { metric, measurements: input.measurements || [], windowDays: input.windowDays || 28 }, vega);
        handoff(vega, lyra, b);
        const kb = callTool('sports.knowledge.search', { query: input.query || '纵跳 基线 可靠性' }, lyra);
        const explain = await callStep(lyra,
          '任务：' + task + '\nTOOL_RESULT 基线：' + JSON.stringify(b.baseline) +
          '\n请解释基线结果，标注样本量与可比性，不得给出医疗结论。', 'explain');
        const review = await callStep(nova, '请复核报告是否把 C 级指标或单次测量当成结论：\n' + explain.text, 'review');
        run.output = { text: explain.text + '\n\n' + review.text, baseline: b.baseline, evidence: kb.results, review: review.text };
      } else if (scenario && scenario.id === 'sc_knowledge') {
        const kb = callTool('sports.knowledge.search', { query: input.query || task }, lyra);
        const explain = await callStep(lyra,
          '任务：' + task + '\nTOOL_RESULT 证据：' + JSON.stringify(kb.results) +
          '\n请给出带出处的回答；没有证据就说没有，不得编造文献。', 'explain');
        const review = await callStep(nova, '请检查引用是否真实、是否标注证据等级：\n' + explain.text, 'review');
        run.output = { text: explain.text + '\n\n' + review.text, evidence: kb.results, review: review.text };
      } else {
        const plan = await callStep(atlas, '任务：' + task + '\n请拆解步骤并说明团队分工与交接物。', 'plan');
        let prev = plan.text;
        const workers = team.agentIds.map(aid => byId[aid]).filter(a => a && a.id !== 'ag_atlas' && a.id !== 'ag_nova').slice(0, 4);
        for (const ag of workers) {
          handoff(atlas, ag, prev);
          const out = await callStep(ag,
            '原始任务：' + task + '\n上游产物：' + prev +
            '\n输入上下文：' + JSON.stringify(input).slice(0, 1200) +
            '\n请以「' + ag.role + '」身份完成你负责的部分，输出可交接的结构化结论。', 'work');
          prev = out.text;
        }
        const review = await callStep(nova,
          '请复核整条协作链：结论是否有依据、是否越权、是否存在未标注的假设。\n上游产物：' + prev, 'review');
        run.output = { text: prev + '\n\n' + review.text, plan: plan.text, review: review.text };
      }

      run.status = run.cancelRequested ? 'cancelled' : 'completed';
      run.errorCode = run.status === 'cancelled' ? 'CANCELLED' : null;
      if (run.status === 'cancelled') {
        run.error = '用户取消';
        run.cancelledAt = nowISO();
      }
    } catch (e) {
      if (e.cancelled || run.cancelRequested) {
        run.status = 'cancelled';
        run.errorCode = 'CANCELLED';
        run.error = '用户取消';
        run.cancelledAt = nowISO();
      } else {
        run.status = 'failed';
        run.errorCode = e.code || 'RUN_FAILED';
        run.error = e.message;
        try { step({ type: 'error', status: 'fail', code: run.errorCode, text: e.message }); } catch (_) { /* step limit */ }
      }
    }
    active.delete(run.id);

    run.budget.elapsedMs = Date.now() - new Date(run.startedAt).getTime();
    run.endedAt = nowISO();
    db().usage.push({
      id: id('us'), workspaceId: ws.id, runId: run.id,
      tokens: run.usage.tokens, cost: run.usage.cost, currency: 'CNY', at: run.endedAt
    });
    db().usage = db().usage.slice(-2000);
    appendAudit(db(), {
      workspaceId: ws.id, actorId: opts.actorId || 'system', action: 'run.' + run.status,
      objectType: 'run', objectId: run.id,
      meta: { status: run.status, errorCode: run.errorCode, tokens: run.usage.tokens, cost: run.usage.cost, teamId: team.id }
    });
    store.save();
    return run;
  }

  function cancel(runId) {
    const run = db().runs.find(r => r.id === runId);
    if (!run) { const e = new Error('运行不存在'); e.code = 404; throw e; }
    if (!['running', 'cancelling'].includes(run.status)) {
      const e = new Error('这次运行已经结束，不能取消'); e.code = 409; throw e;
    }
    run.cancelRequested = true;
    run.cancelRequestedAt = nowISO();
    run.status = 'cancelling';
    if (!active.has(run.id)) {
      /* 服务重启后没有执行器，直接收口，避免一直停在 running。 */
      run.status = 'cancelled';
      run.errorCode = 'CANCELLED';
      run.error = '用户取消';
      run.cancelledAt = nowISO();
      run.endedAt = nowISO();
    }
    store.save();
    return run;
  }

  function resume(runId, actorId) {
    const old = db().runs.find(r => r.id === runId);
    if (!old) { const e = new Error('运行不存在'); e.code = 404; throw e; }
    if (!['cancelled', 'failed'].includes(old.status)) {
      const e = new Error('只有已取消或失败的运行可以恢复'); e.code = 409; throw e;
    }
    const newRunId = id('run');
    const p = run({
      workspaceId: old.workspaceId,
      teamId: old.teamId,
      scenarioId: old.scenarioId,
      task: old.task,
      input: old.input,
      actorId,
      runId: newRunId,
      resumedFrom: old.id,
      /* 进度类落盘合并成 10 秒一次（原来每步一次全量写）。
         崩溃时丢失的进度没有价值：重启后该 run 会被标记中断，resume 是从头重跑，
         不会「接着上次的步骤继续」。真正重要的是结束时的 save()，那条没动。 */
      onStep: () => store.scheduleSave(10000)
    });
    p.catch(e => console.error('[marvis/run-resume]', e.message));
    old.resumedAt = nowISO();
    old.resumedRunId = newRunId;
    store.save();
    return { runId: newRunId, resumedFrom: old.id };
  }

  return { run, cancel, resume };
}

module.exports = { createOrchestrator };
