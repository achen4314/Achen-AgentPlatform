/* ============================================================
   marvis · 体育领域工具包（Sports Domain Kit）
   平台级能力：任何 Agent / 任何外部应用都可以通过工具调用，
   不绑定教练端、学员端或具体业务流程。
   ============================================================ */
'use strict';

const { METRIC_DEFS, getMetricDef, checkQuality, normalizeMeasurement, computeBaseline } = require('./metrics');
const { evaluateRules, validateRules, RULES } = require('./rules');
const { buildWeek } = require('./solver');

function hydrateMeasurements(def, list) {
  return (list || []).map((m, i) => {
    const raw = Number(m.value);
    const unit = m.unit || def.unit;
    const q = m.quality || checkQuality(def, {
      value: raw, at: m.at || new Date().toISOString(), unit, deviceFamily: m.deviceFamily
    }, {});
    const norm = m.normalized || normalizeMeasurement(def, raw, unit);
    return {
      id: m.id || 'm_' + i,
      metric: def.code,
      value: raw,
      unit,
      at: m.at || new Date().toISOString(),
      deviceFamily: m.deviceFamily || 'manual',
      protocol: m.protocol || def.protocol,
      quality: q,
      normalized: norm,
      algorithmVersion: def.algorithmVersion,
      confidenceTier: q.effectiveTier
    };
  });
}

