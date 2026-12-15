/* ============================================================
   db/import-json.js · JSON → SQLite 一次性导入（M2b 前置工具）
   安全约束：
     - 默认 **dry-run**：只统计、不建库、不写盘
     - 必须显式 --write 才会创建数据库文件
     - 目标文件已存在时必须加 --reset 才会覆盖，避免误删
     - 只读源文件，绝不修改 data/marvis/marvis.json
   用法：
     node db/import-json.js                       # 预演：打印将导入的行数
     node db/import-json.js --write                # 写入默认路径 data/import-preview.db
     node db/import-json.js --write --out /tmp/x.db --reset
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const driver = require('./driver');
const studios = require('./tables').byTable('studios');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'data', 'marvis', 'marvis.json');

function parseArgs(argv) {
  const out = { write: false, reset: false, out: path.join(ROOT, 'data', 'import-preview.db') };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--write') out.write = true;
    else if (a === '--reset') out.reset = true;
    else if (a === '--out') out.out = path.resolve(argv[++i] || '');
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a.startsWith('--out=')) out.out = path.resolve(a.slice(6));
    else throw new Error('未知参数：' + a);
  }
  return out;
}

function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }

function mustArray(v) { return Array.isArray(v) ? v : []; }

/* ---------------- 行映射（JSON 字段 → 表列） ---------------- */
function mapAll(db, mv) {
  const counts = {};

  counts.workspaces = driver.insertMany(db, 'workspaces',
    ['id', 'name', 'plan', 'quota_tokens', 'used_tokens', 'created_at'],
    mustArray(mv.workspaces).map(w => ({
      id: w.id, name: w.name, plan: w.plan, quota_tokens: w.quotaTokens || 0,
      used_tokens: w.usedTokens || 0, created_at: w.createdAt
    })));

  counts.users = driver.insertMany(db, 'users',
    ['id', 'workspace_id', 'email', 'name', 'role', 'title', 'salt', 'password_hash', 'status', 'created_at'],
    mustArray(mv.users).map(u => ({
      id: u.id, workspace_id: u.workspaceId, email: String(u.email || '').toLowerCase(),
      name: u.name, role: u.role, title: u.title, salt: u.salt,
      password_hash: u.passwordHash, status: u.status || 'active', created_at: u.createdAt
    })));

  counts.studios = driver.insertMany(db, studios.table, studios.columns, mustArray(mv.studios).map(studios.map));

  /* 会话：源文件里可能还是明文 token；导入时只写哈希，明文不落库 */
  counts.sessions = driver.insertMany(db, 'sessions',
    ['token_hash', 'user_id', 'workspace_id', 'created_at', 'expires_at'],
    mustArray(mv.sessions)
      .map(s => ({
        token_hash: s.tokenHash || (s.token ? sha256(s.token) : ''),
        user_id: s.userId, workspace_id: s.workspaceId,
        created_at: s.createdAt, expires_at: s.expiresAt
      }))
      .filter(s => s.token_hash && s.user_id));

  counts.api_keys = driver.insertMany(db, 'api_keys',
    ['id', 'workspace_id', 'name', 'prefix', 'hash', 'created_by', 'created_at', 'last_used_at', 'revoked_at'],
    mustArray(mv.apiKeys).map(k => ({
      id: k.id, workspace_id: k.workspaceId, name: k.name, prefix: k.prefix, hash: k.hash,
      created_by: k.createdBy, created_at: k.createdAt, last_used_at: k.lastUsedAt, revoked_at: k.revokedAt
    })));

  counts.invites = driver.insertMany(db, 'invites',
    ['id', 'workspace_id', 'email', 'role', 'prefix', 'hash', 'created_by', 'created_at', 'expires_at', 'used_at', 'used_by'],
    mustArray(mv.invites).map(i => ({
      id: i.id, workspace_id: i.workspaceId, email: i.email, role: i.role, prefix: i.prefix,
      hash: i.hash, created_by: i.createdBy, created_at: i.createdAt, expires_at: i.expiresAt,
      used_at: i.usedAt, used_by: i.usedBy
    })));

  counts.password_resets = driver.insertMany(db, 'password_resets',
    ['id', 'workspace_id', 'user_id', 'email', 'prefix', 'hash', 'created_at', 'expires_at', 'used_at', 'created_by'],
    mustArray(mv.passwordResets).map(r => ({
      id: r.id, workspace_id: r.workspaceId, user_id: r.userId, email: r.email, prefix: r.prefix,
      hash: r.hash, created_at: r.createdAt, expires_at: r.expiresAt, used_at: r.usedAt, created_by: r.createdBy
    })));

  counts.models = driver.insertMany(db, 'models',
    ['id', 'name', 'provider', 'model', 'label', 'base_url', 'quality_score', 'latency_score',
      'cost_per1k_in', 'cost_per1k_out', 'context_window', 'capabilities_json', 'currency', 'status', 'note', 'created_at'],
    mustArray(mv.models).map(m => ({
      id: m.id, name: m.name, provider: m.provider, model: m.model, label: m.label, base_url: m.baseUrl,
      quality_score: m.qualityScore, latency_score: m.latencyScore,
      cost_per1k_in: m.costPer1kIn, cost_per1k_out: m.costPer1kOut,
      context_window: m.contextWindow, capabilities_json: JSON.stringify(m.capabilities || []),
      currency: m.currency, status: m.status, note: m.note, created_at: m.createdAt
    })));

  counts.agents = driver.insertMany(db, 'agents',
    ['id', 'workspace_id', 'name', 'cn', 'role', 'kind', 'persona', 'system_prompt', 'skills_json',
      'tools_json', 'model_policy', 'boundaries_json', 'status', 'species', 'color', 'created_at',
      'exec_role', 'platform_agent_id', 'capability', 'station_status', 'station_id', 'station_note'],
    mustArray(mv.agents).map(a => ({
      id: a.id, workspace_id: a.workspaceId, name: a.name, cn: a.cn, role: a.role, kind: a.kind,
      persona: a.persona, system_prompt: a.systemPrompt,
      skills_json: JSON.stringify(a.skills || []), tools_json: JSON.stringify(a.tools || []),
      model_policy: a.modelPolicy, boundaries_json: JSON.stringify(a.boundaries || []),
      status: a.status, species: a.species, color: a.color, created_at: a.createdAt,
      /* 平台 Agent 的默认执行角色；工位执行体（db.json）在 M2a 单独导入并指向 platform_agent_id */
      exec_role: a.execRole || 'platform',
      platform_agent_id: a.platformAgentId || null,
      capability: a.capability || null,
      station_status: a.stationStatus || null,
      station_id: a.stationId || null,
      station_note: a.stationNote || null
    })));

  counts.teams = driver.insertMany(db, 'teams',
    ['id', 'workspace_id', 'name', 'description', 'strategy', 'agent_ids_json', 'created_at'],
    mustArray(mv.teams).map(t => ({
      id: t.id, workspace_id: t.workspaceId, name: t.name, description: t.description,
      strategy: t.strategy, agent_ids_json: JSON.stringify(t.agentIds || []), created_at: t.createdAt
    })));

  counts.tools = driver.insertMany(db, 'tools',
    ['id', 'workspace_id', 'name', 'label', 'description', 'kind', 'handler', 'read_only',
      'version', 'status', 'input_schema_json', 'created_at'],
    mustArray(mv.tools).map(t => ({
      id: t.id, workspace_id: t.workspaceId, name: t.name, label: t.label, description: t.description,
      kind: t.kind, handler: t.handler, read_only: t.readOnly !== false ? 1 : 0,
      version: t.version, status: t.status,
      input_schema_json: JSON.stringify(t.inputSchema || {}), created_at: t.createdAt
    })));

  counts.scenarios = driver.insertMany(db, 'scenarios',
    ['id', 'workspace_id', 'name', 'description', 'input_schema_json', 'steps_json', 'created_at'],
    mustArray(mv.scenarios).map(s => ({
      id: s.id, workspace_id: s.workspaceId, name: s.name, description: s.description,
      input_schema_json: JSON.stringify(s.inputSchema || {}),
      steps_json: JSON.stringify(s.steps || []), created_at: s.createdAt
    })));

  counts.knowledge = driver.insertMany(db, 'knowledge',
    ['id', 'workspace_id', 'code', 'title', 'claim', 'evidence_level', 'source', 'year',
      'tags_json', 'applicability', 'page'],
    mustArray(mv.knowledge).map(k => ({
      id: k.id, workspace_id: k.workspaceId, code: k.code, title: k.title, claim: k.claim,
      evidence_level: k.evidenceLevel, source: k.source, year: k.year,
      tags_json: JSON.stringify(k.tags || []), applicability: k.applicability, page: k.page
    })));

  counts.extensions = driver.insertMany(db, 'extensions',
    ['id', 'workspace_id', 'name', 'kind', 'version', 'status', 'spec_json', 'installed_at', 'description'],
    mustArray(mv.extensions).map(e => ({
      id: e.id, workspace_id: e.workspaceId, name: e.name, kind: e.kind, version: e.version,
      status: e.status, spec_json: JSON.stringify(e.spec || {}),
      installed_at: e.installedAt, description: e.description
    })));

  counts.settings = driver.insertMany(db, 'settings', ['workspace_id', 'value_json'],
    Object.entries(mv.settings || {}).map(([ws, v]) => ({ workspace_id: ws, value_json: JSON.stringify(v) })));

  counts.runs = driver.insertMany(db, 'runs',
    ['id', 'workspace_id', 'team_id', 'team_name', 'scenario_id', 'scenario_name', 'task', 'status',
      'input_json', 'steps_json', 'output_json', 'usage_json', 'budget_json', 'limits_json',
      'error', 'error_code', 'created_by', 'started_at', 'ended_at', 'resumed_from', 'cancel_requested'],
    mustArray(mv.runs).map(r => ({
      id: r.id, workspace_id: r.workspaceId, team_id: r.teamId, team_name: r.teamName,
      scenario_id: r.scenarioId, scenario_name: r.scenarioName, task: r.task, status: r.status,
      input_json: JSON.stringify(r.input || {}),
      steps_json: JSON.stringify(r.steps || []),
      output_json: JSON.stringify(r.output || null),
      usage_json: JSON.stringify(r.usage || {}),
      budget_json: JSON.stringify(r.budget || {}),
      limits_json: JSON.stringify(r.limits || {}),
      error: r.error, error_code: r.errorCode, created_by: r.createdBy,
      started_at: r.startedAt, ended_at: r.endedAt, resumed_from: r.resumedFrom,
      cancel_requested: r.cancelRequested ? 1 : 0
    })));

  counts.usage_events = driver.insertMany(db, 'usage_events',
    ['id', 'workspace_id', 'run_id', 'tokens', 'cost', 'currency', 'at'],
    mustArray(mv.usage).map(u => ({
      id: u.id, workspace_id: u.workspaceId, run_id: u.runId,
      tokens: u.tokens || 0, cost: u.cost || 0, currency: u.currency, at: u.at
    })));

  counts.audits = driver.insertMany(db, 'audits',
    ['id', 'workspace_id', 'seq', 'at', 'actor_id', 'action', 'object_type', 'object_id',
      'meta_json', 'prev_hash', 'hash'],
    mustArray(mv.audits).map(a => ({
      id: a.id, workspace_id: a.workspaceId, seq: a.seq, at: a.at, actor_id: a.actorId,
      action: a.action, object_type: a.objectType, object_id: a.objectId,
      meta_json: JSON.stringify(a.meta || {}), prev_hash: a.prevHash, hash: a.hash
    })));

  counts.evals = driver.insertMany(db, 'evals',
    ['id', 'workspace_id', 'at', 'suite_version', 'total', 'passed', 'failed', 'pass_rate',
      'status', 'environment', 'results_json'],
    mustArray(mv.evals).map(e => ({
      id: e.id, workspace_id: e.workspaceId, at: e.at, suite_version: e.suiteVersion,
      total: e.total, passed: e.passed, failed: e.failed, pass_rate: e.passRate,
      status: e.status, environment: e.environment, results_json: JSON.stringify(e.results || [])
    })));

  counts.training_profiles = driver.insertMany(db, 'training_profiles',
    ['user_id', 'workspace_id', 'display_name', 'avatar_json', 'prefs_json', 'athlete_json',
      'baseline_json', 'xp', 'created_at', 'updated_at'],
    mustArray(mv.trainingProfiles).map(p => ({
      user_id: p.userId, workspace_id: p.workspaceId, display_name: p.displayName,
      avatar_json: JSON.stringify(p.avatar || {}), prefs_json: JSON.stringify(p.prefs || {}),
      athlete_json: JSON.stringify(p.athlete || {}), baseline_json: JSON.stringify(p.baseline || {}),
      xp: p.xp || 0, created_at: p.createdAt, updated_at: p.updatedAt
    })));

  counts.training_tasks = driver.insertMany(db, 'training_tasks',
    ['id', 'workspace_id', 'user_id', 'source_run_id', 'title', 'goal', 'level', 'weeks',
      'program_json', 'versions_json', 'status', 'archived_at', 'created_at', 'updated_at', 'completed_at'],
    mustArray(mv.trainingTasks).map(t => ({
      id: t.id, workspace_id: t.workspaceId, user_id: t.userId, source_run_id: t.sourceRunId,
      title: t.title, goal: t.goal, level: t.level, weeks: t.weeks,
      program_json: JSON.stringify(t.program || {}),
      versions_json: JSON.stringify(t.versions || []),
      status: t.status, archived_at: t.archivedAt, created_at: t.createdAt,
      updated_at: t.updatedAt, completed_at: t.completedAt
    })));

  const stepRows = [];
  mustArray(mv.trainingTasks).forEach(t => {
    mustArray(t.steps).forEach(s => {
      stepRows.push({
        id: s.id, task_id: t.id, user_id: t.userId, week: s.week, day: s.day, title: s.title,
        minutes: s.minutes, status: s.status, progress: s.progress || 0,
        started_at: s.startedAt, completed_at: s.completedAt, rpe: s.rpe,
        actual_minutes: s.actualMinutes, skip_reason: s.skipReason,
        exercises_json: JSON.stringify(s.exercises || []),
        feedback_json: JSON.stringify(s.feedback || [])
      });
    });
  });
  counts.training_steps = driver.insertMany(db, 'training_steps',
    ['id', 'task_id', 'user_id', 'week', 'day', 'title', 'minutes', 'status', 'progress',
      'started_at', 'completed_at', 'rpe', 'actual_minutes', 'skip_reason',
      'exercises_json', 'feedback_json'], stepRows);

  driver.run(db, 'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
    ['0001_init', new Date().toISOString()]);

  return counts;
}

