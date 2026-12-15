-- ============================================================
-- Achen AgentPlatform · SQLite Schema v1（M2b 迁移目标）
-- 说明：
--   1) 列名统一 snake_case；JSON 型字段统一以 _json 结尾存 TEXT
--   2) 保留 workspace_id 作为多租户隔离列（所有业务表都有）
--   3) runs.steps 暂以 steps_json 存储（append-only，按运行整取）；
--      training_steps 做正规化，因为要按周/状态/日期查询
--   4) agents 表同时承载两类执行角色：
--        exec_role='platform' → Atlas/Vega/Orion…（LLM 角色，被 orchestrator 调用）
--        exec_role='station'  → 工位执行体（capability 路由，被 engine.js 调用）
--      两类共用身份与状态，但字段语义不同，故用 exec_role 区分而非强行合并
--   5) 迁移完成后由 db/import-json.js 一次性灌入，原 JSON 保留只读
-- ============================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version    TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

-- ---------------- 租户与账号 ----------------
CREATE TABLE IF NOT EXISTS workspaces (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  plan          TEXT,
  quota_tokens  INTEGER NOT NULL DEFAULT 0,
  used_tokens   INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('owner','developer','viewer','member')),
  title         TEXT,
  salt          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_ws ON users(workspace_id, role);
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_ws_id ON users(workspace_id, id);

-- 个人工作台与请求回执同一行保存，恢复时保留外部调用的去重记录。
CREATE TABLE IF NOT EXISTS studios (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  studio_json   TEXT NOT NULL,
  requests_json TEXT NOT NULL,
  UNIQUE (workspace_id, user_id),
  FOREIGN KEY (workspace_id, user_id) REFERENCES users(workspace_id, id)
);