const PROGRAM_TEMPLATES = {
  strength: {
    3: [
      { day: 'D1', title: '下肢力量 · 深蹲', exercises: [['杠铃深蹲', '5', '5', 'RPE 7–8', '3min'], ['罗马尼亚硬拉', '3', '8', 'RPE 7', '2min'], ['保加利亚分腿蹲', '3', '8/侧', 'RPE 7', '90s'], ['平板支撑', '3', '40s', '—', '60s']] },
      { day: 'D2', title: '上肢推拉 · 卧推', exercises: [['杠铃卧推', '5', '5', 'RPE 7–8', '3min'], ['杠铃划船', '4', '8', 'RPE 7', '2min'], ['哑铃肩推', '3', '10', 'RPE 7', '90s'], ['面拉', '3', '15', 'RPE 6', '60s']] },
      { day: 'D3', title: '铰链力量 · 硬拉', exercises: [['传统硬拉', '4', '4', 'RPE 7–8', '3min'], ['前蹲', '3', '6', 'RPE 7', '2min'], ['引体向上/下拉', '3', '8', 'RPE 8', '90s'], ['农夫行走', '3', '30m', 'RPE 7', '90s']] }
    ],
    4: [
      { day: 'D1', title: '深蹲主课', exercises: [['杠铃深蹲', '5', '5', 'RPE 7–8', '3min'], ['罗马尼亚硬拉', '3', '8', 'RPE 7', '2min'], ['保加利亚分腿蹲', '3', '8/侧', 'RPE 7', '90s'], ['死虫', '3', '10/侧', '—', '60s']] },
      { day: 'D2', title: '卧推主课', exercises: [['杠铃卧推', '5', '5', 'RPE 7–8', '3min'], ['杠铃划船', '4', '8', 'RPE 7', '2min'], ['哑铃肩推', '3', '10', 'RPE 7', '90s'], ['面拉', '3', '15', 'RPE 6', '60s']] },
      { day: 'D3', title: '硬拉主课', exercises: [['传统硬拉', '4', '4', 'RPE 7–8', '3min'], ['前蹲', '3', '6', 'RPE 7', '2min'], ['引体向上/下拉', '3', '8', 'RPE 8', '90s'], ['农夫行走', '3', '30m', 'RPE 7', '90s']] },
      { day: 'D4', title: '上肢辅助', exercises: [['上斜哑铃卧推', '4', '8', 'RPE 7', '2min'], ['单臂哑铃划船', '4', '10/侧', 'RPE 7', '90s'], ['侧平举', '3', '15', 'RPE 7', '60s'], ['弯举 + 臂屈伸', '3', '12', 'RPE 7', '60s']] }
    ]
  },
  hypertrophy: {
    4: [
      { day: 'D1', title: '下肢容量', exercises: [['杠铃深蹲', '4', '8', 'RPE 7', '2min'], ['腿举', '3', '12', 'RPE 7', '90s'], ['腿弯举', '3', '12', 'RPE 7', '60s'], ['站姿提踵', '4', '15', 'RPE 8', '45s']] },
      { day: 'D2', title: '上肢推', exercises: [['杠铃卧推', '4', '8', 'RPE 7', '2min'], ['上斜哑铃卧推', '3', '10', 'RPE 7', '90s'], ['侧平举', '4', '15', 'RPE 7', '45s'], ['绳索下压', '3', '12', 'RPE 7', '60s']] },
      { day: 'D3', title: '后链与背', exercises: [['罗马尼亚硬拉', '4', '8', 'RPE 7', '2min'], ['高位下拉', '4', '10', 'RPE 7', '90s'], ['坐姿划船', '3', '12', 'RPE 7', '90s'], ['面拉', '3', '15', 'RPE 6', '45s']] },
      { day: 'D4', title: '上肢拉 + 核心', exercises: [['单臂哑铃划船', '4', '10/侧', 'RPE 7', '90s'], ['哑铃卧推', '3', '10', 'RPE 7', '90s'], ['弯举', '3', '12', 'RPE 7', '45s'], ['悬垂举腿', '3', '10', '—', '60s']] }
    ]
  },
  fat_loss: {
    3: [
      { day: 'D1', title: '全身力量 A', exercises: [['杠铃深蹲', '3', '8', 'RPE 7', '2min'], ['杠铃卧推', '3', '8', 'RPE 7', '2min'], ['杠铃划船', '3', '10', 'RPE 7', '90s'], ['农夫行走', '3', '30m', 'RPE 7', '60s']] },
      { day: 'D2', title: '低强度有氧 + 核心', exercises: [['坡度快走', '1', '35min', 'Zone 2', '—'], ['死虫', '3', '10/侧', '—', '45s'], ['侧桥', '3', '30s/侧', '—', '45s'], ['拉伸', '1', '10min', '—', '—']] },
      { day: 'D3', title: '全身力量 B', exercises: [['罗马尼亚硬拉', '3', '8', 'RPE 7', '2min'], ['哑铃肩推', '3', '10', 'RPE 7', '90s'], ['高位下拉', '3', '10', 'RPE 7', '90s'], ['壶铃摆荡', '4', '15', 'RPE 7', '60s']] }
    ]
  },
  general: {
    3: [
      { day: 'D1', title: '基础力量 A', exercises: [['高脚杯深蹲', '3', '10', 'RPE 6–7', '90s'], ['哑铃卧推', '3', '10', 'RPE 7', '90s'], ['坐姿划船', '3', '12', 'RPE 7', '90s'], ['平板支撑', '3', '30s', '—', '45s']] },
      { day: 'D2', title: '有氧与活动度', exercises: [['快走/单车', '1', '30min', 'Zone 2', '—'], ['髋铰链练习', '3', '10', 'RPE 5', '60s'], ['胸椎旋转', '2', '8/侧', '—', '45s'], ['拉伸', '1', '8min', '—', '—']] },
      { day: 'D3', title: '基础力量 B', exercises: [['罗马尼亚硬拉', '3', '8', 'RPE 6–7', '2min'], ['哑铃肩推', '3', '10', 'RPE 7', '90s'], ['高位下拉', '3', '12', 'RPE 7', '90s'], ['农夫行走', '3', '20m', 'RPE 6', '60s']] }
    ]
  }
};

function invalidProgram(message) {
  const e = new Error(message);
  e.code = 422;
  throw e;
}

