/* ============================================================
   marvis · 控制面 API
   控制台：/api/marvis/*（会话 + 角色）
   开放 API：/api/v1/*（API Key + 工作区）
   ============================================================ */
'use strict';

const path = require('path');
const crypto = require('crypto');

const { createStore, appendAudit, verifyAudit, nowISO, id, sha256, hashPassword } = require('./store');
const { createOrchestrator } = require('./orchestrator');
const { createTraining } = require('./training');
const { invoke: invokeTool } = require('./sports');
const { METRIC_DEFS } = require('./sports/metrics');
const GATEWAY = require('./models');
const automation = require('./automation');
const studio = require('./studio');
const deepseek = require('./deepseek');

/* 统计固定按北京时间（UTC+8）切日，不依赖服务器系统时区。 */
function localDayKey(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  if (!d || isNaN(d.getTime())) return String(input || '').slice(0, 10);
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  return bj.getUTCFullYear() + '-' + String(bj.getUTCMonth() + 1).padStart(2, '0') + '-' + String(bj.getUTCDate()).padStart(2, '0');
}

/* 平台库的位置与 server.js 的 DATA_DIR 保持一致：设了 DATA_DIR 就跟着走。
   否则「把数据目录挪到 staging」只挪了旧工位库，平台库仍写在代码目录下——
   一份代码挂多份数据这件事会变成假的。 */
const store = createStore(process.env.DATA_DIR
  ? path.join(path.resolve(process.env.DATA_DIR), 'marvis')
  : path.join(__dirname, '..', 'data', 'marvis'));
/* init 之后立刻做一次会话表迁移：明文 token → 哈希，过期会话清理。
   放在 ready 之前完成，任何请求 await ready 时看到的都是迁移后的状态。 */
const ready = store.init({ bootstrap: true }).then(s => {
  try {
    const migrated = migrateSessionStore(s.db);
    if (migrated) {
      s.save();
      console.log('[marvis] 会话表已迁移：' + migrated + ' 条（明文令牌转为哈希 / 清理过期）');
    }
  } catch (e) {
    console.warn('[marvis] 会话迁移失败（不影响启动）：' + e.message);
  }
  return s;
});
const orchestrator = createOrchestrator(store);
const training = createTraining(store);

const COOKIE = 'mv_sid';
const SESSION_HOURS = 12;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;
const LOGIN_BLOCK_MS = 15 * 60 * 1000;
const LOGIN_FAILS = new Map();

function loginKey(req, email) {
  const ra = (req.socket && req.socket.remoteAddress) || '';
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  // 仅信任本机反代（gate）写入的 X-Forwarded-For；否则登录限流会被所有公网请求共享成一个 IP。
  const ip = ((ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1') && xff) ? xff : (ra || 'unknown');
  return ip + '|' + String(email || '').toLowerCase().slice(0, 120);
}

function loginGate(key) {
  const now = Date.now();
  const e = LOGIN_FAILS.get(key);
  if (!e) return { ok: true };
  if (e.blockedUntil && e.blockedUntil > now) {
    return { ok: false, retryAfter: Math.ceil((e.blockedUntil - now) / 1000) };
  }
  if (now - e.firstAt > LOGIN_WINDOW_MS) {
    LOGIN_FAILS.delete(key);
    return { ok: true };
  }
  return { ok: true };
}

function loginFail(key) {
  const now = Date.now();
  const e = LOGIN_FAILS.get(key) || { count: 0, firstAt: now, blockedUntil: 0 };
  if (now - e.firstAt > LOGIN_WINDOW_MS) { e.count = 0; e.firstAt = now; }
  e.count += 1;
  if (e.count >= LOGIN_MAX_FAILS) e.blockedUntil = now + LOGIN_BLOCK_MS;
  LOGIN_FAILS.set(key, e);
  if (LOGIN_FAILS.size > 2000) {
    for (const [k, v] of LOGIN_FAILS) {
      if ((v.blockedUntil && v.blockedUntil < now) || now - v.firstAt > LOGIN_WINDOW_MS) LOGIN_FAILS.delete(k);
    }
  }
}

function loginSuccess(key) { LOGIN_FAILS.delete(key); }

function publicUser(u) {
  return u ? { id: u.id, workspaceId: u.workspaceId, name: u.name, email: u.email, role: u.role, title: u.title } : null;
}

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i < 0) return;
    const key = p.slice(0, i).trim();
    const raw = p.slice(i + 1).trim();
    /* 畸形百分号（`mv_session=%`）会让 decodeURIComponent 抛 URIError。
       这里退化为「不解码、保留原值」：坏 Cookie 应当等同于无效会话，而不是打死进程。 */
    try { out[key] = decodeURIComponent(raw); }
    catch (e) { out[key] = raw; }
  });
  return out;
}

/* 会话令牌只以 sha256 形式落库：即使数据库或每日备份被读取，也无法直接冒用会话。
   Cookie 里仍然是原始令牌（HttpOnly），服务端用哈希查找。 */
function sessionHash(token) {
  return sha256(String(token || ''));
}

function sessionUser(req) {
  const token = parseCookies(req)[COOKIE];
  if (!token) return null;
  const h = sessionHash(token);
  /* 只认哈希：迁移在 ready 之前完成，所有请求都在迁移之后处理，
     因此这里不存在「还留在明文形态」的会话；不做明文兜底，避免将来写入回归时静默失效。 */
  const s = store.db.sessions.find(x => x.tokenHash === h);
  if (!s || new Date(s.expiresAt).getTime() < Date.now()) return null;
  return store.db.users.find(u => u.id === s.userId && u.workspaceId === s.workspaceId) || null;
}

/* 启动迁移：把历史明文 token 就地换成哈希，保留登录态（不让现有用户掉线）；
   过期会话直接丢弃。返回被迁移的条数。 */
function migrateSessionStore(db) {
  if (!db || !Array.isArray(db.sessions)) return 0;
  let changed = 0;
  const now = Date.now();
  db.sessions = db.sessions.filter(s => {
    if (!s || new Date(s.expiresAt).getTime() <= now) { changed++; return false; }
    if (s.token) {
      s.tokenHash = sessionHash(s.token);
      delete s.token;
      changed++;
    }
    if (!s.tokenHash) return false;
    return true;
  });
  return changed;
}

function apiKeyUser(req) {
  const key = String(req.headers['x-api-key'] || '').trim();
  if (!key) return null;
  const rec = store.db.apiKeys.find(k => k.hash === sha256(key) && !k.revokedAt);
  if (!rec) return null;
  rec.lastUsedAt = nowISO();
  const ws = store.db.workspaces.find(w => w.id === rec.workspaceId);
  return ws ? { id: 'api:' + rec.id, workspaceId: ws.id, name: rec.name, role: 'api', keyId: rec.id } : null;
}

function canWrite(user) {
  return user && ['owner', 'developer', 'api'].includes(user.role);
}

function canTrain(user) {
  return user && ['owner', 'developer', 'member'].includes(user.role);
}

function canRun(user) {
  return user && ['owner', 'developer', 'member', 'api'].includes(user.role);
}

function canSeeRun(user, run) {
  if (!user || !run) return false;
  if (user.role !== 'member') return true;
  return run.createdBy === user.id;
}

function stats(workspaceId) {
  const runs = store.db.runs.filter(r => r.workspaceId === workspaceId);
  const usage = store.db.usage.filter(u => u.workspaceId === workspaceId);
  const completed = runs.filter(r => r.status === 'completed').length;
  const failed = runs.filter(r => r.status === 'failed').length;
  const tokens = usage.reduce((s, u) => s + (u.tokens || 0), 0);
  const cost = Math.round(usage.reduce((s, u) => s + (u.cost || 0), 0) * 10000) / 10000;
  const lat = [];
  runs.forEach(r => (r.steps || []).forEach(s => { if (s.type === 'agent' && s.ms) lat.push(s.ms); }));
  const avgLatency = lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : 0;

  const days = [];
  for (let i = 6; i >= 0; i--) {
    const dObj = new Date(); dObj.setDate(dObj.getDate() - i);
    const d = localDayKey(dObj);
    const dayRuns = runs.filter(r => localDayKey(r.startedAt) === d);
    const dayUsage = usage.filter(u => localDayKey(u.at) === d);
    days.push({
      date: d,
      runs: dayRuns.length,
      tokens: dayUsage.reduce((s, u) => s + (u.tokens || 0), 0),
      cost: Math.round(dayUsage.reduce((s, u) => s + (u.cost || 0), 0) * 10000) / 10000
    });
  }

  return {
    runs: runs.length, completed, failed,
    successRate: runs.length ? Math.round(completed / runs.length * 1000) / 10 : null,
    tokens, cost, avgLatency,
    agents: store.db.agents.filter(a => a.workspaceId === workspaceId).length,
    models: store.db.models.length,
    tools: store.db.tools.filter(t => t.workspaceId === workspaceId).length,
    series: days
  };
}

