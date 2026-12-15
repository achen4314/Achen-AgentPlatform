/* ============================================================
   SSP Performance · 计划求解器
   只输出 1–5 档离散计划；硬约束违反必须为 0。
   这里的数字不经过模型，模型只负责解释。
   ============================================================ */
'use strict';

const TIER_LOAD = { 1: 500, 2: 800, 3: 1100, 4: 1400, 5: 1700 };

const TIER_META = {
  1: { name: '恢复', focus: '恢复与技术', tone: '低负荷，重建动作质量' },
  2: { name: '基础', focus: '基础力量', tone: '稳定训练频率，建立基础' },
  3: { name: '发展', focus: '力量与体能', tone: '主训练档，负荷与恢复平衡' },
  4: { name: '强化', focus: '力量与爆发', tone: '提高强度，控制总量' },
  5: { name: '峰值', focus: '专项峰值', tone: '短期高负荷，必须配合减量' }
};

const SHARES = [0.34, 0.26, 0.22, 0.18];

function nextMonday(now) {
  const d = now ? new Date(now) : new Date();
  /* 以北京时间的星期判断下一训练周期，避免服务器在 UTC 时跨日错位。 */
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  const day = bj.getUTCDay();
  const add = day === 1 ? 7 : (8 - day) % 7 || 7;
  bj.setUTCDate(bj.getUTCDate() + add);
  return bj.toISOString().slice(0, 10);
}

function sessionType(i, tier, injury) {
  if (injury && injury.status === 'active') {
    return i % 2 === 0 ? 'upper' : 'rehab';
  }
  if (tier <= 1) return i % 2 === 0 ? 'recovery' : 'conditioning';
  if (tier >= 4) return ['strength', 'power', 'strength', 'conditioning'][i % 4];
  return ['strength', 'conditioning', 'strength', 'power'][i % 4];
}

const TYPE_TITLE = {
  strength: '力量主课',
  power: '爆发力',
  conditioning: '能量系统',
  recovery: '恢复与技术',
  upper: '上肢力量（下肢避险）',
  rehab: '康复与活动度'
};

function buildWeek(opts) {
  const athlete = opts.athlete || {};
  const currentTier = clampTier(opts.currentTier || 3);
  const targetTier = clampTier(opts.targetTier || currentTier);
  const days = Math.max(1, Math.min(7, Number(athlete.daysPerWeek) || 4));
  const minutes = Math.max(20, Math.min(180, Number(athlete.minutesPerSession) || 60));
  const prev = Number(opts.prevWeekLoad) || 0;
  const deload = Boolean(opts.deload);
  const injury = athlete.injury || { status: 'cleared' };

  const notes = [];
  const constraints = [];
  let weeklyLoad = TIER_LOAD[targetTier];

  if (deload) {
    weeklyLoad = Math.round(weeklyLoad * 0.75);
    notes.push('第 4 周减量：总量降至 75%，强度保留');
  }

  if (prev > 0) {
    const cap = Math.round(prev * 1.10);
    if (weeklyLoad > cap) {
      weeklyLoad = cap;
      constraints.push('周负荷增幅已封顶 10%（上限 ' + cap + ' AU）');
    }
    const floor = Math.round(prev * 0.70);
    if (weeklyLoad < floor) {
      weeklyLoad = floor;
      constraints.push('单周降幅不超过 30%（下限 ' + floor + ' AU）');
    }
  }

  if (injury.status === 'active') {
    weeklyLoad = Math.round(weeklyLoad * 0.6);
    constraints.push('伤病未清除：移除下肢高强度，改为上肢/康复');
    notes.push('疼痛或伤病未清除，本计划不自动生效，需人工确认或医学清除');
  }

  const sessions = [];
  const rawShares = days <= 4
    ? SHARES.slice(0, days)
    : [0.30].concat(Array.from({ length: days - 1 }, () => 0.70 / (days - 1)));
  const shareTotal = rawShares.reduce((a, b) => a + b, 0);
  for (let i = 0; i < days; i++) {
    const type = sessionType(i, targetTier, injury);
    const share = rawShares[i] / shareTotal;
    const load = Math.round(weeklyLoad * share);
    const mins = Math.min(minutes, type === 'recovery' || type === 'rehab' ? Math.min(45, minutes) : minutes);
    sessions.push({
      day: 'D' + (i + 1),
      type,
      title: TYPE_TITLE[type],
      minutes: mins,
      load,
      rpe: mins ? Math.round((load / mins) * 10) / 10 : null,
      notes: type === 'rehab' ? '以无痛范围为限，出现疼痛立即停止' : ''
    });
  }

  const week = {
    weekStart: nextMonday(opts.now),
    tier: targetTier,
    tierName: TIER_META[targetTier].name,
    focus: TIER_META[targetTier].focus,
    weeklyLoad,
    sessions,
    notes,
    constraints,
    deload,
    previousWeekLoad: prev || null,
    solverVersion: 'solver-1.0.0',
    feasible: true,
    violations: []
  };

  week.violations = validateWeek(week, athlete, prev);
  week.feasible = week.violations.length === 0;
  return week;
}

function clampTier(t) {
  const n = Math.round(Number(t) || 3);
  return Math.min(5, Math.max(1, n));
}

function validateWeek(week, athlete, prevLoad) {
  const v = [];
  if (!Number.isInteger(week.tier) || week.tier < 1 || week.tier > 5) v.push('档位必须是 1–5 的整数');
  const days = Number(athlete.daysPerWeek) || 4;
  if (week.sessions.length > days) v.push('训练天数超过可用天数');
  const maxMin = Number(athlete.minutesPerSession) || 60;
  week.sessions.forEach(s => {
    if (s.minutes > maxMin) v.push(s.day + ' 时长超过单次上限');
    if (s.minutes <= 0) v.push(s.day + ' 时长必须大于 0');
    if (s.load < 0) v.push(s.day + ' 负荷不能为负');
  });
  if (prevLoad > 0 && week.weeklyLoad > Math.round(prevLoad * 1.10)) v.push('周负荷增幅超过 10%');
  if (prevLoad > 0 && week.weeklyLoad < Math.round(prevLoad * 0.70)) v.push('单周降幅超过 30%');
  const sum = week.sessions.reduce((a, s) => a + s.load, 0);
  if (Math.abs(sum - week.weeklyLoad) > Math.max(20, week.weeklyLoad * 0.05)) {
    v.push('课次负荷之和与周负荷不一致');
  }
  return v;
}

module.exports = { TIER_LOAD, TIER_META, buildWeek, validateWeek, nextMonday, clampTier };
