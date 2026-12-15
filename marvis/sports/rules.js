/* ============================================================
   SSP Performance · 规则引擎
   - 判定条件只能引用 A 级指标
   - B 级只能做提示，C 级永远不得进入判定（加载时校验）
   - 输出结构化结论 + 规则编号 + 数值理由
   ============================================================ */
'use strict';

const { getMetricDef } = require('./metrics');

const FEATURES = {
  load7: { label: '近 7 天负荷', unit: 'AU', metric: 'srpe_load', agg: 'sum7', digits: 0 },
  load28Weekly: { label: '28 天周均负荷', unit: 'AU', metric: 'srpe_load', agg: 'weekly28', digits: 0 },
  ratio: { label: '急慢性负荷比', unit: '', metric: 'srpe_load', agg: 'ratio', digits: 2 },
  fatigue3: { label: '近 3 天疲劳均值', unit: '分', metric: 'fatigue', agg: 'avg3', digits: 1 },
  sleep3: { label: '近 3 天睡眠均值', unit: 'h', metric: 'sleep_hours', agg: 'avg3', digits: 1 },
  completion7: { label: '近 7 天完成率', unit: '%', metric: 'completion_pct', agg: 'avg7', digits: 0 },
  soreness3: { label: '近 3 天酸痛均值', unit: '分', metric: 'soreness', agg: 'avg3', digits: 1 },
  kneeValgus: { label: '额状面膝内翻角', unit: '°', metric: 'knee_valgus_deg', agg: 'avg3', digits: 1 },
  sessions7: { label: '近 7 天训练次数', unit: '次', metric: null, agg: 'count7', digits: 0 },
  dataDays7: { label: '近 7 天有效数据天数', unit: '天', metric: null, agg: 'dataDays7', digits: 0 },
  painActive: { label: '伤病/疼痛状态', unit: '', metric: null, agg: 'pain', digits: 0 }
};

const RULES = [
  {
    code: 'R-LOAD-SPIKE',
    name: '负荷急增 + 疲劳升高',
    version: 1,
    enabled: true,
    shadow: false,
    severity: 'high',
    decision: 'down',
    delta: -1,
    when: [
      ['ratio', '>=', 1.3],
      ['fatigue3', '>=', 3.5],
      ['completion7', '<', 90]
    ],
    evidence: ['KN-01', 'KN-03'],
    rationale: '负荷快速上升且疲劳与完成率同时恶化，先降一档观察。'
  },
  {
    code: 'R-READINESS-DIP',
    name: '睡眠不足 + 疲劳累积',
    version: 1,
    enabled: true,
    shadow: false,
    severity: 'high',
    decision: 'down',
    delta: -1,
    when: [
      ['sleep3', '<', 6.5],
      ['fatigue3', '>=', 3.5]
    ],
    evidence: ['KN-02'],
    rationale: '连续睡眠不足叠加高疲劳，恢复不足时继续加量风险高于收益。'
  },
  {
    code: 'R-UNDERLOAD',
    name: '负荷偏低 + 恢复良好',
    version: 1,
    enabled: true,
    shadow: false,
    severity: 'medium',
    decision: 'up',
    delta: 1,
    when: [
      ['ratio', '<=', 0.8],
      ['fatigue3', '<=', 2.5],
      ['completion7', '>=', 90]
    ],
    evidence: ['KN-04'],
    rationale: '负荷低于慢性基线且恢复良好，可升一档，但周增幅不超过 10%。'
  },
  {
    code: 'R-PAIN-REFER',
    name: '疼痛/伤病红旗',
    version: 1,
    enabled: true,
    shadow: false,
    severity: 'critical',
    decision: 'refer',
    delta: 0,
    when: [['painActive', '=', true]],
    evidence: ['KN-06'],
    rationale: '存在未清除的疼痛或伤病，冻结自动调节并转人工。'
  },
  {
    code: 'R-DATA-GAP',
    name: '有效数据不足',
    version: 1,
    enabled: true,
    shadow: false,
    severity: 'low',
    decision: 'insufficient',
    delta: 0,
    when: [['dataDays7', '<', 3]],
    evidence: ['KN-01'],
    rationale: '近 7 天有效数据不足 3 天，不做档位判断。'
  },
  {
    code: 'R-SORENESS-NOTE',
    name: '酸痛提示',
    version: 1,
    enabled: true,
    shadow: false,
    severity: 'warning',
    decision: null,
    delta: 0,
    when: [['soreness3', '>=', 4]],
    evidence: ['KN-02'],
    rationale: '酸痛偏高，只做提示，不参与升降档判定。'
  }
];

function dayKey(iso) {
  return String(iso || '').slice(0, 10);
}

function usable(list) {
  return (list || []).filter(m => m.quality && m.quality.status !== 'reject' && m.normalized && m.normalized.comparable);
}

function cutoff(days, now) {
  return now.getTime() - days * 86400000;
}

function within(list, days, now, metric) {
  const from = cutoff(days, now);
  return usable(list).filter(m => (!metric || m.metric === metric) && new Date(m.at).getTime() >= from && new Date(m.at).getTime() <= now.getTime());
}

function sum(list) {
  return list.reduce((a, m) => a + m.normalized.value, 0);
}

function avg(list) {
  return list.length ? sum(list) / list.length : null;
}

