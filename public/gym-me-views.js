/* ============================================================
   marvis · 个人中心视图
   纯渲染：数据从参数进来，返回 HTML 字符串，不读写全局状态。
   ============================================================ */
(function () {
  'use strict';

  const esc = s => String(s == null ? '' : s)
    .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* 画像表单用的枚举，与主界面的训练画像一致 */
  const GOALS = [['strength', '力量'], ['hypertrophy', '增肌'], ['fat_loss', '减脂'], ['general', '基础体能'], ['running', '跑步']];
  const LEVELS = [['beginner', '新手'], ['intermediate', '中级'], ['advanced', '高级']];
  const EQUIPS = [['barbell', '杠铃'], ['rack', '深蹲架'], ['bench', '卧推凳'], ['dumbbell', '哑铃'], ['machine', '固定器械'], ['cable', '绳索'], ['bodyweight', '自重'], ['treadmill', '跑步机']];
  const INJURIES = [['knee', '膝'], ['low_back', '腰'], ['shoulder', '肩'], ['wrist', '腕'], ['ankle', '踝']];

function deltaChip(v, unit, opts) {
  opts = opts || {};
  if (v === null || v === undefined) return '<span class="md-chip muted">' + (opts.fallback || '待建立') + '</span>';
  const flat = Math.abs(v) < 0.5;
  const cls = flat ? '' : v > 0 ? (opts.invert ? 'bad' : 'up') : 'down';
  const txt = flat ? '持平' : (v > 0 ? '↑ ' : '↓ ') + Math.abs(v) + (unit || '%');
  return '<span class="md-chip ' + cls + '">' + (opts.prefix ? opts.prefix + ' ' : '') + txt + '</span>';
}

function ringSVG(pct, label) {
  const p = Math.max(0, Math.min(100, Math.round(pct || 0)));
  const r = 34, c = 2 * Math.PI * r;
  return '<div class="ring"><svg viewBox="0 0 86 86" aria-hidden="true">' +
    '<circle class="rb" cx="43" cy="43" r="' + r + '"></circle>' +
    '<circle class="rf" cx="43" cy="43" r="' + r + '" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + (c * (1 - p / 100)).toFixed(1) + '"></circle>' +
    '</svg><div class="ring-in"><b>' + p + '%</b><span>' + esc(label || '总进度') + '</span></div></div>';
}

function metricsBody(metrics, range) {
  const m = metrics;
  if (!m) return '<div class="note-box">正在加载指标…</div>';
  const max = Math.max(1, m.peak || 1);
  const hasData = (m.buckets || []).some(b => b.load > 0);
  const bars = m.buckets.map(b => {
    const h = b.load > 0 ? Math.max(6, Math.round(b.load / max * 100)) : 3;
    return '<div class="mb' + (b.current ? ' cur' : '') + (b.load ? '' : ' zero') + '" title="' + esc(b.label) + ' · 负荷 ' + b.load + '">' +
      '<i style="height:' + h + '%"></i>' +
      '<span>' + esc(b.label) + '</span></div>';
  }).join('');

  const cur = m.summary || {};
  const base = m.baseline || {};
  const del = m.deltas || {};
  const delPrev = m.deltasPrev || {};
  const useBase = !!base.ready;
  const cmp = useBase ? del : (m.hasPrev ? delPrev : {});
  const cmpLabel = useBase ? '较基线' : (m.hasPrev ? '较上期' : '');
  const ranges = [['day', '日'], ['week', '周'], ['month', '月']];

  const baseRows = [
    ['训练次数', cur.sessions, base.sessions, '次'],
    ['总时长', cur.minutes, base.minutes, 'min'],
    ['训练负荷', cur.load, base.load, 'AU'],
    ['平均 RPE', cur.rpe, base.rpe, '']
  ].map(([label, cv, bv, unit]) => {
    const ok = bv != null && bv !== 0;
    const ratio = ok ? Math.max(4, Math.min(100, Math.round((cv || 0) / bv * 100))) : 0;
    const diff = ok ? Math.round(((cv || 0) - bv) / bv * 100) : null;
    return '<div class="bl-row"><span class="bl-l">' + label + '</span>' +
      '<span class="bl-cur">' + (cv == null ? '—' : cv) + '<em>' + unit + '</em></span>' +
      '<span class="bl-bar"><i style="width:' + ratio + '%" class="' + (diff != null && diff > 20 ? 'hot' : '') + '"></i></span>' +
      '<span class="bl-d">' + (diff == null ? '—' : (diff > 0 ? '+' : '') + diff + '%') + '</span></div>';
  }).join('');

  const filled = (m.buckets || []).filter(b => b.load > 0).length;
  const chartHint = !hasData
    ? '<div class="mc-empty">这一范围还没有训练记录，完成一次打卡后这里会出现负荷柱。</div>'
    : filled === 1 ? '<div class="mc-empty">目前只有 1 个周期有记录，多练几次趋势才有参考价值。</div>' : '';

  return '<div class="metric-head">' +
      '<div class="range-tabs">' + ranges.map(([k, v]) =>
        '<button class="' + (range === k ? 'on' : '') + '" data-range="' + k + '">' + v + '</button>').join('') + '</div>' +
      '<span class="sp"></span><span class="metric-note">负荷 = 时长 × RPE（sRPE）</span>' +
    '</div>' +

    '<div class="me-quick metric-kpis">' +
      '<div class="q"><b>' + (cur.sessions || 0) + '</b><span>训练次数</span>' + deltaChip(cmp.sessions, '', { prefix: cmpLabel, fallback: '首个周期' }) + '</div>' +
      '<div class="q"><b>' + (cur.minutes || 0) + '</b><span>总时长 min</span>' + deltaChip(cmp.minutes, '', { prefix: cmpLabel, fallback: '首个周期' }) + '</div>' +
      '<div class="q"><b>' + (cur.load || 0) + '</b><span>训练负荷 AU</span>' + deltaChip(cmp.load, '', { prefix: cmpLabel, fallback: '首个周期' }) + '</div>' +
      '<div class="q"><b>' + (cur.rpe == null ? '—' : cur.rpe) + '</b><span>平均 RPE</span>' + deltaChip(cmp.rpe, '', { invert: true, prefix: cmpLabel, fallback: '首个周期' }) + '</div>' +
    '</div>' +

    '<div class="metric-card">' +
      '<div class="mc-h"><b>周期负荷</b><span class="sp"></span><span class="mc-sub">' +
        (range === 'day' ? '近 14 天' : range === 'month' ? '近 6 个月' : '近 8 周') + (hasData ? '' : ' · 暂无数据') + '</span></div>' +
      '<div class="mbars' + (hasData ? '' : ' empty') + '">' + bars + '</div>' + chartHint +
    '</div>' +

    '<div class="metric-card">' +
      '<div class="mc-h"><b>个人基线对比</b><span class="sp"></span><span class="mc-sub">基线 = 过去 8 周的周均值（不含最近 7 天）</span></div>' +
      (base.ready
        ? '<div class="bl-list">' + baseRows + '</div>' +
          '<div class="bl-note">' + (del.load != null && del.load > 20
            ? '当前负荷高于基线 ' + del.load + '%，连续两周超过 20% 建议安排减量周。'
            : del.load != null && del.load < -20
              ? '当前负荷低于基线 ' + Math.abs(del.load) + '%，若目标是进步，可逐步加回训练量。'
              : '当前训练量与个人基线接近，属于可持续范围。') + '</div>'
        : '<div class="bl-empty"><b>基线建立中</b><p>基线用「最近 7 天以前」的记录计算，至少需要 2 次训练。当前先看「较上期」的变化，积累一到两周后这里会自动出现对比。</p>' +
          '<div class="bl-empty-bar"><i style="width:' + Math.min(100, (base.samples || 0) / 2 * 100) + '%"></i></div>' +
          '<span class="bl-empty-cap">历史样本 ' + (base.samples || 0) + ' / 2 次</span></div>') +
    '</div>' +

    '<div class="metric-card">' +
      '<div class="mc-h"><b>趋势说明</b></div>' +
      '<div class="trend-notes">' +
        '<div class="tn"><i class="tn-dot up"></i><b>负荷</b><span>' + (cmp.load == null ? '基线建立后可用' : (cmp.load > 0 ? '较' + (useBase ? '基线' : '上期') + '上升 ' + cmp.load + '%' : cmp.load < 0 ? '较' + (useBase ? '基线' : '上期') + '下降 ' + Math.abs(cmp.load) + '%' : '与' + (useBase ? '基线' : '上期') + '持平')) + '</span></div>' +
        '<div class="tn"><i class="tn-dot"></i><b>节奏</b><span>' + (cur.sessions ? '本周期完成 ' + cur.sessions + ' 次训练，平均 RPE ' + (cur.rpe == null ? '—' : cur.rpe) + '。' : '本周期还没有训练记录。') + '</span></div>' +
        '<div class="tn"><i class="tn-dot rest"></i><b>建议</b><span>' + (cur.sessions >= 4 ? '训练频率稳定，注意睡眠与恢复日的安排。' : '先把训练固定到每周 2–3 次，再谈强度与负荷。') + '</span></div>' +
      '</div>' +
    '</div>';
}

function athleteBody(athlete, baseline) {
  const a = athlete || {};
  const b = baseline || {};
  return '<div class="ath-card">' +
      '<div class="ath-h"><b>训练画像</b><span class="sp"></span><span class="ath-sub">决定计划的硬约束</span></div>' +
      '<div class="ath-grid">' +
        '<label class="ath-f"><span>目标</span><select id="aGoal">' + GOALS.map(([k, v]) => '<option value="' + k + '"' + (a.goal === k ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label>' +
        '<label class="ath-f"><span>水平</span><select id="aLevel">' + LEVELS.map(([k, v]) => '<option value="' + k + '"' + (a.level === k ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label>' +
        '<label class="ath-f"><span>每周天数</span><input id="aDays" type="number" min="1" max="7" value="' + (a.daysPerWeek || 3) + '"></label>' +
        '<label class="ath-f"><span>单次分钟</span><input id="aMin" type="number" min="20" max="150" step="5" value="' + (a.minutesPerSession || 60) + '"></label>' +
      '</div>' +
      '<div class="ath-sec"><span>可用器械</span><div class="chip-set">' + EQUIPS.map(([k, v]) =>
        '<button type="button" class="tchip ' + ((a.equipment || []).includes(k) ? 'on' : '') + '" data-equip="' + k + '">' + v + '</button>').join('') + '</div></div>' +
      '<div class="ath-sec"><span>伤病限制</span><div class="chip-set">' + INJURIES.map(([k, v]) =>
        '<button type="button" class="tchip warn ' + ((a.injuries || []).includes(k) ? 'on' : '') + '" data-injury="' + k + '">' + v + '</button>').join('') + '</div></div>' +
      '<div class="ath-foot"><span class="ath-hint">伤病会被当作硬约束，计划不会安排高风险动作。</span>' +
        '<button class="btn primary" id="athleteSave">保存画像</button></div>' +
    '</div>' +

    '<div class="metric-card">' +
      '<div class="mc-h"><b>基线快照</b><span class="sp"></span><span class="mc-sub">' + (b.capturedAt ? '记录于 ' + b.capturedAt.slice(0, 10) : '尚未建立') + '</span></div>' +
      (b.ready
        ? '<div class="bl-list">' +
            '<div class="bl-row"><span class="bl-l">周均负荷</span><span class="bl-cur">' + b.weeklyLoad + '<em>AU</em></span><span class="bl-bar"><i style="width:100%"></i></span><span class="bl-d">基准</span></div>' +
            '<div class="bl-row"><span class="bl-l">周均次数</span><span class="bl-cur">' + b.perWeekSessions + '<em>次</em></span><span class="bl-bar"><i style="width:' + Math.min(100, b.perWeekSessions / 6 * 100) + '%"></i></span><span class="bl-d">基准</span></div>' +
            '<div class="bl-row"><span class="bl-l">平均 RPE</span><span class="bl-cur">' + (b.avgRpe == null ? '—' : b.avgRpe) + '<em></em></span><span class="bl-bar"><i style="width:' + Math.min(100, (b.avgRpe || 0) / 10 * 100) + '%"></i></span><span class="bl-d">基准</span></div>' +
          '</div><div class="bl-note">基线固定于首次满足条件时，用于后续评估对照；画像变更不会覆盖已建立的基线。</div>'
        : '<div class="bl-empty"><b>基线建立中</b><p>完成 2 次训练后自动固定基线。之后所有评估都以它为参照。</p></div>') +
    '</div>';
}

function evalBody(evalData) {
  const e = evalData;
  if (!e) return '<div class="note-box">正在评估…</div>';
  const m = e.metrics || {};
  const cls = e.verdict === 'met' ? 'ok' : e.verdict === 'unmet' ? 'bad' : e.verdict === 'partial' ? 'warn' : '';
  const conf = { high: '高', medium: '中', low: '低' }[e.confidence] || '低';
  return '<div class="eval-card ' + cls + '">' +
      '<div class="eval-top"><span class="eval-verdict">' + esc(e.label) + '</span>' +
        '<span class="eval-conf">置信度 ' + conf + '</span><span class="sp"></span>' +
        '<span class="eval-at">' + (e.at ? e.at.slice(0, 10) : '') + '</span></div>' +
      (e.taskTitle ? '<div class="tiny muted" style="margin-top:4px">评估计划：' + esc(e.taskTitle) + '</div>' : '') +
      '<div class="eval-nums">' +
        '<div><b>' + (m.recentSessions || 0) + '</b><span>近 14 天训练</span></div>' +
        '<div><b>' + (m.weeklyLoad || 0) + '</b><span>周负荷 AU</span></div>' +
        '<div><b>' + (m.loadDelta == null ? '—' : (m.loadDelta > 0 ? '+' : '') + m.loadDelta + '%') + '</b><span>较基线</span></div>' +
        '<div><b>' + (m.avgRpe == null ? '—' : m.avgRpe) + '</b><span>平均 RPE</span></div>' +
      '</div>' +
      '<div class="eval-why">' + (e.reasons || []).map(r => '<span class="eval-tag">' + esc(r) + '</span>').join('') + '</div>' +
    '</div>' +

    '<div class="metric-card">' +
      '<div class="mc-h"><b>建议</b><span class="sp"></span><span class="mc-sub">只改未完成步骤，不动历史记录</span></div>' +
      '<div class="eval-sug"><b>' + esc((e.suggestion && e.suggestion.text) || '暂无建议') + '</b>' +
        (e.suggestion && e.suggestion.minutesPct
          ? '<span class="eval-pct">单次训练量 ' + (e.suggestion.minutesPct > 0 ? '+' : '') + e.suggestion.minutesPct + '%</span>' : '') + '</div>' +
      '<div class="eval-act"><button class="btn primary" id="evalApply"' + (e.taskId ? '' : ' disabled') + '>采纳并生成新版本</button>' +
        '<span class="eval-hint">采纳后会写入计划版本历史，可追溯。</span></div>' +
    '</div>' +

    '<div class="metric-card">' +
      '<div class="mc-h"><b>评估口径</b></div>' +
      '<div class="trend-notes">' +
        '<div class="tn"><i class="tn-dot"></i><b>对照</b><span>以固定基线（周均负荷 / 次数 / RPE）为参照，不看单次波动。</span></div>' +
        '<div class="tn"><i class="tn-dot up"></i><b>达成</b><span>负荷高于基线 ≥15% 且依从率 ≥80%。</span></div>' +
        '<div class="tn"><i class="tn-dot rest"></i><b>未达成</b><span>依从率 &lt;50%，或负荷低于基线 ≥15%。</span></div>' +
      '</div>' +
    '</div>';
}

  window.MVMe = { deltaChip, ringSVG, metricsBody, athleteBody, evalBody };
})();
