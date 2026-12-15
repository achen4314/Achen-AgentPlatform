/* ============================================================
   SSP Performance · 指标契约与质量门
   所有数值在进入基线 / 规则 / 求解之前，必须经过这里：
   口径定义 → 质量门 → 规范化 → 血缘四元组
   ============================================================ */
'use strict';

const crypto = require('crypto');

const METRIC_DEFS = [
  {
    code: 'srpe_load',
    name: '训练负荷',
    unit: 'AU',
    units: { AU: 1 },
    min: 0,
    max: 2000,
    direction: 'higher',
    confidenceTier: 'A',
    minSamples: 6,
    protocol: 'session-RPE × 时长(min)',
    deviceFamily: 'manual',
    requiresDevice: false,
    algorithmVersion: 'm05-1.0.0',
    description: '单次训练负荷，RPE(1-10) × 训练时长(分钟)。A 级，可进入判定。'
  },
  {
    code: 'sleep_hours',
    name: '睡眠时长',
    unit: 'h',
    units: { h: 1, min: 1 / 60 },
    min: 0,
    max: 16,
    direction: 'higher',
    confidenceTier: 'A',
    minSamples: 5,
    protocol: '每日晨起自报或穿戴设备',
    deviceFamily: 'self_report',
    requiresDevice: false,
    algorithmVersion: 'm05-1.0.0',
    description: '过去 24 小时主睡眠时长。A 级主观/设备指标，可进入判定。'
  },
  {
    code: 'fatigue',
    name: '主观疲劳',
    unit: '分',
    units: { '分': 1 },
    min: 1,
    max: 5,
    direction: 'lower',
    confidenceTier: 'A',
    minSamples: 5,
    protocol: '1-5 分自报（1 很轻松，5 很疲劳）',
    deviceFamily: 'self_report',
    requiresDevice: false,
    algorithmVersion: 'm05-1.0.0',
    description: '每日主观疲劳。A 级主观量表，可进入判定。'
  },
  {
    code: 'completion_pct',
    name: '训练完成率',
    unit: '%',
    units: { '%': 1, ratio: 100 },
    min: 0,
    max: 100,
    direction: 'higher',
    confidenceTier: 'A',
    minSamples: 5,
    protocol: '实际完成组数 / 计划组数',
    deviceFamily: 'manual',
    requiresDevice: false,
    algorithmVersion: 'm05-1.0.0',
    description: '按组数计算的完成率。A 级，可进入判定。'
  },
  {
    code: 'soreness',
    name: '肌肉酸痛',
    unit: '分',
    units: { '分': 1 },
    min: 1,
    max: 5,
    direction: 'lower',
    confidenceTier: 'B',
    minSamples: 5,
    protocol: '1-5 分自报（1 无，5 严重）',
    deviceFamily: 'self_report',
    requiresDevice: false,
    algorithmVersion: 'm05-1.0.0',
    description: 'B 级指标，只用于提示与解释，不参与升降档判定。'
  },
  {
    code: 'cmj_cm',
    name: '反向纵跳高度',
    unit: 'cm',
    units: { cm: 1, mm: 0.1 },
    min: 0,
    max: 100,
    direction: 'higher',
    confidenceTier: 'A',
    minSamples: 4,
    protocol: '双手叉腰，连续 3 次取最佳',
    deviceFamily: 'jump_mat_v1',
    requiresDevice: true,
    deviceWhitelist: ['jump_mat_v1', 'force_plate_v1'],
    algorithmVersion: 'm05-1.0.0',
    description: 'A 级，但仅在白名单设备与同协议下可比；非白名单设备降为 B。'
  },
  {
    code: 'knee_valgus_deg',
    name: '额状面膝内翻角',
    unit: '°',
    units: { '°': 1 },
    min: -30,
    max: 60,
    direction: 'lower',
    confidenceTier: 'C',
    minSamples: 6,
    protocol: '2D 正面视频估算',
    deviceFamily: 'phone_video',
    requiresDevice: true,
    algorithmVersion: 'm05-1.0.0',
    description: 'C 级，只记录，不得进入任何规则判定分支。'
  }
];

const BY_CODE = Object.fromEntries(METRIC_DEFS.map(d => [d.code, d]));

function getMetricDef(code) {
  return BY_CODE[code] || null;
}

