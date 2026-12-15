/* ============================================================
   marvis · 平台控制面数据层
   单一工作区试点：串行同步写 + 原子替换 + 每日备份。
   所有实体按 workspaceId 隔离；审计为哈希链。
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { METRIC_DEFS } = require('./sports/metrics');
const { RULES } = require('./sports/rules');

function nowISO() { return new Date().toISOString(); }
function localDayKey(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  if (!d || isNaN(d.getTime())) return String(input || '').slice(0, 10);
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  return bj.getUTCFullYear() + '-' + String(bj.getUTCMonth() + 1).padStart(2, '0') + '-' + String(bj.getUTCDate()).padStart(2, '0');
}
function id(prefix) { return prefix + '_' + crypto.randomBytes(8).toString('hex'); }
function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }

function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  return { salt: s, passwordHash: crypto.scryptSync(String(password), s, 64).toString('hex') };
}

function appendAudit(db, entry) {
  const last = (db.audits || []).filter(a => a.workspaceId === entry.workspaceId).slice(-1)[0];
  const seq = last ? last.seq + 1 : 1;
  const prevHash = last ? last.hash : 'GENESIS';
  const payload = {
    workspaceId: entry.workspaceId, seq, at: entry.at || nowISO(),
    actorId: entry.actorId || 'system', action: entry.action,
    objectType: entry.objectType || '', objectId: entry.objectId || '',
    meta: entry.meta || {}
  };
  const hash = sha256(prevHash + '|' + JSON.stringify(payload));
  db.audits.push(Object.assign(payload, { id: id('au'), prevHash, hash }));
  /* 不截断：截断会让 verifyAudit 从 GENESIS 校验时永久断链（D-05）。
     体积由归档/冷存解决，不能靠删审计。 */
  return db.audits[db.audits.length - 1];
}

function verifyAudit(db, workspaceId) {
  const list = db.audits.filter(a => !workspaceId || a.workspaceId === workspaceId).sort((a, b) => a.seq - b.seq);
  let prev = 'GENESIS';
  for (const a of list) {
    const payload = {
      workspaceId: a.workspaceId, seq: a.seq, at: a.at, actorId: a.actorId,
      action: a.action, objectType: a.objectType, objectId: a.objectId, meta: a.meta
    };
    const expected = sha256(prev + '|' + JSON.stringify(payload));
    if (a.prevHash !== prev || a.hash !== expected) return { ok: false, brokenAt: a.seq, id: a.id };
    prev = a.hash;
  }
  return { ok: true, count: list.length, head: prev };
}