// Entry-level time budget, not a pace prediction. Warm-up / cool-down and
// spacing follow https://www.nhs.uk/better-health/get-active/get-running-with-couch-to-5k/couch-to-5k-running-plan/
// Talk test: https://www.cdc.gov/physical-activity-basics/measuring/index.html
// The user's available minutes set the ceiling. No measured training history
// is available here to justify a specific progression or race pace.
function runningProgram(input, level, equipment, constraints, lowReadiness) {
  function count(value, fallback, min, max, label) {
    if (value === undefined) return fallback;
    if (!['string', 'number'].includes(typeof value) || !Number.isInteger(Number(value)) ||
        Number(value) < min || Number(value) > max) {
      invalidProgram(label + '需为 ' + min + '–' + max + ' 的整数，请调整后再生成。');
    }
    return Number(value);
  }
  const daysPerWeek = count(input.daysPerWeek, 3, 1, 7, '每周天数');
  const weeks = count(input.weeks, 4, 2, 12, '周期周数');
  const minutes = count(input.minutesPerSession, 30, 20, 150, '单次时长（分钟）');
  const restrictions = Array.isArray(input.restrictions) ? input.restrictions.map(String) : [];
  const text = [input.question, ...restrictions].join(' ').replace(/(?:没有|无|没)(?:受伤|伤病|疼痛)/g, '');
  if (constraints.some(x => x !== 'low_readiness') || input.injuries?.length ||
      /疼|痛|伤病|受伤|伤后|扭伤|拉伤|术后|肿胀|康复|胸闷|头晕|禁止运动|不宜运动|不能跑|禁跑|避免跑|不可跑|禁止跑/.test(text)) {
    invalidProgram('有伤病或运动限制需要确认，暂不生成跑步任务。请先由专业人员评估，再和教练确认可执行的安排。');
  }
  const treadmill = equipment?.includes('treadmill');
  const venue = treadmill ? '跑步机' : '平地';
  const days = [];
  const block = (name, duration, load, note) => ({
    name, sets: 1, reps: duration + ' 分钟', load, rest: '—', rpe: '—', note
  });
  for (let i = 0; i < daysPerWeek; i++) {
    // Additional availability is kept as optional walking, never extra run volume.
    const walk = (lowReadiness && i === 0) || (daysPerWeek > 3 && (i % 2 === 1 || i >= 5));
    const focus = walk ? '轻松走' : '跑走交替';
    days.push({
      day: 'D' + (i + 1), title: venue + ' · ' + focus, minutes,
      exercises: [
        block('步行热身', 5, '轻松', '逐渐进入状态'),
        block(focus, minutes - 10, '能轻松交谈', walk ? '可直接休息，不必补练' : '短段慢跑与步行交替，走段计入总时长，可提前结束'),
        block('放松慢走', 5, '轻松', '记录实际用时与感受')
      ]
    });
  }
  const notes = [
    venue + '跑步基础模板，每周可用 ' + daysPerWeek + ' 天，单次最多 ' + minutes + ' 分钟，含热身和放松。',
    '各阶段分钟数为时间预算，不要求跑满。缺少近期跑量和成绩，配速、里程及专项备赛安排需由教练确认。'
  ];
  if (daysPerWeek > 3) notes.push('每周最多安排 3 次跑走，其余可用日仅作轻松走或休息。');
  if (lowReadiness) notes.push('近期恢复不足，首节仅安排轻松走，也可以休息。');
  if (restrictions.length) notes.push('请与教练核对个人限制（' + restrictions.join('、') + '）。');
  return {
    goal: 'running', title: '跑步基础 · ' + venue, level, weeks, daysPerWeek, days,
    readiness: lowReadiness ? 'low' : 'normal', deloadWeek: null,
    progression: Array.from({ length: weeks }, (_, i) => ({
      week: i + 1, label: '第 ' + (i + 1) + ' 周', load: '按实际感受调整',
      note: i === weeks - 1 ? '复盘实际时长和感受，由教练确认下一阶段' : '记录跑走时间和主观用力程度，不自动加量'
    })),
    safety: ['相邻跑步日之间至少留一个恢复日。', '若出现疼痛或不适，请停止训练并咨询专业人员。'],
    notes,
    assumptions: ['面向无已知运动禁忌的基础跑者。仅分配可用时间，不预测完赛表现。'],
    version: 'program-running-1.0.0'
  };
}