/* ---------------- 期望值（dry-run 用同一套计算，确保与写入口径一致） ---------------- */
function expectedCounts(mv) {
  const stepTotal = mustArray(mv.trainingTasks).reduce((n, t) => n + mustArray(t.steps).length, 0);
  const sessionTotal = mustArray(mv.sessions).filter(s => (s.tokenHash || s.token) && s.userId).length;
  return {
    workspaces: mustArray(mv.workspaces).length,
    users: mustArray(mv.users).length,
    studios: mustArray(mv.studios).length,
    sessions: sessionTotal,
    api_keys: mustArray(mv.apiKeys).length,
    invites: mustArray(mv.invites).length,
    password_resets: mustArray(mv.passwordResets).length,
    models: mustArray(mv.models).length,
    agents: mustArray(mv.agents).length,
    teams: mustArray(mv.teams).length,
    tools: mustArray(mv.tools).length,
    scenarios: mustArray(mv.scenarios).length,
    knowledge: mustArray(mv.knowledge).length,
    extensions: mustArray(mv.extensions).length,
    settings: Object.keys(mv.settings || {}).length,
    runs: mustArray(mv.runs).length,
    usage_events: mustArray(mv.usage).length,
    audits: mustArray(mv.audits).length,
    evals: mustArray(mv.evals).length,
    training_profiles: mustArray(mv.trainingProfiles).length,
    training_tasks: mustArray(mv.trainingTasks).length,
    training_steps: stepTotal
  };
}

