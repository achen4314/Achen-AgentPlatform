/**
 * SSP Office · 后端服务
 * 零依赖 Node HTTP 服务：静态资源 + REST API + 服务端任务推进
 *
 * 数据流：public/index.html（工位场景）与 public/admin.html（后台管理）
 *        都只通过 /api/* 读写，服务端是唯一事实来源，两边实时联动。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomUUID, createHash } = require('crypto');
const zlib = require('zlib');
const ENGINE = require('./engine');
const LOG = require('./lib/log');
const RL = require('./lib/ratelimit');

const ROOT = __dirname;
const PUB = path.join(ROOT, 'public');

/* 启动自检：静态目录拿不到就是全站 404，必须在启动时喊出来 */
if (!fs.existsSync(path.join(PUB, 'index.html'))) {
  console.error('[FATAL] PUB/index.html 不存在，静态页面会全部 404');
  console.error('        解析到的目录：' + PUB);
  console.error('        期望文件：' + path.join(PUB, 'index.html'));
}
/* 数据目录可外置：一份代码 + 多份数据（staging / 演练 / 自动化测试都靠它）。
   不设时仍是代码目录下的 data/，与旧行为一致。 */
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT || 3400);
const HOST = process.env.HOST || '127.0.0.1';
/* 默认主端口 3400 时同时监听办公工位 3500；可用 OFFICE_PORT=0 关闭。 */
const OFFICE_PORT = Number(process.env.OFFICE_PORT != null ? process.env.OFFICE_PORT : (PORT === 3400 ? 3500 : 0));

/* 固定按北京时间（UTC+8）切日，不依赖服务器系统时区。 */
function localDayKey(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  if (!d || isNaN(d.getTime())) return String(input || '').slice(0, 10);
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  return bj.getUTCFullYear() + '-' + String(bj.getUTCMonth() + 1).padStart(2, '0') + '-' + String(bj.getUTCDate()).padStart(2, '0');
}

/* ------------------------------------------------------------------
   数据层
------------------------------------------------------------------ */
const SPECIES = ['fox', 'owl', 'dog', 'panda', 'cat', 'frog', 'rabbit', 'bird', 'octopus'];
const DESK_CODES = [
  'A1', 'A2', 'A3',
  'B1', 'B2', 'B3',
  'C1', 'C2', 'C3',
  'D1', 'D2', 'D3'
];
const STATUSES = ['idle', 'working', 'thinking', 'meeting', 'break', 'offline'];
const TONES = ['冷静', '元气', '机械', '严谨', '活泼', '温和', '毒舌'];
const VERBOSITIES = ['简短', '适中', '详细'];
const TOOL_KEYS = ['文件', '检索', '网页', '系统', '应用', '数据', '设计', '通知'];
const MODELS = ['ssp-fast', 'ssp-balanced', 'ssp-deep'];
const AUTONOMY = ['low', 'mid', 'high'];
const HANDOFF = ['auto', 'solo', 'ask'];

function nowISO() { return new Date().toISOString(); }

/* 单一 Agent 的完整档案默认值（老数据补齐，新数据同源） */
function agentDefaults(a) {
  const cap = a.capability || '通用';
  const toolOf = { 文件: '文件', 系统: '系统', 应用: '应用', 网页: '网页', 检索: '检索', 数据: '数据', 设计: '设计', 调度: '通知' };
  if (typeof a.bio !== 'string') a.bio = '';
  if (typeof a.greeting !== 'string') a.greeting = '';
  if (typeof a.addressAs !== 'string' || !a.addressAs) a.addressAs = '你';
  if (typeof a.verbosity !== 'string' || !VERBOSITIES.includes(a.verbosity)) a.verbosity = '适中';
  if (typeof a.emoji !== 'boolean') a.emoji = true;
  if (!Array.isArray(a.tools)) a.tools = toolOf[cap] ? [toolOf[cap]] : [];
  if (typeof a.speed !== 'number' || !isFinite(a.speed)) a.speed = 1;
  if (!AUTONOMY.includes(a.autonomy)) a.autonomy = 'mid';
  if (typeof a.requireApproval !== 'boolean') a.requireApproval = false;
  if (typeof a.maxRuntime !== 'number') a.maxRuntime = 0;
  if (typeof a.retries !== 'number') a.retries = 0;
  if (!a.workHours || typeof a.workHours !== 'object') a.workHours = { on: false, start: '09:30', end: '19:00' };
  if (typeof a.workHours.on !== 'boolean') a.workHours.on = false;
  if (!/^\d{2}:\d{2}$/.test(a.workHours.start || '')) a.workHours.start = '09:30';
  if (!/^\d{2}:\d{2}$/.test(a.workHours.end || '')) a.workHours.end = '19:00';
  if (!MODELS.includes(a.model)) a.model = 'ssp-balanced';
  if (typeof a.temperature !== 'number') a.temperature = 0.4;
  if (typeof a.maxTokens !== 'number') a.maxTokens = 2048;
  if (!HANDOFF.includes(a.handoffPolicy)) a.handoffPolicy = 'auto';
  if (typeof a.totalDone !== 'number') a.totalDone = a.todayDone || 0;
  if (typeof a.totalFailed !== 'number') a.totalFailed = 0;
  if (typeof a.todayDone !== 'number') a.todayDone = 0;
  if (!a.todayKey) a.todayKey = localDayKey();
  if (typeof a.lastActiveAt !== 'string') a.lastActiveAt = '';
  return a;
}

function seed() {
  const agents = [
    { name: '阿满', species: 'fox',    kind: 'agent', capability: '调度',   role: '主 Agent · 拆任务与派活', scarf: 'red',   status: 'idle' },
    { name: '博士', species: 'owl',    kind: 'agent', capability: '文件',   role: '文件检索与归档',         scarf: 'green', status: 'idle' },
    { name: '阿柴', species: 'dog',    kind: 'agent', capability: '系统',   role: '系统运维与清理',         scarf: 'blue',  status: 'idle' },
    { name: '团子', species: 'panda',  kind: 'agent', capability: '应用',   role: '桌面应用操作',           scarf: 'green', status: 'idle' },
    { name: '奶盖', species: 'cat',    kind: 'agent', capability: '网页',   role: '浏览器交互与抓取',       scarf: 'blue',  status: 'idle' },
    { name: '咕呱', species: 'frog',   kind: 'agent', capability: '检索',   role: '全网信息检索',           scarf: 'green', status: 'idle' },
    { name: '白桃', species: 'rabbit', kind: 'emp',   capability: '设计',   role: '视觉设计（人类员工）',   scarf: null,    status: 'idle' },
    { name: '闪',   species: 'bird',   kind: 'agent', capability: '数据',   role: '实时数据监控',           scarf: 'blue',  status: 'idle' }
  ].map((a, i) => ({
    id: 'ag_' + (i + 1),
    ...a,
    tone: ['冷静', '元气', '机械', '严谨', '活泼', '温和'][i % 6],
    skills: [a.capability, '任务编排', '结果复核'],
    boundaries: { can: ['读取沙箱内文件', '生成报告与产物'], cannot: ['删除未标记文件', '修改系统设置'] },
    capacity: ENGINE.CAP_DEFAULT_CAPACITY,
    deskId: DESK_CODES[i],
    createdAt: nowISO(),
    updatedAt: nowISO(),
    builtin: true
  })).map(agentDefaults);

  return {
    office: { name: 'SSP Office', desks: DESK_CODES.map(c => c) },
    agents,
    characters: seedCharacters(agents),
    tasks: [],
    events: [{
      id: randomUUID(),
      at: nowISO(),
      type: 'system',
      text: '办公室开门，8 个工位就绪'
    }]
  };
}

/* 人物（动漫角色）→ 一一映射到 Agent */
const SPRITE_VARIANTS = ['A', 'B', 'C'];
const SPRITE_PALETTES = ['red', 'green', 'blue', 'purple'];

function seedCharacters(agents) {
  const preset = [
    {
      name: '小野', source: '像素冒险岛', variant: 'A', palette: 'red',
      bio: '热血但容易分心，认路全靠直觉，遇到难题会先喊一声再想。',
      catchphrase: '交给我吧！',
      tone: '元气', verbosity: '简短', emoji: true,
      triggers: ['被派活 → 先喊口号，再问一句「从哪开始」', '卡住超过 30 秒 → 主动汇报进度'],
      priority: 8, tools: ['检索', '网页'], constraint: '不擅自删除任何文件'
    },
    {
      name: '阿蓝', source: '像素冒险岛', variant: 'B', palette: 'blue',
      bio: '冷静的副手，说话前先想三秒，习惯把结论放在第一句。',
      catchphrase: '结论先说。',
      tone: '冷静', verbosity: '结构化', emoji: false,
      triggers: ['收到任务 → 先复述一遍目标再动手', '发现风险 → 立即打断并说明'],
      priority: 9, tools: ['文件', '系统'], constraint: '不修改系统设置，只读'
    },
    {
      name: '铁皮', source: '像素冒险岛', variant: 'C', palette: 'green',
      bio: '老式家用机器人，只会照章办事，但从不偷懒。',
      catchphrase: '按流程执行。',
      tone: '机械', verbosity: '清单式', emoji: false,
      triggers: ['每次执行 → 输出 1/2/3 步骤清单', '失败 → 附上报错原文'],
      priority: 5, tools: ['系统', '应用'], constraint: '需要人工确认后才执行删除'
    },
    {
      name: '桃桃', source: '像素冒险岛', variant: 'B', palette: 'purple',
      bio: '话多的情报贩子，喜欢顺手多查两条相关信息。',
      catchphrase: '我顺手还查了点别的。',
      tone: '活泼', verbosity: '详细', emoji: true,
      triggers: ['检索完成 → 额外给两条相关信息', '遇到不确定 → 明确标注置信度'],
      priority: 6, tools: ['网页', '检索'], constraint: '引用必须带来源'
    }
  ];

  return preset.map((p, i) => ({
    id: 'chr_' + (i + 1),
    name: p.name,
    source: p.source,
    agentId: (agents[i] && agents[i].id) || null,
    sprite: { species: (agents[i] && agents[i].species) || 'dog', variant: p.variant, palette: p.palette },
    avatar: null,
    portrait: null,
    transform: { scale: 1, x: 0, y: 0 },
    identity: { bio: p.bio, catchphrase: p.catchphrase },
    style: { tone: p.tone, verbosity: p.verbosity, emoji: p.emoji },
    behavior: { triggers: p.triggers },
    logic: { priority: p.priority, tools: p.tools, constraint: p.constraint },
    createdAt: nowISO(),
    updatedAt: nowISO()
  }));
}