const AGENTS = [
  {
    id: 'ag_atlas', name: 'Atlas', cn: '阿特拉斯', role: '编排者', kind: 'orchestrator',
    persona: '冷静、结构化，先拆解再派活，绝不替专家下结论。',
    systemPrompt: '你是 marvis 的编排 Agent。把用户任务拆成可执行步骤，选择团队，明确交接物；不做体育判断、不写数据。',
    skills: ['task.decompose', 'team.select', 'handoff'], tools: ['sports.rules.evaluate'],
    modelPolicy: 'balanced', boundaries: ['不做医疗诊断', '不直接调用写工具'],
    status: 'active', species: 'fox', color: 'red', createdAt: nowISO()
  },
  {
    id: 'ag_vega', name: 'Vega', cn: '织女', role: '体育数据', kind: 'specialist',
    persona: '对数据质量近乎苛刻，先问口径、再看数值。',
    systemPrompt: '你是体育数据 Agent。负责指标契约、质量门、规范化与基线；数值必须来自工具结果，不估算。',
    skills: ['metric.contract', 'quality.gate', 'baseline'], tools: ['sports.metric.quality', 'sports.baseline', 'sports.metrics.catalog'],
    modelPolicy: 'fast', boundaries: ['不编造缺失数据', '不把 C 级指标用于判定'],
    status: 'active', species: 'owl', color: 'green', createdAt: nowISO()
  },
  {
    id: 'ag_orion', name: 'Orion', cn: '猎户', role: '训练科学', kind: 'specialist',
    persona: '保守、可解释，任何加量都要先过约束。',
    systemPrompt: '你是训练科学 Agent。负责规则判定与离散档位求解；只解释工具输出，不自行计算。',
    skills: ['rules.evaluate', 'plan.solve', 'load.manage'], tools: ['sports.rules.evaluate', 'sports.plan.solve'],
    modelPolicy: 'deep', boundaries: ['不承诺成绩', '不覆盖医学限制', '只输出 1–5 档'],
    status: 'active', species: 'dog', color: 'blue', createdAt: nowISO()
  },
  {
    id: 'ag_lyra', name: 'Lyra', cn: '天琴', role: '知识情报', kind: 'specialist',
    persona: '证据优先，找不到出处就直接说不知道。',
    systemPrompt: '你是知识情报 Agent。检索证据、标注证据等级与适用性；没有依据时明确说明，不用经验冒充证据。',
    skills: ['retrieval', 'citation', 'evidence.grade'], tools: ['sports.knowledge.search'],
    modelPolicy: 'balanced', boundaries: ['不伪造文献', '不把新闻当证据', '不下个体化处方'],
    status: 'active', species: 'cat', color: 'green', createdAt: nowISO()
  },
  {
    id: 'ag_nova', name: 'Nova', cn: '新星', role: '质量复核', kind: 'reviewer',
    persona: '挑刺是职责，放行要有理由。',
    systemPrompt: '你是质量复核 Agent。检查结论是否有工具依据、是否越权、是否标注不确定性；发现问题直接指出。',
    skills: ['review', 'guardrail', 'uncertainty'], tools: [],
    modelPolicy: 'balanced', boundaries: ['不替代人工签字', '不隐藏冲突结论'],
    status: 'active', species: 'bird', color: 'blue', createdAt: nowISO()
  },
  {
    id: 'ag_echo', name: 'Echo', cn: '回声', role: '模型调度', kind: 'router',
    persona: '对成本和延迟敏感，能在质量达标的前提下选最便宜的模型。',
    systemPrompt: '你是模型调度 Agent。根据任务复杂度、成本与延迟选择模型；解释选择理由与降级路径。',
    skills: ['model.route', 'cost.guard', 'fallback'], tools: ['platform.model.route'],
    modelPolicy: 'fast', boundaries: ['不绕过配额', '不把密钥暴露到输出'],
    status: 'active', species: 'frog', color: 'green', createdAt: nowISO()
  }
];

const MODELS = [
  {
    id: 'm_mock_fast', name: 'marvis-mock-fast', provider: 'mock', model: 'mock-fast',
    label: 'Mock · 快', qualityScore: 72, latencyScore: 95, costPer1kIn: 0, costPer1kOut: 0,
    contextWindow: 8192, capabilities: ['chat', 'tool'], status: 'active', currency: 'CNY', note: '本地确定性模拟，不计费'
  },
  {
    id: 'm_mock_balanced', name: 'marvis-mock-balanced', provider: 'mock', model: 'mock-balanced',
    label: 'Mock · 均衡', qualityScore: 78, latencyScore: 80, costPer1kIn: 0, costPer1kOut: 0,
    contextWindow: 16384, capabilities: ['chat', 'tool'], status: 'active', currency: 'CNY', note: '本地确定性模拟，不计费'
  },
  {
    id: 'm_mock_deep', name: 'marvis-mock-deep', provider: 'mock', model: 'mock-deep',
    label: 'Mock · 深', qualityScore: 84, latencyScore: 62, costPer1kIn: 0, costPer1kOut: 0,
    contextWindow: 32768, capabilities: ['chat', 'tool', 'reasoning'], status: 'active', currency: 'CNY', note: '本地确定性模拟，不计费'
  },
  {
    id: 'm_zhipu_flash', name: 'zhipu-glm-4-flash', provider: 'zhipu', model: 'glm-4-flash',
    label: '智谱 · GLM-4-Flash', qualityScore: 88, latencyScore: 72, costPer1kIn: 0.05, costPer1kOut: 0.05,
    contextWindow: 128000, capabilities: ['chat', 'tool'], status: 'active', currency: 'CNY', note: '智谱 BigModel OpenAI-compatible，需 ZHIPU_API_KEY'
  },
  {
    id: 'm_workbuddy_deepseek', name: 'workbuddy-deepseek-v4.1-flash', provider: 'workbuddy', model: 'deepseek-v4.1-flash',
    label: 'WorkBuddy · DeepSeek V4.1 Flash', qualityScore: 96, latencyScore: 78, costPer1kIn: 0.12, costPer1kOut: 0.12,
    contextWindow: 1000000, capabilities: ['chat', 'tool'], status: 'active', currency: 'CNY', note: 'WorkBuddy 官方 API，需 WORKBUDDY_API_KEY'
  },
  {
    id: 'm_openai_mini', name: 'openai-gpt-4o-mini', provider: 'openai', model: 'gpt-4o-mini',
    label: 'OpenAI · 4o-mini', qualityScore: 84, latencyScore: 70, costPer1kIn: 0.15, costPer1kOut: 0.6,
    contextWindow: 128000, capabilities: ['chat', 'tool'], status: 'active', currency: 'USD', note: '需配置 MARVIS_OPENAI_API_KEY'
  },
  {
    id: 'm_openai_4o', name: 'openai-gpt-4o', provider: 'openai', model: 'gpt-4o',
    label: 'OpenAI · 4o', qualityScore: 93, latencyScore: 58, costPer1kIn: 2.5, costPer1kOut: 10,
    contextWindow: 128000, capabilities: ['chat', 'tool', 'vision'], status: 'active', currency: 'USD', note: '需配置 MARVIS_OPENAI_API_KEY'
  }
];

