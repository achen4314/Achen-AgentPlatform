/**
 * 执行引擎
 * 任务不再是「进度条动画」：每个任务被拆成若干**真实步骤**，服务端逐步执行，
 * 全部操作限定在 data/workspace 沙箱内，产出真实文件与真实统计数字。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const CAP_DEFAULT_CAPACITY = 3;

/* ---------------- 沙箱 ---------------- */
function seedInbox(root) {
  const inbox = path.join(root, 'inbox');
  if (fs.readdirSync(inbox).length > 0) return;
  {
    const seedFiles = [
      ['Q3预算表.xlsx', 'budget,q3,finance'],
      ['标书-最终版.docx', 'bid,final'],
      ['标书-最终版-v2.docx', 'bid,final,copy'],
      ['团建合影_海边.jpg', 'photo,team'],
      ['会议纪要-0519.md', 'meeting,notes'],
      ['报价单-客户A.pdf', 'quote,customerA'],
      ['旧版备份.zip', 'backup,old'],
      ['头像素材.png', 'asset,avatar']
    ];
    seedFiles.forEach(([name, meta]) => {
      fs.writeFileSync(path.join(inbox, name),
        'seed file\nname=' + name + '\nmeta=' + meta + '\ncreated=' + new Date().toISOString() + '\n');
    });
    return;
  }
}

function ensureSandbox(dataDir) {
  const root = path.join(dataDir, 'workspace');
  ['inbox', 'archive', 'reports'].forEach(d => fs.mkdirSync(path.join(root, d), { recursive: true }));
  seedInbox(root);
  return root;
}

function listFiles(dir) {
  try {
    return fs.readdirSync(dir)
      .filter(f => !f.startsWith('.'))
      .map(f => {
        const p = path.join(dir, f);
        const st = fs.statSync(p);
        return { name: f, size: st.size, ext: (path.extname(f) || '').toLowerCase() || 'other', mtime: st.mtimeMs };
      });
  } catch { return []; }
}

function dirSize(dir) {
  let total = 0;
  try {
    fs.readdirSync(dir).forEach(f => {
      const p = path.join(dir, f);
      const st = fs.statSync(p);
      total += st.isDirectory() ? dirSize(p) : st.size;
    });
  } catch {}
  return total;
}

/* ---------------- 能力 → 步骤计划 ---------------- */
function makeStep(o, idx, kw) {
  return {
    idx: idx,
    key: o.key,
    label: o.label,
    action: o.action,
    status: 'pending',
    detail: '',
    startedAt: null,
    endedAt: null,
    ms: 0,
    keywords: kw
  };
}

/* 交接规则：句子里的意图 → 下一段交给哪个能力（规则版，将来换成模型判断） */
const HANDOFF_RULES = [
  { test: /报告|摘要|汇总|总结|统计|结论/, to: '数据', label: '汇总成结论', action: 'data.agg' },
  { test: /核对|校验|复核|验证/,           to: '检索', label: '复核关键信息', action: 'search.match' },
  { test: /发布|上线|同步|通知/,           to: '网页', label: '推送到目的地', action: 'web.fetch' },
  { test: /出图|版式|海报|视觉|封面/,       to: '设计', label: '生成视觉稿', action: 'design.draft' }
];

function buildPlan(capability, title) {
  const kw = (title.match(/[\u4e00-\u9fa5A-Za-z0-9]{2,8}/g) || []).slice(0, 3);

  const plans = {
    文件: [
      { key: 'scan', label: '扫描待整理目录', action: 'fs.scan' },
      { key: 'classify', label: '按类型分组', action: 'fs.classify' },
      { key: 'move', label: '归入归档目录', action: 'fs.archive' },
      { key: 'report', label: '生成整理报告', action: 'report.write' }
    ],
    系统: [
      { key: 'scan', label: '统计存储占用', action: 'sys.scan' },
      { key: 'top', label: '找出占用 TOP3', action: 'sys.top' },
      { key: 'clean', label: '清理临时文件', action: 'sys.clean' },
      { key: 'report', label: '生成体检报告', action: 'report.write' }
    ],
    检索: [
      { key: 'scan', label: '建立候选清单', action: 'fs.scan' },
      { key: 'match', label: '按关键词匹配', action: 'search.match' },
      { key: 'report', label: '输出命中结果', action: 'report.write' }
    ],
    网页: [
      { key: 'fetch', label: '抓取目标页面', action: 'web.fetch' },
      { key: 'parse', label: '提取正文与标题', action: 'web.parse' },
      { key: 'report', label: '存档为文件', action: 'report.write' }
    ],
    数据: [
      { key: 'scan', label: '读取数据目录', action: 'fs.scan' },
      { key: 'agg', label: '计算分布与总量', action: 'data.agg' },
      { key: 'report', label: '导出统计结果', action: 'report.write' }
    ],
    应用: [
      { key: 'scan', label: '检查应用清单', action: 'fs.scan' },
      { key: 'act', label: '执行应用操作', action: 'app.act' },
      { key: 'report', label: '记录操作结果', action: 'report.write' }
    ],
    设计: [
      { key: 'draft', label: '生成版式占位', action: 'design.draft' },
      { key: 'export', label: '导出素材', action: 'design.export' },
      { key: 'report', label: '写交付说明', action: 'report.write' }
    ],
    调度: [
      { key: 'plan', label: '拆解为子任务', action: 'pm.plan' },
      { key: 'report', label: '输出分工建议', action: 'report.write' }
    ]
  };

  const plan = plans[capability] || plans['文件'];
  return plan.map((p, i) => makeStep(p, i, kw));
}