/* ------------------------------------------------------------------
   训练画像 → 运行输入
   平台侧读取当前用户的 athlete 画像，合并进 sc_gym_qa 的 input.profile。
   这样“画像”不是页面上的摆设，而是每次生成方案时的硬约束。
------------------------------------------------------------------ */
const INJURY_TO_CONSTRAINT = {
  knee: 'knee',
  low_back: 'back',
  shoulder: 'shoulder',
  wrist: 'wrist',
  ankle: 'ankle'
};

function athleteRunProfile(user) {
  if (!user || user.role === 'api') return null;
  let a = null;
  try { a = training.athlete(user); } catch (e) { return null; }
  if (!a) return null;
  const injuries = Array.isArray(a.injuries) ? a.injuries.slice(0, 5) : [];
  return {
    goal: a.goal,
    level: a.level,
    daysPerWeek: a.daysPerWeek,
    minutesPerSession: a.minutesPerSession,
    equipment: Array.isArray(a.equipment) ? a.equipment.slice(0, 8) : [],
    injuries,
    restrictions: Array.isArray(a.restrictions) ? a.restrictions.slice(0, 6) : [],
    constraints: injuries.map(x => INJURY_TO_CONSTRAINT[x] || x).filter(Boolean),
    source: 'training-profile'
  };
}

function enrichRunInput(user, body) {
  const input = Object.assign({}, (body && body.input) || {});
  const scenarioId = body && body.scenarioId;
  if (scenarioId !== 'sc_gym_qa') return input;
  const p = athleteRunProfile(user);
  if (!p) return input;

  const given = input.profile && typeof input.profile === 'object' ? input.profile : {};
  const merged = Object.assign({}, p, given);
  merged.injuries = Array.from(new Set([...(p.injuries || []), ...(Array.isArray(given.injuries) ? given.injuries : [])]));
  merged.constraints = Array.from(new Set([...(p.constraints || []), ...(Array.isArray(given.constraints) ? given.constraints : [])]));
  merged.equipment = Array.from(new Set([...(p.equipment || []), ...(Array.isArray(given.equipment) ? given.equipment : [])]));
  merged.restrictions = Array.from(new Set([...(p.restrictions || []), ...(Array.isArray(given.restrictions) ? given.restrictions : [])]));
  merged.source = 'training-profile';
  input.profile = merged;
  return input;
}

// 直接添加和通过扩展安装写入同一全局模型表，使用相同的字段、地址和凭据引用校验。
const MODEL_FIELDS = new Set(['name', 'label', 'provider', 'model', 'baseUrl', 'apiKeyEnv',
  'currency', 'qualityScore', 'latencyScore', 'costPer1kIn', 'costPer1kOut', 'contextWindow', 'capabilities', 'note']);
const INVALID_MODEL = '模型配置无效。兼容模型需使用 HTTPS 或本机回环地址，凭据仅通过服务端环境变量配置。';
function registrationFields(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !MODEL_FIELDS.has(k))) return null;
  const provider = body.provider ?? 'openai-compatible';
  const config = GATEWAY.registration({ provider, baseUrl: body.baseUrl, apiKeyEnv: body.apiKeyEnv });
  if (!config) return null;
  const name = body.name, label = body.label || name, model = body.model || name;
  const capabilities = body.capabilities ?? ['chat'];
  if (!Array.isArray(capabilities) || !capabilities.length || capabilities.length > 32 ||
      ![name, label, model, ...capabilities].every(s => typeof s === 'string' && s.trim() && s.length <= 256) ||
      (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 2048))) return null;
  const numeric = {};
  for (const [key, fallback] of Object.entries({
    qualityScore: 70, latencyScore: 70, costPer1kIn: 0, costPer1kOut: 0, contextWindow: 8192
  })) {
    const n = body[key] === undefined ? fallback : body[key];
    if ((typeof n !== 'number' && !(typeof n === 'string' && n.trim())) || !Number.isFinite(Number(n)) || Number(n) < 0) return null;
    numeric[key] = Number(n);
  }
  if (numeric.qualityScore > 100 || numeric.latencyScore > 100 ||
      !Number.isSafeInteger(numeric.contextWindow) || numeric.contextWindow < 1) return null;
  return {
    name: name.trim(), label: label.trim(), provider, model: model.trim(),
    // 内置供应商的地址由后端解析，不将服务端配置写回扩展包。
    ...(config.apiKeyEnv ? config : { baseUrl: '' }), ...numeric,
    currency: body.currency === 'USD' ? 'USD' : 'CNY', capabilities: capabilities.map(s => s.trim()), note: body.note || ''
  };
}

function maskModel(m) {
  const h = GATEWAY.healthOf(m);
  return {
    id: m.id, name: m.name, label: m.label, provider: m.provider, model: m.model,
    qualityScore: m.qualityScore, latencyScore: m.latencyScore,
    costPer1kIn: m.costPer1kIn, costPer1kOut: m.costPer1kOut,
    currency: GATEWAY.currencyOf(m),
    contextWindow: m.contextWindow, capabilities: m.capabilities,
    status: m.status, available: GATEWAY.available(m), note: m.note || '',
    verified: h ? Boolean(h.ok) : null,
    healthAt: h ? new Date(h.at).toISOString() : null,
    healthError: h && !h.ok ? h.error : ''
  };
}

function bootstrap(user) {
  const ws = store.db.workspaces.find(w => w.id === user.workspaceId);
  const agents = store.db.agents.filter(a => a.workspaceId === ws.id);
  return {
    user: publicUser(user), workspace: ws, stats: stats(ws.id),
    models: store.db.models.map(maskModel),
    metrics: METRIC_DEFS,
    agents, teams: store.db.teams.filter(t => t.workspaceId === ws.id),
    tools: store.db.tools.filter(t => t.workspaceId === ws.id),
    scenarios: store.db.scenarios.filter(s => s.workspaceId === ws.id),
    extensions: store.db.extensions.filter(e => e.workspaceId === ws.id),
    knowledge: store.db.knowledge.filter(k => k.workspaceId === ws.id),
    recentRuns: store.db.runs.filter(r => r.workspaceId === ws.id).slice(0, 8).map(r => ({
      id: r.id, task: r.task, status: r.status, scenarioName: r.scenarioName,
      teamName: r.teamName, tokens: r.usage.tokens, cost: r.usage.cost, startedAt: r.startedAt
    })),
    settings: store.db.settings[ws.id] || {},
    versions: { platform: '0.1.0', rules: 'rules-1.0.0', metrics: 'm05-1.0.0', solver: 'solver-1.0.0' }
  };
}

function runSummary(r) {
  return {
    id: r.id, task: r.task, status: r.status, scenarioName: r.scenarioName,
    teamId: r.teamId, teamName: r.teamName, tokens: r.usage.tokens, cost: r.usage.cost,
    startedAt: r.startedAt, endedAt: r.endedAt, steps: r.steps.length,
    error: r.error || null, errorCode: r.errorCode || null, limits: r.limits || null
  };
}

function verifyKey(plain) {
  return store.db.apiKeys.find(k => k.hash === sha256(plain) && !k.revokedAt);
}