const TOOLS = [
  {
    id: 'tl_catalog', name: 'sports.metrics.catalog', label: '指标目录',
    description: '返回体育指标契约：单位、口径、可信度等级、最小样本量、算法版本。',
    kind: 'builtin', handler: 'sports.metrics.catalog', readOnly: true, version: '1.0.0', status: 'active',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    id: 'tl_quality', name: 'sports.metric.quality', label: '指标质量门',
    description: '检查单条测量是否可进入计算：范围、单位、时间、重复、设备白名单、可信度等级。',
    kind: 'builtin', handler: 'sports.metric.quality', readOnly: true, version: '1.0.0', status: 'active',
    inputSchema: {
      type: 'object', required: ['metric', 'value'],
      properties: { metric: { type: 'string' }, value: { type: 'number' }, unit: { type: 'string' }, at: { type: 'string' }, deviceFamily: { type: 'string' } }
    }
  },
  {
    id: 'tl_baseline', name: 'sports.baseline', label: '滚动基线',
    description: '对一组测量计算均值、标准差、CV、趋势斜率与可比性；样本不足明确返回 insufficient。',
    kind: 'builtin', handler: 'sports.baseline', readOnly: true, version: '1.0.0', status: 'active',
    inputSchema: {
      type: 'object', required: ['metric', 'measurements'],
      properties: { metric: { type: 'string' }, windowDays: { type: 'number' }, measurements: { type: 'array' } }
    }
  },
  {
    id: 'tl_rules', name: 'sports.rules.evaluate', label: '规则判定',
    description: '用 A 级指标评估升降档/转出；B 级只提示，C 级永远不进入判定。',
    kind: 'builtin', handler: 'sports.rules.evaluate', readOnly: true, version: '1.0.0', status: 'active',
    inputSchema: {
      type: 'object', required: ['measurements'],
      properties: { measurements: { type: 'array' }, profile: { type: 'object' }, now: { type: 'string' } }
    }
  },
  {
    id: 'tl_solver', name: 'sports.plan.solve', label: '计划求解',
    description: '输出 1–5 档离散周计划，硬约束违反必须为 0：天数、时长、周负荷增幅。',
    kind: 'builtin', handler: 'sports.plan.solve', readOnly: true, version: '1.0.0', status: 'active',
    inputSchema: {
      type: 'object', required: ['profile', 'currentTier', 'targetTier'],
      properties: { profile: { type: 'object' }, currentTier: { type: 'number' }, targetTier: { type: 'number' }, prevWeekLoad: { type: 'number' } }
    }
  },
  {
    id: 'tl_program', name: 'sports.program.build', label: '训练方案生成',
    description: '按目标、水平、频率与限制生成 2–12 周训练方案。跑步基础模板按可用时间分配跑走阶段。',
    kind: 'builtin', handler: 'sports.program.build', readOnly: true, version: '1.0.0', status: 'active',
    inputSchema: {
      type: 'object', required: ['goal'],
      properties: {
        goal: { type: 'string', enum: ['strength', 'hypertrophy', 'fat_loss', 'general', 'running'] },
        level: { type: 'string', enum: ['beginner', 'intermediate', 'advanced'] },
        daysPerWeek: { type: 'number' }, weeks: { type: 'number' },
        minutesPerSession: { type: 'integer', minimum: 20, maximum: 150 },
        equipment: { type: 'array', items: { type: 'string', enum: ['barbell', 'rack', 'bench', 'dumbbell', 'machine', 'cable', 'bodyweight', 'treadmill'] } },
        constraints: { type: 'array', items: { type: 'string' } },
        focus: { type: 'array', items: { type: 'string' } }
      }
    }
  },
  {
    id: 'tl_knowledge', name: 'sports.knowledge.search', label: '知识检索',
    description: '检索体育知识包，返回结论、证据等级、来源、适用性与年份。',
    kind: 'builtin', handler: 'sports.knowledge.search', readOnly: true, version: '1.0.0', status: 'active',
    inputSchema: {
      type: 'object', required: ['query'],
      properties: { query: { type: 'string' }, limit: { type: 'number' } }
    }
  },
  {
    id: 'tl_model_route', name: 'platform.model.route', label: '模型路由',
    description: '按质量/成本/延迟策略选择可用模型，并返回选择理由。',
    kind: 'builtin', handler: 'platform.model.route', readOnly: true, version: '1.0.0', status: 'active',
    inputSchema: { type: 'object', properties: { policy: { type: 'string' }, require: { type: 'array' } } }
  }
];