function buildProgram(input) {
  input = input || {};
  const goal = ['strength', 'hypertrophy', 'fat_loss', 'general', 'running'].includes(input.goal) ? input.goal : 'strength';
  const level = ['beginner', 'intermediate', 'advanced'].includes(input.level) ? input.level : 'intermediate';
  const weeks = Math.min(12, Math.max(2, Number(input.weeks) || 4));
  for (const key of ['equipment', 'constraints', 'injuries', 'restrictions']) {
    if (input[key] != null && !Array.isArray(input[key])) invalidProgram(key + ' 必须是数组');
  }
  const constraints = (input.constraints || []).map(x => String(x));
  const lowReadiness = constraints.includes('low_readiness') || /睡眠不足|没睡好|疲劳|恢复不足/.test(String(input.question || ''));
  const equipmentProvided = Array.isArray(input.equipment);
  const equipment = equipmentProvided
    ? (input.equipment.length ? input.equipment.map(String) : ['bodyweight'])
    : null;
  if (goal === 'running') return runningProgram(input, level, equipment, constraints, lowReadiness);
  if (equipment?.length === 1 && equipment[0] === 'treadmill') {
    invalidProgram('仅有跑步机无法执行该目标的力量模板，请明确跑步目标或补充其他可用器械。');
  }
  const EQUIP_CN = { barbell: '杠铃', rack: '深蹲架', bench: '卧推凳', dumbbell: '哑铃', machine: '固定器械', cable: '绳索', bodyweight: '自重', treadmill: '跑步机' };
  const equipmentLabels = equipment ? equipment.map(x => EQUIP_CN[x] || x) : null;
  const noBarbell = Boolean(equipment && !equipment.includes('barbell'));
  const noDumbbell = Boolean(equipment && !equipment.includes('dumbbell'));
  const noCable = Boolean(equipment && !equipment.includes('cable'));
  const noMachine = Boolean(equipment && !equipment.includes('machine'));
  const requestedDays = Math.min(7, Math.max(1, Number(input.daysPerWeek) || (goal === 'fat_loss' ? 3 : 4)));
  const sessionMinutes = Math.min(150, Math.max(20, Number(input.minutesPerSession) || (goal === 'fat_loss' ? 55 : 65)));
  const templates = PROGRAM_TEMPLATES[goal] || PROGRAM_TEMPLATES.strength;
  const templateKeys = Object.keys(templates).map(Number).sort((a, b) => a - b);
  /* 选不超过画像天数的最大模板；1–2 天用 3 天模板裁切，5–6 天用 4 天模板并说明。 */
  let key = templateKeys.filter(n => n <= requestedDays).pop() || templateKeys[0] || 3;
  let base = (templates[key] || templates[3] || PROGRAM_TEMPLATES.general[3]).slice(0, requestedDays);

  const setBump = level === 'beginner' ? -1 : level === 'advanced' ? 1 : 0;
  const adjusted = [];
  const notes = [];

  base.forEach(d => {
    const exercises = d.exercises.map(([name0, sets0, reps, load, rest]) => {
      let name = name0;
      let loadText = load;
      let note = '';
      if (constraints.includes('knee') && /深蹲|分腿蹲/.test(name)) {
        name = name.includes('保加利亚') ? '低台阶分腿蹲（无痛范围）' : '箱式深蹲（箱高至膝盖上方）';
        note = '膝部不适：缩小动作幅度，疼痛 >3/10 停止';
        loadText = 'RPE 6–7';
      }
      if (constraints.includes('back') && /硬拉/.test(name)) {
        name = name.includes('罗马尼亚') ? '臀桥 + 腿弯举（替代铰链）' : '六角杠硬拉（轻负荷）';
        note = '腰部不适：先做髋铰链模式，避免脊柱剪切';
        loadText = 'RPE 6';
      }
      if (constraints.includes('shoulder') && /卧推|肩推/.test(name)) {
        name = name.includes('肩推') ? '地雷管推举' : '哑铃中立握地板卧推';
        note = '肩部不适：中立握、限制幅度';
        loadText = 'RPE 6–7';
      }
      /* 器械画像：没有杠铃时，主项换成哑铃/器械/自重替代，不假装有杠铃。 */
      if (noBarbell) {
        if (/杠铃深蹲|前蹲/.test(name)) {
          name = noDumbbell ? (noMachine ? '自重深蹲' : '器械/自重深蹲') : '高脚杯深蹲';
          note = note || '按训练画像：无杠铃，改为哑铃/自重深蹲';
        } else if (/杠铃卧推/.test(name)) {
          name = noDumbbell ? (noMachine ? '俯卧撑' : '器械推胸（或俯卧撑）') : '哑铃卧推';
          note = note || '按训练画像：无杠铃，改为哑铃/器械推';
        } else if (/传统硬拉|罗马尼亚硬拉|六角杠/.test(name)) {
          name = noDumbbell ? '臀桥 + 腿弯举' : '哑铃罗马尼亚硬拉';
          note = note || '按训练画像：无杠铃，改为哑铃/臀桥';
        } else if (/杠铃划船/.test(name)) {
          name = noDumbbell ? (noMachine ? '自重划船' : '器械划船') : '单臂哑铃划船';
          note = note || '按训练画像：无杠铃，改为哑铃/器械划船';
        } else if (/农夫行走/.test(name)) {
          name = noDumbbell ? '提重物行走（可用水桶）' : '哑铃农夫行走';
          note = note || '按训练画像：无杠铃，改为哑铃/负重行走';
        }
      }
      /* 没有哑铃/绳索/固定器械时，辅助动作也不要写不存在的器械。 */
      if (noDumbbell) {
        if (/高脚杯深蹲/.test(name)) name = '自重深蹲/箱式深蹲';
        else if (/哑铃肩推/.test(name)) name = noMachine ? '俯卧撑变式（肩部）' : '器械肩推';
        else if (/哑铃卧推/.test(name)) name = noMachine ? '俯卧撑' : '器械推胸';
        else if (/哑铃划船/.test(name)) name = noMachine ? '自重划船' : '器械划船';
        else if (/哑铃罗马尼亚硬拉/.test(name)) name = '臀桥 + 腿弯举';
        else if (/哑铃农夫行走/.test(name)) name = '提重物行走（可用水桶）';
        else if (/哑铃/.test(name)) name = '自重/器械替代';
        else if (/侧平举/.test(name)) name = noCable ? 'Y-T-W 肩部激活' : '弹力带侧平举';
        else if (/弯举/.test(name) && !/腿弯举/.test(name)) name = '弹力带/自重弯举';
      }
      if (noCable && /面拉|绳索下压|高位下拉|坐姿划船|引体向上\/下拉/.test(name)) {
        name = /面拉/.test(name) ? '俯卧 Y-T-W'
          : /下压/.test(name) ? '窄距俯卧撑'
            : noDumbbell ? '俯卧划臂' : '俯身哑铃划船';
      }
      if (equipment && !equipment.includes('bench')) {
        if (/^(上斜)?哑铃卧推$/.test(name)) name = '哑铃地板卧推';
        if (name === '保加利亚分腿蹲') name = '原地分腿蹲';
      }
      if (equipment && name === '壶铃摆荡') name = noDumbbell ? '自重髋铰链' : '哑铃罗马尼亚硬拉';
      if (noMachine && /腿举/.test(name)) name = '分腿蹲/臀桥';
      if (noMachine && /腿弯举/.test(name) && !/北欧腿弯举/.test(name)) name = '北欧腿弯举/臀桥';
      const sets = Math.max(1, Number(sets0) + setBump);
      return { name, sets, reps, load: loadText, rest, rpe: loadText.replace('RPE ', ''), note };
    });
    adjusted.push({ day: d.day, title: d.title, exercises, minutes: sessionMinutes });
  });

  if (lowReadiness) {
    notes.unshift('睡眠不足/疲劳偏高：今天不做下肢高强度，改为技术日或恢复日；主项降一档，取消附加组。');
    if (adjusted[0]) {
      adjusted[0] = {
        day: adjusted[0].day,
        title: '恢复与技术（今日调整）',
        minutes: Math.min(35, sessionMinutes),
        exercises: [
          { name: '动态热身 + 呼吸', sets: 1, reps: '8min', load: 'RPE 3', rest: '—', rpe: '3', note: '先让身体醒过来' },
          { name: (equipment && !equipment.includes('barbell') ? '自重深蹲技术' : '空杆深蹲技术'), sets: 3, reps: '8', load: 'RPE 4–5', rest: '60s', rpe: '4-5', note: '只练动作模式，不追重量' },
          { name: '髋铰链 + 核心', sets: 3, reps: '8', load: 'RPE 4', rest: '60s', rpe: '4', note: '' },
          { name: '拉伸与放松', sets: 1, reps: '8min', load: '—', rest: '—', rpe: '—', note: '' }
        ]
      };
    }
  }
  if (constraints.includes('knee')) notes.push('膝部不适：避免深蹲底部弹震，必要时先转康复评估。');
  if (constraints.includes('back')) notes.push('腰部不适：硬拉改为轻负荷六角杠、哑铃罗马尼亚硬拉或臀桥；出现放射痛/麻木先就医。');
  if (constraints.includes('shoulder')) notes.push('肩部不适：推举改为中立握/地雷管，疼痛加重停止。');
  if (constraints.includes('wrist')) notes.push('腕部不适：推举/卧推改用中立握或器械，避免手腕后折；疼痛加重停止。');
  if (constraints.includes('ankle')) notes.push('踝部不适：深蹲/分腿蹲缩小幅度，必要时改箱式；先做踝活动度。');
  if (noBarbell) notes.push('按训练画像：当前器械不含杠铃，主项已改为哑铃/器械/自重替代。');
  if (noBarbell && noDumbbell) notes.push('当前器械也不含哑铃：优先用固定器械或自重完成同类动作，重量以 RPE 为准。');
  if (equipment) notes.push('可用器械：' + equipmentLabels.join('、') + '。');
  if (Array.isArray(input.restrictions) && input.restrictions.length) notes.push('个人限制：' + input.restrictions.join('；') + '。');
  if (input.profileSource === 'training-profile') {
    notes.push('已按训练画像生成：每周 ' + adjusted.length + ' 练、每次 ' + sessionMinutes + ' 分钟' +
      (constraints.length ? '；约束 ' + constraints.join('/') : '') + '。');
  }
  if (requestedDays > base.length) notes.push('模板最多覆盖 ' + base.length + ' 天；多出的 ' + (requestedDays - base.length) + ' 天建议安排恢复、走路或低强度有氧。');
  if (input.focus && input.focus.length) notes.push('优先动作：' + input.focus.join('、'));

  const progression = [];
  for (let w = 1; w <= weeks; w++) {
    const deload = w === weeks;
    progression.push({
      week: w,
      label: deload ? '减量周' : '第 ' + w + ' 周',
      load: deload ? 'RPE 6，组数 -40%' : goal === 'strength' ? 'RPE 7 → 8，主项 +2.5–5kg' : 'RPE 7 → 8，次数优先',
      note: deload ? '保留动作模式，降低总量，睡眠与饮食优先' : '所有加重以动作质量与 RPE 为准，不强行追重量'
    });
  }

  return {
    goal, level, daysPerWeek: adjusted.length, weeks, readiness: lowReadiness ? 'low' : 'normal',
    title: { strength: '力量提升', hypertrophy: '增肌', fat_loss: '减脂 + 保持力量', general: '基础体能' }[goal],
    days: adjusted,
    progression,
    deloadWeek: weeks,
    notes,
    safety: [
      '训练前 5–8 分钟动态热身，首组用空杆/轻重量做 2 组递增。',
      '疼痛评分 >3/10、关节肿胀、夜间痛或放射痛：停止训练并转专业人员。',
      'RPE 8 表示还能再做 2 次；不要每组都力竭。',
      '睡眠 <6 小时或连续疲劳升高时，主项降一档，不做附加组。'
    ],
    assumptions: [
      '未获得 1RM 与动作视频，负荷用 RPE 表示，不虚构具体公斤数。',
      '默认每周可训练 ' + adjusted.length + ' 天、每次 ' + sessionMinutes + ' 分钟' +
        (equipment ? '，器械按训练画像：' + equipmentLabels.join('/') : '，器械含杠铃/深蹲架/卧推凳') + '。',
      lowReadiness ? '睡眠与疲劳数据缺失，按主观描述做保守调整。' : '',
      '本方案为训练建议，不替代医疗诊断或康复处方。'
    ],
    version: 'program-1.1.0'
  };
}