// scope 用于识别账号切换。隔离、订阅与查找始终使用完整的工作区和用户 ID。
const studioStreams = new Map();
function studioAccount(user) {
  return JSON.stringify([user.workspaceId, user.id]);
}
function canViewStudio(user) {
  return user && user.status !== 'disabled' && ['owner', 'developer', 'member', 'viewer'].includes(user.role) &&
    store.db.workspaces.some(w => w.id === user.workspaceId);
}
// 配置和调用模型均要求直接本机连接。GET 可能不带 Origin，任何写入都必须精确同源。
function localSecretRequest(req) {
  const { remoteAddress, localAddress, localPort, encrypted } = req.socket;
  const loopback = ip => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);
  if (!loopback(remoteAddress) || !loopback(localAddress)) return false;
  if (Object.keys(req.headers).some(name =>
    /^(?:forwarded|x-forwarded(?:-.*)?|via|proxy-connection|x-real-ip|x-client-ip|true-client-ip|cf-.*|x-original-host|x-envoy-.*)$/.test(name))) return false;
  if (req.headersDistinct?.host?.length !== 1) return false;
  if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return false;
  const port = localPort === (encrypted ? 443 : 80) ? '' : ':' + localPort;
  const host = req.headers.host.toLowerCase();
  if (!['127.0.0.1', 'localhost', '[::1]'].some(name => host === name + port)) return false;
  const origin = (encrypted ? 'https://' : 'http://') + host;
  if (req.method === 'GET' && req.headers.origin === undefined) return true;
  return req.headersDistinct.origin?.length === 1 && req.headers.origin === origin;
}
function streamStudio(req, res, user) {
  const { workspaceId, id: userId } = user;
  const account = studioAccount(user);
  const scope = sha256(account).slice(0, 16);
  const streams = studioStreams.get(account) || new Set();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  let lastVersion, timer, closed = false, lastWrite = 0;
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    streams.delete(push);
    if (!streams.size) studioStreams.delete(account);
    if (!res.destroyed && !res.writableEnded) res.end();
  }
  function push() {
    if (closed) return;
    try {
      const current = sessionUser(req);
      if (res.destroyed || res.writableEnded || !canViewStudio(current) ||
          current.id !== userId || current.workspaceId !== workspaceId) return close();
      // 慢连接等待缓冲区排空后只推送最新版本，避免在内存里累计推送队列。
      if (res.writableNeedDrain) return;
      const entry = store.db.studios?.find(s => s.userId === userId && s.workspaceId === workspaceId);
      const version = entry?.studio.version ?? 0;
      if (version !== lastVersion) {
        res.write('data: ' + JSON.stringify({ version, scope }) + '\n\n');
        lastVersion = version;
      } else if (Date.now() - lastWrite >= 15000) res.write(': ping\n\n');
      else return;
      lastWrite = Date.now();
    } catch { close(); }
  }
  res.once('close', close);
  res.once('error', close);
  streams.add(push);
  studioStreams.set(account, streams);
  // 每次写入主动通知。即使没有写入，也需及时回收已登出、过期或失去权限的连接。
  timer = setInterval(push, 1000);
  timer.unref();
  push();
}

/* SSE：轮询运行记录并推送增量，避免同步接口长时间阻塞。 */
function streamRun(req, res, workspaceId, runId) {
  const run = store.db.runs.find(r => r.id === runId && r.workspaceId === workspaceId);
  if (!run) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ error: '运行不存在' }));
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders && res.flushHeaders();
  let closed = false;
  let lastStatus = '';
  let lastStep = 0;
  let heartbeat = null;
  let timer = null;
  const send = (event, data) => {
    if (closed) return;
    try { res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'); } catch (e) { closed = true; }
  };
  const cleanup = () => {
    closed = true;
    if (heartbeat) clearInterval(heartbeat);
    if (timer) clearInterval(timer);
    try { res.end(); } catch (e) { /* already closed */ }
  };
  const tick = () => {
    if (closed) return;
    const cur = store.db.runs.find(r => r.id === runId && r.workspaceId === workspaceId);
    if (!cur) { send('error', { error: '运行不存在' }); cleanup(); return; }
    const steps = cur.steps || [];
    for (let i = lastStep; i < steps.length; i++) send('step', steps[i]);
    lastStep = steps.length;
    if (cur.status !== lastStatus) {
      lastStatus = cur.status;
      send('run', runSummary(cur));
    }
    if (['completed', 'failed', 'cancelled'].includes(cur.status)) {
      send('done', runSummary(cur));
      cleanup();
    }
  };
  req.on('close', () => { closed = true; if (heartbeat) clearInterval(heartbeat); if (timer) clearInterval(timer); });
  tick();
  if (!closed) {
    timer = setInterval(tick, 450);
    heartbeat = setInterval(() => { if (!closed) { try { res.write(': ping\n\n'); } catch (e) { closed = true; } } }, 15000);
  }
}

