/* ============================================================
   marvis · 泛模型接入与调度
   任意 OpenAI-compatible 模型 + 本地 mock；按质量/成本/延迟路由；
   统一计量、配额、降级。Agent 不直接持有密钥。
   ============================================================ */
'use strict';

const SECRETS = require('./secrets');
const DEFAULT_BASE = 'https://api.openai.com/v1';

/* 统一成本口径：模型单价按各自币种记录，对外统一折算为人民币。 */
const FX_TO_CNY = { CNY: 1, USD: 7.2 };
const HEALTH_TTL_MS = 5 * 60 * 1000;
const MODEL_TIMEOUT_MS = 60 * 1000;
const HEALTH = new Map();

async function fetchModel(url, opts) {
  try {
    return await fetch(url, Object.assign({}, opts, {
      signal: AbortSignal.timeout(MODEL_TIMEOUT_MS), redirect: 'error'
    }));
  } catch (e) {
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
      const err = new Error('模型调用超时（60s）');
      err.code = 'MODEL_TIMEOUT';
      throw err;
    }
    throw new Error('模型连接失败，请检查服务地址与网络');
  }
}

function currencyOf(m) {
  return (m && m.currency) || (m && m.provider === 'openai' ? 'USD' : 'CNY');
}
function rateOf(m) {
  return FX_TO_CNY[currencyOf(m)] || 1;
}
function unitCostOf(m) {
  return ((Number(m && m.costPer1kIn) || 0) + (Number(m && m.costPer1kOut) || 0)) * rateOf(m);
}

