/**
 * 结构化日志（JSON lines）
 *
 * 设计原则：
 * 1. 一行一个 JSON，便于 `jq` / Loki / CloudWatch 直接消费
 * 2. 敏感字段一律脱敏，不依赖调用方自觉
 * 3. 不记录请求体（最安全的做法），需要排查时靠 requestId 关联业务日志
 * 4. 静态资源成功请求不记录，只记 API / 页面 / 非 2xx，避免噪声淹没信号
 *
 * 环境变量：
 *   LOG_LEVEL=debug|info|warn|error   默认 info
 *   LOG_PRETTY=1                      输出人类可读格式（本地开发用）
 *   LOG_REQUESTS=0                    关闭请求汇总日志
 */
'use strict';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const MIN_LEVEL = LEVELS[String(process.env.LOG_LEVEL || 'info').toLowerCase()] || LEVELS.info;
const PRETTY = process.env.LOG_PRETTY === '1';
const LOG_REQUESTS = process.env.LOG_REQUESTS !== '0';

/* 字段名命中即脱敏。匹配前会归一化（去掉 - 和 _ 并转小写），
   这样 x-api-key / X_API_KEY / apiKey 都能命中。
   刻意不含单独的 code/hash：errorCode、statusCode 这类是排查必需信息，
   只精确拦截 resetcode / verifycode 这种真正的凭据字段。 */
const SECRET_HINTS = ['password', 'passwd', 'token', 'secret', 'apikey', 'authorization',
  'cookie', 'salt', 'resetcode', 'verifycode', 'credential', 'privatekey', 'passwordhash'];

function isSecretKey(k) {
  const s = String(k).toLowerCase().replace(/[-_]/g, '');
  return SECRET_HINTS.some(h => s.includes(h));
}

/* 深度脱敏：对象里的敏感 key 换成 [redacted]，数组逐项处理，循环引用置 [circular] */
function redact(value, depth = 0, seen = new Set()) {
  if (value === null || value === undefined) return value;
  if (depth > 6) return '[too-deep]';
  if (typeof value === 'string') {
    return value.length > 300 ? value.slice(0, 300) + '…' : value;
  }
  if (typeof value !== 'object') return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);

  if (Array.isArray(value)) return value.slice(0, 50).map(v => redact(v, depth + 1, seen));

  const out = {};
  for (const k of Object.keys(value)) {
    out[k] = isSecretKey(k) ? '[redacted]' : redact(value[k], depth + 1, seen);
  }
  return out;
}

function ts() {
  // 北京时间可读串 + 机器可读 ISO，两列都有，日志既能人读也能机查
  const d = new Date();
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  const pad = n => String(n).padStart(2, '0');
  return {
    iso: d.toISOString(),
    local: bj.getUTCFullYear() + '-' + pad(bj.getUTCMonth() + 1) + '-' + pad(bj.getUTCDate()) +
      ' ' + pad(bj.getUTCHours()) + ':' + pad(bj.getUTCMinutes()) + ':' + pad(bj.getUTCSeconds())
  };
}

function emit(level, msg, fields) {
  if (LEVELS[level] < MIN_LEVEL) return;
  const t = ts();
  const payload = Object.assign({ ts: t.iso, level, msg }, fields ? redact(fields) : {});

  if (PRETTY) {
    const extra = fields
      ? ' ' + Object.entries(redact(fields)).map(([k, v]) =>
          k + '=' + (typeof v === 'object' ? JSON.stringify(v) : v)).join(' ')
      : '';
    const line = t.local + ' ' + level.toUpperCase().padEnd(5) + ' ' + msg + extra;
    (level === 'error' ? process.stderr : process.stdout).write(line + '\n');
    return;
  }
  const out = JSON.stringify(payload);
  (level === 'error' ? process.stderr : process.stdout).write(out + '\n');
}

/* ---- 请求日志 ---------------------------------------------------------- */

const STATIC_EXT = /\.(?:js|css|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|map|webmanifest)$/i;

/* 采样：同一「方法 + 归一化路径」在窗口内限量记录。
   前端 followRun 是 380ms 轮询，一轮运行约 66 次请求——不采样的话
   日志会被轮询噪声完全淹没。

   两级配额：
     2xx/3xx  → SAMPLE_LIMIT（默认 5），正常轮询只想看到「它在跑」
     4xx      → 宽松 10 倍，登录态过期时前端会持续轮询 401，
                全记会爆、全丢会失明，所以留一条稀疏的痕迹
     慢请求（>1s）与 5xx → 永不采样，这些是必须看到的信号 */