async function handle(req, res, url, helpers) {
  await ready;
  const u = new URL(url, 'http://localhost');
  const method = req.method || 'GET';
  const pathname = u.pathname;
  const body = method === 'GET' || method === 'HEAD' ? {} : await helpers.readBody(req);
  const send = (code, obj) => helpers.sendJSON(res, code, obj);

  try {
    /* ---------------- 控制台认证 ---------------- */
    if (pathname === '/api/marvis/auth/login' && method === 'POST') {
      const email = String(body.email || '').toLowerCase();
      const lk = loginKey(req, email);
      const gate = loginGate(lk);
      if (!gate.ok) {
        res.setHeader('Retry-After', String(gate.retryAfter || 900));
        return send(429, { error: '尝试次数过多，请稍后再试', retryAfter: gate.retryAfter || 900 });
      }
      const user = store.db.users.find(x => x.email.toLowerCase() === email && x.status !== 'disabled');
      if (!user) { loginFail(lk); return send(401, { error: '邮箱或密码不正确' }); }
      const hash = crypto.scryptSync(String(body.password || ''), user.salt, 64).toString('hex');
      const a = Buffer.from(hash, 'hex'), b = Buffer.from(user.passwordHash, 'hex');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { loginFail(lk); return send(401, { error: '邮箱或密码不正确' }); }
      loginSuccess(lk);
      const token = crypto.randomBytes(24).toString('hex');
      const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      const secure = Boolean((req.socket && req.socket.encrypted) || proto === 'https');
      store.mutate(db => {
        db.sessions = db.sessions.filter(s => new Date(s.expiresAt).getTime() > Date.now());
        db.sessions.push({ tokenHash: sessionHash(token), userId: user.id, workspaceId: user.workspaceId, createdAt: nowISO(), expiresAt: new Date(Date.now() + SESSION_HOURS * 3600 * 1000).toISOString() });
      });
      res.setHeader('Set-Cookie', COOKIE + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + SESSION_HOURS * 3600 + (secure ? '; Secure' : ''));
      return send(200, { user: publicUser(user), workspace: store.db.workspaces.find(w => w.id === user.workspaceId) });
    }

    if (pathname === '/api/marvis/auth/logout' && method === 'POST') {
      const user = sessionUser(req);
      if (user?.role === 'owner' && user.status !== 'disabled') deepseek.clear(user);
      const token = parseCookies(req)[COOKIE];
      const h = sessionHash(token);
      store.mutate(db => { db.sessions = db.sessions.filter(s => s.tokenHash !== h && s.token !== token); });
      const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      const secure = Boolean((req.socket && req.socket.encrypted) || proto === 'https');
      res.setHeader('Set-Cookie', COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + (secure ? '; Secure' : ''));
      return send(200, { ok: true });
    }

    if (pathname === '/api/marvis/auth/me' && method === 'GET') {
      const user = sessionUser(req);
      if (!user) return send(401, { error: '未登录' });
      return send(200, { user: publicUser(user), workspace: store.db.workspaces.find(w => w.id === user.workspaceId) });
    }

    /* 邀请制注册：不开放自由注册；邀请码由 owner 创建，一次性使用。 */
    if (pathname === '/api/marvis/auth/register' && method === 'POST') {
      const email = String(body.email || '').trim().toLowerCase();
      const name = String(body.name || '').trim().slice(0, 40);
      const password = String(body.password || '');
      const code = String(body.inviteCode || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(422, { error: '请输入有效邮箱' });
      if (!name) return send(422, { error: '请输入姓名' });
      if (password.length < 8) return send(422, { error: '密码至少 8 位' });
      if (!code) return send(422, { error: '请输入邀请码' });
      const rec = (store.db.invites || []).find(i => i.hash === sha256(code) && !i.usedAt);
      if (!rec) return send(422, { error: '邀请码无效或已使用' });
      if (rec.expiresAt && new Date(rec.expiresAt).getTime() < Date.now()) return send(422, { error: '邀请码已过期' });
      if (rec.email && rec.email !== email) return send(422, { error: '邀请码与邮箱不匹配' });
      if (store.db.users.some(u => String(u.email).toLowerCase() === email)) return send(409, { error: '该邮箱已注册' });
      const ws = store.db.workspaces.find(w => w.id === rec.workspaceId);
      if (!ws) return send(422, { error: '邀请码所属工作区不存在' });
      const uid = id('u');
      const np = hashPassword(password);
      const nu = { id: uid, workspaceId: ws.id, name, email, role: 'member', title: '学员', ...np, status: 'active', createdAt: nowISO() };
      store.mutate(db => {
        db.users.push(nu);
        rec.usedAt = nowISO();
        rec.usedBy = uid;
        appendAudit(db, { workspaceId: ws.id, actorId: uid, action: 'user.register', objectType: 'user', objectId: uid, meta: { inviteId: rec.id } });
      });
      try { training.ensureProfile(nu); } catch (e) { console.warn('[marvis/register/profile]', e.message); }
      const token = crypto.randomBytes(24).toString('hex');
      const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      const secure = Boolean((req.socket && req.socket.encrypted) || proto === 'https');
      store.mutate(db => {
        db.sessions = db.sessions.filter(s => new Date(s.expiresAt).getTime() > Date.now());
        db.sessions.push({ tokenHash: sessionHash(token), userId: nu.id, workspaceId: nu.workspaceId, createdAt: nowISO(), expiresAt: new Date(Date.now() + SESSION_HOURS * 3600 * 1000).toISOString() });
      });
      res.setHeader('Set-Cookie', COOKIE + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + SESSION_HOURS * 3600 + (secure ? '; Secure' : ''));
      return send(201, { user: publicUser(nu), workspace: { id: ws.id, name: ws.name } });
    }

    /* 重置密码：owner 生成一次性重置码，学员凭码设置新密码。 */
    if (pathname === '/api/marvis/auth/reset' && method === 'POST') {
      const email = String(body.email || '').trim().toLowerCase();
      const code = String(body.code || '').trim();
      const password = String(body.password || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(422, { error: '请输入有效邮箱' });
      if (!code) return send(422, { error: '请输入重置码' });
      if (password.length < 8) return send(422, { error: '密码至少 8 位' });
      const user = store.db.users.find(u => u.email.toLowerCase() === email && u.status !== 'disabled');
      if (!user) return send(422, { error: '重置码无效或已过期' });
      const rec = (store.db.passwordResets || []).find(r => r.hash === sha256(code) && !r.usedAt && r.userId === user.id);
      if (!rec || (rec.expiresAt && new Date(rec.expiresAt).getTime() < Date.now())) return send(422, { error: '重置码无效或已过期' });
      const np = hashPassword(password);
      user.salt = np.salt;
      user.passwordHash = np.passwordHash;
      rec.usedAt = nowISO();
      store.mutate(db => {
        db.sessions = (db.sessions || []).filter(s => s.userId !== user.id);
        appendAudit(db, { workspaceId: user.workspaceId, actorId: user.id, action: 'user.password.reset', objectType: 'user', objectId: user.id, meta: {} });
      });
      return send(200, { ok: true });
    }

    /* ---------------- 开放 API ---------------- */
    if (pathname.startsWith('/api/v1/')) {
      if (pathname === '/api/v1/health') return send(200, { ok: true, name: 'marvis', time: nowISO() });
      const user = apiKeyUser(req);
      if (!user) return send(401, { error: '无效的 API Key' });
      const ws = store.db.workspaces.find(w => w.id === user.workspaceId);

      if (pathname === '/api/v1/models' && method === 'GET') {
        return send(200, { models: store.db.models.filter(m => GATEWAY.available(m)).map(m => ({ id: m.id, name: m.name, provider: m.provider, capabilities: m.capabilities, qualityScore: m.qualityScore, costPer1kIn: m.costPer1kIn, costPer1kOut: m.costPer1kOut, currency: GATEWAY.currencyOf(m) })) });
      }
      if (pathname === '/api/v1/tools' && method === 'GET') {
        return send(200, { tools: store.db.tools.filter(t => t.workspaceId === ws.id && t.status === 'active').map(t => ({ name: t.name, label: t.label, description: t.description, inputSchema: t.inputSchema, version: t.version })) });
      }
      if (pathname === '/api/v1/runs' && method === 'POST') {
        const out = await orchestrator.run({
          workspaceId: ws.id, teamId: body.teamId || 'tm_core', task: body.task,
          scenarioId: body.scenarioId || 'sc_freeform', input: enrichRunInput(user, body),
          limits: body.limits, actorId: user.id
        });
        return send(201, { run: out });
      }
      if (pathname === '/api/v1/runs' && method === 'GET') {
        return send(200, { runs: store.db.runs.filter(r => r.workspaceId === ws.id).slice(0, 50).map(runSummary) });
      }
      const mRunEvents = /^\/api\/v1\/runs\/([\w-]+)\/events$/.exec(pathname);
      if (mRunEvents && method === 'GET') {
        const r = store.db.runs.find(x => x.id === mRunEvents[1] && x.workspaceId === ws.id);
        if (!r) return send(404, { error: 'run not found' });
        return streamRun(req, res, ws.id, r.id);
      }
      const mRun = /^\/api\/v1\/runs\/([\w-]+)$/.exec(pathname);
      if (mRun && method === 'GET') {
        const r = store.db.runs.find(x => x.id === mRun[1] && x.workspaceId === ws.id);
        return r ? send(200, { run: r }) : send(404, { error: 'run not found' });
      }
      const mTool = /^\/api\/v1\/tools\/([\w.\-]+)\/invoke$/.exec(pathname);
      if (mTool && method === 'POST') {
        const out = invokeTool(mTool[1], body.input || body, { knowledge: store.db.knowledge.filter(k => k.workspaceId === ws.id), tools: store.db.tools.filter(t => t.workspaceId === ws.id) });
        return send(200, { tool: mTool[1], output: out });
      }
      return send(404, { error: 'not found' });
    }

    /* ---------------- 控制台 API ---------------- */
    const user = sessionUser(req);
    if (!user) return send(401, { error: '未登录或会话已过期' });
    /* 学员端只开放自己的运行与训练；控制面、模型、成员、自动化等一律不开放。 */
    if (user.role === 'member') {
      const allowed = pathname === '/api/marvis/studio' || pathname === '/api/marvis/studio/events' ||
        pathname === '/api/marvis/workbench' ||
        pathname === '/api/marvis/workbench/knowledge' ||
        pathname === '/api/marvis/runs' ||
        /^\/api\/marvis\/runs\/[\w-]+$/.test(pathname) ||
        /^\/api\/marvis\/runs\/[\w-]+\/events$/.test(pathname) ||
        /^\/api\/marvis\/runs\/[\w-]+\/(cancel|resume)$/.test(pathname) ||
        pathname.startsWith('/api/marvis/training/');
      if (!allowed) return send(403, { error: '学员账号无权访问该接口' });
    }
    if (method !== 'GET' && method !== 'HEAD') {
      const ct = String(req.headers['content-type'] || '');
      if (!ct.includes('application/json')) return send(415, { error: '请求必须是 application/json' });
    }
    const ws = store.db.workspaces.find(w => w.id === user.workspaceId);

    if (pathname === '/api/marvis/studio/deepseek') {
      res.setHeader('Cache-Control', 'no-store');
      if (method !== 'POST') return send(405, { error: '配置仅支持 POST' });
      if (!canViewStudio(user) || user.role !== 'owner') return send(403, { error: '仅工作区所有者可配置密钥' });
      if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return send(415, { error: '请使用 JSON 设置密钥' });
      if (!localSecretRequest(req)) return send(403, { error: '请在本机直接打开工作台设置密钥，不要通过代理' });
      const scope = sha256(studioAccount(user)).slice(0, 16);
      if (body?.scope !== scope) return send(409, { code: 'SCOPE_MISMATCH', error: '请刷新后核对登录账号', scope });
      const fields = Object.keys(body);
      const setting = typeof body.key === 'string' && fields.every(k => ['scope', 'key', 'remember'].includes(k)) &&
        (body.remember === undefined || typeof body.remember === 'boolean');
      const clearing = body.clear === true && fields.every(k => ['scope', 'clear', 'forget'].includes(k)) &&
        (body.forget === undefined || typeof body.forget === 'boolean');
      if (u.search || !(setting || clearing)) {
        return send(422, { error: '请提交密钥或清除配置' });
      }
      try {
        if (clearing) await deepseek.clear(user, { forget: body.forget });
        else await deepseek.configure(user, body.key, { remember: body.remember });
        return send(200, { scope, source: deepseek.source(user) });
      } catch (e) {
        // 不把凭据、原始请求或底层异常交给通用日志和错误响应。
        if (e.code === 'DEEPSEEK_INVALID_KEY') return send(422, { error: '密钥格式无效，请直接粘贴 DeepSeek API Key' });
        if (e.code === 'DEEPSEEK_KEYCHAIN') return send(503, { error: '无法访问登录钥匙串，请检查本机开发工具和钥匙串解锁状态。' });
        return send(500, { error: '密钥设置失败，请重新核对' });
      }
    }
    if (pathname === '/api/marvis/studio' || pathname === '/api/marvis/studio/events') {
      res.setHeader('Cache-Control', 'no-store');
      if (!canViewStudio(user)) return send(403, { error: '无权访问工作台' });
      if (pathname === '/api/marvis/studio/events') {
        if (method !== 'GET') return send(405, { error: '版本订阅仅支持 GET' });
        return streamStudio(req, res, user);
      }
      const account = studioAccount(user);
      const scope = sha256(account).slice(0, 16);
      // 同源标签页共享 Cookie。旧页面可能还在编辑上个账号的草稿，必须在写入和调用模型前拦截。
      // 旧版非浏览器调用方可不传 scope，任何调用方一旦携带 scope 就必须与当前登录会话一致。
      const browser = req.headers.origin || req.headers['sec-fetch-site'] || req.headers.referer;
      if (method === 'POST' && (browser || body?.scope !== undefined) && body?.scope !== scope) {
        return send(409, { code: 'SCOPE_MISMATCH', error: '登录账号已切换，请刷新工作台后重试', scope });
      }
      const notify = () => studioStreams.get(account)?.forEach(push => push());
      const provider = localSecretRequest(req) ? deepseek : deepseek.restricted;
      return await studio.handle({
        store, user, pathname, method, body, notify, deepseek: provider,
        send(status, result) {
          if (status < 200 || status >= 300) return send(status, result);
          if (method === 'POST') notify();
          return send(status, { ...result, scope, deepseek: provider.info(user) });
        }
      });
    }
    if (pathname === '/api/marvis/bootstrap' && method === 'GET') return send(200, bootstrap(user));

    if (pathname === '/api/marvis/workbench' && method === 'GET') {
      const ws = store.db.workspaces.find(w => w.id === user.workspaceId);
      const profile = training.ensureProfile(user);
      const tasks = training.listTasks(user);
      const runs = store.db.runs
        .filter(r => r.workspaceId === user.workspaceId && (user.role !== 'member' ? true : r.createdBy === user.id))
        .slice(0, 10)
        .map(runSummary);
      return send(200, {
        user: publicUser(user),
        workspace: ws ? { id: ws.id, name: ws.name, plan: ws.plan } : null,
        profile: {
          displayName: profile.displayName, avatar: profile.avatar, prefs: profile.prefs,
          xp: profile.xp, athlete: training.athlete(user)
        },
        tasks,
        stats: training.stats(user),
        recentRuns: runs,
        canAdmin: ['owner', 'developer'].includes(user.role),
        canInvite: user.role === 'owner',
        knowledgeTotal: store.db.knowledge.filter(k => k.workspaceId === user.workspaceId).length
      });
    }

    if (pathname === '/api/marvis/workbench/knowledge' && method === 'GET') {
      const q = String(u.searchParams.get('q') || '').slice(0, 200);
      const limit = Math.min(20, Math.max(1, Number(u.searchParams.get('limit')) || 8));
      const out = invokeTool('sports.knowledge.search', { query: q, limit }, {
        knowledge: store.db.knowledge.filter(k => k.workspaceId === ws.id),
        tools: store.db.tools.filter(t => t.workspaceId === ws.id)
      });
      return send(200, { query: q, results: out.results || [], count: out.count || 0, note: out.note || '' });
    }

    if (pathname === '/api/marvis/agents') {
      if (method === 'GET') return send(200, { agents: store.db.agents.filter(a => a.workspaceId === ws.id) });
      if (method === 'POST') {
        if (!canWrite(user)) return send(403, { error: '无写入权限' });
        const name = String(body.name || '').trim();
        if (!name) return send(422, { error: 'name 必填' });
        const agent = {
          id: id('ag'), workspaceId: ws.id, name, cn: body.cn || '',
          role: body.role || '专家', kind: body.kind || 'specialist',
          persona: body.persona || '', systemPrompt: body.systemPrompt || '',
          skills: Array.isArray(body.skills) ? body.skills : [],
          tools: Array.isArray(body.tools) ? body.tools : [],
          modelPolicy: ['cost', 'balanced', 'quality', 'fast'].includes(body.modelPolicy) ? body.modelPolicy : 'balanced',
          boundaries: Array.isArray(body.boundaries) ? body.boundaries : [],
          status: 'active', species: body.species || 'dog', color: body.color || 'green', createdAt: nowISO()
        };
        store.mutate(db => {
          db.agents.push(agent);
          appendAudit(db, { workspaceId: ws.id, actorId: user.id, action: 'agent.create', objectType: 'agent', objectId: agent.id, meta: { name } });
        });
        return send(201, { agent });
      }
    }

    const mAgent = /^\/api\/marvis\/agents\/([\w-]+)$/.exec(pathname);
    if (mAgent && mAgent[1]) {
      const agent = store.db.agents.find(a => a.id === mAgent[1] && a.workspaceId === ws.id);
      if (!agent) return send(404, { error: 'Agent 不存在' });
      if (method === 'GET') return send(200, { agent });
      if (method === 'PATCH') {
        if (!canWrite(user)) return send(403, { error: '无写入权限' });
        ['name', 'cn', 'role', 'persona', 'systemPrompt', 'modelPolicy', 'status', 'species', 'color', 'stationId', 'stationStatus'].forEach(k => {
          if (body[k] !== undefined) agent[k] = body[k];
        });
        if (Array.isArray(body.skills)) agent.skills = body.skills;
        if (Array.isArray(body.tools)) agent.tools = body.tools;
        if (Array.isArray(body.boundaries)) agent.boundaries = body.boundaries;
        store.mutate(db => appendAudit(db, { workspaceId: ws.id, actorId: user.id, action: 'agent.update', objectType: 'agent', objectId: agent.id, meta: { fields: Object.keys(body) } }));
        return send(200, { agent });
      }
    }

    if (pathname === '/api/marvis/models') {
      if (method === 'GET') return send(200, { models: store.db.models.map(maskModel) });
      if (method === 'POST') {
        if (user.role !== 'owner') return send(403, { error: '仅 owner 可添加模型' });
        const fields = registrationFields(body);
        if (!fields) return send(422, { error: INVALID_MODEL });
        const model = { ...fields, id: id('m'), status: 'active', createdAt: nowISO() };
        store.mutate(db => {
          db.models.push(model);
          appendAudit(db, { workspaceId: ws.id, actorId: user.id, action: 'model.create', objectType: 'model', objectId: model.id, meta: { provider: model.provider } });
        });
        return send(201, { model: maskModel(model) });
      }
    }

    if (pathname === '/api/marvis/models/route' && method === 'POST') {
      const route = GATEWAY.route(store.db.models, body.policy || 'balanced', body.require || ['chat']);
      return send(200, { route: route.model ? { id: route.model.id, name: route.model.name, reason: route.reason } : null, policy: route.policy, reason: route.reason, candidates: route.candidates });
    }

    const mModelTest = /^\/api\/marvis\/models\/([\w-]+)\/test$/.exec(pathname);
    if (mModelTest && method === 'POST') {
      if (!canWrite(user)) return send(403, { error: '无写入权限' });
      const model = store.db.models.find(m => m.id === mModelTest[1]);
      if (!model) return send(404, { error: '模型不存在' });
      const agent = store.db.agents.find(a => a.id === 'ag_echo') || { role: '测试', systemPrompt: '你是测试助手。' };
      try {
        const out = await GATEWAY.invoke({ model, agent, messages: [
          { role: 'system', content: '用一句中文确认你已就绪。' },
          { role: 'user', content: body.prompt || 'ping' }
        ] });
        return send(200, { modelId: model.id, available: true, output: out });
      } catch (e) {
        return send(200, { modelId: model.id, available: false, error: e.message });
      }
    }

    if (pathname === '/api/marvis/tools' && method === 'GET') {
      return send(200, { tools: store.db.tools.filter(t => t.workspaceId === ws.id) });
    }

    if (pathname === '/api/marvis/metrics' && method === 'GET') {
      return send(200, { metrics: METRIC_DEFS });
    }

    const mToolInvoke = /^\/api\/marvis\/tools\/([\w.\-]+)\/invoke$/.exec(pathname);
    if (mToolInvoke && method === 'POST') {
      const tool = store.db.tools.find(t => t.name === mToolInvoke[1] && t.workspaceId === ws.id);
      if (!tool) return send(404, { error: '工具不存在' });
      if (!tool.readOnly && !canWrite(user)) return send(403, { error: '只读角色不能调用写入工具' });
      try {
        const started = Date.now();
        const out = invokeTool(mToolInvoke[1], body.input || body, { knowledge: store.db.knowledge.filter(k => k.workspaceId === ws.id), tools: store.db.tools.filter(t => t.workspaceId === ws.id) });
        return send(200, { tool: mToolInvoke[1], output: out, ms: Date.now() - started });
      } catch (e) {
        return send(e.code || 400, { error: e.message });
      }
    }

    if (pathname === '/api/marvis/runs') {
      if (method === 'GET') return send(200, { runs: store.db.runs.filter(r => r.workspaceId === ws.id && (user.role !== 'member' || r.createdBy === user.id)).slice(0, 50).map(runSummary) });
      if (method === 'POST') {
        if (!canRun(user)) return send(403, { error: '没有运行权限' });
        if (body.async) {
          const runId = id('run');
          const p = orchestrator.run({
            workspaceId: ws.id, teamId: body.teamId || 'tm_core', task: body.task,
            scenarioId: body.scenarioId || 'sc_freeform', input: enrichRunInput(user, body),
            limits: body.limits, actorId: user.id, runId, onStep: () => store.scheduleSave(10000)
          });
          if (!store.db.runs.some(r => r.id === runId)) {
            try { await p; } catch (e) { return send(e.code || 500, { error: e.message }); }
          }
          p.catch(e => console.error('[marvis/run-async]', e.message));
          return send(202, { runId });
        }
        const out = await orchestrator.run({
          workspaceId: ws.id, teamId: body.teamId || 'tm_core', task: body.task,
          scenarioId: body.scenarioId || 'sc_freeform', input: enrichRunInput(user, body),
          limits: body.limits, actorId: user.id
        });
        return send(201, { run: out });
      }
    }

    const mRunEventsControl = /^\/api\/marvis\/runs\/([\w-]+)\/events$/.exec(pathname);
    if (mRunEventsControl && method === 'GET') {
      const target = store.db.runs.find(x => x.id === mRunEventsControl[1] && x.workspaceId === ws.id);
      if (!target || !canSeeRun(user, target)) return send(404, { error: '运行不存在' });
      return streamRun(req, res, ws.id, target.id);
    }

    const mRunAction = /^\/api\/marvis\/runs\/([\w-]+)\/(cancel|resume)$/.exec(pathname);
    if (mRunAction && method === 'POST') {
      if (!canRun(user)) return send(403, { error: '没有运行权限' });
      const target = store.db.runs.find(x => x.id === mRunAction[1] && x.workspaceId === ws.id);
      if (!target || !canSeeRun(user, target)) return send(404, { error: '运行不存在' });
      try {
        if (mRunAction[2] === 'cancel') {
          const run = orchestrator.cancel(target.id);
          store.mutate(db => appendAudit(db, {
            workspaceId: ws.id, actorId: user.id, action: 'run.cancel',
            objectType: 'run', objectId: run.id, meta: { status: run.status }
          }));
          return send(202, { run });
        }
        const out = orchestrator.resume(target.id, user.id);
        store.mutate(db => appendAudit(db, {
          workspaceId: ws.id, actorId: user.id, action: 'run.resume',
          objectType: 'run', objectId: out.runId, meta: { resumedFrom: out.resumedFrom }
        }));
        return send(202, out);
      } catch (e) {
        return send(e.code || 500, { error: e.message });
      }
    }

    const mRun = /^\/api\/marvis\/runs\/([\w-]+)$/.exec(pathname);
    if (mRun && method === 'GET') {
      const r = store.db.runs.find(x => x.id === mRun[1] && x.workspaceId === ws.id);
      if (!r || !canSeeRun(user, r)) return send(404, { error: '运行不存在' });
      return send(200, { run: r });
    }

    if (pathname === '/api/marvis/usage' && method === 'GET') {
      return send(200, { stats: stats(ws.id), usage: store.db.usage.filter(x => x.workspaceId === ws.id).slice(-200).reverse() });
    }

    if (pathname === '/api/marvis/extensions') {
      if (method === 'GET') return send(200, { extensions: store.db.extensions.filter(e => e.workspaceId === ws.id) });
      if (method === 'POST') {
        if (!canWrite(user)) return send(403, { error: '无写入权限' });
        const kind = String(body.kind || '');
        if (!['tool', 'agent', 'knowledge', 'model', 'scenario'].includes(kind)) return send(422, { error: 'kind 必须是 tool/agent/knowledge/model/scenario' });
        const name = String(body.name || '').trim();
        if (!name) return send(422, { error: 'name 必填' });
        let spec = body.spec || {};
        if (kind === 'model') {
          if (user.role !== 'owner') return send(403, { error: '仅 owner 可添加模型' });
          if (!Array.isArray(spec.models) || !spec.models.length || spec.models.length > 50 ||
              Object.keys(spec).some(k => k !== 'models')) return send(422, { error: INVALID_MODEL });
          const models = spec.models.map(registrationFields);
          if (models.some(m => !m)) return send(422, { error: INVALID_MODEL });
          spec = { models };
        }
        const ext = { id: id('ext'), workspaceId: ws.id, name, kind, version: String(body.version || '1.0.0'), status: 'enabled', spec, description: body.description || '', installedAt: nowISO() };
        store.mutate(db => {
          if (kind === 'tool' && Array.isArray(spec.tools)) {
            spec.tools.forEach(t => {
              if (!t.name || db.tools.some(x => x.name === t.name && x.workspaceId === ws.id)) return;
              db.tools.push({
                id: id('tl'), workspaceId: ws.id, name: t.name, label: t.label || t.name,
                description: t.description || '', kind: t.kind || 'http', handler: t.handler || '',
                endpoint: t.endpoint || '', inputSchema: t.inputSchema || { type: 'object' },
                readOnly: t.readOnly !== false, version: t.version || '1.0.0', status: 'active', createdAt: nowISO()
              });
            });
          }
          if (kind === 'agent' && Array.isArray(spec.agents)) {
            spec.agents.forEach(a => {
              if (!a.name || db.agents.some(x => x.name === a.name && x.workspaceId === ws.id)) return;
              db.agents.push({
                id: id('ag'), workspaceId: ws.id, name: a.name, cn: a.cn || '', role: a.role || '扩展 Agent',
                kind: a.kind || 'specialist', persona: a.persona || '', systemPrompt: a.systemPrompt || '',
                skills: a.skills || [], tools: a.tools || [], modelPolicy: a.modelPolicy || 'balanced',
                boundaries: a.boundaries || [], status: 'active', species: a.species || 'dog', color: a.color || 'green',
                createdAt: nowISO(), source: 'extension:' + ext.id
              });
            });
          }
          if (kind === 'knowledge' && Array.isArray(spec.items)) {
            /* 按 (workspaceId, code) 去重：同一知识包装两次不能变成两份（D-16）。 */
            const seen = new Set((db.knowledge || [])
              .filter(k => k.workspaceId === ws.id)
              .map(k => k.code));
            spec.items.forEach(k => {
              if (!k.code || seen.has(k.code)) return;
              seen.add(k.code);
              db.knowledge.push({
                ...k, id: id('kn'), workspaceId: ws.id,
                packId: ext.id,
                source: k.source || ('extension:' + ext.id)
              });
            });
          }
          if (kind === 'model' && Array.isArray(spec.models)) {
            spec.models.forEach(m => {
              if (!m.name || db.models.some(x => x.name === m.name)) return;
              db.models.push({ ...m, id: id('m'), status: 'active', createdAt: nowISO() });
            });
          }
          if (kind === 'scenario' && Array.isArray(spec.scenarios)) {
            spec.scenarios.forEach(s => {
              if (!s.name) return;
              db.scenarios.push({ ...s, id: id('sc'), workspaceId: ws.id, steps: s.steps || [] });
            });
          }
          db.extensions.push(ext);
          appendAudit(db, { workspaceId: ws.id, actorId: user.id, action: 'extension.install', objectType: 'extension', objectId: ext.id, meta: { kind, name, version: ext.version } });
        });
        return send(201, { extension: ext });
      }
    }

    const mExt = /^\/api\/marvis\/extensions\/([\w-]+)$/.exec(pathname);
    if (mExt && method === 'PATCH') {
      if (!canWrite(user)) return send(403, { error: '无写入权限' });
      const ext = store.db.extensions.find(e => e.id === mExt[1] && e.workspaceId === ws.id);
      if (!ext) return send(404, { error: '扩展不存在' });
      if (body.status && ['enabled', 'disabled'].includes(body.status)) ext.status = body.status;
      store.mutate(db => appendAudit(db, { workspaceId: ws.id, actorId: user.id, action: 'extension.status', objectType: 'extension', objectId: ext.id, meta: { status: ext.status } }));
      return send(200, { extension: ext });
    }

    if (pathname === '/api/marvis/teams') {
      if (method === 'GET') return send(200, { teams: store.db.teams.filter(t => t.workspaceId === ws.id) });
      if (method === 'POST') {
        if (!canWrite(user)) return send(403, { error: '无写入权限' });
        const team = {
          id: id('tm'), workspaceId: ws.id, name: body.name || 'New Team', description: body.description || '',
          agentIds: Array.isArray(body.agentIds) ? body.agentIds.filter(x => store.db.agents.some(a => a.id === x && a.workspaceId === ws.id)) : [],
          strategy: body.strategy === 'parallel' ? 'parallel' : 'sequential', createdAt: nowISO()
        };
        if (!team.agentIds.length) return send(422, { error: '至少选择一个 Agent' });
        store.mutate(db => {
          db.teams.push(team);
          appendAudit(db, { workspaceId: ws.id, actorId: user.id, action: 'team.create', objectType: 'team', objectId: team.id, meta: { agents: team.agentIds.length } });
        });
        return send(201, { team });
      }
    }

    if (pathname === '/api/marvis/scenarios' && method === 'GET') {
      return send(200, { scenarios: store.db.scenarios.filter(s => s.workspaceId === ws.id) });
    }

    if (pathname === '/api/marvis/knowledge' && method === 'GET') {
      return send(200, { knowledge: store.db.knowledge.filter(k => k.workspaceId === ws.id), tools: store.db.tools.filter(t => t.workspaceId === ws.id) });
    }

    if (pathname === '/api/marvis/keys') {
      if (method === 'GET') return send(200, { keys: store.db.apiKeys.filter(k => k.workspaceId === ws.id).map(k => ({ id: k.id, name: k.name, prefix: k.prefix, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt, revokedAt: k.revokedAt })) });
      if (method === 'POST') {
        if (user.role !== 'owner') return send(403, { error: '仅 owner 可创建 API Key' });
        const plain = 'mv_' + crypto.randomBytes(18).toString('hex');
        const rec = { id: id('ak'), workspaceId: ws.id, name: body.name || 'SDK Key', prefix: plain.slice(0, 10), hash: sha256(plain), createdBy: user.id, createdAt: nowISO(), lastUsedAt: null, revokedAt: null };
        store.mutate(db => {
          db.apiKeys.push(rec);
          appendAudit(db, { workspaceId: ws.id, actorId: user.id, action: 'apikey.create', objectType: 'apiKey', objectId: rec.id, meta: { prefix: rec.prefix } });
        });
        return send(201, { key: plain, record: { id: rec.id, name: rec.name, prefix: rec.prefix } });
      }
    }

    const mKey = /^\/api\/marvis\/keys\/([\w-]+)$/.exec(pathname);
    if (mKey && method === 'DELETE') {
      if (user.role !== 'owner') return send(403, { error: '仅 owner 可撤销 API Key' });
      const key = store.db.apiKeys.find(k => k.id === mKey[1] && k.workspaceId === ws.id);
      if (!key) return send(404, { error: 'Key 不存在' });
      key.revokedAt = nowISO();
      store.mutate(db => appendAudit(db, { workspaceId: ws.id, actorId: user.id, action: 'apikey.revoke', objectType: 'apiKey', objectId: key.id }));
      return send(200, { ok: true });
    }

    if (pathname === '/api/marvis/invites') {
      if (user.role !== 'owner') return send(403, { error: '仅 owner 可管理邀请' });
      if (method === 'GET') {
        return send(200, { invites: (store.db.invites || []).filter(i => i.workspaceId === ws.id).slice().reverse().map(i => ({
          id: i.id, email: i.email || '', role: i.role, prefix: i.prefix,
          createdAt: i.createdAt, expiresAt: i.expiresAt, usedAt: i.usedAt || null
        })) });
      }
      if (method === 'POST') {
        const plain = 'inv_' + crypto.randomBytes(18).toString('hex');
        const email = String(body.email || '').trim().toLowerCase();
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(422, { error: '请输入有效邮箱' });
        const rec = {
          id: id('inv'), workspaceId: ws.id, email: email || '', role: 'member',
          prefix: plain.slice(0, 12), hash: sha256(plain), createdBy: user.id,
          createdAt: nowISO(), expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
          usedAt: null, usedBy: null
        };
        store.mutate(db => {
          if (!Array.isArray(db.invites)) db.invites = [];
          db.invites.push(rec);
          appendAudit(db, { workspaceId: ws.id, actorId: user.id, action: 'invite.create', objectType: 'invite', objectId: rec.id, meta: { email: rec.email } });
        });
        return send(201, { invite: { id: rec.id, code: plain, email: rec.email, role: rec.role, expiresAt: rec.expiresAt } });
      }
    }

    if (pathname === '/api/marvis/users' && method === 'GET') {
      if (!['owner', 'developer'].includes(user.role)) return send(403, { error: '仅管理员可查看成员' });
      return send(200, { users: store.db.users.filter(u => u.workspaceId === ws.id).map(u => ({
        id: u.id, name: u.name, email: u.email, role: u.role, title: u.title || '', status: u.status || 'active', createdAt: u.createdAt
      })) });
    }

    const mUserReset = /^\/api\/marvis\/users\/([\w-]+)\/reset$/.exec(pathname);
    if (mUserReset && method === 'POST') {
      if (user.role !== 'owner') return send(403, { error: '仅 owner 可生成重置码' });
      const target = store.db.users.find(u => u.id === mUserReset[1] && u.workspaceId === ws.id);
      if (!target) return send(404, { error: '成员不存在' });
      const plain = 'rst_' + crypto.randomBytes(18).toString('hex');
      const rec = {
        id: id('pr'), workspaceId: ws.id, userId: target.id, email: target.email,
        prefix: plain.slice(0, 12), hash: sha256(plain),
        createdAt: nowISO(), expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        usedAt: null, createdBy: user.id
      };
      store.mutate(db => {
        if (!Array.isArray(db.passwordResets)) db.passwordResets = [];
        db.passwordResets.push(rec);
        appendAudit(db, { workspaceId: ws.id, actorId: user.id, action: 'user.password.reset_code', objectType: 'user', objectId: target.id, meta: { prefix: rec.prefix } });
      });
      return send(201, { code: plain, expiresAt: rec.expiresAt });
    }

    if (pathname.startsWith('/api/marvis/automation')) {
      const rest = pathname.replace('/api/marvis/automation', '').split('/').filter(Boolean);
      if (method === 'GET' && !rest[0]) {
        return send(200, await automation.state());
      }
      if (method === 'GET' && rest[0] === 'reports' && rest[1]) {
        try { return send(200, automation.report(decodeURIComponent(rest[1]))); }
        catch (e) { return send(e.code || 404, { error: e.message }); }
      }
      if (method === 'POST' && rest[0] === 'rules' && rest[1] && rest[2]) {
        if (!canWrite(user)) return send(403, { error: '只读角色不能操作自动化规则' });
        try {
          const name = decodeURIComponent(rest[1]);
          const out = await automation.action(rest[2], name);
          store.mutate(db => appendAudit(db, {
            workspaceId: ws.id,
            actorId: user.id,
            action: 'automation.' + rest[2],
            objectType: 'automationRule',
            objectId: name,
            meta: { output: String(out.output || '').slice(0, 160) }
          }));
          return send(200, out);
        } catch (e) {
          return send(e.code || 500, { error: e.message });
        }
      }
      return send(404, { error: '自动化接口不存在' });
    }

    if (pathname.startsWith('/api/marvis/training/')) {
      const rest = pathname.replace('/api/marvis/training/', '').split('/').filter(Boolean);

      if (rest[0] === 'tasks' && !rest[1]) {
        if (method === 'GET') return send(200, { tasks: training.listTasks(user) });
        if (method === 'POST') {
          if (!canTrain(user)) return send(403, { error: '没有训练权限' });
          const out = training.createTask(user, body);
          return send(out.existed ? 200 : 201, out);
        }
      }

      if (rest[0] === 'tasks' && rest[1] === 'duplicates' && method === 'GET') {
        return send(200, training.duplicateReport(user));
      }

      if (rest[0] === 'tasks' && rest[1] && !rest[2] && method === 'GET') {
        try { return send(200, { task: training.getTask(user, rest[1]) }); }
        catch (e) { return send(e.code || 404, { error: e.message }); }
      }

      if (rest[0] === 'tasks' && rest[1] && rest[2] === 'steps' && rest[3] && method === 'POST') {
        if (!canTrain(user)) return send(403, { error: '没有训练权限' });
        try {
          const out = training.stepAction(user, rest[1], rest[3], String(body.action || ''), body);
          return send(200, out);
        } catch (e) { return send(e.code || 400, { error: e.message }); }
      }

      if (rest[0] === 'profile') {
        if (method === 'GET') return send(200, { profile: training.profile(user), stats: training.stats(user), achievements: training.achievements(user) });
        if (method === 'PATCH') {
          if (!canTrain(user)) return send(403, { error: '没有训练权限' });
          const p = training.updateProfile(user, body);
          return send(200, { profile: p });
        }
      }

      if (rest[0] === 'stats' && method === 'GET') {
        return send(200, { stats: training.stats(user), achievements: training.achievements(user) });
      }

      if (rest[0] === 'metrics' && method === 'GET') {
        return send(200, { metrics: training.metrics(user, rest[1] || 'week') });
      }

      if (rest[0] === 'athlete') {
        if (method === 'GET') return send(200, { athlete: training.athlete(user), baseline: training.baseline(user) });
        if (method === 'PATCH') {
          if (!canTrain(user)) return send(403, { error: '没有训练权限' });
          return send(200, { athlete: training.updateAthlete(user, body), baseline: training.baseline(user) });
        }
      }

      if (rest[0] === 'baseline' && method === 'GET') {
        return send(200, { baseline: training.baseline(user) });
      }

      if (rest[0] === 'evaluate') {
        if (method === 'GET') return send(200, { evaluation: training.evaluate(user, null) });
        if (method === 'POST') {
          if (!canTrain(user)) return send(403, { error: '没有训练权限' });
          return send(200, { evaluation: training.evaluate(user, body.taskId || null) });
        }
      }

      if (rest[0] === 'tasks' && rest[1] && rest[2] === 'rollback' && method === 'POST') {
        if (!canWrite(user)) return send(403, { error: '无写入权限' });
        try { return send(200, training.rollbackTask(user, rest[1], body.version)); }
        catch (e) { return send(e.code || 400, { error: e.message }); }
      }

      if (rest[0] === 'tasks' && rest[1] === 'dedupe' && method === 'POST') {
        if (!canWrite(user)) return send(403, { error: '无写入权限' });
        return send(200, training.dedupeTasks(user));
      }

      if (rest[0] === 'tasks' && rest[1] && rest[2] === 'archive' && method === 'POST') {
        if (!canWrite(user)) return send(403, { error: '无写入权限' });
        try { return send(200, training.archiveTask(user, rest[1])); }
        catch (e) { return send(e.code || 400, { error: e.message }); }
      }

      if (rest[0] === 'tasks' && rest[1] && rest[2] === 'unarchive' && method === 'POST') {
        if (!canWrite(user)) return send(403, { error: '无写入权限' });
        try { return send(200, training.unarchiveTask(user, rest[1])); }
        catch (e) { return send(e.code || 400, { error: e.message }); }
      }

      if (rest[0] === 'tasks' && rest[1] && rest[2] === 'revise' && method === 'POST') {
        if (!canWrite(user)) return send(403, { error: '无写入权限' });
        try { return send(200, training.revise(user, rest[1], body)); }
        catch (e) { return send(e.code || 400, { error: e.message }); }
      }
    }

    if (pathname === '/api/marvis/audit') {
      if (method === 'GET') return send(200, { audits: store.db.audits.filter(a => a.workspaceId === ws.id).slice().reverse().slice(0, 200) });
    }

    if (pathname === '/api/marvis/audit/verify' && method === 'GET') {
      return send(200, verifyAudit(store.db, ws.id));
    }

    if (pathname === '/api/marvis/eval') {
      if (method === 'GET') return send(200, { evals: store.db.evals.filter(e => e.workspaceId === ws.id).slice().reverse() });
      if (method === 'POST') {
        if (!canWrite(user)) return send(403, { error: '无写入权限' });
        const { runSuite } = require('./eval');
        const report = await runSuite();
        report.workspaceId = ws.id;
        store.mutate(db => {
          db.evals.push(report);
          db.evals = db.evals.slice(-20);
          appendAudit(db, { workspaceId: ws.id, actorId: user.id, action: 'eval.run', objectType: 'eval', objectId: report.id, meta: { passRate: report.passRate, total: report.total } });
        });
        return send(200, { report });
      }
    }

    return send(404, { error: '接口不存在' });
  } catch (e) {
    console.error('[marvis/api]', e);
    return send(e.code || 500, { error: e.message });
  }
}

/* 提供给 /ready 的降级诊断：只描述「哪个 provider 没配」，不输出任何密钥内容 */
function secretsSummary() {
  try {
    return require('./secrets').summary();
  } catch (e) {
    return null;
  }
}

module.exports = { handle, store, orchestrator, sessionUser, canWrite, ready, secretsSummary };
