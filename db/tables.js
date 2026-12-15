/**
 * db/tables.js · 表定义（JSON ↔ SQLite 的唯一映射来源）
 *
 * 为什么单独一个文件：
 *   导入脚本、仓储层、一致性校验都需要知道「字段怎么对应」。
 *   写在三处必然漂移，所以收口到这里。新增字段只改这一个文件。
 *
 * 约定：
 *   source  内存库里的集合名（数组）
 *   pk      主键列（upsert 依赖它）
 *   map     单条记录 → 行对象（列名用 snake_case）
 *   expand  可选的展开函数，用于「一条源记录 → 多行」（如训练任务拆步骤）
 */
'use strict';

const crypto = require('crypto');
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const arr = v => (Array.isArray(v) ? v : []);

module.exports = [
  {
    table: 'workspaces', source: 'workspaces', pk: 'id',
    columns: ['id', 'name', 'plan', 'quota_tokens', 'used_tokens', 'created_at'],
    map: w => ({
      id: w.id, name: w.name, plan: w.plan, quota_tokens: w.quotaTokens || 0,
      used_tokens: w.usedTokens || 0, created_at: w.createdAt
    })
  },
  {
    table: 'users', source: 'users', pk: 'id',
    columns: ['id', 'workspace_id', 'email', 'name', 'role', 'title', 'salt', 'password_hash', 'status', 'created_at'],
    map: u => ({
      id: u.id, workspace_id: u.workspaceId, email: String(u.email || '').toLowerCase(),
      name: u.name, role: u.role, title: u.title, salt: u.salt,
      password_hash: u.passwordHash, status: u.status || 'active', created_at: u.createdAt
    })
  },
  {
    table: 'studios', source: 'studios', pk: 'id',
    columns: ['id', 'workspace_id', 'user_id', 'studio_json', 'requests_json'],
    map: s => ({
      id: sha256(JSON.stringify([s.workspaceId, s.userId])),
      workspace_id: s.workspaceId, user_id: s.userId,
      studio_json: JSON.stringify(s.studio), requests_json: JSON.stringify(arr(s.requests))
    })
  },
  {
    table: 'sessions', source: 'sessions', pk: 'token_hash',
    columns: ['token_hash', 'user_id', 'workspace_id', 'created_at', 'expires_at'],
    /* 源文件里可能还残留明文 token；只写哈希，明文永不落库 */
    map: s => ({
      token_hash: s.tokenHash || (s.token ? sha256(s.token) : ''),
      user_id: s.userId, workspace_id: s.workspaceId,
      created_at: s.createdAt, expires_at: s.expiresAt
    }),
    filter: r => Boolean(r.token_hash && r.user_id)
  },
  {
    table: 'api_keys', source: 'apiKeys', pk: 'id',
    columns: ['id', 'workspace_id', 'name', 'prefix', 'hash', 'created_by', 'created_at', 'last_used_at', 'revoked_at'],
    map: k => ({
      id: k.id, workspace_id: k.workspaceId, name: k.name, prefix: k.prefix, hash: k.hash,
      created_by: k.createdBy, created_at: k.createdAt, last_used_at: k.lastUsedAt, revoked_at: k.revokedAt
    })
  },
  {
    table: 'invites', source: 'invites', pk: 'id',
    columns: ['id', 'workspace_id', 'email', 'role', 'prefix', 'hash', 'created_by', 'created_at', 'expires_at', 'used_at', 'used_by'],
    map: i => ({
      id: i.id, workspace_id: i.workspaceId, email: i.email, role: i.role, prefix: i.prefix,
      hash: i.hash, created_by: i.createdBy, created_at: i.createdAt, expires_at: i.expiresAt,
      used_at: i.usedAt, used_by: i.usedBy
    })
  },
  {
    table: 'password_resets', source: 'passwordResets', pk: 'id',
    columns: ['id', 'workspace_id', 'user_id', 'email', 'prefix', 'hash', 'created_at', 'expires_at', 'used_at', 'created_by'],
    map: r => ({
      id: r.id, workspace_id: r.workspaceId, user_id: r.userId, email: r.email, prefix: r.prefix,
      hash: r.hash, created_at: r.createdAt, expires_at: r.expiresAt, used_at: r.usedAt, created_by: r.createdBy
    })
  },
  {
    table: 'models', source: 'models', pk: 'id',
    columns: ['id', 'name', 'provider', 'model', 'label', 'base_url', 'quality_score', 'latency_score',
      'cost_per1k_in', 'cost_per1k_out', 'context_window', 'capabilities_json', 'currency', 'status', 'note', 'created_at'],
    map: m => ({
      id: m.id, name: m.name, provider: m.provider, model: m.model, label: m.label, base_url: m.baseUrl,
      quality_score: m.qualityScore, latency_score: m.latencyScore,
      cost_per1k_in: m.costPer1kIn, cost_per1k_out: m.costPer1kOut,
      context_window: m.contextWindow, capabilities_json: JSON.stringify(arr(m.capabilities)),
      currency: m.currency, status: m.status, note: m.note, created_at: m.createdAt
    })
  },
  {
    table: 'agents', source: 'agents', pk: 'id',
    columns: ['id', 'workspace_id', 'name', 'cn', 'role', 'kind', 'persona', 'system_prompt', 'skills_json',
      'tools_json', 'model_policy', 'boundaries_json', 'status', 'species', 'color', 'created_at',
      'exec_role', 'platform_agent_id', 'capability', 'station_status', 'station_id', 'station_note'],
    map: a => ({
      id: a.id, workspace_id: a.workspaceId, name: a.name, cn: a.cn, role: a.role, kind: a.kind,
      persona: a.persona, system_prompt: a.systemPrompt,
      skills_json: JSON.stringify(arr(a.skills)), tools_json: JSON.stringify(arr(a.tools)),
      model_policy: a.modelPolicy, boundaries_json: JSON.stringify(arr(a.boundaries)),
      status: a.status, species: a.species, color: a.color, created_at: a.createdAt,
      exec_role: a.execRole || 'platform', platform_agent_id: a.platformAgentId || null,
      capability: a.capability || null, station_status: a.stationStatus || null,
      station_id: a.stationId || null, station_note: a.stationNote || null
    })
  },
  {
    table: 'teams', source: 'teams', pk: 'id',
    columns: ['id', 'workspace_id', 'name', 'description', 'strategy', 'agent_ids_json', 'created_at'],
    map: t => ({
      id: t.id, workspace_id: t.workspaceId, name: t.name, description: t.description,
      strategy: t.strategy, agent_ids_json: JSON.stringify(arr(t.agentIds)), created_at: t.createdAt
    })
  },
  {
    table: 'tools', source: 'tools', pk: 'id',
    columns: ['id', 'workspace_id', 'name', 'label', 'description', 'kind', 'handler', 'read_only',
      'version', 'status', 'input_schema_json', 'created_at'],
    map: t => ({
      id: t.id, workspace_id: t.workspaceId, name: t.name, label: t.label, description: t.description,
      kind: t.kind, handler: t.handler, read_only: t.readOnly !== false ? 1 : 0,
      version: t.version, status: t.status,
      input_schema_json: JSON.stringify(t.inputSchema || {}), created_at: t.createdAt
    })
  },
  {
    table: 'scenarios', source: 'scenarios', pk: 'id',
    columns: ['id', 'workspace_id', 'name', 'description', 'input_schema_json', 'steps_json', 'created_at'],
    map: s => ({
      id: s.id, workspace_id: s.workspaceId, name: s.name, description: s.description,
      input_schema_json: JSON.stringify(s.inputSchema || {}),
      steps_json: JSON.stringify(arr(s.steps)), created_at: s.createdAt
    })
  },
  {
    table: 'knowledge', source: 'knowledge', pk: 'id',
    columns: ['id', 'workspace_id', 'code', 'title', 'claim', 'evidence_level', 'source', 'year',
      'tags_json', 'applicability', 'page'],
    map: k => ({
      id: k.id, workspace_id: k.workspaceId, code: k.code, title: k.title, claim: k.claim,
      evidence_level: k.evidenceLevel, source: k.source, year: k.year,
      tags_json: JSON.stringify(arr(k.tags)), applicability: k.applicability, page: k.page
    })
  },
  {
    table: 'extensions', source: 'extensions', pk: 'id',
    columns: ['id', 'workspace_id', 'name', 'kind', 'version', 'status', 'spec_json', 'installed_at', 'description'],
    map: e => ({
      id: e.id, workspace_id: e.workspaceId, name: e.name, kind: e.kind, version: e.version,
      status: e.status, spec_json: JSON.stringify(e.spec || {}),
      installed_at: e.installedAt, description: e.description
    })
  },
  {
    table: 'settings', source: 'settings', pk: 'workspace_id',
    columns: ['workspace_id', 'value_json'],
    /* settings 是对象（workspaceId → 配置），不是数组，所以用 expand 展开 */
    expand: mv => Object.entries(mv.settings || {}).map(([ws, v]) => ({
      workspace_id: ws, value_json: JSON.stringify(v)
    }))
  },
  {
    table: 'runs', source: 'runs', pk: 'id',
    columns: ['id', 'workspace_id', 'team_id', 'team_name', 'scenario_id', 'scenario_name', 'task', 'status',
      'input_json', 'steps_json', 'output_json', 'usage_json', 'budget_json', 'limits_json',
      'error', 'error_code', 'created_by', 'started_at', 'ended_at', 'resumed_from', 'cancel_requested'],
    map: r => ({
      id: r.id, workspace_id: r.workspaceId, team_id: r.teamId, team_name: r.teamName,
      scenario_id: r.scenarioId, scenario_name: r.scenarioName, task: r.task, status: r.status,
      input_json: JSON.stringify(r.input || {}),
      steps_json: JSON.stringify(arr(r.steps)),
      output_json: JSON.stringify(r.output === undefined ? null : r.output),
      usage_json: JSON.stringify(r.usage || {}),
      budget_json: JSON.stringify(r.budget || {}),
      limits_json: JSON.stringify(r.limits || {}),
      error: r.error, error_code: r.errorCode, created_by: r.createdBy,
      started_at: r.startedAt, ended_at: r.endedAt, resumed_from: r.resumedFrom,
      cancel_requested: r.cancelRequested ? 1 : 0
    })
  },
  {
    table: 'usage_events', source: 'usage', pk: 'id',
    columns: ['id', 'workspace_id', 'run_id', 'tokens', 'cost', 'currency', 'at'],
    map: u => ({
      id: u.id, workspace_id: u.workspaceId, run_id: u.runId,
      tokens: u.tokens || 0, cost: u.cost || 0, currency: u.currency, at: u.at
    })
  },
  {
    table: 'audits', source: 'audits', pk: 'id',
    columns: ['id', 'workspace_id', 'seq', 'at', 'actor_id', 'action', 'object_type', 'object_id',
      'meta_json', 'prev_hash', 'hash'],
    map: a => ({
      id: a.id, workspace_id: a.workspaceId, seq: a.seq, at: a.at, actor_id: a.actorId,
      action: a.action, object_type: a.objectType, object_id: a.objectId,
      meta_json: JSON.stringify(a.meta || {}), prev_hash: a.prevHash, hash: a.hash
    })
  },
  {
    table: 'evals', source: 'evals', pk: 'id',
    columns: ['id', 'workspace_id', 'at', 'suite_version', 'total', 'passed', 'failed', 'pass_rate',
      'status', 'environment', 'results_json'],
    map: e => ({
      id: e.id, workspace_id: e.workspaceId, at: e.at, suite_version: e.suiteVersion,
      total: e.total, passed: e.passed, failed: e.failed, pass_rate: e.passRate,
      status: e.status, environment: e.environment, results_json: JSON.stringify(arr(e.results))
    })
  },
  {
    table: 'training_profiles', source: 'trainingProfiles', pk: 'user_id',
    columns: ['user_id', 'workspace_id', 'display_name', 'avatar_json', 'prefs_json', 'athlete_json',
      'baseline_json', 'xp', 'created_at', 'updated_at'],
    map: p => ({
      user_id: p.userId, workspace_id: p.workspaceId, display_name: p.displayName,
      avatar_json: JSON.stringify(p.avatar || {}), prefs_json: JSON.stringify(p.prefs || {}),
      athlete_json: JSON.stringify(p.athlete || {}), baseline_json: JSON.stringify(p.baseline || {}),
      xp: p.xp || 0, created_at: p.createdAt, updated_at: p.updatedAt
    })
  },
  {
    table: 'training_tasks', source: 'trainingTasks', pk: 'id',
    columns: ['id', 'workspace_id', 'user_id', 'source_run_id', 'title', 'goal', 'level', 'weeks',
      'program_json', 'versions_json', 'status', 'archived_at', 'created_at', 'updated_at', 'completed_at'],
    map: t => ({
      id: t.id, workspace_id: t.workspaceId, user_id: t.userId, source_run_id: t.sourceRunId,
      title: t.title, goal: t.goal, level: t.level, weeks: t.weeks,
      program_json: JSON.stringify(t.program || {}),
      versions_json: JSON.stringify(arr(t.versions)),
      status: t.status, archived_at: t.archivedAt, created_at: t.createdAt,
      updated_at: t.updatedAt, completed_at: t.completedAt
    })
  },
  {
    table: 'training_steps', source: 'trainingTasks', pk: 'id',
    columns: ['id', 'task_id', 'user_id', 'week', 'day', 'title', 'minutes', 'status', 'progress',
      'started_at', 'completed_at', 'rpe', 'actual_minutes', 'skip_reason',
      'exercises_json', 'feedback_json'],
    /* 步骤是任务的子集合，没有独立的顶层集合，必须走 expand / mapStep。
       nested 标记让 repo 在「单条 upsert」时报错提醒，而不是静默写错对象。 */
    nested: true,
    expand: mv => {
      const rows = [];
      arr(mv.trainingTasks).forEach(t => {
        arr(t.steps).forEach(s => rows.push(mapStep(s, t)));
      });
      return rows;
    }
  }
];

