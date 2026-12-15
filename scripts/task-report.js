#!/usr/bin/env node
/* ============================================================
   scripts/task-report.js · 训练任务口径自查（只读）
   目的：把「43 / 36 / 7」这类数字变成可复算的结果，而不是文档里的记忆。
   安全性：直接读 data/marvis/marvis.json，不初始化 store（不会触发 migrate/save）。
   用法：
     node scripts/task-report.js            # 人类可读
     node scripts/task-report.js --json     # 机器可读
     node scripts/task-report.js --user u_owner
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'data', 'marvis', 'marvis.json');

function parseArgs(argv) {
  const out = { json: false, user: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--user') out.user = argv[++i];
    else if (a.startsWith('--user=')) out.user = a.slice(7);
    else if (a === '-h' || a === '--help') out.help = true;
    else throw new Error('未知参数：' + a);
  }
  return out;
}

function pct(a, b) { return b ? Math.round(a / b * 1000) / 10 : 0; }

function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log('node scripts/task-report.js [--json] [--user <userId>]');
    return;
  }
  if (!fs.existsSync(FILE)) {
    console.error('找不到数据文件：' + FILE);
    process.exit(1);
  }
  const db = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const all = Array.isArray(db.trainingTasks) ? db.trainingTasks : [];
  const list = args.user ? all.filter(t => t.userId === args.user) : all;

  const archived = list.filter(t => t.archivedAt);
  const live = list.filter(t => !t.archivedAt);
  const completed = list.filter(t => t.status === 'completed');
  const ended = list.filter(t => t.status === 'ended');
  const active = live.filter(t => t.status === 'active');

  const steps = list.flatMap(t => t.steps || []);
  const done = steps.filter(s => s.status === 'done' && s.completedAt);
  const dayKey = (iso) => {
    const d = new Date(iso);
    if (!d || isNaN(d.getTime())) return String(iso || '').slice(0, 10);
    const bj = new Date(d.getTime() + 8 * 3600 * 1000);
    return bj.getUTCFullYear() + '-' + String(bj.getUTCMonth() + 1).padStart(2, '0') + '-' + String(bj.getUTCDate()).padStart(2, '0');
  };
  const saneMinutes = (s) => {
    const n = Number(s.actualMinutes);
    return Number.isFinite(n) && n >= 0 && n <= 300 ? n : 0;
  };
  const minutes = done.reduce((n, s) => n + saneMinutes(s), 0);
  const days = new Set(done.map(s => dayKey(s.completedAt)));

  /* 同标题同周数分组：区分「同处方（可复用）」与「不同处方（按设计保留）」 */
  const groups = new Map();
  live.forEach(t => {
    const weeks = t.weeks || 0;
    const title = t.title || '(无标题)';
    /* 标题里通常已含「N 周」，避免展示成「…· 4 周 | 4 周」 */
    const label = title.includes(weeks + ' 周') ? title : (title + ' · ' + weeks + ' 周');
    const k = title + '||' + weeks;
    if (!groups.has(k)) groups.set(k, { label, items: [] });
    groups.get(k).items.push(t);
  });
  const dupGroups = [...groups.values()]
    .filter(g => g.items.length > 1)
    .map(g => ({
      key: g.label,
      count: g.items.length,
      samePrescription: new Set(g.items.map(t => JSON.stringify(t.program || {}))).size === 1,
      items: g.items.map(t => ({ id: t.id, steps: (t.steps || []).length, done: (t.steps || []).filter(s => s.status === 'done').length }))
    }));

  const report = {
    generatedAt: new Date().toISOString(),
    source: path.relative(ROOT, FILE),
    scope: args.user || 'all',
    totals: {
      tasks: list.length,
      archived: archived.length,
      live: live.length,
      active: active.length,
      completed: completed.length,
      ended: ended.length,
      statusDistribution: list.reduce((m, t) => { m[t.status] = (m[t.status] || 0) + 1; return m; }, {})
    },
    history: {
      steps: steps.length,
      doneSteps: done.length,
      checkinDays: days.size,
      minutes,
      note: '历史指标基于全量任务（含已归档），故归档不会让历史变小'
    },
    duplicateGroups: dupGroups
  };

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const t = report.totals;
  console.log('训练任务口径自查  ' + report.source + (args.user ? '  user=' + args.user : ''));
  console.log('─'.repeat(52));
  console.log('  任务总数        ' + String(t.tasks).padStart(4));
  console.log('  ├ 已归档        ' + String(t.archived).padStart(4) + '   （仅隐藏，不计入列表）');
  console.log('  └ 未归档        ' + String(t.live).padStart(4));
  console.log('      ├ 进行中    ' + String(t.active).padStart(4) + '   ← 「活跃计划」= 未归档且 status=active');
  console.log('      ├ 已完成    ' + String(t.completed).padStart(4));
  console.log('      └ 已结束    ' + String(t.ended).padStart(4) + '   （如全部跳过；不计入完成）');
  console.log('');
  console.log('  status 分布     ' + JSON.stringify(t.statusDistribution));
  console.log('  步骤            ' + report.history.doneSteps + ' / ' + report.history.steps + ' 完成（' + pct(report.history.doneSteps, report.history.steps) + '%）');
  console.log('  累计分钟        ' + report.history.minutes);
  console.log('  打卡天数        ' + report.history.checkinDays);
  console.log('');
  if (!dupGroups.length) {
    console.log('  未归档中无「同标题同周数」重复。');
  } else {
    console.log('  未归档中「同标题同周数」分组：');
    dupGroups.forEach(g => {
      console.log('    · ' + g.key + ' ×' + g.count +
        '  → ' + (g.samePrescription ? '处方完全相同（可归档冗余）' : '处方不同（按设计保留，界面以强化/标准/轻量区分）'));
      g.items.forEach(i => console.log('        ' + i.id + '  ' + i.done + '/' + i.steps + ' 步'));
    });
  }
  console.log('');
  console.log('提示：归档不会改变 status，也不会减少上面的历史指标。');
}

try { main(); }
catch (e) { console.error('[task-report] ' + e.message); process.exit(1); }