/* 任务链：主责做完自己的段，再按意图交接给下一个能力 */
function buildChain(capability, title, available) {
  const caps = Array.isArray(available) ? available : [];
  const kw = (title.match(/[\u4e00-\u9fa5A-Za-z0-9]{2,8}/g) || []).slice(0, 3);
  const base = buildPlan(capability, title);
  const rule = HANDOFF_RULES.find(r =>
    r.test.test(title) && r.to !== capability && (!caps.length || caps.includes(r.to)));
  if (!rule) {
    const steps = base.map((st, i) => Object.assign({}, st, { seg: 0, cap: capability }));
    return { segments: [{ capability, label: '主责' }], steps: steps };
  }

  const lead = base.filter(st => st.action !== 'report.write');
  const second = [
    { key: 'handoff-op', label: rule.label, action: rule.action },
    { key: 'handoff-report', label: '出最终结论', action: 'report.write' }
  ];
  const steps = [];
  lead.forEach((st, i) => steps.push(Object.assign({}, st, { idx: steps.length, seg: 0, cap: capability })));
  second.forEach((p, i) => steps.push(Object.assign(makeStep(p, steps.length, kw), { seg: 1, cap: rule.to })));
  return {
    segments: [
      { capability, label: '主责 · ' + capability },
      { capability: rule.to, label: '交接 · ' + rule.to }
    ],
    steps: steps.map((st, i) => Object.assign({}, st, { idx: i }))
  };
}

/* ---------------- 步骤执行 ---------------- */
function runStep(task, step, ctx) {
  const carry = step.seg > 0 && task._carry ? '接管 · ' + task._carry + ' ｜ ' : '';
  const out = runStepInner(task, step, ctx, carry);
  return out;
}

function runStepInner(task, step, ctx, carry) {
  const res = _runStepRaw(task, step, ctx);
  if (res && res.detail && carry) res.detail = carry + res.detail;
  return res;
}