function normalizeBase(value) {
  if (typeof value !== 'string' || value.length > 1024 || !/^https?:\/\//i.test(value) || /[?#\\\s]/.test(value)) return '';
  try {
    const u = new URL(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (u.username || u.password || (u.protocol !== 'https:' && !(local && u.protocol === 'http:'))) return '';
    return u.href.replace(/\/+$/, '');
  } catch { return ''; }
}

// 模型表仅记录非敏感参数。旧数据与新增模型使用同一校验，不能靠修改数据库地址转发平台凭据。
function registration(model) {
  const { provider, baseUrl = '', apiKeyEnv = '' } = model;
  if (typeof baseUrl !== 'string' || typeof apiKeyEnv !== 'string') return null;
  if (provider === 'openai-compatible') {
    const base = normalizeBase(baseUrl);
    const name = apiKeyEnv || 'MARVIS_COMPAT_API_KEY';
    if (!base || !/^MARVIS_COMPAT(?:_[A-Z0-9_]{1,48})?_API_KEY$/.test(name)) return null;
    return { baseUrl: base, apiKeyEnv: name };
  }
  if (apiKeyEnv) return null;
  if (provider === 'mock') return baseUrl ? null : { baseUrl: '' };
  const base = normalizeBase(provider === 'openai' ? DEFAULT_BASE :
    provider === 'zhipu' ? SECRETS.zhipuBase : provider === 'workbuddy' ? SECRETS.workbuddyBase : '');
  if (!base || (baseUrl && normalizeBase(baseUrl) !== base)) return null;
  return { baseUrl: base };
}

function connection(model) {
  const config = registration(model);
  if (!config) return null;
  const { baseUrl, apiKeyEnv } = config;
  let key;
  if (model.provider === 'openai-compatible') {
    // 同一服务的 URL 与 Key 必须由运维成对配置。仅限制变量前缀仍可能把甲方的 Key 发给乙方。
    const paired = apiKeyEnv.replace(/_API_KEY$/, '_BASE_URL');
    if (normalizeBase(process.env[paired]) !== baseUrl) return null;
    key = process.env[apiKeyEnv];
  } else if (model.provider === 'openai') key = process.env.MARVIS_OPENAI_API_KEY || process.env.OPENAI_API_KEY;
  else if (model.provider === 'zhipu') key = SECRETS.zhipuKey;
  else if (model.provider === 'workbuddy') key = SECRETS.workbuddyKey;
  if (!key || !key.trim() || /[\r\n]/.test(key)) return null;
  return { key: key.trim(), base: baseUrl };
}

function keyAvailable(model) {
  if (!model || model.status !== 'active') return false;
  return model.provider === 'mock' || Boolean(connection(model));
}

function healthOf(model) {
  if (!model) return null;
  const h = HEALTH.get(model.id);
  if (!h) return null;
  if (Date.now() - h.at > HEALTH_TTL_MS) {
    HEALTH.delete(model.id);
    return null;
  }
  return h;
}

function markHealth(model, ok, error) {
  if (!model || !model.id) return;
  HEALTH.set(model.id, {
    ok: Boolean(ok),
    error: ok ? '' : String(error || '调用失败').slice(0, 160),
    at: Date.now()
  });
}

function available(model) {
  if (!keyAvailable(model)) return false;
  const h = healthOf(model);
  if (h && h.ok === false) return false;
  return true;
}

function route(models, policy, requireCaps) {
  const caps = requireCaps || ['chat'];
  const list = (models || []).filter(m => available(m) && caps.every(c => (m.capabilities || []).includes(c)));
  if (!list.length) return { model: null, reason: '没有可用模型', candidates: [] };

  const score = m => {
    if (policy === 'cost') return -unitCostOf(m);
    if (policy === 'quality') return m.qualityScore;
    if (policy === 'fast') return m.latencyScore;
    return m.qualityScore * 0.6 + m.latencyScore * 0.3 - unitCostOf(m) * 2;
  };
  const sorted = list.slice().sort((a, b) => score(b) - score(a));
  return {
    model: sorted[0],
    policy: policy || 'balanced',
    reason: '按 ' + (policy || 'balanced') + ' 策略从 ' + list.length + ' 个可用模型中选择 ' + sorted[0].name,
    candidates: sorted.map(m => ({ id: m.id, name: m.name, score: Math.round(score(m) * 10) / 10 }))
  };
}

function approxTokens(s) {
  return Math.max(1, Math.ceil(String(s || '').length / 3.5));
}

function mockText(agent, messages) {
  const last = (messages || []).filter(m => m.role === 'user').slice(-1)[0];
  const content = last ? String(last.content) : '';
  const role = (agent && agent.role) || '专家';
  const name = (agent && agent.name) || 'Marvis Agent';
  const hasTool = content.includes('TOOL_RESULT') || content.includes('工具结果');

  if (agent && agent.kind === 'orchestrator') {
    return [
      '【' + name + ' · 编排】',
      '任务已拆解为：目标与限制识别 → 方案生成 → 证据核对 → 解释 → 质量复核。',
      '交接物：每一步的工具输出与版本号；任一环节缺数据即降级，不进入结论。'
    ].join('\n');
  }

  if (content.includes('TOOL_RESULT 训练方案：')) {
    let p = null;
    try {
      const start = content.indexOf('TOOL_RESULT 训练方案：') + 'TOOL_RESULT 训练方案：'.length;
      const end = content.indexOf('\nTOOL_RESULT', start);
      p = JSON.parse(content.slice(start, end > 0 ? end : content.length).trim());
    } catch (e) { p = null; }
    if (p) {
      const days = (p.days || []).map(d =>
        d.day + ' ' + d.title + '：' + d.exercises.slice(0, 4).map(e => e.name + ' ' + e.sets + '×' + e.reps).join('，')
      ).join('\n');
      const constraints = (p.notes || []).length ? '限制与调整：' + p.notes.join('；') : '';
      if (p.goal === 'running') {
        return [
          '【训练科学 · ' + name + '】',
          p.title + '，共 ' + p.weeks + ' 周，每周 ' + p.daysPerWeek + ' 次。',
          days,
          ...(p.notes || []),
          ...(p.safety || [])
        ].join('\n');
      }
      return [
        '【训练科学 · ' + name + '】',
        '目标：' + (p.title || '训练提升') + '；周期 ' + p.weeks + ' 周，每周 ' + p.daysPerWeek + ' 练；第 ' + p.deloadWeek + ' 周减量。',
        days,
        constraints,
        '执行规则：主项 RPE 7–8，保留 2 次余力；动作质量优先于重量。睡眠 <6 小时或疼痛 >3/10 时，主项降一档并停止附加组。',
        '说明：未获得 1RM 与动作视频，负荷用 RPE 表示，不虚构公斤数；本建议不替代医疗诊断。'
      ].filter(Boolean).join('\n');
    }
  }

  if (agent && agent.kind === 'reviewer') {
    if (content.startsWith('请复核跑步时间框架')) {
      return '【' + name + ' · 本地模拟】请和教练核对场地、可用时长、近期跑量及恢复情况。未进行人工复核。';
    }
    const specific = content.includes('RPE') || content.includes('训练方案');
    return [
      '【' + name + ' · 复核】',
      specific
        ? '已核对：方案包含训练日、组次、RPE 与减量周；未给出虚构的 1RM/公斤数；限制条件已写入动作替代与安全提示。'
        : '未收到可核对的工具输出，本次结论标记为“仅解释”。',
      specific
        ? '需要你确认：疼痛是否已由专业人员评估；若训练中疼痛 >3/10、肿胀或夜间痛，先停止并转诊。'
        : '风险提示：若用于真实训练决策，需由专业人员签字。'
    ].join('\n');
  }

  if (hasTool) {
    return [
      '【' + role + ' · ' + name + '】',
      '已读取工具结果，并按指标契约解释：关键结论只引用工具返回的数值与规则编号。',
      '若数据质量为 warn/reject 或样本不足，结论降级为提示，不进入自动决策。'
    ].join('\n');
  }
  return [
    '【' + role + ' · ' + name + '】',
    '已处理任务：「' + content.slice(0, 80) + '」。',
    '建议下一步：调用体育领域工具补齐指标、规则或证据，再输出可复核的结论。'
  ].join('\n');
}

async function readWorkBuddy(res) {
  if (!res.body) throw new Error('WorkBuddy 未返回流式响应');
  let text = '';
  let usage = null;
  let buf = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true }).replace(/\r/g, '');
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const part = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      part.split('\n').forEach(line => {
        if (!line.startsWith('data:')) return;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') return;
        try {
          const j = JSON.parse(data);
          const delta = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
          if (typeof delta === 'string') text += delta;
          if (j.usage) usage = j.usage;
        } catch (e) { /* 跳过非 JSON keep-alive */ }
      });
    }
  }
  return { text, usage };
}