/* ---------------- 校验 ---------------- */
function verify(db, expected, problems) {
  const got = driver.tableCounts(db);
  Object.keys(expected).forEach(k => {
    if (got[k] !== expected[k]) problems.push('行数不一致 ' + k + '：期望 ' + expected[k] + '，实际 ' + got[k]);
  });

  /* 审计链：seq 连续 + 哈希串接正确 */
  const rows = driver.all(db, 'SELECT workspace_id, seq, at, actor_id, action, object_type, object_id, meta_json, prev_hash, hash FROM audits ORDER BY workspace_id, seq');
  const byWs = new Map();
  rows.forEach(r => {
    if (!byWs.has(r.workspace_id)) byWs.set(r.workspace_id, []);
    byWs.get(r.workspace_id).push(r);
  });
  byWs.forEach((list, ws) => {
    let prev = 'GENESIS';
    list.forEach((r, i) => {
      if (r.seq !== i + 1) problems.push('审计 seq 不连续：' + ws + ' 第 ' + (i + 1) + ' 条 seq=' + r.seq);
      const payload = {
        workspaceId: r.workspace_id, seq: r.seq, at: r.at, actorId: r.actor_id,
        action: r.action, objectType: r.object_type, objectId: r.object_id,
        meta: JSON.parse(r.meta_json || '{}')
      };
      const expect = sha256(prev + '|' + JSON.stringify(payload));
      if (r.prev_hash !== prev) problems.push('审计 prevHash 断裂：' + ws + ' seq=' + r.seq);
      if (r.hash !== expect) problems.push('审计 hash 不匹配：' + ws + ' seq=' + r.seq);
      prev = r.hash;
    });
  });

  /* 会话里不应出现明文（列本身只有哈希，这里验证格式） */
  const badSessions = driver.get(db, "SELECT COUNT(*) AS c FROM sessions WHERE length(token_hash) <> 64").c;
  if (badSessions) problems.push('有 ' + badSessions + ' 条会话的 token_hash 长度异常');

  /* 训练步骤应全部挂在存在的任务上（外键开启时的兜底） */
  const orphan = driver.get(db, 'SELECT COUNT(*) AS c FROM training_steps s LEFT JOIN training_tasks t ON t.id = s.task_id WHERE t.id IS NULL').c;
  if (orphan) problems.push('有 ' + orphan + ' 条训练步骤找不到所属任务');

  return got;
}