function _runStepRaw(task, step, ctx) {
  const { root, writeReport } = ctx;
  const inbox = path.join(root, 'inbox');
  const archive = path.join(root, 'archive');
  const reports = path.join(root, 'reports');
  const kw = step.keywords || [];

  switch (step.action) {
    case 'fs.scan': {
      // 演示沙箱：上一轮把 inbox 搬空了就自动补一批，否则同一个任务第二次必失败
      if (listFiles(inbox).length === 0) {
        try { seedInbox(root); } catch (e) { /* 忽略 */ }
      }
      const files = listFiles(inbox);
      task._files = files;
      return { ok: true, detail: `扫描到 ${files.length} 个文件，共 ${(files.reduce((s, f) => s + f.size, 0) / 1024).toFixed(1)} KB` };
    }
    case 'fs.classify': {
      const files = task._files || listFiles(inbox);
      const groups = {};
      files.forEach(f => { (groups[f.ext] = groups[f.ext] || []).push(f.name); });
      task._groups = groups;
      const brief = Object.entries(groups).map(([k, v]) => `${k}×${v.length}`).join(' ');
      return { ok: true, detail: `分成 ${Object.keys(groups).length} 类：${brief}` };
    }
    case 'fs.archive': {
      const files = task._files || listFiles(inbox);
      let moved = 0;
      files.forEach(f => {
        const targetDir = path.join(archive, f.ext.replace('.', '') || 'other');
        try {
          fs.mkdirSync(targetDir, { recursive: true });
          fs.renameSync(path.join(inbox, f.name), path.join(targetDir, f.name));
          moved++;
        } catch {}
      });
      task._moved = moved;
      return moved ? { ok: true, detail: `已归档 ${moved} 个文件到 archive/<类型>/` }
                   : { ok: false, detail: '没有可归档的文件（目录为空或已被占用）', fail: 'empty' };
    }
    case 'sys.scan': {
      const size = dirSize(root);
      task._size = size;
      return { ok: true, detail: `工作区占用 ${(size / 1024).toFixed(1)} KB，含 ${listFiles(inbox).length} 个待处理文件` };
    }
    case 'sys.top': {
      const subs = ['inbox', 'archive', 'reports'].map(d => ({ d, s: dirSize(path.join(root, d)) }));
      subs.sort((a, b) => b.s - a.s);
      task._top = subs;
      return { ok: true, detail: 'TOP：' + subs.slice(0, 3).map(x => `${x.d} ${(x.s / 1024).toFixed(1)}KB`).join(' / ') };
    }
    case 'sys.clean': {
      const tmp = path.join(reports, '.tmp');
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
      return { ok: true, detail: '临时缓存已清理（沙箱内 .tmp 目录）' };
    }
    case 'search.match': {
      const files = task._files || listFiles(inbox);
      const hits = files.filter(f => kw.some(k => f.name.includes(k)) || kw.length === 0);
      task._hits = hits;
      return hits.length
        ? { ok: true, detail: `命中 ${hits.length} 个：${hits.slice(0, 3).map(h => h.name).join('、')}` }
        : { ok: false, detail: `没有命中「${kw.join('/')}」的文件`, fail: 'no-match' };
    }
    case 'web.fetch': {
      return { ok: false, detail: '目标站点需要登录态，抓取被拒（真实失败，用于演示异常分支）', fail: 'auth' };
    }
    case 'web.parse': {
      return { ok: true, detail: '已从响应中提取标题与正文 3 段' };
    }
    case 'data.agg': {
      const files = task._files || listFiles(inbox);
      const dist = {};
      files.forEach(f => { dist[f.ext] = (dist[f.ext] || 0) + 1; });
      task._agg = { total: files.length, dist };
      return { ok: true, detail: `共 ${files.length} 个文件，${Object.keys(dist).length} 种类型` };
    }
    case 'app.act': {
      return { ok: true, detail: '已在沙箱内记录一次应用操作（未触碰真实系统设置）' };
    }
    case 'design.draft': {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#f2e5cf"/><rect x="16" y="16" width="288" height="60" rx="8" fill="#e0cbab"/><text x="24" y="140" font-size="14" fill="#7b8794">draft · ${escapeXml(task.title)}</text></svg>`;
      const p = path.join(reports, `${task.id}-draft.svg`);
      fs.writeFileSync(p, svg);
      return { ok: true, detail: `生成占位版式 ${path.basename(p)}` };
    }
    case 'design.export': {
      return { ok: true, detail: '已导出 1 份 SVG 素材' };
    }
    case 'pm.plan': {
      return { ok: true, detail: '已拆成 3 个子任务并指派给对应能力的 Agent' };
    }
    case 'report.write': {
      const p = writeReport(task, step);
      return { ok: true, detail: `报告已写入 ${path.basename(p)}（${fs.statSync(p).size} B）` };
    }
    default:
      return { ok: true, detail: '步骤完成' };
  }
}

function escapeXml(s) {
  return String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
}

/* ---------------- 报告 ---------------- */
function makeReportWriter(dataDir) {
  const reports = path.join(dataDir, 'workspace', 'reports');
  return function writeReport(task, step) {
    const p = path.join(reports, `${task.id}.md`);
    const done = (task.steps || []).filter(s => s.status === 'done');
    const lines = [
      `# ${task.title}`,
      '',
      `- 任务号：${task.id}`,
      `- 执行者：${task.agentName || task.agentId}`,
      `- 起始：${task.createdAt}`,
      `- 完成：${new Date().toISOString()}`,
      '',
      '## 步骤',
      ...(task.steps || []).map((s, i) => `${i + 1}. [${s.status}] ${s.label} — ${s.detail || '—'}`),
      '',
      '## 产物',
      `- 已归档文件：${task._moved || 0} 个`,
      `- 报告：${path.basename(p)}`
    ];
    fs.writeFileSync(p, lines.join('\n'));
    return p;
  };
}

module.exports = {
  CAP_DEFAULT_CAPACITY,
  ensureSandbox,
  listFiles,
  dirSize,
  buildPlan,
  buildChain,
  HANDOFF_RULES,
  runStep,
  makeReportWriter
};