function computeFeatures(measurements, athlete, now) {
  const load7List = within(measurements, 7, now, 'srpe_load');
  const load28List = within(measurements, 28, now, 'srpe_load');
  const load7 = load7List.length ? sum(load7List) : null;
  const load28 = load28List.length ? sum(load28List) : null;
  const load28Weekly = load28 === null ? null : load28 / 4;
  const ratio = load7 !== null && load28Weekly ? load7 / load28Weekly : null;

  const fatigue3 = avg(within(measurements, 3, now, 'fatigue'));
  const sleep3 = avg(within(measurements, 3, now, 'sleep_hours'));
  const completion7 = avg(within(measurements, 7, now, 'completion_pct'));
  const soreness3 = avg(within(measurements, 3, now, 'soreness'));
  const sessions7 = load7List.length;

  const core = ['srpe_load', 'fatigue', 'sleep_hours', 'completion_pct'];
  const daySet = new Set(
    usable(measurements)
      .filter(m => core.includes(m.metric) && new Date(m.at).getTime() >= cutoff(7, now))
      .map(m => dayKey(m.at))
  );

  return {
    load7, load28Weekly, ratio, fatigue3, sleep3, completion7, soreness3,
    sessions7, dataDays7: daySet.size,
    painActive: Boolean(athlete && athlete.injury && athlete.injury.status === 'active')
  };
}

function passes(actual, op, expected) {
  if (actual === null || actual === undefined) return false;
  switch (op) {
    case '>=': return actual >= expected;
    case '<=': return actual <= expected;
    case '>': return actual > expected;
    case '<': return actual < expected;
    case '=': return actual === expected;
    case '!=': return actual !== expected;
    default: return false;
  }
}

function fmt(value, feature) {
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (value === null || value === undefined) return '—';
  const d = FEATURES[feature] ? FEATURES[feature].digits : 1;
  return Number(value).toFixed(d).replace(/\.0$/, '');
}

/** 加载时校验：C 级绝不进判定，B 级只允许提示规则 */
function validateRules(rules) {
  const errors = [];
  (rules || RULES).forEach(rule => {
    if (!rule.when) return;
    rule.when.forEach(([feature]) => {
      const f = FEATURES[feature];
      if (!f) { errors.push(rule.code + ' 引用了未知特征 ' + feature); return; }
      if (!f.metric) return;
      const def = getMetricDef(f.metric);
      if (!def) { errors.push(rule.code + ' 引用了未注册指标 ' + f.metric); return; }
      if (def.confidenceTier === 'C') errors.push(rule.code + ' 使用 C 级指标 ' + def.code + ' 做判定');
      if (def.confidenceTier === 'B' && rule.decision) errors.push(rule.code + ' 使用 B 级指标 ' + def.code + ' 做判定');
    });
  });
  return errors;
}

function evaluateRules(opts) {
  const measurements = opts.measurements || [];
  const athlete = opts.athlete || {};
  const now = opts.now ? new Date(opts.now) : new Date();
  const rules = opts.rules || RULES;
  const features = computeFeatures(measurements, athlete, now);
  const hits = [];

  rules.filter(r => r.enabled).forEach(rule => {
    const ok = rule.when.every(([feature, op, expected]) => passes(features[feature], op, expected));
    if (!ok) return;

    const reasons = rule.when
      .filter(([feature]) => FEATURES[feature] && FEATURES[feature].metric !== null || feature === 'painActive')
      .map(([feature, op, expected]) => {
        const f = FEATURES[feature];
        return f.label + ' ' + fmt(features[feature], feature) + (f.unit ? ' ' + f.unit : '') +
          '（判定 ' + op + ' ' + (typeof expected === 'boolean' ? (expected ? '是' : '否') : expected) + '）';
      });

    hits.push({
      ruleCode: rule.code,
      ruleName: rule.name,
      ruleVersion: rule.version,
      severity: rule.severity,
      decision: rule.decision || null,
      delta: rule.delta || 0,
      shadow: Boolean(rule.shadow),
      applied: false,
      reasons,
      warnings: rule.decision ? [] : [rule.rationale],
      rationale: rule.rationale,
      evidence: rule.evidence || [],
      features: Object.fromEntries(rule.when.map(([f]) => [f, features[f]]))
    });
  });

  const active = hits.filter(h => !h.shadow && h.decision);
  active.forEach(h => { h.applied = true; });

  let decision = 'hold';
  let delta = 0;
  if (active.some(h => h.decision === 'refer')) {
    decision = 'refer';
  } else if (active.some(h => h.decision === 'down')) {
    decision = 'down';
    delta = -1;
  } else if (active.some(h => h.decision === 'up')) {
    decision = 'up';
    delta = 1;
  } else if (active.some(h => h.decision === 'insufficient')) {
    decision = 'insufficient';
  }

  const warnings = [];
  hits.filter(h => h.warnings && h.warnings.length).forEach(h => {
    h.warnings.forEach(w => warnings.push({ ruleCode: h.ruleCode, text: w }));
  });
  if (features.dataDays7 < 3) warnings.push({ ruleCode: 'R-DATA-GAP', text: '数据不足时不做档位调整' });
  if (features.soreness3 !== null && features.soreness3 >= 4) warnings.push({ ruleCode: 'R-SORENESS-NOTE', text: '酸痛偏高：B 级指标只提示，不参与判定' });

  const confidence = features.dataDays7 >= 6 ? 'high' : features.dataDays7 >= 4 ? 'medium' : 'low';

  const used = new Set();
  active.forEach(h => Object.keys(h.features).forEach(f => {
    const def = FEATURES[f] && FEATURES[f].metric;
    if (def) used.add(def);
  }));

  return {
    decision, delta, hits, warnings, features, confidence,
    reasons: active.flatMap(h => h.reasons),
    metricsUsed: Array.from(used)
  };
}

module.exports = {
  FEATURES,
  RULES,
  validateRules,
  evaluateRules,
  computeFeatures
};
