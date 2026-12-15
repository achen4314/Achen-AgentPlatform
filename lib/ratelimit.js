/**
 * 内存限流器（滑动窗口）
 *
 * 为什么不用固定窗口计数器：固定窗口在边界处允许 2 倍突发
 * （第 59 秒打满 + 第 61 秒再打满）。滑动窗口用时间戳队列，边界平滑。
 *
 * 只做单机内存限流：本项目是单进程单体，多实例时这层会失效，
 * 那时应换成「反代层限流 + Redis」，代码里已把接口隔离成一个函数，替换成本低。
 */
'use strict';

class SlidingWindow {
  constructor() {
    this.hits = new Map(); // key -> { stamps: number[], lastHit: number }
    /* 每个实例自己的 sweep 节流时间。写成模块级常量会让多实例互相压制，
       导致后来的实例永远轮不到清理（内存只涨不落）。 */
    this.nextSweepAt = 0;
  }

  /** 清理长时间不活跃的 key，防止被随机 key 打爆内存 */
  sweep(now, windowMs) {
    if (now < this.nextSweepAt) return;
    this.nextSweepAt = now + 30000;
    const cutoff = now - windowMs * 4;
    for (const [k, v] of this.hits) {
      if (v.lastHit < cutoff) this.hits.delete(k);
    }
    // 兜底：极端情况下仍超上限则整体清空（宁可短暂放行，也不能 OOM）
    if (this.hits.size > 20000) this.hits.clear();
  }

  /**
   * 取一个配额。返回 { ok, remaining, retryAfterSec, resetInMs }
   * 不 ok 时不写入时间戳（否则重试会不断延长封禁，用户体验很差）
   */
  take(key, limit, windowMs) {
    const now = Date.now();
    this.sweep(now, windowMs);
    let e = this.hits.get(key);
    if (!e) { e = { stamps: [], lastHit: now }; this.hits.set(key, e); }

    const cutoff = now - windowMs;
    // 队首过期的批量弹出，避免每请求都 filter 整个数组
    while (e.stamps.length && e.stamps[0] <= cutoff) e.stamps.shift();

    if (e.stamps.length >= limit) {
      const oldest = e.stamps[0] || now;
      const retryAfterMs = Math.max(0, oldest + windowMs - now);
      e.lastHit = now;
      return {
        ok: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
        resetInMs: retryAfterMs
      };
    }

    e.stamps.push(now);
    e.lastHit = now;
    return {
      ok: true,
      remaining: limit - e.stamps.length,
      retryAfterSec: 0,
      resetInMs: windowMs
    };
  }

  /** 手动放行（例如管理员） */
  reset(key) { this.hits.delete(key); }

  size() { return this.hits.size; }
}

/**
 * 规则表：按「成本」分层，而不是一刀切。
 *
 * - runs 创建：一轮协作会调用多次模型 + 工具，是唯一真正烧钱、且会让事件循环
 *   停顿数秒的接口，所以限得最狠（每用户 6 次/分钟），同时用 IP 兜底防换账号刷。
 * - 其它写操作：批量打卡、改画像等，正常使用频率不高，给 120/分钟足够宽松。
 * - 读操作不限：GET 便宜，且前端轮询 followRun 是 380ms 一次，限了会直接坏掉。
 */
const RULES = [
  {
    id: 'runs.create',
    test: (m, p) => m === 'POST' && (p === '/api/marvis/runs' || p === '/api/v1/runs'),
    userLimit: 6, ipLimit: 30, windowMs: 60000
  },
  {
    id: 'write.general',
    test: (m, p, isApi) => isApi && m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS',
    userLimit: 120, ipLimit: 300, windowMs: 60000
  }
];

const store = new SlidingWindow();

function isApiPath(p) {
  return p.startsWith('/api/');
}

/**
 * 检查一个请求是否超限。
 * @param {{method:string, pathname:string, userId?:string|null, ip:string}} ctx
 * @returns {{ok:true, rule?:string}|{ok:false, rule:string, retryAfterSec:number, scope:string}}
 */
function check(ctx) {
  const method = String(ctx.method || 'GET').toUpperCase();
  const pathname = String(ctx.pathname || '/');
  const api = isApiPath(pathname);

  for (const rule of RULES) {
    if (!rule.test(method, pathname, api)) continue;

    // 用户维度：登录用户按 userId，匿名按 IP（否则所有人共享一个桶，一人刷死全部）
    if (ctx.userId) {
      const r = store.take('u:' + rule.id + ':' + ctx.userId, rule.userLimit, rule.windowMs);
      if (!r.ok) return { ok: false, rule: rule.id, retryAfterSec: r.retryAfterSec, scope: 'user' };
    }

    // IP 维度兜底：即使换账号也受 IP 总闸限制
    const byIp = store.take('i:' + rule.id + ':' + ctx.ip, rule.ipLimit, rule.windowMs);
    if (!byIp.ok) return { ok: false, rule: rule.id, retryAfterSec: byIp.retryAfterSec, scope: 'ip' };

    return { ok: true, rule: rule.id };
  }
  return { ok: true };
}

module.exports = { check, reset: k => store.reset(k), size: () => store.size(), RULES, SlidingWindow };