function migrateAgents(db){
  /* 启动时清理僵尸在岗：没有任何在跑任务却还在“专注”的人 */
  try {
    const busyIds = new Set();
    (db.tasks || []).forEach(t => {
      if (t.status === 'running' || t.status === 'queued') {
        (t.participants || [t.agentId]).forEach(id => busyIds.add(id));
      }
    });
    (db.agents || []).forEach(a => {
      if (a.status === 'working' && !busyIds.has(a.id)) {
        a.status = 'idle';
        a.taskDriven = false;
      }
    });
  } catch (e) { /* 迁移失败不阻塞启动 */ }
  db.office = db.office || {};
  db.office.desks = DESK_CODES.slice();
  (db.agents || []).forEach(a => {
    if (a.deskId && !DESK_CODES.includes(a.deskId)) a.deskId = null;
  });
  const used = new Set((db.agents || []).map(a => a.deskId).filter(Boolean));
  (db.agents || []).forEach(a => {
    if (a.deskId) return;
    const free = DESK_CODES.find(c => !used.has(c));
    if (free) { a.deskId = free; used.add(free); }
  });
  const tones = ['冷静','元气','机械','严谨','活泼','温和'];
  const todayKey = localDayKey();
  (db.agents||[]).forEach((a,i)=>{
    if(!a.tone) a.tone = tones[i % tones.length];
    if(!Array.isArray(a.skills)) a.skills = [a.capability, '任务编排', '结果复核'];
    if(!a.boundaries) a.boundaries = { can:['读取沙箱内文件','生成报告与产物'], cannot:['删除未标记文件','修改系统设置'] };
    agentDefaults(a);
    // 跨天：今日完成清零，累计保留
    if (a.todayKey !== todayKey) { a.todayKey = todayKey; a.todayDone = 0; }
  });
  return db;
}

/* 老角色没有 species：按绑定的 Agent 补，避免人物页全部显示成同一只狗。 */
function migrateCharacters(db) {
  let changed = false;
  (db.characters || []).forEach(c => {
    if (!c.sprite) c.sprite = { variant: 'A', palette: 'red' };
    if (!c.sprite.species) {
      const a = (db.agents || []).find(x => x.id === c.agentId);
      c.sprite.species = (a && a.species) || 'dog';
      changed = true;
    }
  });
  return changed;
}

function load() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (db && Array.isArray(db.agents)) {
        // 老数据迁移：补齐新增集合
        let migrated = false;
        if (!Array.isArray(db.characters)) { db.characters = seedCharacters(db.agents); migrated = true; }
        if (!Array.isArray(db.tasks)) { db.tasks = []; migrated = true; }
        if (!Array.isArray(db.events)) { db.events = []; migrated = true; }
        migrateAgents(db);
        if (migrateCharacters(db)) migrated = true;
        if (migrated) save(db);
        return db;
      }
    }
  } catch (e) { /* 损坏则重建 */ }
  const db = seed();
  save(db);
  return db;
}

/* 备份日戳必须在 load() 之前声明：load() 内部可能调 save()→backupDaily()，
   声明在后面会踩 TDZ（Cannot access '_backupDay' before initialization），
   而 save() 的 catch 会把它吞掉——干净数据目录首启永远看不到这条错。 */
let _backupDay = '';
/* ---------------- 单实例锁 ----------------
   整个平台是「单 JSON + 内存为真相」：两个进程写同一份 data 会互相整份覆盖，
   后写者赢、不报错、不审计。启动时抢占 DATA_DIR/.lock，拿不到就退出。
   进程被 kill -9 留下的僵尸锁用 pid 存活探测接管，不会挡住下一次启动。 */
const LOCK_FILE = path.join(DATA_DIR, '.lock');
function acquireDataLock() {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) { /* 交给后面的写入报错 */ }
  try {
    const fd = fs.openSync(LOCK_FILE, 'wx');
    fs.writeSync(fd, String(process.pid));
    fs.closeSync(fd);
    return true;
  } catch (e) {
    if (e.code !== 'EEXIST') {
      console.error('[lock] 无法创建锁文件（' + e.message + '），继续启动');
      return true;
    }
    let holder = 0;
    try { holder = Number(fs.readFileSync(LOCK_FILE, 'utf8').trim()); } catch (e2) { /* 读不到按僵尸处理 */ }
    let alive = false;
    if (holder > 0) { try { process.kill(holder, 0); alive = true; } catch (e3) { alive = false; } }
    if (alive) {
      console.error('[fatal] 数据目录已被进程 ' + holder + ' 占用：' + DATA_DIR);
      console.error('        同一个 data/ 起第二个实例会互相覆盖（后写者赢，不报错）。');
      console.error('        要并行请改 DATA_DIR，例如 DATA_DIR=/tmp/achen-staging node server.js');
      return false;
    }
    try { fs.writeFileSync(LOCK_FILE, String(process.pid)); } catch (e4) { /* 接管失败不阻塞启动 */ }
    return true;
  }
}
function releaseDataLock() {
  try {
    const holder = Number(fs.readFileSync(LOCK_FILE, 'utf8').trim());
    if (holder === process.pid) fs.unlinkSync(LOCK_FILE);
  } catch (e) { /* 锁已不在，忽略 */ }
}
if (!acquireDataLock()) process.exit(1);
// 初始化平台库也会写盘，必须在取得该目录的进程锁后执行。
const MARVIS = require('./marvis/api');
process.on('exit', () => { try { releaseDataLock(); } catch (e) { /* 退出路径不抛 */ } });
let DB = null;
DB = load();
const SANDBOX_ROOT = ENGINE.ensureSandbox(DATA_DIR);
const writeReport = ENGINE.makeReportWriter(DATA_DIR);

function save(db) {
  DB = db || DB;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const body = JSON.stringify(DB, null, 2);
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, DATA_FILE);          // 原子替换，写一半断电不会毁库
    backupDaily(body);
  } catch (e) {
    console.error('[db] 写入失败', e.message);
  }
}

function backupDaily(body) {
  const day = localDayKey();
  if (_backupDay === day) return;
  _backupDay = day;
  try {
    const dir = path.join(DATA_DIR, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'db-' + day + '.json'), body);
    const files = fs.readdirSync(dir).filter(f => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    files.slice(0, Math.max(0, files.length - 7)).forEach(f => {
      try { fs.unlinkSync(path.join(dir, f)); } catch (e) {}
    });
  } catch (e) { /* 备份失败不影响主流程 */ }
}

function logEvent(type, text, extra) {
  DB.events.unshift({
    id: randomUUID(),
    at: nowISO(),
    type,
    text,
    ...(extra || {})
  });
  DB.events = DB.events.slice(0, 200);
}

function publicState(me) {
  return {
    office: DB.office,
    agents: DB.agents,
    characters: DB.characters || [],
    tasks: DB.tasks,
    metrics: managementMetrics(),
    events: DB.events.slice(0, 40),
    serverTime: nowISO(),
    me: me ? { id: me.id, name: me.name, email: me.email, role: me.role } : null
  };
}

/* ------------------------------------------------------------------
   人物（动漫角色）CRUD
------------------------------------------------------------------ */
function strArr(v, maxItems, maxLen) {
  if (!Array.isArray(v)) return [];
  return v.map(x => str(x, maxLen || 60)).filter(Boolean).slice(0, maxItems || 8);
}