function invoke(name, input, ctx) {
  input = input || {};
  ctx = ctx || {};

  switch (name) {
    case 'sports.metrics.catalog':
      return { metrics: METRIC_DEFS, count: METRIC_DEFS.length, version: 'm05-1.0.0' };

    case 'sports.metric.quality': {
      const def = getMetricDef(input.metric);
      if (!def) { const e = new Error('指标未注册：' + input.metric); e.code = 422; throw e; }
      const q = checkQuality(def, input, { duplicate: Boolean(input.duplicate) });
      return { metric: def.code, tier: def.confidenceTier, effectiveTier: q.effectiveTier, quality: q, normalized: normalizeMeasurement(def, input.value, input.unit || def.unit) };
    }

    case 'sports.baseline': {
      const def = getMetricDef(input.metric);
      if (!def) { const e = new Error('指标未注册：' + input.metric); e.code = 422; throw e; }
      const ms = hydrateMeasurements(def, input.measurements);
      const b = computeBaseline(ms, def, input.windowDays || 28, input.asOf);
      return { metric: def.code, tier: def.confidenceTier, baseline: b, usedSamples: ms.length };
    }

    case 'sports.rules.evaluate': {
      const profile = input.profile || {};
      const affected = [];
      (input.measurements || []).forEach(m => {
        const def = getMetricDef(m.metric);
        if (!def) return;
        affected.push(...hydrateMeasurements(def, [m]));
      });
      const result = evaluateRules({ measurements: affected, athlete: profile, now: input.now, rules: RULES });
      const errors = validateRules(RULES);
      if (errors.length) { const e = new Error('规则编译失败：' + errors.join(';')); e.code = 500; throw e; }
      return {
        decision: result.decision,
        delta: result.delta,
        confidence: result.confidence,
        reasons: result.reasons,
        warnings: result.warnings.map(w => w.text),
        hits: result.hits.map(h => ({ code: h.ruleCode, name: h.ruleName, version: h.ruleVersion, severity: h.severity, decision: h.decision, reasons: h.reasons, evidence: h.evidence, shadow: h.shadow })),
        features: result.features,
        metricsUsed: result.metricsUsed,
        rulesVersion: 'rules-1.0.0'
      };
    }

    case 'sports.plan.solve': {
      const p = input.profile || {};
      const week = buildWeek({
        athlete: {
          daysPerWeek: p.daysPerWeek || 3,
          minutesPerSession: p.minutesPerSession || 60,
          injury: p.injury || { status: 'cleared' }
        },
        currentTier: input.currentTier || 3,
        targetTier: input.targetTier || input.currentTier || 3,
        prevWeekLoad: input.prevWeekLoad || 0,
        deload: Boolean(input.deload),
        now: input.now
      });
      return { week, hardConstraintsOk: week.violations.length === 0, solverVersion: week.solverVersion };
    }

    case 'sports.knowledge.search': {
      const norm = (s) => String(s || '').toLowerCase().replace(/[–—−]/g, '-');
      const q = norm(input.query).trim();
      const terms = q.split(/[\s,，。；;、/]+/).filter(Boolean);
      const stop = new Set(['的', '了', '和', '与', '及', '或', '是', '在', '有', '吗', '呢', '怎么', '如何', '什么', '多少', '哪些', '一个', '一种']);
      const syn = {
        '增肌': ['肌肥大', '肌肉增长', 'hypertrophy'],
        '肌肥大': ['增肌', 'hypertrophy'],
        '间歇': ['hiit', '间歇训练'],
        'hiit': ['间歇', '高强度间歇'],
        '力量': ['最大力量', 'strength'],
        '耐力': ['有氧', 'endurance'],
        '心率': ['mhr', 'rhr', 'heart rate'],
        '雪橇': ['sled', '推雪橇', '拉雪橇'],
        '敏捷': ['变向', 'agility', '协调'],
        '恢复': ['recovery', '休息'],
        '容量': ['组数', 'volume'],
        '赛季': ['休赛期', '季前', '赛后', '竞争期', 'in-season', 'season'],
        '分期': ['周期化', '阶段', 'phase', 'periodization'],
        '篮球': ['basketball']
      };
      const KEYWORDS = ['篮球', '力量训练', '力量', '赛季', '休赛期', '季前', '赛后', '竞争期', '周期化', '分期', '增肌', '肌肥大', 'HIIT', '间歇', '心率', '敏捷', '速度', '雪橇', '体能', '测试', '位置', '训练', '营养', '恢复', '容量', '频率'];
      const grams = (s) => {
        const out = new Set();
        const cn = s.match(/[\u4e00-\u9fff]+/g) || [];
        cn.forEach(seg => {
          for (let i = 0; i < seg.length - 1; i++) out.add(seg.slice(i, i + 2));
          if (seg.length <= 4) out.add(seg);
        });
        const latin = s.match(/[a-z0-9][a-z0-9._-]*/g) || [];
        latin.forEach(w => { if (w.length > 1) out.add(w); });
        return [...out].filter(x => x.length > 1 && !stop.has(x));
      };
      const qGrams = new Set(grams(q));
      const qTerms = KEYWORDS.filter(k => q.includes(k));
      terms.forEach(t => {
        if (!qTerms.includes(t) && !/^[\u4e00-\u9fff]{7,}$/.test(t)) qTerms.push(t);
      });
      if (!qTerms.length) qTerms.push(...terms);
      qTerms.sort((a, b) => q.indexOf(a) - q.indexOf(b));
      qTerms.forEach(t => {
        grams(t).forEach(g => qGrams.add(g));
        (syn[t] || []).forEach(x => grams(x).forEach(g => qGrams.add(g)));
      });
      const docs = (ctx.knowledge || []).map(k => {
        const title = norm(k.title);
        const claim = norm(k.claim || k.content);
        const tags = (k.tags || []).map(x => norm(x));
        const source = norm(k.source);
        return { raw: k, title, claim, tags, source, hay: title + ' ' + claim + ' ' + tags.join(' ') + ' ' + source };
      });
      const N = Math.max(1, docs.length);
      const idfCache = new Map();
      const idf = (t) => {
        if (idfCache.has(t)) return idfCache.get(t);
        const df = docs.reduce((n, d) => n + (d.hay.includes(t) ? 1 : 0), 0);
        const w = Math.min(4, Math.max(1, Math.log(1 + N / (1 + df))));
        idfCache.set(t, w);
        return w;
      };
      const sourceAlias = {
        '篮球': ['basketball'], '足球': ['soccer', 'football'], '增肌': ['hypertrophy'],
        '肌肥大': ['hypertrophy'], '心率': ['heart rate'],
        '敏捷': ['agility'], '体能': ['conditioning'], '周期': ['periodization'],
        '苏联': ['soviet'], '数据分析': ['data analysis'], '速度': ['speed'],
        'hiit': ['interval'], '间歇': ['interval']
      };
      const sourceAliases = Object.entries(sourceAlias)
        .filter(([k]) => q.includes(k))
        .flatMap(([, vals]) => vals);
      const list = docs.map(d => {
        const { title, claim, tags, source, hay } = d;
        let score = 0;
        if (q && hay.includes(q)) score += 12;
        if (sourceAliases.some(v => source.includes(v))) score += 22;
        const first = qTerms[0];
        if (first && title.includes(first)) score += 6 * idf(first);
        else if (first && claim.includes(first)) score += 4 * idf(first);
        qTerms.forEach(t => {
          const w = idf(t);
          if (title.includes(t)) score += 4 * w;
          else if (tags.some(x => x === t || x.includes(t))) score += 3 * w;
          else if (claim.includes(t)) score += 2 * w;
          else if (hay.includes(t)) score += 0.5 * w;
        });
        if (tags.some(t => q.includes(t))) score += 4;
        qGrams.forEach(g => {
          if (title.includes(g)) score += 2.2;
          if (tags.some(x => x.includes(g))) score += 1.8;
          if (claim.includes(g)) score += 1;
          if (source.includes(g)) score += 0.3;
        });
        return { ...d.raw, score: Math.round(score * 10) / 10 };
      }).filter(k => k.score >= 4 || !qGrams.size)
        .sort((a, b) => b.score - a.score || String(a.code || '').localeCompare(String(b.code || '')))
        .slice(0, Math.max(1, Math.min(20, Number(input.limit) || 5)));

      /* 安全底线：症状类查询必须把 A 级“红旗/转出”条目置顶，
         即使词面 2-gram 完全没命中（如“髌腱疼” vs “疼痛”）。 */
      let results = list;
      const SAFETY_RE = /疼|痛|肿|麻|活动受限|放射|受伤|伤病|髌|半月板|扭伤|拉伤/;
      if (SAFETY_RE.test(q)) {
        const red = (ctx.knowledge || [])
          .filter(k => k.evidenceLevel === 'A' && /疼痛|伤病|红旗|转出|就医|转诊/.test(String(k.title || '') + String(k.claim || '')))
          .slice(0, 2)
          .map(k => ({ ...k, score: 999, safety: true }));
        const seen = new Set(red.map(k => k.id));
        results = red.concat(list.filter(k => !seen.has(k.id)));
      }
      return { query: input.query, results, count: results.length, note: results.length ? '' : '没有找到达到证据阈值的条目，不得编造来源' };
    }

    case 'sports.program.build': {
      const program = buildProgram(input);
      return { program, programVersion: program.version };
    }

    default: {
      // 扩展工具：允许用 handler 指向一个内置工具（别名），保持统一契约。
      const extTool = (ctx.tools || []).find(t => t.name === name);
      if (extTool && extTool.handler && extTool.handler !== name) {
        return invoke(extTool.handler, input, ctx);
      }
      const e = new Error('工具未注册或没有可执行 handler：' + name);
      e.code = 404;
      throw e;
    }
  }
}

module.exports = { invoke, buildProgram, METRIC_DEFS, RULES };