/* ---------------- 入口 ---------------- */
function main() {
  let args;
  try { args = parseArgs(process.argv); }
  catch (e) { console.error('[import] ' + e.message); process.exit(1); }

  if (args.help) {
    console.log('用法: node db/import-json.js [--write] [--out <path>] [--reset]');
    console.log('  默认 dry-run，只打印将导入的行数');
    return;
  }
  if (!args.out.endsWith('.db')) {
    console.error('[import] --out 必须是 .db 文件路径');
    process.exit(1);
  }
  if (!fs.existsSync(SRC)) {
    console.error('[import] 源文件不存在：' + SRC);
    process.exit(1);
  }

  let mv;
  try { mv = JSON.parse(fs.readFileSync(SRC, 'utf8')); }
  catch (e) { console.error('[import] 源文件解析失败：' + e.message); process.exit(1); }

  const expected = expectedCounts(mv);

  if (!args.write) {
    console.log('=== dry-run（不写盘）===');
    console.log('源文件   ' + SRC + '  (' + (fs.statSync(SRC).size / 1048576).toFixed(1) + ' MB)');
    console.log('目标     ' + args.out);
    console.log('');
    Object.entries(expected).forEach(([k, v]) => console.log('  ' + k.padEnd(20) + v));
    console.log('\n合计行数 ' + Object.values(expected).reduce((a, b) => a + b, 0));
    console.log('加 --write 才会真正建库。');
    return;
  }

  if (fs.existsSync(args.out) && !args.reset) {
    console.error('[import] 目标已存在：' + args.out + '（如需覆盖请加 --reset）');
    process.exit(2);
  }

  for (const f of [args.out, args.out + '-wal', args.out + '-shm']) {
    if (fs.existsSync(f)) {
      try { fs.unlinkSync(f); } catch (e) { console.error('[import] 无法删除旧文件 ' + f + '：' + e.message); process.exit(1); }
    }
  }

  const db = driver.open(args.out);
  const problems = [];
  let counts = null;
  try {
    driver.applySchema(db);
    driver.tx(db, () => {
      counts = mapAll(db, mv);
      return true;
    });
    const got = verify(db, expected, problems);
    console.log('=== 导入完成 ===');
    console.log('目标库   ' + args.out + '  (' + (fs.statSync(args.out).size / 1048576).toFixed(2) + ' MB)');
    console.log('');
    Object.keys(expected).forEach(k => {
      const ok = got[k] === expected[k];
      console.log('  ' + (ok ? '✓' : '✗') + ' ' + k.padEnd(20) + String(got[k]).padStart(6) + ' / ' + expected[k]);
    });
    if (problems.length) {
      console.log('\n校验问题 ' + problems.length + ' 条：');
      problems.slice(0, 20).forEach(p => console.log('  - ' + p));
    } else {
      console.log('\n校验：行数、审计哈希链、会话格式、训练步骤归属 全部通过。');
    }
  } catch (e) {
    console.error('[import] 失败：' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    try { db.close(); } catch (e) {}
  }
  if (problems.length) process.exitCode = 1;
}

if (require.main === module) main();

module.exports = { expectedCounts, mapAll, verify };