function createCharacter(payload) {
  const name = str(payload.name, 20);
  if (!name) return { error: '人物名称不能为空' };
  const ch = {
    id: 'chr_' + randomUUID().slice(0, 8),
    name,
    source: str(payload.source, 24) || '原创',
    agentId: str(payload.agentId, 24) || null,
    sprite: {
      species: SPECIES.includes(payload.sprite && payload.sprite.species)
        ? payload.sprite.species
        : (((DB.agents || []).find(a => a.id === (payload.agentId || '')) || {}).species || 'dog'),
      variant: SPRITE_VARIANTS.includes(payload.sprite && payload.sprite.variant) ? payload.sprite.variant : 'A',
      palette: SPRITE_PALETTES.includes(payload.sprite && payload.sprite.palette) ? payload.sprite.palette : 'red'
    },
    avatar: typeof payload.avatar === 'string' ? payload.avatar : null,
    portrait: typeof payload.portrait === 'string' ? payload.portrait : null,
    transform: {
      scale: Math.min(2, Math.max(0.6, Number(payload.transform && payload.transform.scale) || 1)),
      x: Math.min(50, Math.max(-50, Number(payload.transform && payload.transform.x) || 0)),
      y: Math.min(50, Math.max(-50, Number(payload.transform && payload.transform.y) || 0))
    },
    identity: {
      bio: str(payload.identity && payload.identity.bio, 240),
      catchphrase: str(payload.identity && payload.identity.catchphrase, 40)
    },
    style: {
      tone: str(payload.style && payload.style.tone, 12) || '元气',
      verbosity: str(payload.style && payload.style.verbosity, 12) || '简短',
      emoji: !!(payload.style && payload.style.emoji)
    },
    behavior: { triggers: strArr(payload.behavior && payload.behavior.triggers, 8, 80) },
    logic: {
      priority: Math.min(10, Math.max(1, Number(payload.logic && payload.logic.priority) || 5)),
      tools: strArr(payload.logic && payload.logic.tools, 8, 16),
      constraint: str(payload.logic && payload.logic.constraint, 120)
    },
    createdAt: nowISO(),
    updatedAt: nowISO()
  };
  // 一个人物 ↔ 一个 Agent：同一 Agent 只保留一条映射
  if (ch.agentId) (DB.characters || []).forEach(c => { if (c.agentId === ch.agentId) c.agentId = null; });
  DB.characters = DB.characters || [];
  DB.characters.push(ch);
  logEvent('char.create', `新增人物「${name}」`, { charId: ch.id });
  save();
  return { character: ch };
}

function updateCharacter(id, payload) {
  const c = (DB.characters || []).find(x => x.id === id);
  if (!c) return { error: '人物不存在', code: 404 };

  if (payload.name !== undefined) {
    const n = str(payload.name, 20);
    if (!n) return { error: '人物名称不能为空' };
    c.name = n;
  }
  if (payload.source !== undefined) c.source = str(payload.source, 24);
  if (payload.agentId !== undefined) {
    const aid = payload.agentId || null;
    if (aid) (DB.characters || []).forEach(x => { if (x.id !== id && x.agentId === aid) x.agentId = null; });
    c.agentId = aid;
  }
  if (payload.sprite) {
    if (SPECIES.includes(payload.sprite.species)) c.sprite.species = payload.sprite.species;
    if (SPRITE_VARIANTS.includes(payload.sprite.variant)) c.sprite.variant = payload.sprite.variant;
    if (SPRITE_PALETTES.includes(payload.sprite.palette)) c.sprite.palette = payload.sprite.palette;
  }
  if (payload.avatar !== undefined) c.avatar = payload.avatar || null;
  if (payload.portrait !== undefined) c.portrait = payload.portrait || null;
  if (payload.transform) {
    const t = payload.transform;
    c.transform = {
      scale: Math.min(2, Math.max(0.6, Number(t.scale) || 1)),
      x: Math.min(50, Math.max(-50, Number(t.x) || 0)),
      y: Math.min(50, Math.max(-50, Number(t.y) || 0))
    };
  }
  if (payload.identity) {
    c.identity = {
      bio: str(payload.identity.bio, 240),
      catchphrase: str(payload.identity.catchphrase, 40)
    };
  }
  if (payload.style) {
    c.style = {
      tone: str(payload.style.tone, 12) || '元气',
      verbosity: str(payload.style.verbosity, 12) || '简短',
      emoji: !!payload.style.emoji
    };
  }
  if (payload.behavior) c.behavior = { triggers: strArr(payload.behavior.triggers, 8, 80) };
  if (payload.logic) {
    c.logic = {
      priority: Math.min(10, Math.max(1, Number(payload.logic.priority) || 5)),
      tools: strArr(payload.logic.tools, 8, 16),
      constraint: str(payload.logic.constraint, 120)
    };
  }
  c.updatedAt = nowISO();
  logEvent('char.update', `更新人物「${c.name}」的设定`);
  save();
  return { character: c };
}

function deleteCharacter(id) {
  const list = DB.characters || [];
  const idx = list.findIndex(x => x.id === id);
  if (idx < 0) return { error: '人物不存在', code: 404 };
  const [c] = list.splice(idx, 1);
  logEvent('char.delete', `删除人物「${c.name}」`);
  save();
  return { ok: true, removed: c.id };
}

/* ------------------------------------------------------------------
   任务推进（服务端 tick，保证多端一致）
------------------------------------------------------------------ */
/* 旧版假进度 tick 已由 ENGINE_TICK 取代 */


/* ------------------------------------------------------------------
   HTTP 工具
------------------------------------------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function sendJSON(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

/* 压缩缓存：同一文件的 gzip 结果只算一次，文件改动（mtime/size 变化）才重算 */
const GZ_CACHE = new Map();
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt']);
const GZ_MIN = 1024;

function etagOf(buf) {
  return '"' + buf.length.toString(16) + '-' +
    createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"';
}

function gzipOf(file, buf) {
  const hit = GZ_CACHE.get(file);
  if (hit && hit.len === buf.length && hit.etag === etagOf(buf)) return hit.gz;
  const gz = zlib.gzipSync(buf, { level: 9 });
  GZ_CACHE.set(file, { len: buf.length, etag: etagOf(buf), gz });
  return gz;
}

function serveStatic(req, res, urlPath) {
  /* 畸形百分号（例如 /100% 或 /%E0%A4%A）会让 decodeURIComponent 抛 URIError。
     这里必须自己兜住：异常一旦冒到 async 入口外，进程会被 uncaughtException 收走。 */
  let rel;
  try {
    rel = decodeURIComponent(urlPath.split('?')[0]);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('400 bad request');
    return;
  }
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.join(PUB, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUB)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) {
      if (!serveStatic._warned) serveStatic._warned = new Set();
      if (!serveStatic._warned.has(rel)) {
        serveStatic._warned.add(rel);
        console.warn('[static] 404 ' + rel + ' → ' + file + ' (' + err.code + ')');
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 not found');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const etag = etagOf(buf);
    const isHTML = ext === '.html';

    /* HTML 必须每次校验（改版立刻生效）；静态资源用 ETag 强校验，未变则 304 空响应 */
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'ETag': etag,
      'Cache-Control': isHTML ? 'no-cache' : 'public, max-age=0, must-revalidate',
      'Vary': 'Accept-Encoding'
    };

    if (req.headers['if-none-match'] === etag) {
      delete headers['Content-Type'];
      res.writeHead(304, headers);
      res.end();
      return;
    }

    const accepts = String(req.headers['accept-encoding'] || '');
    if (COMPRESSIBLE.has(ext) && buf.length >= GZ_MIN && /\bgzip\b/.test(accepts)) {
      const gz = gzipOf(file, buf);
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = gz.length;
      res.writeHead(200, headers);
      res.end(gz);
      return;
    }

    headers['Content-Length'] = buf.length;
    res.writeHead(200, headers);
    res.end(buf);
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', c => { raw += c; if (raw.length > 4.5e6) req.destroy(); });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

function str(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max || 80);
}

/* ------------------------------------------------------------------
   业务动作
------------------------------------------------------------------ */
function createAgent(payload) {
  const name = str(payload.name, 24);
  if (!name) return { error: '名称不能为空' };

  const species = SPECIES.includes(payload.species) ? payload.species : 'dog';
  const kind = payload.kind === 'emp' ? 'emp' : 'agent';
  const status = STATUSES.includes(payload.status) ? payload.status : 'idle';

  // 工位：指定则占用，未指定则自动找空位
  let deskId = payload.deskId && DESK_CODES.includes(payload.deskId) ? payload.deskId : null;
  if (deskId && DB.agents.some(a => a.deskId === deskId)) deskId = null;
  if (!deskId) deskId = DESK_CODES.find(c => !DB.agents.some(a => a.deskId === c)) || null;

  const agent = {
    id: 'ag_' + randomUUID().slice(0, 8),
    name,
    species,
    kind,
    capability: str(payload.capability, 12) || '通用',
    role: str(payload.role, 48) || (kind === 'emp' ? '员工' : '智能体'),
    scarf: ['red', 'green', 'blue', 'none'].includes(payload.scarf) ? payload.scarf : 'none',
    status,
    deskId,
    createdAt: nowISO(),
    updatedAt: nowISO(),
    builtin: false
  };
  normalizeAgentInput(payload, agent);
  agentDefaults(agent);
  DB.agents.push(agent);
  logEvent('agent.create', `新增${kind === 'emp' ? '员工' : 'Agent'}「${name}」`, { agentId: agent.id });
  save();
  return { agent };
}

function updateAgent(id, payload) {
  const a = DB.agents.find(x => x.id === id);
  if (!a) return { error: 'Agent 不存在', code: 404 };

  if (payload.name !== undefined) {
    const n = str(payload.name, 24);
    if (!n) return { error: '名称不能为空' };
    a.name = n;
  }
  if (payload.species !== undefined && SPECIES.includes(payload.species)) a.species = payload.species;
  if (payload.kind !== undefined) a.kind = payload.kind === 'emp' ? 'emp' : 'agent';
  if (payload.capability !== undefined) a.capability = str(payload.capability, 12) || '通用';
  if (payload.role !== undefined) a.role = str(payload.role, 48);
  if (payload.scarf !== undefined && ['red', 'green', 'blue', 'none'].includes(payload.scarf)) a.scarf = payload.scarf;
  if (payload.status !== undefined && STATUSES.includes(payload.status)) a.status = payload.status;
  if (payload.deskId !== undefined) {
    const target = payload.deskId;
    if (target === null || target === '') {
      a.deskId = null;
    } else if (DESK_CODES.includes(target)) {
      const holder = DB.agents.find(x => x.deskId === target && x.id !== a.id);
      if (holder) holder.deskId = a.deskId;   // 交换
      a.deskId = target;
      if (holder) { holder.updatedAt = nowISO(); }
    }
  }
  normalizeAgentInput(payload, a);
  // 关掉工作时段时，把「被时段赶下班」的人拉回来（手动下班的不动）
  if (a.workHours && !a.workHours.on && a.hoursDriven) {
    a.hoursDriven = false;
    if (a.status === 'offline') a.status = 'idle';
  }
  a.updatedAt = nowISO();
  logEvent('agent.update', `更新「${a.name}」的资料`, { agentId: a.id });
  save();
  return { agent: a };
}