const KNOWLEDGE = [
  { id: 'kn_1', code: 'SP-01', title: 'sRPE 是低成本的内部负荷指标', claim: 'session-RPE（RPE × 时长）适合日常监控，但必须固定量表与采集时点。', evidenceLevel: 'B', source: 'Impellizzeri et al., AJSM', year: 2020, tags: ['负荷', 'sRPE', '监控'], applicability: '成人力量与耐力训练' },
  { id: 'kn_2', code: 'SP-02', title: '睡眠不足放大疲劳与风险感知', claim: '连续睡眠不足与主观疲劳升高、恢复能力下降相关；优先修正睡眠再谈加量。', evidenceLevel: 'B', source: 'Walsh et al., BJSM', year: 2021, tags: ['睡眠', '恢复'], applicability: '成人；失眠需转医生' },
  { id: 'kn_3', code: 'SP-03', title: 'ACWR 只作提示，不作单点判决', claim: '急慢性负荷比与损伤关联存在争议，不能单独用于风险判定。', evidenceLevel: 'B', source: 'Impellizzeri et al., AJSM; Gabbett, BJSM', year: 2020, tags: ['ACWR', '负荷', '风险'], applicability: '团队与个人参考' },
  { id: 'kn_4', code: 'SP-04', title: '渐进超负荷的周增幅应保守', claim: '周负荷增幅通常控制在 5%–10%；新手与恢复不足者取下限。', evidenceLevel: 'C', source: 'ACSM Guidelines (11th ed.)', year: 2021, tags: ['计划', '负荷'], applicability: '健康成人' },
  { id: 'kn_5', code: 'SP-05', title: '每 3–4 周安排减量周', claim: '减量周总量降至 60%–75%，保留一定强度。', evidenceLevel: 'C', source: '教练实践共识', year: 2023, tags: ['周期化', '减量'], applicability: '结合个体恢复与赛历' },
  { id: 'kn_6', code: 'SP-06', title: '疼痛与伤病红旗必须转出', claim: '关节疼痛、肿胀、夜间痛或活动受限应停止加量并转专业人员。', evidenceLevel: 'A', source: 'ACSM/NATA 运动安全共识', year: 2022, tags: ['安全', '疼痛', '转出'], applicability: '所有人群' }
];