const SAMPLE_WINDOW_MS = 60000;
const SAMPLE_LIMIT = Number(process.env.LOG_SAMPLE_LIMIT || 5);
const sampleBuckets = new Map();

function normalizePath(p) {
  return String(p)
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:uuid')
    .replace(/\/(?:run|tk|st|u|ag|ws|mv|key|inv|rs|ev|tm|tool|sc)_[\w-]+/g, '/:id')
    .replace(/\/\d+/g, '/:num');
}

function shouldSample(method, pathname, status) {
  if (SAMPLE_LIMIT <= 0) return true;
  const limit = status >= 400 ? SAMPLE_LIMIT * 10 : SAMPLE_LIMIT;
  const key = method + ' ' + normalizePath(pathname);
  const now = Date.now();
  let e = sampleBuckets.get(key);
  if (!e || now - e.windowStart > SAMPLE_WINDOW_MS) {
    e = { windowStart: now, count: 0 };
    sampleBuckets.set(key, e);
    if (sampleBuckets.size > 5000) sampleBuckets.clear(); // 兜底，防随机路径撑爆内存
  }
  e.count += 1;
  return e.count <= limit;
}

/**
 * 判断这条请求值不值得记。
 * 成功的静态资源与探针成功请求不记：一个页面 20+ 个静态请求、监控 1 分钟一次探活，
 * 都不携带排查信息（异常时会走 4xx/5xx 分支被记录）。
 */
function worthLogging(pathname, status) {
  if (status >= 400) return true;
  if (pathname === '/health' || pathname === '/ready') return false;
  if (pathname.startsWith('/api/')) return true;
  if (STATIC_EXT.test(pathname)) return false;
  return true; // HTML / 跳转 / 其它
}

/**
 * 给一个请求挂上 requestId 与计时，在响应结束时写一条汇总。
 * 返回 requestId，调用方可继续透传给业务层。
 */
function attachRequest(req, res, opts) {
  const options = opts || {};
  // 反代（Caddy/gate）可能已生成，沿用可跨层关联；但只接受安全字符，防止日志注入
  const incoming = String(req.headers['x-request-id'] || '');
  const rid = /^[\w.:-]{8,64}$/.test(incoming) ? incoming : require('crypto').randomUUID();
  req.requestId = rid;
  try { res.setHeader('x-request-id', rid); } catch (e) { /* 已发送响应头 */ }

  if (!LOG_REQUESTS) return rid;

  const startedAt = process.hrtime.bigint();
  let done = false;

  const finish = () => {
    if (done) return;
    done = true;
    const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const pathname = String(req.url || '/').split('?')[0];
    const status = res.statusCode || 0;
    if (!worthLogging(pathname, status)) return;

    const fields = {
      requestId: rid,
      method: req.method,
      path: pathname,
      status,
      ms: Math.round(ms * 10) / 10,
      ip: options.ip || clientIp(req),
      userId: req.marvisUserId || null,
      bytes: res.getHeader('content-length') || undefined
    };
    // 慢请求升级为 warn，便于直接 grep 出性能问题
    if (ms > 1000 && status < 400) {
      emit('warn', 'request.slow', fields);
    } else if (status >= 500) {
      emit('error', 'request.fail', fields);
    } else if (shouldSample(String(req.method || 'GET'), pathname, status)) {
      emit('info', 'request', fields);
    }
    // 其余请求按「方法+路径+错误级别」窗口采样后丢弃，避免轮询把日志冲满
  };

  res.on('finish', finish);
  res.on('close', finish); // 客户端中断：finish 不触发，close 兜底
  return rid;
}

function clientIp(req) {
  const direct = (req.socket && (req.socket.remoteAddress || '')) || '';
  const isLoopback = direct === '127.0.0.1' || direct === '::1' || direct === '::ffff:127.0.0.1';
  // 只在本机反代场景信任转发头，否则公网请求可以随便伪造 IP 绕过限流
  if (isLoopback) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xff) return xff;
  }
  return direct || 'unknown';
}

module.exports = {
  debug: (msg, f) => emit('debug', msg, f),
  info: (msg, f) => emit('info', msg, f),
  warn: (msg, f) => emit('warn', msg, f),
  error: (msg, f) => emit('error', msg, f),
  attachRequest,
  clientIp,
  redact,
  isSecretKey
};