function deleteAgent(id) {
  const idx = DB.agents.findIndex(x => x.id === id);
  if (idx < 0) return { error: 'Agent 不存在', code: 404 };
  if (DB.agents.length <= 1) return { error: '至少要留一个 Agent，办公室不能空着', code: 409 };
  const [a] = DB.agents.splice(idx, 1);
  DB.tasks = DB.tasks.filter(t => t.agentId !== id);
  (DB.characters || []).forEach(c => { if (c.agentId === id) c.agentId = null; });
  logEvent('agent.delete', `删除「${a.name}」`, { agentId: id });
  save();
  return { ok: true, removed: a.id };
}

function assignDesk(agentId, deskId) {
  const a = DB.agents.find(x => x.id === agentId);
  if (!a) return { error: 'Agent 不存在', code: 404 };
  if (deskId !== null && !DESK_CODES.includes(deskId)) return { error: '工位不存在' };

  const holder = deskId ? DB.agents.find(x => x.deskId === deskId && x.id !== agentId) : null;
  if (holder) holder.deskId = a.deskId;
  a.deskId = deskId;
  a.updatedAt = nowISO();
  if (holder) holder.updatedAt = nowISO();
  logEvent('assign', `${a.name} ${deskId ? '入驻 ' + deskId + ' 工位' : '离开工位'}`);
  save();
  return { agent: a, swapped: holder ? holder.id : null };
}

function setStatus(agentId, status) {
  if (!STATUSES.includes(status)) return { error: '状态非法' };
  const a = DB.agents.find(x => x.id === agentId);
  if (!a) return { error: 'Agent 不存在', code: 404 };
  a.status = status;
  a.taskDriven = false;          // 手动设定不归引擎管
  a.hoursDriven = false;         // 手动状态优先于工作时段
  a.updatedAt = nowISO();
  save();
  return { agent: a };
}

const TASK_SEEDS = {  调度: ['拆解今天的需求', '统筹一次跨 Agent 协作'],
  文件: ['整理桌面文件', '把截图合成 PDF'],
  系统: ['清理 C 盘垃圾', '关掉后台偷跑的进程'],
  应用: ['打开微信并签到', '批量重命名相册'],
  网页: ['抓取官网首页截图', '比价三件商品'],
  检索: ['找上周那份标书', '汇总五条新闻'],
  设计: ['改一版首页稿', '导出全套切图'],
  数据: ['跑一遍留存漏斗', '监控接口延迟'],
  通用: ['处理一个临时任务']
};

function legacyCreateTask(agentId, title) {
  const a = DB.agents.find(x => x.id === agentId);
  if (!a) return { error: 'Agent 不存在', code: 404 };
  const t = str(title, 40) || (TASK_SEEDS[a.capability] || TASK_SEEDS['通用'])[0];

  // 同一 Agent 只保留一个进行中任务
  DB.tasks = DB.tasks.filter(x => !(x.agentId === agentId && x.status === 'running'));

  const task = {
    id: 'tk_' + randomUUID().slice(0, 8),
    agentId,
    title: t,
    pct: 0,
    status: 'running',
    durationMs: 9000 + Math.round(Math.random() * 6000),
    createdAt: nowISO(),
    createdBy: 'user'
  };
  DB.tasks.unshift(task);
  a.status = 'working';
  a.updatedAt = nowISO();
  logEvent('task.create', `给「${a.name}」派活：${t}`, { agentId, taskId: task.id });
  save();
  return { task, agent: a };
}

function cancelTask(id) {
  const idx = DB.tasks.findIndex(x => x.id === id);
  if (idx < 0) return { error: '任务不存在', code: 404 };
  const [t] = DB.tasks.splice(idx, 1);      // 撤销 = 当作没派过，直接移除
  (t.participants || [t.agentId]).forEach(id => {
    const a = DB.agents.find(x => x.id === id);
    if (!a) return;
    const still = DB.tasks.some(x => (x.participants || [x.agentId]).indexOf(id) >= 0 && (x.status === 'running' || x.status === 'queued'));
    a.status = still ? 'working' : 'idle';
    if (!still) a.taskDriven = false;
    a.updatedAt = nowISO();
  });
  logEvent('task.cancel', `撤销任务「${t.title}」`);
  save();
  return { ok: true, removed: id };
}

/* ------------------------------------------------------------------
   路由
------------------------------------------------------------------ */
/* 安全响应头：所有页面/API 统一加；HTTPS 后再加 HSTS。 */
function applySecurityHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'"
  ].join('; '));
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  if (req.socket && req.socket.encrypted || proto === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

/* ============================================================
   探针（不鉴权、不读库，供反代与监控使用）
   /health  只证明进程活着
   /ready   证明「能干活」：数据目录可写 + 库已加载 + 引擎 tick 新鲜 + 平台存储已就绪
   停机开始时 /ready 立即转 503，让反代先把流量摘走
   ============================================================ */
const BOOT_AT = Date.now();
let SHUTTING_DOWN = false;
let LAST_TICK = Date.now();
let STORE_READY = false;
/* 停机时保持「可连接但 /ready 返回 503」的窗口，给反代/负载均衡留摘流量的时间 */
const PROBE_GRACE_MS = 800;
if (MARVIS && MARVIS.ready && typeof MARVIS.ready.then === 'function') {
  MARVIS.ready.then(() => {
    STORE_READY = true;
    recoverOrphanRunsOnBoot();
  }).catch((e) => {
    STORE_READY = false;
    console.error('[marvis] 数据未就绪，拒绝服务：' + (e && e.message));
  });
}

/**
 * 启动兜底：kill -9 / OOM / 断电不会走 shutdown()，磁盘上会残留 status=running 的僵尸运行。
 * 不清理的话，用户会看到一个「永远在跑、进度不动」的记录。
 * 清理后前端能看到明确的「中断」状态，并走正常的 resume 路径。
 */
function recoverOrphanRunsOnBoot() {
  try {
    const st = MARVIS && MARVIS.store;
    const db = st && st.db;
    if (!db || !Array.isArray(db.runs)) return 0;
    let n = 0;
    db.runs.forEach(r => {
      if (r.status !== 'running' && r.status !== 'cancelling') return;
      r.status = 'failed';
      r.errorCode = 'INTERRUPTED';
      r.error = '上次服务异常退出，运行中断';
      r.endedAt = r.endedAt || nowISO();
      n += 1;
    });
    if (n) {
      st.save();
      LOG.warn('boot.orphan_runs', {
        count: n,
        hint: '上次进程未优雅退出（kill -9 / OOM / 断电），残留的 running 已标记为中断'
      });
    }
    return n;
  } catch (e) {
    LOG.error('boot.orphan_runs_failed', { err: e.message });
    return 0;
  }
}

function dataDirWritable() {
  try {
    fs.accessSync(DATA_DIR, fs.constants.W_OK);
    return true;
  } catch (e) { return false; }
}

/* 降级原因：只说明「哪个 provider 未配置」这类配置事实，
   不输出密钥内容、不输出来源路径以外的细节。用于运维定位，不参与 503 判定。 */
function degradeReasons() {
  const out = [];
  try {
    const s = (MARVIS && typeof MARVIS.secretsSummary === 'function') ? MARVIS.secretsSummary() : null;
    if (!s) return out;
    if (s.zhipu && !s.zhipu.configured) {
      out.push({ code: 'model.zhipu', message: 'zhipu 未配置密钥，该模型不会被路由' });
    }
    if (s.workbuddy && !s.workbuddy.configured) {
      out.push({ code: 'model.workbuddy', message: 'workbuddy 未配置密钥，该模型不会被路由' });
    }
    if (s.legacyFilePresent) {
      out.push({ code: 'secrets.legacy_file', message: '密钥仍在 config/marvis.secrets.json，建议迁移到环境变量并删除该文件' });
    }
  } catch (e) {
    /* 诊断本身失败不应影响就绪判定 */
  }
  return out;
}

function probeState() {
  const tickAgeMs = Date.now() - LAST_TICK;
  const checks = {
    dataDir: dataDirWritable(),
    database: Boolean(DB && Array.isArray(DB.agents) && Array.isArray(DB.tasks)),
    engine: tickAgeMs < Math.max(5000, ENGINE_TICK * 5),
    platformStore: STORE_READY
  };
  return { ok: !SHUTTING_DOWN && Object.values(checks).every(Boolean), checks, tickAgeMs };
}

function sendProbe(res, isReady) {
  const st = probeState();
  const uptimeSec = Math.round((Date.now() - BOOT_AT) / 1000);
  /* 注意：缺密钥属于「能跑但降级」，不返回 503。
     一旦用 503 表达，反代会把仍然可用的服务摘掉，本地 mock 兜底反而失效。 */
  const degraded = isReady ? degradeReasons() : [];
  const statusText = SHUTTING_DOWN
    ? 'shutting_down'
    : (st.ok ? (degraded.length ? 'degraded' : 'ok') : 'degraded');
  const body = isReady
    ? {
        status: statusText,
        checks: st.checks,
        degraded,
        tickAgeMs: st.tickAgeMs,
        uptimeSec
      }
    : { status: SHUTTING_DOWN ? 'shutting_down' : 'ok', uptimeSec };
  const payload = Buffer.from(JSON.stringify(body));
  res.writeHead(isReady ? (st.ok ? 200 : 503) : 200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(payload.length),
    'Cache-Control': 'no-store'
  });
  res.end(payload);
}