/* 步骤的映射单独定义（expand 与单条 upsert 共用同一份逻辑） */
function mapStep(s, task) {
  return {
    id: s.id, task_id: task.id, user_id: task.userId, week: s.week, day: s.day, title: s.title,
    minutes: s.minutes, status: s.status, progress: s.progress || 0,
    started_at: s.startedAt, completed_at: s.completedAt, rpe: s.rpe,
    actual_minutes: s.actualMinutes, skip_reason: s.skipReason,
    exercises_json: JSON.stringify(arr(s.exercises)),
    feedback_json: JSON.stringify(arr(s.feedback))
  };
}

/* 表定义里 source 为数组的，取出行数组；有 expand 的用 expand */
function rowsFor(def, mv) {
  if (typeof def.expand === 'function') return def.expand(mv);
  if (typeof def.map !== 'function') throw new Error('表 ' + def.table + ' 缺少 map 且无 expand');
  const list = Array.isArray(mv[def.source]) ? mv[def.source] : [];
  let rows = list.map(def.map);
  if (typeof def.filter === 'function') rows = rows.filter(def.filter);
  return rows;
}

module.exports.mapStep = mapStep;
module.exports.rowsFor = rowsFor;
module.exports.byTable = name => module.exports.find(d => d.table === name) || null;