-- 只存令牌哈希：数据库或备份泄露也无法直接冒用会话
CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  workspace_id TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  last_seen_at TEXT,
  ip           TEXT,
  user_agent   TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS api_keys (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name         TEXT NOT NULL,
  prefix       TEXT,
  hash         TEXT NOT NULL,
  created_by   TEXT,
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_keys_ws ON api_keys(workspace_id);

CREATE TABLE IF NOT EXISTS invites (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  email        TEXT,
  role         TEXT NOT NULL DEFAULT 'member',
  prefix       TEXT,
  hash         TEXT NOT NULL,
  created_by   TEXT,
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  used_at      TEXT,
  used_by      TEXT
);
CREATE INDEX IF NOT EXISTS idx_invites_hash ON invites(hash);

CREATE TABLE IF NOT EXISTS password_resets (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  email        TEXT,
  prefix       TEXT,
  hash         TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  used_at      TEXT,
  created_by   TEXT
);
CREATE INDEX IF NOT EXISTS idx_resets_hash ON password_resets(hash);

-- ---------------- 平台配置 ----------------
CREATE TABLE IF NOT EXISTS models (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  provider        TEXT NOT NULL,
  model           TEXT NOT NULL,
  label           TEXT,
  base_url        TEXT,
  quality_score   INTEGER,
  latency_score   INTEGER,
  cost_per1k_in   REAL DEFAULT 0,
  cost_per1k_out  REAL DEFAULT 0,
  context_window  INTEGER,
  capabilities_json TEXT,
  currency        TEXT,
  status          TEXT,
  note            TEXT,
  temperature     REAL,
  created_at      TEXT NOT NULL
);

-- 两类执行角色共表，用 exec_role 区分（见文件头说明）
CREATE TABLE IF NOT EXISTS agents (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL,
  name              TEXT NOT NULL,
  cn                TEXT,
  role              TEXT,
  kind              TEXT,
  persona           TEXT,
  system_prompt     TEXT,
  skills_json       TEXT,
  tools_json        TEXT,
  model_policy      TEXT,
  boundaries_json   TEXT,
  status            TEXT NOT NULL DEFAULT 'active',
  species           TEXT,
  color             TEXT,
  created_at        TEXT NOT NULL,
  -- 工位域（exec_role='station'）
  exec_role         TEXT NOT NULL DEFAULT 'platform',
  platform_agent_id TEXT,
  capability        TEXT,
  station_status    TEXT,
  station_id        TEXT,
  station_note      TEXT
);
CREATE INDEX IF NOT EXISTS idx_agents_ws_role ON agents(workspace_id, exec_role);
CREATE INDEX IF NOT EXISTS idx_agents_station ON agents(station_id);

CREATE TABLE IF NOT EXISTS teams (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name         TEXT NOT NULL,
  description  TEXT,
  strategy     TEXT,
  agent_ids_json TEXT,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tools (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name         TEXT NOT NULL,
  label        TEXT,
  description  TEXT,
  kind         TEXT,
  handler      TEXT,
  read_only    INTEGER DEFAULT 1,
  version      TEXT,
  status       TEXT,
  input_schema_json TEXT,
  created_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tools_name ON tools(workspace_id, name);

CREATE TABLE IF NOT EXISTS scenarios (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name         TEXT NOT NULL,
  description  TEXT,
  input_schema_json TEXT,
  steps_json   TEXT,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL,
  code           TEXT,
  title          TEXT,
  claim          TEXT,
  evidence_level TEXT,
  source         TEXT,
  year           INTEGER,
  tags_json      TEXT,
  applicability  TEXT,
  page           INTEGER
);
CREATE INDEX IF NOT EXISTS idx_knowledge_ws ON knowledge(workspace_id, evidence_level);
CREATE INDEX IF NOT EXISTS idx_knowledge_code ON knowledge(code);

CREATE TABLE IF NOT EXISTS extensions (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name         TEXT NOT NULL,
  kind         TEXT,
  version      TEXT,
  status       TEXT,
  spec_json    TEXT,
  installed_at TEXT,
  description  TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  workspace_id TEXT PRIMARY KEY,
  value_json   TEXT NOT NULL
);

-- ---------------- 运行与计量 ----------------
CREATE TABLE IF NOT EXISTS runs (
  id                 TEXT PRIMARY KEY,
  workspace_id       TEXT NOT NULL,
  team_id            TEXT,
  team_name          TEXT,
  scenario_id        TEXT,
  scenario_name      TEXT,
  task               TEXT NOT NULL,
  status             TEXT NOT NULL,
  input_json         TEXT,
  steps_json         TEXT,
  output_json        TEXT,
  usage_json         TEXT,
  budget_json        TEXT,
  limits_json        TEXT,
  error              TEXT,
  error_code         TEXT,
  created_by         TEXT,
  started_at         TEXT,
  ended_at           TEXT,
  resumed_from       TEXT,
  cancel_requested   INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_runs_ws_time ON runs(workspace_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status);

CREATE TABLE IF NOT EXISTS usage_events (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  run_id       TEXT,
  tokens       INTEGER DEFAULT 0,
  cost         REAL DEFAULT 0,
  currency     TEXT,
  at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_ws_time ON usage_events(workspace_id, at);

-- 哈希链审计：seq 在工作区内连续，唯一约束防止并发插入重号
CREATE TABLE IF NOT EXISTS audits (
  id          TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  seq         INTEGER NOT NULL,
  at          TEXT NOT NULL,
  actor_id    TEXT,
  action      TEXT NOT NULL,
  object_type TEXT,
  object_id   TEXT,
  meta_json   TEXT,
  prev_hash   TEXT NOT NULL,
  hash        TEXT NOT NULL,
  UNIQUE (workspace_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_audits_obj ON audits(object_type, object_id);

CREATE TABLE IF NOT EXISTS evals (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT,
  at            TEXT NOT NULL,
  suite_version TEXT,
  total         INTEGER,
  passed        INTEGER,
  failed        INTEGER,
  pass_rate     REAL,
  status        TEXT,
  environment   TEXT,
  results_json  TEXT
);

-- ---------------- 训练闭环 ----------------
CREATE TABLE IF NOT EXISTS training_profiles (
  user_id       TEXT PRIMARY KEY REFERENCES users(id),
  workspace_id  TEXT NOT NULL,
  display_name  TEXT,
  avatar_json   TEXT,
  prefs_json    TEXT,
  athlete_json  TEXT,
  baseline_json TEXT,
  xp            INTEGER DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS training_tasks (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  source_run_id TEXT,
  title         TEXT NOT NULL,
  goal          TEXT,
  level         TEXT,
  weeks         INTEGER,
  program_json  TEXT,
  versions_json TEXT,
  status        TEXT NOT NULL,
  archived_at   TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  completed_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_user ON training_tasks(user_id, archived_at, status);

-- 训练步骤正规化：按周、状态、完成时间查询是高频路径
CREATE TABLE IF NOT EXISTS training_steps (
  id             TEXT PRIMARY KEY,
  task_id        TEXT NOT NULL REFERENCES training_tasks(id) ON DELETE CASCADE,
  user_id        TEXT NOT NULL,
  week           INTEGER,
  day            TEXT,
  title          TEXT,
  minutes        INTEGER,
  status         TEXT NOT NULL,
  progress       INTEGER DEFAULT 0,
  started_at     TEXT,
  completed_at   TEXT,
  rpe            INTEGER,
  actual_minutes INTEGER,
  skip_reason    TEXT,
  exercises_json TEXT,
  feedback_json  TEXT
);
CREATE INDEX IF NOT EXISTS idx_steps_task ON training_steps(task_id, week, day);
CREATE INDEX IF NOT EXISTS idx_steps_user_time ON training_steps(user_id, completed_at);
CREATE INDEX IF NOT EXISTS idx_steps_status ON training_steps(status);