async function handleRequest(req, res) {
  applySecurityHeaders(req, res);
  // 挂 requestId 与耗时统计；响应结束时写一条汇总（静态资源成功请求不记）
  LOG.attachRequest(req, res, { ip: LOG.clientIp(req) });
  const url = req.url || '/';
  const localPort = req.socket && req.socket.localPort;
  const isOfficePort = Boolean(OFFICE_PORT && localPort === OFFICE_PORT);

  /* 探针必须在鉴权之前：监控与反代不会带会话 Cookie。
     按 pathname 判定，忽略查询串（/health?ts=1 也应命中）。 */
  const probePath = url.split('?')[0];
  if (probePath === '/health' || probePath === '/ready') {
    return sendProbe(res, probePath === '/ready');
  }

  /* 限流在业务分发之前：超限请求不消耗任何业务资源，也不触碰数据层。
     取不到用户（匿名 / 开放 API）时退化为纯 IP 限流，不会放行。 */
  if (probePath.startsWith('/api/')) {
    let uid = null;
    try {
      await MARVIS.ready;
      const u = MARVIS.sessionUser(req);
      if (u) { uid = u.id; req.marvisUserId = uid; }
    } catch (e) {
      LOG.warn('ratelimit.identity_failed', { requestId: req.requestId, err: e.message });
    }
    const gate = RL.check({
      method: req.method,
      pathname: probePath,
      userId: uid,
      ip: LOG.clientIp(req)
    });
    if (!gate.ok) {
      const body = Buffer.from(JSON.stringify({
        error: '操作过于频繁，请稍后再试',
        code: 'RATE_LIMITED',
        rule: gate.rule,
        scope: gate.scope
      }));
      res.writeHead(429, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'Retry-After': String(gate.retryAfterSec)
      });
      LOG.warn('rate.limited', {
        requestId: req.requestId, userId: uid, ip: LOG.clientIp(req),
        rule: gate.rule, scope: gate.scope, path: probePath, retryAfterSec: gate.retryAfterSec
      });
      return res.end(body);
    }
  }

  // marvis 平台：模型、Agent、运行、体育工具、扩展
  if (url.startsWith('/api/marvis/') || url.startsWith('/api/v1/')) {
    return MARVIS.handle(req, res, url, { readBody, sendJSON });
  }
  if (url === '/marvis' || url === '/marvis/') {
    res.writeHead(302, { Location: '/marvis.html' });
    return res.end();
  }
  if (url === '/office' || url === '/office/') {
    res.writeHead(302, { Location: '/office.html' });
    return res.end();
  }

  /* 旧工位页面与旧 API 共用 marvis 的登录态；未登录不再直接露出后台 */
  const pathOnly = url.split('?')[0];
  if (isOfficePort && (pathOnly === '/' || pathOnly === '/index.html')) {
    res.writeHead(302, { Location: '/office.html' });
    return res.end();
  }
  if (pathOnly === '/studio' || pathOnly === '/studio/') {
    return serveStatic(req, res, '/studio.html');
  }
  if (pathOnly === '/workbench' || pathOnly === '/workbench/') {
    return serveStatic(req, res, '/workbench.html');
  }
  if ((pathOnly === '/' || pathOnly === '/gym' || pathOnly === '/gym/') && !isOfficePort) {
    await MARVIS.ready;
    const pageUser = MARVIS.sessionUser(req);
    if (pageUser && pageUser.role === 'member') {
      res.writeHead(302, { Location: '/workbench' });
      return res.end();
    }
  }
  if (pathOnly === '/gym' || pathOnly === '/gym/') {
    return serveStatic(req, res, '/index.html');
  }
  if (['/office.html', '/admin.html', '/characters.html'].includes(pathOnly)) {
    await MARVIS.ready;
    const pageUser = MARVIS.sessionUser(req);
    if (!pageUser) {
      res.writeHead(302, { Location: '/marvis.html' });
      return res.end();
    }
    /* 后台管理只对可写角色开放；viewer/member 不进入旧工位后台。 */
    if (pageUser.role === 'member') {
      res.writeHead(302, { Location: '/workbench' });
      return res.end();
    }
    if ((pathOnly === '/admin.html' || pathOnly === '/characters.html') && pageUser.role === 'viewer') {
      res.writeHead(302, { Location: '/' });
      return res.end();
    }
  }

  if (!url.startsWith('/api/')) return serveStatic(req, res, url);

  const parts = url.split('?')[0].split('/').filter(Boolean); // ['api', ...]
  const method = req.method || 'GET';

  try {
    /* 旧 /api/* 不再匿名开放：GET 需登录；写操作需 owner/developer；reset 仅 owner。 */
    await MARVIS.ready;
    const legacyUser = MARVIS.sessionUser(req);
    if (!legacyUser) return sendJSON(res, 401, { error: '未登录或会话已过期' });
    if (legacyUser.role === 'member') return sendJSON(res, 403, { error: '学员无权访问办公工位' });
    if (method !== 'GET' && method !== 'HEAD' && !MARVIS.canWrite(legacyUser)) {
      return sendJSON(res, 403, { error: '只读角色不能修改工位数据' });
    }
    if (parts[1] === 'reset' && method === 'POST' && legacyUser.role !== 'owner') {
      return sendJSON(res, 403, { error: '仅 owner 可恢复演示数据' });
    }
    // GET /api/state
    if (parts[1] === 'state' && method === 'GET') return sendJSON(res, 200, publicState(legacyUser));

    if (parts[1] === 'meta' && method === 'GET') {
      return sendJSON(res, 200, {
        species: SPECIES, desks: DESK_CODES, statuses: STATUSES,
        tones: TONES, verbosities: VERBOSITIES, tools: TOOL_KEYS,
        models: MODELS, autonomy: AUTONOMY, handoff: HANDOFF, stepMs: STEP_MS
      });
    }

    // /api/agents
    if (parts[1] === 'agents') {
      const id = parts[2];
      if (method === 'GET' && !id) return sendJSON(res, 200, { agents: DB.agents });
      if (method === 'POST' && !id) {
        const out = createAgent(await readBody(req));
        if (out.error) return sendJSON(res, 400, out);
        return sendJSON(res, 201, out);
      }
      if ((method === 'PATCH' || method === 'PUT') && id) {
        const out = updateAgent(id, await readBody(req));
        if (out.error) return sendJSON(res, out.code || 400, out);
        return sendJSON(res, 200, out);
      }
      if (method === 'DELETE' && id) {
        const out = deleteAgent(id);
        if (out.error) return sendJSON(res, out.code || 400, out);
        return sendJSON(res, 200, out);
      }
    }

    // /api/characters
    if (parts[1] === 'characters') {
      const id = parts[2];
      if (method === 'GET' && !id) return sendJSON(res, 200, { characters: DB.characters || [] });
      if (method === 'POST' && !id) {
        const out = createCharacter(await readBody(req));
        if (out.error) return sendJSON(res, 400, out);
        return sendJSON(res, 201, out);
      }
      if ((method === 'PATCH' || method === 'PUT') && id) {
        const out = updateCharacter(id, await readBody(req));
        if (out.error) return sendJSON(res, out.code || 400, out);
        return sendJSON(res, 200, out);
      }
      if (method === 'DELETE' && id) {
        const out = deleteCharacter(id);
        if (out.error) return sendJSON(res, out.code || 400, out);
        return sendJSON(res, 200, out);
      }
    }

    // POST /api/assign
    if (parts[1] === 'assign' && method === 'POST') {
      const b = await readBody(req);
      const out = assignDesk(b.agentId, b.deskId === null ? null : str(b.deskId, 4));
      if (out.error) return sendJSON(res, out.code || 400, out);
      return sendJSON(res, 200, out);
    }

    // POST /api/status
    if (parts[1] === 'status' && method === 'POST') {
      const b = await readBody(req);
      const out = setStatus(b.agentId, b.status);
      if (out.error) return sendJSON(res, out.code || 400, out);
      return sendJSON(res, 200, out);
    }

    // /api/tasks
    if (parts[1] === 'tasks') {
      if (method === 'POST') {
        const b = await readBody(req);
        const out = createTask(b.agentId, b.title, { confirmed: b.confirmed === true });
        if (out.error) return sendJSON(res, out.code || 400, out);
        return sendJSON(res, 201, out);
      }
      if (parts[3] === 'retry' && method === 'POST') {
        const out = retryTask(parts[2]);
        if (out.error) return sendJSON(res, out.code || 400, out);
        return sendJSON(res, 200, out);
      }
      if (method === 'DELETE' && parts[2]) {
        const out = cancelTask(parts[2]);
        if (out.error) return sendJSON(res, out.code || 400, out);
        return sendJSON(res, 200, out);
      }
      if (method === 'GET') return sendJSON(res, 200, { tasks: DB.tasks });
    }

    // POST /api/reset  恢复种子数据
    if (parts[1] === 'reset' && method === 'POST') {
      DB = seed();
      save();
      return sendJSON(res, 200, publicState(legacyUser));
    }

    return sendJSON(res, 404, { error: 'not found' });
  } catch (e) {
    console.error('[api]', e);
    return sendJSON(res, 500, { error: e.message });
  }
}