async function callOpenAI(model, messages) {
  const config = connection(model);
  if (!config) throw new Error('模型地址或凭据未配置');
  const streaming = model.provider === 'workbuddy';
  const res = await fetchModel(config.base + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.key },
    body: JSON.stringify({
      model: model.model, messages, temperature: model.temperature == null ? 0.2 : model.temperature,
      ...(streaming ? { stream: true, stream_options: { include_usage: true } } : {})
    })
  });
  // 上游可能在错误正文、非 JSON 响应或流异常里回显请求头，运行轨迹与健康状态只记录本地错误文案。
  if (!res.ok) {
    try { await res.body?.cancel(); } catch {}
    throw new Error('模型返回 HTTP ' + res.status);
  }
  let text, usage;
  try {
    if (streaming) ({ text, usage } = await readWorkBuddy(res));
    else {
      const data = await res.json();
      text = data.choices?.[0]?.message?.content;
      usage = data.usage;
    }
  } catch {
    throw new Error('模型响应读取或解析失败');
  }
  if (typeof text !== 'string' || !text.trim() || text.includes(config.key)) throw new Error('模型响应无效');
  const validCount = n => Number.isSafeInteger(n) && n >= 0;
  return {
    text,
    tokensIn: validCount(usage?.prompt_tokens) ? usage.prompt_tokens : approxTokens(JSON.stringify(messages)),
    tokensOut: validCount(usage?.completion_tokens) ? usage.completion_tokens : approxTokens(text),
    provider: model.provider
  };
}

async function invoke(opts) {
  const model = opts.model;
  const messages = opts.messages || [];
  if (!model) throw new Error('未指定模型');
  /* 这里只用 key/status 判断，允许对已标记失败的模型再次手动测试；
     路由层会看 available()，失败模型在 5 分钟内不会自动被选中。 */
  if (!keyAvailable(model)) {
    const e = new Error('模型不可用：' + model.name + '（缺少密钥或已停用）');
    e.code = 503;
    throw e;
  }

  const started = Date.now();
  try {
    let text, tokensIn, tokensOut, provider = model.provider;
    if (model.provider === 'mock') {
      await new Promise(r => setTimeout(r, model.latencyScore > 80 ? 18 : model.latencyScore > 65 ? 30 : 42));
      text = mockText(opts.agent, messages);
      tokensIn = approxTokens(JSON.stringify(messages));
      tokensOut = approxTokens(text);
    } else {
      const out = await callOpenAI(model, messages);
      text = out.text; tokensIn = out.tokensIn; tokensOut = out.tokensOut; provider = out.provider;
    }

    const nativeCost = ((tokensIn / 1000) * model.costPer1kIn + (tokensOut / 1000) * model.costPer1kOut);
    const cost = Math.round(nativeCost * rateOf(model) * 10000) / 10000;
    markHealth(model, true);
    return {
      text, modelId: model.id, modelName: model.name, provider,
      tokensIn, tokensOut, tokens: tokensIn + tokensOut,
      cost, currency: 'CNY',
      nativeCost: Math.round(nativeCost * 10000) / 10000,
      nativeCurrency: currencyOf(model),
      latencyMs: Date.now() - started,
      fallback: Boolean(opts.fallback)
    };
  } catch (e) {
    markHealth(model, false, e.message);
    throw e;
  }
}

module.exports = {
  available, keyAvailable, registration, healthOf, currencyOf, rateOf, unitCostOf,
  route, invoke, approxTokens, FX_TO_CNY
};