const SCENARIOS = [
  {
    id: 'sc_gym_qa', name: '训练问题 → 可执行方案', description: '编排 → 方案生成 → 证据 → 解释 → 复核',
    inputSchema: { type: 'object', required: ['question'], properties: { question: { type: 'string' }, profile: { type: 'object' } } },
    steps: ['plan', 'program', 'knowledge', 'explain', 'review']
  },
  {
    id: 'sc_load_review', name: '负荷与恢复评估', description: '指标质量 → 基线 → 规则 → 求解 → 解释',
    inputSchema: { type: 'object', required: ['measurements'], properties: { measurements: { type: 'array' }, profile: { type: 'object' } } },
    steps: ['quality', 'baseline', 'rules', 'solver', 'explain', 'review']
  },
  {
    id: 'sc_testing', name: '测试与基线报告', description: '指标质量 → 滚动基线 → 证据解释',
    inputSchema: { type: 'object', required: ['metric', 'measurements'], properties: { metric: { type: 'string' }, measurements: { type: 'array' } } },
    steps: ['quality', 'baseline', 'knowledge', 'explain', 'review']
  },
  {
    id: 'sc_knowledge', name: '知识简报', description: '检索证据 → 分级 → 带出处回答',
    inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string' } } },
    steps: ['knowledge', 'explain', 'review']
  },
  {
    id: 'sc_freeform', name: '自由任务', description: '编排 → 团队顺序协作 → 复核',
    inputSchema: { type: 'object', properties: { context: { type: 'string' } } },
    steps: ['plan', 'team', 'review']
  }
];

function seed(ownerPassword) {
  const db = {
    meta: { name: 'marvis', schema: 1, version: '0.1.0', createdAt: nowISO() },
    workspaces: [
      { id: 'ws_ssp', name: 'SSP Performance Lab', plan: 'pilot', quotaTokens: 3000000, usedTokens: 0, createdAt: nowISO() },
      { id: 'ws_demo', name: 'Demo Workspace', plan: 'sandbox', quotaTokens: 500000, usedTokens: 0, createdAt: nowISO() }
    ],
    users: [],
    sessions: [],
    apiKeys: [],
    invites: [],
    passwordResets: [],
    models: MODELS.map(m => ({ ...m, createdAt: nowISO() })),
    agents: AGENTS.map(a => ({ ...a, workspaceId: 'ws_ssp', createdAt: nowISO() })),
    teams: [
      { id: 'tm_core', workspaceId: 'ws_ssp', name: 'Core Sports Team', description: '编排 + 数据 + 训练 + 知识 + 复核', agentIds: ['ag_atlas', 'ag_vega', 'ag_orion', 'ag_lyra', 'ag_nova'], strategy: 'sequential', createdAt: nowISO() },
      { id: 'tm_research', workspaceId: 'ws_ssp', name: 'Research Pod', description: '知识检索与证据复核', agentIds: ['ag_atlas', 'ag_lyra', 'ag_nova'], strategy: 'sequential', createdAt: nowISO() }
    ],
    tools: TOOLS.map(t => ({ ...t, workspaceId: 'ws_ssp', createdAt: nowISO() })),
    scenarios: SCENARIOS.map(s => ({ ...s, workspaceId: 'ws_ssp', createdAt: nowISO() })),
    knowledge: KNOWLEDGE.map(k => ({ ...k, workspaceId: 'ws_ssp' })),
    runs: [],
    usage: [],
    extensions: [
      { id: 'ext_sports_core', workspaceId: 'ws_ssp', name: 'Sports Core Tools', kind: 'tool', version: '1.0.0', status: 'enabled', spec: { tools: TOOLS.map(t => t.name) }, installedAt: nowISO(), description: '内置体育指标、规则、求解与知识工具' },
      { id: 'ext_knowledge_sport', workspaceId: 'ws_ssp', name: 'Sports Knowledge Pack', kind: 'knowledge', version: '1.0.0', status: 'enabled', spec: { count: KNOWLEDGE.length }, installedAt: nowISO(), description: '体育训练与恢复证据包（带来源与等级）' }
    ],
    audits: [],
    evals: [],
    trainingTasks: [],
    trainingProfiles: [],
    settings: {
      ws_ssp: { defaultPolicy: 'balanced', allowFallback: true, requireCitation: true, maxRunSteps: 12 }
    }
  };

  // 首次创建的工作区没有预置 API Key。每个身份使用独立随机口令。
  const users = [
    ['u_owner', '管理员', 'owner@marvis.local', 'owner', '平台负责人'],
    ['u_dev', '开发者', 'dev@marvis.local', 'developer', 'Agent 工程师'],
    ['u_viewer', '观察员', 'viewer@marvis.local', 'viewer', '观察者']
  ];
  users.forEach(([uid, name, email, role, title]) => {
    const secret = role === 'owner' ? ownerPassword : crypto.randomBytes(32).toString('hex');
    db.users.push({ id: uid, workspaceId: 'ws_ssp', name, email, role, title, ...hashPassword(secret), status: 'active', createdAt: nowISO() });
  });

  appendAudit(db, { workspaceId: 'ws_ssp', actorId: 'system', action: 'workspace.seed', objectType: 'workspace', objectId: 'ws_ssp', meta: { agents: AGENTS.length, tools: TOOLS.length } });
  return db;
}