/* 请求入口兜底：handleRequest 是 async，任何未捕获异常都会变成 rejected promise。
   http.createServer 不接收 promise，Node 会把它升级为 uncaughtException → shutdown，
   于是一条匿名的畸形 URL 就能让整站停摆。这里统一转成 500，进程继续服务。 */
function safeHandler(req, res) {
  return Promise.resolve(handleRequest(req, res)).catch(err => {
    try { LOG.error('request.unhandled', { requestId: req.requestId, err: err && err.message }); } catch (e) { /* 日志失败不二次抛 */ }
    if (res.headersSent) { try { res.end(); } catch (e) { /* 连接已断开 */ } return; }
    try {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: '服务器内部错误' }));
    } catch (e) { /* 连接已断开 */ }
  });
}
const server = http.createServer(safeHandler);
server.listen(PORT, HOST, () => {
  const boundPort = server.address().port;
  console.log(`\n  Achen AgentPlatform 已启动`);
  console.log(`  智能体团队  http://localhost:${boundPort}/studio`);
  console.log(`  学员工作台  http://localhost:${boundPort}/workbench`);
  console.log(`  健身工位  http://localhost:${boundPort}/gym`);
  console.log(`  后台管理  http://localhost:${boundPort}/admin.html`);
  console.log(`  数据文件  ${DATA_FILE}\n`);
});

let officeServer = null;
if (OFFICE_PORT && OFFICE_PORT !== PORT) {
  officeServer = http.createServer(safeHandler);
  officeServer.on('error', err => {
    console.error(`[office] 无法监听 ${OFFICE_PORT}: ${err.message}`);
  });
  officeServer.listen(OFFICE_PORT, HOST, () => {
    console.log(`  办公工位  http://localhost:${OFFICE_PORT}/office.html`);
    console.log(`  工位切换  http://localhost:${OFFICE_PORT}/gym\n`);
  });
}

/* ============================================================
   二期：执行引擎 + Agent 扩展字段 + 管理视图指标
   ============================================================ */
function normalizeAgentInput(payload, base) {
  const out = {};
  const boolOf = v => v === true || v === 1 || v === '1' || v === 'true';
  const numOf = (v, def, min, max) => {
    const n = Number(v);
    if (!isFinite(n)) return def;
    return Math.min(max, Math.max(min, n));
  };

  if (payload.tone !== undefined) out.tone = str(payload.tone, 12) || '冷静';
  if (payload.skills !== undefined) {
    const arr = Array.isArray(payload.skills) ? payload.skills : String(payload.skills).split(/[,，、]/);
    const seen = new Set();
    out.skills = arr.map(x => str(x, 14)).filter(x => x && !seen.has(x) && seen.add(x)).slice(0, 8);
  }
  if (payload.boundaries !== undefined) {
    const b = payload.boundaries || {};
    out.boundaries = {
      can: strArr(b.can, 8, 40).filter((x, i, a) => a.indexOf(x) === i),
      cannot: strArr(b.cannot, 4, 40).filter((x, i, a) => a.indexOf(x) === i)
    };
  }
  if (payload.capacity !== undefined) out.capacity = Math.round(numOf(payload.capacity, 3, 1, 8));

  /* —— 单 Agent 档案：人格 —— */
  if (payload.bio !== undefined) out.bio = str(payload.bio, 180);
  if (payload.greeting !== undefined) out.greeting = str(payload.greeting, 48);
  if (payload.addressAs !== undefined) out.addressAs = str(payload.addressAs, 12) || '你';
  if (payload.verbosity !== undefined && VERBOSITIES.includes(payload.verbosity)) out.verbosity = payload.verbosity;
  if (payload.emoji !== undefined) out.emoji = boolOf(payload.emoji);

  /* —— 能力 —— */
  if (payload.tools !== undefined) {
    const arr = Array.isArray(payload.tools) ? payload.tools : [];
    out.tools = arr.map(x => str(x, 8)).filter(x => TOOL_KEYS.includes(x)).slice(0, TOOL_KEYS.length);
  }
  if (payload.speed !== undefined) out.speed = Math.round(numOf(payload.speed, 1, 0.5, 2) * 10) / 10;
  if (payload.autonomy !== undefined && AUTONOMY.includes(payload.autonomy)) out.autonomy = payload.autonomy;

  /* —— 边界与运行 —— */
  if (payload.requireApproval !== undefined) out.requireApproval = boolOf(payload.requireApproval);
  if (payload.maxRuntime !== undefined) out.maxRuntime = Math.round(numOf(payload.maxRuntime, 0, 0, 3600));
  if (payload.retries !== undefined) out.retries = Math.round(numOf(payload.retries, 0, 0, 3));
  if (payload.workHours !== undefined) {
    const w = payload.workHours || {};
    const ok = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
    out.workHours = {
      on: boolOf(w.on),
      start: ok(w.start) ? w.start : ((base && base.workHours && base.workHours.start) || '09:30'),
      end: ok(w.end) ? w.end : ((base && base.workHours && base.workHours.end) || '19:00')
    };
  }
  if (payload.model !== undefined && MODELS.includes(payload.model)) out.model = payload.model;
  if (payload.temperature !== undefined) out.temperature = Math.round(numOf(payload.temperature, 0.4, 0, 1) * 10) / 10;
  if (payload.maxTokens !== undefined) out.maxTokens = Math.round(numOf(payload.maxTokens, 2048, 256, 8192));
  if (payload.handoffPolicy !== undefined && HANDOFF.includes(payload.handoffPolicy)) out.handoffPolicy = payload.handoffPolicy;

  return base ? Object.assign(base, out) : out;
}

/* ---------- 真实执行：任务 = 步骤序列 ---------- */
const STEP_MS = 720;

function createTask(agentId, title, opts) {
  opts = opts || {};
  const a = DB.agents.find(x => x.id === agentId);
  if (!a) return { error: 'Agent 不存在', code: 404 };

  const t = str(title, 40) || (TASK_SEEDS[a.capability] || TASK_SEEDS['通用'])[0];

  /* 边界禁区：写进「不做」的词，命中就不派发（真实拦截，不是文案） */
  const hit = ((a.boundaries && a.boundaries.cannot) || []).find(w => w && t.indexOf(w) >= 0);
  if (hit) {
    return {
      error: '「' + a.name + '」的边界里写了不做「' + hit + '」，这条没有派发',
      code: 403, blockedBy: 'boundary'
    };
  }

  /* 工具权限：开了工具清单、但没有这类工具，就不接这个活 */
  const CAP_TOOL = { 文件: '文件', 系统: '系统', 应用: '应用', 网页: '网页', 检索: '检索', 数据: '数据', 设计: '设计', 调度: '通知' };
  const needTool = CAP_TOOL[a.capability];
  if (needTool && Array.isArray(a.tools) && a.tools.length && !a.tools.includes(needTool)) {
    return {
      error: '「' + a.name + '」没有开启「' + needTool + '」工具，做不了这类任务',
      code: 403, blockedBy: 'tool'
    };
  }

  const busy = DB.tasks.find(x => x.agentId === agentId && x.status === 'running');
  const pending = DB.tasks.filter(x => x.agentId === agentId && x.status === 'queued').length;
  const cap = a.capacity || ENGINE.CAP_DEFAULT_CAPACITY;
  if (pending >= cap) return { error: a.name + ' 的队列已满（' + pending + '/' + cap + '）', code: 409 };

  /* 任务链：主责做自己的段，按意图交接给下一个能力；能分给谁就分给谁 */
  const caps = DB.agents.map(x => x.capability);
  const chain = ENGINE.buildChain(a.capability, t, caps);
  // 只做本段：不把后续段落派给同事
  const chainSteps = a.handoffPolicy === 'solo' ? chain.steps.filter(st => st.seg === 0) : chain.steps;
  const participants = [a.id];
  const steps = [];
  chainSteps.forEach(st => {
    const owner = st.cap === a.capability ? a : DB.agents.find(x => x.capability === st.cap);
    if (!owner) return;
    if (!participants.includes(owner.id)) participants.push(owner.id);
    steps.push(Object.assign({}, st, {
      assignee: owner.id,
      assigneeName: owner.name,
      assigneeCap: owner.capability
    }));
  });
  if (!steps.length) return { error: '这条任务没有可执行的步骤' };
  steps.forEach((st, i) => { st.idx = i; });

  const teamName = participants.map(id => (DB.agents.find(x => x.id === id) || {}).name).filter(Boolean).join(' → ');
  const risky = a.requireApproval && a.autonomy !== 'high' && /删除|清空|覆盖|格式化|发布|上线|付款|转账|外发|卸载/.test(t);
  const lowGate = a.autonomy === 'low';
  const needHandoff = a.handoffPolicy === 'ask' && participants.length > 1;

  /* 人工确认：需要时先返回预览，不带 confirmed 不落任务 */
  if (!opts.confirmed && (lowGate || risky || needHandoff)) {
    return {
      error: '需要你确认后才会开始',
      code: 428,
      needsApproval: true,
      approval: {
        agentId: agentId,
        name: a.name,
        title: t,
        kind: lowGate ? 'autonomy' : risky ? 'risky' : 'handoff',
        team: teamName,
        steps: steps.length
      }
    };
  }

  const task = {
    id: 'tk_' + randomUUID().slice(0, 8),
    agentId,
    agentName: a.name,
    agentRole: a.role,
    title: t,
    capability: a.capability,
    participants: participants,
    segments: a.handoffPolicy === 'solo' ? [a.capability] : chain.segments.map(x => x.capability),
    teamName: teamName,
    pct: 0,
    status: busy ? 'queued' : 'running',
    steps,
    doneCount: 0,
    stepRunning: false,
    createdAt: nowISO(),
    runStartedAt: busy ? null : nowISO(),
    createdBy: 'user',
    durationMs: steps.reduce((sum, st) => {
      const o = DB.agents.find(x => x.id === st.assignee);
      return sum + STEP_MS / ((o && o.speed) || 1);
    }, 0),
    retriesUsed: 0
  };
  DB.tasks.unshift(task);
  if (!busy) a.status = 'working';
  a.updatedAt = nowISO();
  a.lastActiveAt = nowISO();
  logEvent('task.create', '给「' + a.name + '」派活：' + t + (busy ? '（排队中）' : '（' + steps.length + ' 个步骤）'), { agentId, taskId: task.id });
  if (task.participants.length > 1) {
    logEvent('task.chain', '「' + t + '」拆成 ' + task.segments.length + ' 段：' + task.teamName, { agentId, taskId: task.id });
  }
  save();
  return { task, agent: a };
}

