/* 浏览器与本机工作台共用的 DeepSeek 客户端。只接收当次请求所需的密钥和匿名用户标识。 */
'use strict';

// https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/
const endpoint = 'https://api.deepseek.com/chat/completions';
const model = Object.freeze({
  id: 'studio_deepseek', name: 'DeepSeek Flash', provider: 'deepseek', model: 'deepseek-flash'
});

// 对外只给本地固定错误文案。响应正文、请求参数和底层异常都可能含有敏感内容。
function failure(code, message, status = 502, usage) {
  const error = new Error(message);
  error.code = 'DEEPSEEK_' + code;
  error.status = status;
  if (usage) error.usage = usage;
  return error;
}

function cleanKey(raw) {
  if (typeof raw !== 'string' || /[\r\n]/.test(raw)) return '';
  const value = raw.trim();
  return /^[A-Za-z0-9._~+\/-]{12,256}={0,2}$/.test(value) ? value : '';
}

const statusErrors = {
  400: 'DeepSeek 请求格式有误。',
  401: 'DeepSeek 认证失败，请检查 API Key。',
  402: 'DeepSeek 账户余额不足，请在供应商后台核对。',
  403: 'DeepSeek 拒绝了本次请求，请检查账户权限。',
  408: 'DeepSeek 请求超时，请先核对用量。',
  413: 'DeepSeek 请求过大，请缩短任务描述。',
  422: 'DeepSeek 请求参数无效。',
  429: 'DeepSeek 已限流，请稍后再试。',
  500: 'DeepSeek 服务暂时异常，请先核对用量。',
  503: 'DeepSeek 服务繁忙，请稍后再试。',
  504: 'DeepSeek 网关超时，请先核对用量。'
};

function readUsage(value) {
  const { prompt_tokens: inputTokens, completion_tokens: outputTokens, total_tokens: tokens } = value || {};
  if (![inputTokens, outputTokens, tokens].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !tokens || inputTokens + outputTokens !== tokens) {
    throw failure('USAGE', 'DeepSeek 未返回可靠用量，请在供应商后台核对。');
  }
  // 单价随时段、缓存命中与节假日变化。金额留空，避免把粗略估值记成账单。
  return { modelId: model.id, inputTokens, outputTokens, tokens, cost: null };
}

async function invoke({ key: rawKey, userId, messages, json = false, maxTokens = 2048, signal }) {
  const key = cleanKey(rawKey);
  if (!key) throw failure('INVALID_KEY', '请检查 DeepSeek API Key 的格式，直接填写密钥，无需 Bearer 前缀。', 422);
  if (typeof userId !== 'string' || !/^[a-zA-Z0-9_-]{16,64}$/.test(userId) || userId.includes(key)) {
    throw failure('USER_ID', 'DeepSeek 匿名用户标识无效。', 422);
  }
  if (!Array.isArray(messages) || !messages.length || messages.some(m =>
    !['system', 'user', 'assistant'].includes(m?.role) || typeof m.content !== 'string' || !m.content.trim() || m.content.includes(key)) ||
    typeof json !== 'boolean' || !Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 393216) {
    throw failure('INPUT', 'DeepSeek 消息或输出上限无效。', 422);
  }
  if (json && !messages.some(m => m.role !== 'assistant' && /json/i.test(m.content))) {
    throw failure('JSON_PROMPT', '请在系统或用户提示中明确要求输出 JSON 并提供格式示例。', 422);
  }
  const payload = {
    model: model.model,
    user_id: userId,
    messages: messages.map(({ role, content }) => ({ role, content })),
    thinking: { type: 'disabled' }, stream: false, max_tokens: maxTokens, temperature: 0.2,
    ...(json ? { response_format: { type: 'json_object' } } : {})
  };
  const timeout = AbortSignal.timeout(60000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response, data;
  try {
    combined.throwIfAborted();
    response = await fetch(endpoint, {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: combined,
      credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store'
    });
    if (response.ok) data = await response.json();
    else await response.body?.cancel().catch(() => {});
    combined.throwIfAborted();
  } catch {
    if (signal?.aborted) throw failure('CANCELLED', 'DeepSeek 请求已取消，已发出的请求可能计费。', 409);
    if (timeout.aborted) throw failure('TIMEOUT', 'DeepSeek 请求超过 60 秒，请先核对用量。', 504);
    throw failure('NETWORK', 'DeepSeek 连接或响应读取失败，未自动重试，请先核对用量。');
  }
  if (!response.ok) {
    const status = response.status;
    throw failure('HTTP_' + status, statusErrors[status] || 'DeepSeek 返回异常状态。', status === 429 ? 429 : 502);
  }
  const usage = readUsage(data?.usage);
  const choice = data?.choices?.[0];
  if (choice?.finish_reason !== 'stop') {
    const hint = choice?.finish_reason === 'length' ? 'DeepSeek 输出达到长度限制，请缩小任务范围。' :
      'DeepSeek 未完成本次生成，请核对供应商记录。';
    throw failure('INCOMPLETE', hint, 502, usage);
  }
  const text = choice.message?.content;
  if (typeof text !== 'string' || !text.trim() || text.includes(key)) {
    throw failure('CONTENT', 'DeepSeek 未返回有效内容。', 502, usage);
  }
  if (json) {
    let valid = false;
    try {
      const value = JSON.parse(text);
      // 解析后再检查一次，避免 Unicode 转义绕过原文检查。
      valid = value && typeof value === 'object' && !Array.isArray(value) && !JSON.stringify(value).includes(key);
    } catch { /* 统一处理无效结果，避免解析错误泄露原文。 */ }
    if (!valid) throw failure('JSON', 'DeepSeek 未返回有效的 JSON 对象。', 502, usage);
  }
  return { text: text.trim(), ...usage };
}

module.exports = { cleanKey, model, invoke };