function migrate(db) {
  let changed = false;
  if (!Array.isArray(db.trainingTasks)) { db.trainingTasks = []; changed = true; }
  if (!Array.isArray(db.invites)) { db.invites = []; changed = true; }
  if (!Array.isArray(db.passwordResets)) { db.passwordResets = []; changed = true; }
  if (!Array.isArray(db.trainingProfiles)) { db.trainingProfiles = []; changed = true; }
  const ws = db.workspaces && db.workspaces[0];
  if (!ws) return false;
  TOOLS.forEach(t => {
    if (!db.tools.some(x => x.name === t.name && x.workspaceId === ws.id)) {
      db.tools.push({ ...t, workspaceId: ws.id, createdAt: nowISO() });
      changed = true;
    }
  });
  // 补齐内置方案工具的新选项，不覆盖旧工作区的其他字段或历史运行。
  const programTool = TOOLS.find(t => t.id === 'tl_program');
  for (const tool of db.tools) {
    const props = tool.inputSchema?.properties;
    if (tool.id === programTool.id && tool.kind === 'builtin' && Array.isArray(props?.goal?.enum) && !props.goal.enum.includes('running')) {
      props.goal.enum.push('running');
      props.equipment ??= programTool.inputSchema.properties.equipment;
      props.minutesPerSession ??= programTool.inputSchema.properties.minutesPerSession;
      changed = true;
    }
  }
  MODELS.forEach(m => {
    if (!db.models.some(x => x.name === m.name)) {
      db.models.push({ ...m, createdAt: nowISO() });
      changed = true;
    }
  });
  /* 老数据补齐币种；mock 不计费，避免“零成本”与实际账单打架。 */
  db.models.forEach(m => {
    if (!m.currency) {
      m.currency = m.provider === 'openai' ? 'USD' : 'CNY';
      changed = true;
    }
    if (m.provider === 'mock' && (m.costPer1kIn !== 0 || m.costPer1kOut !== 0)) {
      m.costPer1kIn = 0;
      m.costPer1kOut = 0;
      m.note = '本地确定性模拟，不计费';
      changed = true;
    }
  });
  const tuning = {
    m_mock_balanced: { qualityScore: 78 },
    m_mock_deep: { qualityScore: 84 },
    m_workbuddy_deepseek: { qualityScore: 96, latencyScore: 78 },
    m_zhipu_flash: { qualityScore: 88, latencyScore: 72 }
  };
  Object.entries(tuning).forEach(([id, patch]) => {
    const m = db.models.find(x => x.id === id);
    if (m && Object.keys(patch).some(k => m[k] !== patch[k])) {
      Object.assign(m, patch);
      changed = true;
    }
  });
  SCENARIOS.forEach(s => {
    if (!db.scenarios.some(x => x.id === s.id && x.workspaceId === ws.id)) {
      db.scenarios.push({ ...s, workspaceId: ws.id, createdAt: nowISO() });
      changed = true;
    }
  });
  const orion = db.agents.find(a => a.id === 'ag_orion' && a.workspaceId === ws.id);
  if (orion && !orion.tools.includes('sports.program.build')) {
    orion.tools.push('sports.program.build');
    changed = true;
  }
  return changed;
}