const MAX_TASKS = 60;
const ENGINE_TICK = 240;

/* —— 单 Agent 设置如何影响执行 —— */
function stepMsOf(agentId) {
  const a = DB.agents.find(x => x.id === agentId);
  return Math.round(STEP_MS / ((a && a.speed) || 1));
}
function minutesOf(hhmm) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
function inWorkHours(a, d) {
  const w = a.workHours;
  if (!w || !w.on) return true;
  const s = minutesOf(w.start), e = minutesOf(w.end);
  if (s == null || e == null || s === e) return true;
  const cur = d.getHours() * 60 + d.getMinutes();
  return s < e ? (cur >= s && cur < e) : (cur >= s || cur < e);
}
function bumpStat(ag, ok) {
  if (!ag) return;
  const key = localDayKey();
  if (ag.todayKey !== key) { ag.todayKey = key; ag.todayDone = 0; }
  if (ok) {
    ag.todayDone = (ag.todayDone || 0) + 1;
    ag.totalDone = (ag.totalDone || 0) + 1;
  } else {
    ag.totalFailed = (ag.totalFailed || 0) + 1;
  }
  ag.lastActiveAt = nowISO();
}

const TICK_TIMER = setInterval(() => {
  LAST_TICK = Date.now();
  let dirty = false;

  // 自愈：被任务点亮、却已经没有任务的人，拉回待命（避免僵尸“专注”状态）
  const busyIds = new Set();
  (DB.tasks || []).forEach(t => {
    if (t.status === 'running' || t.status === 'queued') {
      (t.participants || [t.agentId]).forEach(id => busyIds.add(id));
    }
  });
  (DB.agents || []).forEach(a => {
    if (a.status === 'working' && a.taskDriven && !busyIds.has(a.id)) {
      a.status = 'idle';
      a.taskDriven = false;
      a.updatedAt = nowISO();
      dirty = true;
    }
  });

  // 工作时段：开启后，非工作时段自动下班，回到时段内自动上工（有任务的人不动）
  const nowD = new Date();
  const dayKey = localDayKey(nowD);
  (DB.agents || []).forEach(a => {
    if (a.todayKey !== dayKey) { a.todayKey = dayKey; a.todayDone = 0; dirty = true; }
    if (!a.workHours || !a.workHours.on) return;
    const open = inWorkHours(a, nowD);
    if (!open && !busyIds.has(a.id) && a.status !== 'offline' && a.status !== 'break') {
      a.status = 'offline';
      a.hoursDriven = true;
      a.updatedAt = nowISO();
      dirty = true;
    } else if (open && a.hoursDriven) {
      a.status = 'idle';
      a.hoursDriven = false;
      a.updatedAt = nowISO();
      dirty = true;
    }
  });

  // 空闲 Agent 领取队列中最久的一条
  // 规则：offline（下班）的人不领活——否则「让 TA 下班」会在下一个 tick 被队列任务强行拉回上班。
  //       break（休息）仍可领活：休息是临时离座，批量派活时不应把任务卡死。
  DB.agents.forEach(ag => {
    if (ag.status === 'offline') {
      /* 留个可观测痕迹：任务不会消失，只是等人回来。
         用任务上的标记去重，避免每 240ms 刷一条事件。 */
      const waiting = DB.tasks.find(t => t.agentId === ag.id && t.status === 'queued' && !t.waitOffline);
      if (waiting) {
        waiting.waitOffline = true;
        logEvent('task.wait', '「' + waiting.title + '」等待 ' + ag.name + ' 上班后执行', { agentId: ag.id, taskId: waiting.id });
        dirty = true;
      }
      return;
    }
    const running = DB.tasks.some(t => t.agentId === ag.id && t.status === 'running');
    if (running) return;
    const next = DB.tasks.filter(t => t.agentId === ag.id && t.status === 'queued')
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))[0];
    if (!next) return;
    next.status = 'running';
    next.pct = 0;
    next.runStartedAt = nowISO();
    next.doneCount = 0;
    next.waitOffline = false;
    next.steps.forEach(st => { st.status = 'pending'; st.detail = ''; st.startedAt = null; st.endedAt = null; });
    ag.status = 'working';
    ag.updatedAt = nowISO();
    logEvent('task.start', '「' + next.title + '」从队列开始执行', { agentId: ag.id, taskId: next.id });
    dirty = true;
  });

  (DB.tasks || []).forEach(task => {
    if (task.status !== 'running') {
      /* queued 是「在等人」，不是「待回收」：不参与 180s 老化删除，
         否则一旦 Agent 下班/离线，排队任务会被静默清掉。 */
      if (task.status === 'queued') { task.holdMs = 0; return; }
      task.holdMs = (task.holdMs || 0) + ENGINE_TICK;
      if (task.holdMs > 180000) { task.remove = true; dirty = true; }
      return;
    }
    // 单任务时限：只对开启了「最长执行时间」的 Agent 生效
    const agOwner = DB.agents.find(x => x.id === task.agentId);
    if (agOwner && agOwner.maxRuntime > 0 && task.runStartedAt) {
      const maxMs = agOwner.maxRuntime * 1000;
      if (Date.now() - new Date(task.runStartedAt).getTime() > maxMs) {
        const rs = task.steps.find(s => s.status === 'running');
        if (rs) {
          rs.status = 'failed';
          rs.detail = '超过单任务时限 ' + agOwner.maxRuntime + 's';
          rs.endedAt = Date.now();
        }
        task.status = 'failed';
        task.failAt = nowISO();
        task.failReason = 'timeout · 超过 ' + agOwner.maxRuntime + 's';
        (task.participants || [task.agentId]).forEach(id => {
          const ag = DB.agents.find(x => x.id === id);
          if (ag) { ag.status = 'idle'; ag.taskDriven = false; ag.updatedAt = nowISO(); }
        });
        bumpStat(agOwner, false);
        logEvent('task.fail', '「' + task.title + '」超时（' + agOwner.maxRuntime + 's），已停止', { agentId: task.agentId, taskId: task.id });
        dirty = true;
        return;
      }
    }

    const cur = task.steps.find(s => s.status === 'running');

    if (cur) {
      if (Date.now() - cur.startedAt >= stepMsOf(cur.assignee)) {
        const res = task._lastRes || { ok: true, detail: '' };

        // 失败自动重试（按该 Agent 设置的次数）
        const curOwner = DB.agents.find(x => x.id === cur.assignee);
        const maxRetry = (curOwner && curOwner.retries) || 0;
        if (!res.ok && (task.retriesUsed || 0) < maxRetry) {
          task.retriesUsed = (task.retriesUsed || 0) + 1;
          cur.status = 'pending';
          cur.startedAt = null;
          cur.endedAt = null;
          cur.detail = '';
          task._lastRes = null;
          task.stepRunning = false;
          logEvent('task.retry', '「' + task.title + '」在「' + cur.label + '」失败，自动重试 ' + task.retriesUsed + '/' + maxRetry, { agentId: task.agentId, taskId: task.id });
          dirty = true;
          return;
        }

        cur.status = res.ok ? 'done' : 'failed';
        cur.detail = res.detail || '';
        cur.endedAt = Date.now();
        cur.ms = cur.endedAt - cur.startedAt;
        task.stepRunning = false;
        task._lastRes = null;
        task._lastDetail = cur.detail;
        if (res.ok) task.doneCount++;
        task.pct = Math.round(task.doneCount / task.steps.length * 100);
        dirty = true;

        if (!res.ok) {
          task.status = 'failed';
          task.failAt = nowISO();
          task.failReason = res.fail || 'step-failed';
          (task.participants || [task.agentId]).forEach(id => {
            const ag = DB.agents.find(x => x.id === id);
            if (ag) { ag.status = 'idle'; ag.taskDriven = false; ag.updatedAt = nowISO(); }
          });
          bumpStat(agOwner, false);
          logEvent('task.fail', '「' + task.title + '」在「' + cur.label + '」失败：' + res.detail, { agentId: task.agentId, taskId: task.id });
        }
      }
      return;
    }

    const next = task.steps.find(s => s.status === 'pending');
    if (!next) {
      task.status = 'done';
      task.pct = 100;
      task.doneAt = nowISO();
      (task.participants || [task.agentId]).forEach(id => {
        const ag = DB.agents.find(x => x.id === id);
        if (!ag) return;
        ag.status = 'idle';
        ag.updatedAt = nowISO();
        ag.taskDriven = false;
        ag.lastActiveAt = nowISO();
        if (id === task.agentId) bumpStat(ag, true);
      });
      logEvent('done', '「' + task.title + '」完成，' + task.steps.length + ' 个步骤全部执行', { agentId: task.agentId, taskId: task.id });
      dirty = true;
      return;
    }

    /* 换段：交接给下一位，释放上一位 */
    const owner = DB.agents.find(x => x.id === next.assignee);
    if (owner && owner.id !== task._owner) {
      if (task._owner) {
        const prev = DB.agents.find(x => x.id === task._owner);
        const stillBusy = DB.tasks.some(x => x.id !== task.id && x.agentId === task._owner && (x.status === 'running' || x.status === 'queued'));
        if (prev && !stillBusy) { prev.status = 'idle'; prev.taskDriven = false; prev.updatedAt = nowISO(); }
        if (prev) {
          logEvent('task.handoff', prev.name + ' 把「' + task.title + '」交给 ' + next.assigneeName, { agentId: next.assignee, taskId: task.id });
          task.handoffs = (task.handoffs || 0) + 1;
        }
      }
      task._owner = next.assignee;
      if (owner.status !== 'working') { owner.status = 'working'; owner.updatedAt = nowISO(); }
      owner.taskDriven = true;
    }
    if (next.seg > 0 && !task._carry && task._lastDetail) task._carry = task._lastDetail;

    let res;
    try {
      res = ENGINE.runStep(task, next, { root: SANDBOX_ROOT, writeReport });
    } catch (e) {
      res = { ok: false, detail: e.message, fail: 'exception' };
    }
    next.status = 'running';
    next.startedAt = Date.now();
    task._lastRes = res;
    task.stepRunning = true;
    dirty = true;
  });

  const before = (DB.tasks || []).length;
  DB.tasks = (DB.tasks || []).filter(t => !t.remove);
  if (DB.tasks.length > MAX_TASKS) {
    const finished = DB.tasks.filter(t => t.status === 'done' || t.status === 'failed');
    const drop = new Set(finished.slice(MAX_TASKS - 40).map(t => t.id));
    DB.tasks = DB.tasks.filter(t => !drop.has(t.id));
  }
  if (DB.tasks.length !== before) dirty = true;
  if (dirty) save();
}, ENGINE_TICK);