function dayKey(iso) {
  return String(iso || '').slice(0, 10);
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * 质量门：只判断“这条数据能不能用”，不改值。
 * 返回 status=pass|warn|reject，以及有效可信度等级。
 */
function checkQuality(def, input, opts) {
  opts = opts || {};
  const reasons = [];
  let status = 'pass';
  let effectiveTier = def.confidenceTier;

  if (!def) return { status: 'reject', reasons: ['指标未注册'], score: 0, effectiveTier: 'C' };

  const value = num(input.value);
  if (value === null) return { status: 'reject', reasons: ['数值不是有效数字'], score: 0, effectiveTier: def.confidenceTier };
  if (value < def.min || value > def.max) {
    return {
      status: 'reject',
      reasons: ['数值 ' + value + ' 超出允许范围 ' + def.min + '~' + def.max + ' ' + def.unit],
      score: 0,
      effectiveTier: def.confidenceTier
    };
  }

  const at = input.at ? new Date(input.at) : new Date();
  if (isNaN(at.getTime())) return { status: 'reject', reasons: ['时间无效'], score: 0, effectiveTier: def.confidenceTier };
  if (at.getTime() > Date.now() + 10 * 60 * 1000) {
    return { status: 'reject', reasons: ['时间在未来'], score: 0, effectiveTier: def.confidenceTier };
  }
  if (Date.now() - at.getTime() > 45 * 24 * 3600 * 1000) {
    status = 'warn';
    reasons.push('数据超过 45 天，仅归档');
  }

  const unit = input.unit || def.unit;
  if (!def.units || def.units[unit] === undefined) {
    return { status: 'reject', reasons: ['单位「' + unit + '」无法映射到 ' + def.unit], score: 0, effectiveTier: def.confidenceTier };
  }

  if (def.requiresDevice && !input.deviceFamily) {
    status = 'warn';
    reasons.push('缺少设备标识，可信度降为 B');
    effectiveTier = 'B';
  }
  if (def.deviceWhitelist && input.deviceFamily && !def.deviceWhitelist.includes(input.deviceFamily)) {
    status = 'warn';
    reasons.push('设备「' + input.deviceFamily + '」不在白名单，可信度降为 B');
    effectiveTier = 'B';
  }

  if (opts.duplicate) {
    return { status: 'reject', reasons: ['同一天同一指标已存在记录'], score: 0, effectiveTier: def.confidenceTier };
  }

  if (def.confidenceTier === 'C') {
    status = 'warn';
    reasons.push('C 级指标仅记录，不进入判定');
  }

  const score = status === 'pass' ? 100 : status === 'warn' ? 60 : 0;
  return { status, reasons, score, effectiveTier };
}

/**
 * 规范化：单位换算 + 可比性判定。映射不成立就明确返回不可比，不硬换。
 */
function normalizeMeasurement(def, value, unit) {
  const n = num(value);
  const u = unit || def.unit;
  const factor = def.units && def.units[u];
  if (n === null || factor === undefined) {
    return { comparable: false, value: null, unit: def.unit, method: 'unmapped', reason: '单位无法映射' };
  }
  const out = Math.round(n * factor * 100) / 100;
  return {
    comparable: true,
    value: out,
    unit: def.unit,
    method: u === def.unit ? 'identity' : 'unit:' + u + '→' + def.unit,
    sourceUnit: u
  };
}

function hashPayload(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 16);
}

/**
 * 滚动基线：只取质量合格的、可比的、同一设备族/协议的数据。
 */
function computeBaseline(measurements, def, windowDays, asOf) {
  const now = asOf ? new Date(asOf) : new Date();
  const from = now.getTime() - Number(windowDays || 28) * 24 * 3600 * 1000;
  const usable = (measurements || []).filter(m =>
    m.metric === def.code &&
    m.quality && m.quality.status !== 'reject' &&
    m.normalized && m.normalized.comparable &&
    new Date(m.at).getTime() >= from &&
    new Date(m.at).getTime() <= now.getTime()
  );

  const latest = usable.slice().sort((a, b) => (a.at < b.at ? 1 : -1))[0] || null;
  const protocols = new Set(usable.map(m => (m.protocol || '') + '|' + (m.deviceFamily || '')));
  const comparable = protocols.size <= 1;

  const values = usable.map(m => m.normalized.value).filter(v => v !== null && Number.isFinite(v));
  const n = values.length;
  const status = n < (def.minSamples || 3) ? 'insufficient' : (comparable ? 'ok' : 'incomparable');

  if (!n) {
    return {
      metric: def.code, windowDays: Number(windowDays), n: 0, status,
      comparable, mean: null, sd: null, cv: null, min: null, max: null,
      latest: null, latestZ: null, slope: null, asOf: now.toISOString(),
      algorithmVersion: def.algorithmVersion
    };
  }

  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (n - 1) : 0;
  const sd = Math.sqrt(variance);
  const cv = mean ? (sd / mean) * 100 : null;
  const latestValue = latest ? latest.normalized.value : values[values.length - 1];

  const points = usable.slice().sort((a, b) => (a.at < b.at ? -1 : 1));
  const t0 = new Date(points[0].at).getTime();
  const xs = points.map(p => (new Date(p.at).getTime() - t0) / 86400000);
  const ys = points.map(p => p.normalized.value);
  let slope = null;
  if (xs.length > 1) {
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    const denom = xs.reduce((a, b) => a + (b - mx) * (b - mx), 0);
    if (denom > 0) slope = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / denom;
  }

  return {
    metric: def.code,
    windowDays: Number(windowDays),
    n,
    status,
    comparable,
    protocols: Array.from(protocols),
    mean: Math.round(mean * 100) / 100,
    sd: Math.round(sd * 100) / 100,
    cv: cv === null ? null : Math.round(cv * 10) / 10,
    min: Math.min(...values),
    max: Math.max(...values),
    latest: latestValue,
    latestZ: sd > 0 ? Math.round(((latestValue - mean) / sd) * 100) / 100 : null,
    slope: slope === null ? null : Math.round(slope * 1000) / 1000,
    asOf: now.toISOString(),
    algorithmVersion: def.algorithmVersion,
    fingerprint: hashPayload({ code: def.code, n, mean, sd, asOf: now.toISOString().slice(0, 13) })
  };
}

module.exports = {
  METRIC_DEFS,
  getMetricDef,
  checkQuality,
  normalizeMeasurement,
  computeBaseline,
  dayKey,
  hashPayload
};