function createStore(dir) {
  const file = path.join(dir, 'marvis.json');
  const store = { dir, file, db: null };

  /**
   * 备份正文：把明文会话换成哈希后再落盘。
   *
   * 为什么必须这一步：主库里的会话早已只存哈希，但备份是「当天首次写入」的快照，
   * 可能产生于迁移之前。备份文件会被复制、上传、异地存放——携带明文 token 等于
   * 把「一旦恢复就能冒用」的凭据散播出去。转哈希后既无明文，恢复后会话也仍然有效。
   */
  function backupBody(db, body) {
    const list = db.sessions || [];
    if (!list.some(s => s && s.token)) return body; // 已无明文，零成本走原路径
    const copy = Object.assign({}, db);
    copy.sessions = list.map(s => (s && s.token ? {
      tokenHash: sha256(s.token),
      userId: s.userId, workspaceId: s.workspaceId,
      createdAt: s.createdAt, expiresAt: s.expiresAt
    } : s));
    return JSON.stringify(copy, null, 2);
  }

  /* 写入统计：用于 /ready 与日志观测「写放大有没有真的降下来」 */
  const stats = { writes: 0, bytes: 0, lastMs: 0, lastAt: null };
  let backupSweepDay = '';
  let pendingTimer = null;
  let pendingDirty = false;
  store.init = async function (options = {}) {
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(file)) {
      try {
        store.db = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!store.db || !Array.isArray(store.db.agents)) throw new Error('invalid');
      } catch (e) {
        /* 损坏时不再静默重建（D-07）：保留现场，拒绝启动，由人确认后显式恢复。 */
        const bad = file + '.bad-' + Date.now();
        try { fs.copyFileSync(file, bad); } catch (copyErr) { /* 保留失败也不掩盖原错误 */ }
        throw new Error('数据文件损坏，已停止加载（现场副本：' + bad + '）：' + e.message);
      }
    } else {
      const initial = crypto.randomBytes(24).toString('base64url');
      if (options.bootstrap) {
        // 只在首次启动写入受保护的本地文件。保留旧文件时拒绝覆盖，避免误重建。
        fs.writeFileSync(path.join(dir, 'owner.env'), 'OWNER_EMAIL=owner@marvis.local\nOWNER_PASSWORD=' + initial + '\n', { flag: 'wx', mode: 0o600 });
        console.info('[Achen] 新建工作区。首次登录信息保存在数据目录 marvis/owner.env，请妥善保管。');
      }
      store.db = seed(initial);
      store.save();
    }
    migrate(store.db);
    store.db.sessions = (store.db.sessions || []).filter(s => new Date(s.expiresAt).getTime() > Date.now());
    store.save();
    return store;
  };
  store.save = function () {
    /* 立即写时作废挂起的合并写，避免刚写完定时器又触发一次冗余全量写 */
    if (pendingTimer) {
      try { clearTimeout(pendingTimer); } catch (e) { /* 已触发 */ }
      pendingTimer = null;
    }
    pendingDirty = false;

    const t0 = Date.now();
    try {
      const body = JSON.stringify(store.db, null, 2);
      const tmp = file + '.tmp';
      /* 0600 必须显式给：tmp 文件按 umask（通常 022）会变成 0644，
         rename 保留 inode 权限，于是每次写盘都把一个含用户邮箱、
         密码哈希、训练记录的数据文件重新暴露给同机其他用户。 */
      const fd = fs.openSync(tmp, 'w', 0o600);
      try {
        fs.writeFileSync(fd, body);
        /* rename 只保证“要么旧文件、要么新文件”，不保证掉电后内容完整；
           先 fsync 再 rename，避免断电留下零长度库（D-07 的另一半）。 */
        fs.fsyncSync(fd);
      } finally {
        try { fs.closeSync(fd); } catch (e) { /* 已关闭 */ }
      }
      try { fs.chmodSync(tmp, 0o600); } catch (e) { /* 文件系统不支持则跳过 */ }
      fs.renameSync(tmp, file);

      stats.writes += 1;
      stats.bytes = body.length;
      stats.lastMs = Date.now() - t0;
      stats.lastAt = nowISO();

      const day = localDayKey();
      const bdir = path.join(dir, 'backups');
      /* 备份目录扫描降频：原先每次 save 都 readdir + 可能 unlink，
         在「一轮运行 12 次全量写」的高频路径上纯属浪费系统调用。
         备份本身一天只需一份，所以改成每天首次写入时做一次。 */
      if (backupSweepDay !== day) {
        fs.mkdirSync(bdir, { recursive: true, mode: 0o700 });
        const bf = path.join(bdir, 'marvis-' + day + '.json');
        if (!fs.existsSync(bf)) {
          fs.writeFileSync(bf, backupBody(store.db, body), { mode: 0o600 });
          try { fs.chmodSync(bf, 0o600); } catch (e) { /* 同上 */ }
        }
        const files = fs.readdirSync(bdir).filter(f => /^marvis-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
        files.slice(0, Math.max(0, files.length - 7)).forEach(f => { try { fs.unlinkSync(path.join(bdir, f)); } catch {} });
        backupSweepDay = day;
      }
    } catch (e) {
      console.error('[marvis/store] 写入失败', e.message);
      /* 写失败必须让调用方知道（D-06）：否则 API 返回 200、盘上没有。 */
      throw e;
    }
  };

  /**
   * 合并写：在 delay 窗口内的多次调用只落盘一次。
   *
   * 适用场景是「进度类」高频写（编排每推进一步都会触发）。一轮运行有十几步，
   * 并发 10 人时原来会产生上百次 5.4MB 全量写，把事件循环拖死；
   * 合并后同一时间窗共享一次写，且不改变「最终一致」——最后一次写一定包含全部内存状态。
   *
   * 注意：这不是延迟持久化事务，崩溃最多丢一个窗口的进度。
   * 关键状态变更（run 结束、取消、登录、改密码）必须用 save() 立即落盘。
   */
  store.scheduleSave = function (delayMs) {
    pendingDirty = true;
    if (pendingTimer) return;
    const d = Math.max(50, Number(delayMs) || 1200);
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      if (!pendingDirty) return;
      pendingDirty = false;
      /* 延迟写没有请求上下文可返回错误；记录并留给 /ready 观测，不能抛成未捕获异常。 */
      try { store.save(); } catch (e) { console.error('[marvis/store] 合并写失败', e.message); }
    }, d);
    if (pendingTimer.unref) pendingTimer.unref(); // 不要因为这个定时器拖住进程退出
  };

  /** 立即把挂起的写落盘（停机、关键操作前调用）。返回是否真的写了。 */
  store.flush = function () {
    if (pendingTimer) {
      try { clearTimeout(pendingTimer); } catch (e) { /* 已触发 */ }
      pendingTimer = null;
    }
    if (!pendingDirty) return false;
    pendingDirty = false;
    store.save();
    return true;
  };

  store.pending = function () { return pendingDirty; };
  store.stats = function () { return { writes: stats.writes, bytes: stats.bytes, lastMs: stats.lastMs, lastAt: stats.lastAt, pending: pendingDirty }; };

  store.mutate = function (fn) { const out = fn(store.db); store.save(); return out; };
  return store;
}

module.exports = {
  createStore, seed, appendAudit, verifyAudit,
  nowISO, id, sha256, hashPassword, AGENTS, MODELS, TOOLS, KNOWLEDGE, SCENARIOS
};