function retryTask(id) {
  const t = DB.tasks.find(x => x.id === id);
  if (!t) return { error: '任务不存在', code: 404 };
  const ag = DB.agents.find(x => x.id === t.agentId);
  const running = DB.tasks.some(x => x.agentId === t.agentId && x.status === 'running');
  t.status = running ? 'queued' : 'running';
  t.pct = 0;
  t.doneCount = 0;
  t.failReason = null;
  t.steps.forEach(st => { st.status = 'pending'; st.detail = ''; st.startedAt = null; st.endedAt = null; });
  if (ag && !running) { ag.status = 'working'; ag.updatedAt = nowISO(); }
  logEvent('task.retry', '重试「' + t.title + '」', { agentId: t.agentId, taskId: t.id });
  save();
  return { ok: true, task: t };
}

/* ---------- 管理视图指标 ---------- */
function managementMetrics() {
  const agents = DB.agents;
  const tasks = DB.tasks || [];
  const capOf = a => a.capacity || ENGINE.CAP_DEFAULT_CAPACITY;

  const load = agents.map(a => {
    const running = tasks.filter(t => t.agentId === a.id && t.status === 'running').length;
    const queued = tasks.filter(t => t.agentId === a.id && t.status === 'queued').length;
    const done = tasks.filter(t => t.agentId === a.id && t.status === 'done').length;
    const failed = tasks.filter(t => t.agentId === a.id && t.status === 'failed').length;
    const cur = tasks.find(t => t.agentId === a.id && t.status === 'running');
    return {
      id: a.id,
      name: a.name,
      role: a.role,
      capability: a.capability,
      status: a.status,
      deskId: a.deskId,
      tone: a.tone,
      skills: a.skills || [],
      capacity: capOf(a),
      running,
      queued,
      done,
      failed,
      loadPct: Math.round((running + queued) / capOf(a) * 100),
      currentTask: cur ? cur.title : null,
      currentStep: cur ? ((cur.steps.find(s => s.status === 'running') || {}).label || null) : null
    };
  });

  const desks = DESK_CODES.map(code => {
    const a = agents.find(x => x.deskId === code);
    return { code, agentId: a ? a.id : null, agentName: a ? a.name : null, status: a ? a.status : 'empty' };
  });

  const flow = {
    queued: tasks.filter(t => t.status === 'queued').length,
    running: tasks.filter(t => t.status === 'running').length,
    done: tasks.filter(t => t.status === 'done').length,
    failed: tasks.filter(t => t.status === 'failed').length
  };

  const used = load.filter(l => l.loadPct > 0);
  const avg = used.length ? Math.round(used.reduce((x, y) => x + y.loadPct, 0) / used.length) : 0;
  const spread = used.length ? Math.max(...used.map(l => l.loadPct)) - Math.min(...used.map(l => l.loadPct)) : 0;

  return {
    load,
    desks,
    flow,
    occupancy: { used: desks.filter(d => d.agentId).length, total: desks.length },
    balance: { avg, spread, uneven: spread >= 60 || load.some(l => l.loadPct >= 100) },
    alerts: load.filter(l => l.loadPct >= 100).map(l => l.name + ' 已满载'),
    stepMs: STEP_MS
  };
}

/* ============================================================
   优雅停机（systemd / pm2 / 容器都必须走这条路）
   顺序：/ready 转 503 → 停引擎 tick → 标记中断并落盘 → 关监听 → 断连接 → 退出
   任何一步失败都不阻断后续步骤；超过 20s 强制退出，避免卡住部署
   ============================================================ */
function markOfficeTasksInterrupted() {
  let n = 0;
  const now = Date.now();
  (DB.tasks || []).forEach(t => {
    if (t.status !== 'running') return;      // queued 保留：重启后会被引擎重新领取
    t.status = 'failed';
    t.failReason = '服务重启，任务中断';
    t.failedAt = now;
    t.endedAt = t.endedAt || now;
    n++;
    (t.participants || [t.agentId]).forEach(id => {
      const a = (DB.agents || []).find(x => x.id === id);
      if (a) { a.status = 'idle'; a.taskDriven = false; a.updatedAt = nowISO(); }
    });
  });
  return n;
}

function markPlatformRunsInterrupted() {
  let n = 0;
  try {
    const st = MARVIS && MARVIS.store;
    const db = st && st.db;
    if (!db || !Array.isArray(db.runs)) return 0;
    db.runs.forEach(r => {
      if (r.status !== 'running' && r.status !== 'cancelling') return;
      r.status = 'failed';
      r.errorCode = 'INTERRUPTED';
      r.error = '服务重启，运行中断';
      r.endedAt = nowISO();
      n++;
    });
    if (n) st.save();
  } catch (e) {
    console.warn('[shutdown] 平台运行收尾失败：' + e.message);
  }
  return n;
}

let shuttingDown = false;
function shutdown(reason, code) {
  if (shuttingDown) return;
  shuttingDown = true;
  SHUTTING_DOWN = true;                      // 探针立刻转 503
  const t0 = Date.now();
  console.log('[shutdown] 收到 ' + reason + '，开始收尾');

  try { clearInterval(TICK_TIMER); } catch (e) { /* 未初始化 */ }

  const force = setTimeout(() => {
    console.error('[shutdown] 超过 20s 未收尾完成，强制退出');
    process.exit(code || 0);
  }, 20000);
  if (force.unref) force.unref();

  try {
    const a = markOfficeTasksInterrupted();
    const b = markPlatformRunsInterrupted();
    save();
    /* 把合并写里还挂着的平台状态落盘，否则进程退出会丢掉最后一个窗口的进度 */
    try { if (MARVIS.store && MARVIS.store.flush) MARVIS.store.flush(); } catch (e) { /* 已在上面 save 过 */ }
    if (a || b) console.log('[shutdown] 标记中断：工位任务 ' + a + ' 个，平台运行 ' + b + ' 个');
  } catch (e) {
    console.error('[shutdown] 落盘失败：' + e.message);
  }

  /* 两段式关闭：先让 /ready 在窗口期内持续返回 503（反代据此摘流量），再真正关监听。
     若顺序反过来，新连接会被直接拒绝，监控只能看到「连不上」而看不到「降级」。 */
  setTimeout(() => {
    [server, officeServer].forEach(s => {
      if (!s) return;
      try { s.close(); } catch (e) { /* 未监听 */ }
      try { if (s.closeIdleConnections) s.closeIdleConnections(); } catch (e) {}
    });
    setTimeout(() => {
      [server, officeServer].forEach(s => {
        try { if (s && s.closeAllConnections) s.closeAllConnections(); } catch (e) {}
      });
      console.log('[shutdown] 完成，用时 ' + (Date.now() - t0) + 'ms');
      process.exit(code || 0);
    }, 400);
  }, PROBE_GRACE_MS);
}

process.on('SIGTERM', () => shutdown('SIGTERM', 0));
process.on('SIGINT', () => shutdown('SIGINT', 0));
/* 请求路径的 rejection 已由 safeHandler 接住；这里兜的是定时器/回调里漏掉的。
   只记录、不退出：一个没人 await 的 promise 不该让正在服务的学员掉线。 */
process.on('unhandledRejection', err => {
  try { LOG.error('unhandledRejection', { err: (err && err.message) || String(err) }); } catch (e) { /* 日志失败不二次抛 */ }
});
/* 未捕获异常属于「状态未知」，快速失败交给 systemd 重启，比带病运行安全 */
process.on('uncaughtException', err => {
  console.error('[fatal] 未捕获异常：' + ((err && err.stack) || err));
  shutdown('uncaughtException', 1);
});
