#!/usr/bin/env node
/* node scripts/test-guest.js · 在独立 JS 上下文执行临时构建，不加载浏览器、站点或真实凭据。 */
'use strict';

const assert = require('node:assert/strict');
const { before, test } = require('node:test');
const { randomUUID, webcrypto } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

let bundle, html, files;
before(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'achen-guest-test-'));
  try {
    require('./build-guest').build(dir);
    files = fs.readdirSync(dir);
    html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    bundle = new vm.Script(fs.readFileSync(path.join(dir, 'guest.js'), 'utf8'), { filename: 'guest.js' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 同一标签页的刷新复用存储，另一个访客使用自己的存储。记录每次写入，防止先落盘再删除。
function storage() {
  const entries = new Map();
  const writes = [];
  return {
    get length() { return entries.size; },
    key: i => [...entries.keys()][i] ?? null,
    getItem: k => entries.get(String(k)) ?? null,
    setItem(k, v) {
      writes.push(String(k), String(v));
      entries.set(String(k), String(v));
    },
    removeItem: k => entries.delete(String(k)),
    clear: () => entries.clear(),
    wrote: value => writes.some(s => s.includes(value))
  };
}

const goal = '为虚构的周末跑步训练营制定完整方案，包括招募文案、签到流程、人员分工、物资清单、天气预案和复盘表。请互审后修订，保留时间地点和人数待填项。';
const token = () => 'guest_test_' + randomUUID();
const directOnly = {
  official: true, post: true, auth: true, noRedirect: true, noKeyInBody: true,
  hasGoal: true, noCookies: true, noReferrer: true, noCache: true
};

function openGuest(sessionStorage = storage(), key = token(), AchenCloud) {
  const requests = [], updates = [];
  const lifecycle = new EventTarget();
  // 拦截全部请求，只保存布尔检查结果。返回 401 以验证付费路径不会转发或自动重试。
  async function intercept(url, init = {}) {
    const headers = new Headers(init.headers);
    requests.push({
      official: String(url) === 'https://api.deepseek.com/chat/completions',
      post: init.method === 'POST',
      auth: headers.get('authorization') === 'Bearer ' + key,
      noRedirect: init.redirect === 'error',
      noCookies: init.credentials === 'omit',
      noReferrer: init.referrerPolicy === 'no-referrer',
      noCache: init.cache === 'no-store',
      noKeyInBody: !String(init.body).includes(key),
      hasGoal: String(init.body).includes(goal)
    });
    return new Response('{"error":{"message":"模拟认证失败"}}', { status: 401 });
  }
  const context = {
    AchenCloud, sessionStorage, crypto: webcrypto, TextEncoder, TextDecoder, structuredClone, Response, Headers,
    addEventListener: lifecycle.addEventListener.bind(lifecycle),
    URL, AbortController, AbortSignal, atob, btoa, queueMicrotask, fetch: intercept, clearTimeout,
    // 缩短访客动画等待时间，供应商超时仍使用真实的 AbortSignal.timeout。
    setTimeout: (fn, ms, ...args) => setTimeout(fn, Math.min(ms, 3), ...args)
  };
  context.window = context;
  bundle.runInNewContext(context, { timeout: 3000 });
  const guest = context.AchenGuest;
  guest.subscribe(event => updates.push(structuredClone(event)));
  async function read(response, expected = 200) {
    assert.equal(response.status, expected);
    const body = await response.json();
    assert.ok(!JSON.stringify(body).includes(key), '回复不能包含密钥');
    assert.ok(!sessionStorage.wrote(key), '密钥不应出现在任何一次 sessionStorage 写入中');
    assert.ok(!JSON.stringify(updates).includes(key), '通知不能包含密钥');
    return body;
  }
  const get = async () => read(await guest.request());
  const configure = async (payload, expected) => read(await guest.configure(payload), expected);
  async function post(payload, expected) {
    const { scope, studio } = await get();
    return read(await guest.request({
      requestId: randomUUID(), version: studio.version, scope, ...payload
    }), expected);
  }
  async function mission(provider, allowExternal = false, expected = 200) {
    const project = (await get()).studio.projects[0];
    return post({
      action: 'missionStart', title: '访客演示', goal, leadId: project.agentIds[0],
      projectId: project.id, collaborative: true, provider, allowExternal
    }, expected);
  }
  async function finish(id, expected) {
    assert.ok(id);
    const deadline = Date.now() + 4000;
    do {
      const task = (await get()).studio.missions.find(m => m.id === id);
      assert.ok(task, '找不到访客任务');
      if (task.status !== 'running') {
        assert.equal(task.status, expected);
        return task;
      }
      await new Promise(resolve => setTimeout(resolve, 5));
    } while (Date.now() < deadline);
    assert.fail('访客任务未在限定时间内结束');
  }
  const leave = () => lifecycle.dispatchEvent(new Event('pagehide'));
  return { get, post, configure, mission, finish, requests, updates, key, sessionStorage, leave, temporary: guest.temporary };
}

test('静态产物只含公开前端文件，访客脚本先加载，内容策略限制模型请求目标', () => {
  assert.ok(files.every(name => /^(index\.html|achen\.svg|guest\.js|studio(?:-[a-z]+)?\.(css|js))$/.test(name)));
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /connect-src https:\/\/api\.deepseek\.com\/chat\/completions;/);
  assert.match(html, /script-src 'self';/);
  const scripts = Array.from(html.matchAll(/<script[^>]+src="([^"]+)"/g), m => m[1]);
  assert.ok(scripts.every(src => src.startsWith('/') && files.includes(src.slice(1))));
  assert.ok(scripts.includes('/guest.js') && scripts.indexOf('/guest.js') < scripts.indexOf('/studio.js'));
});

test('两个访客的数据和订阅相互隔离，写入必须匹配当前会话标记', async () => {
  const a = openGuest(), b = openGuest();
  const first = await a.get(), other = await b.get();
  assert.ok(first.scope && other.scope && first.scope !== other.scope);
  const foreign = { action: 'task', title: '访客甲的个人草稿' };
  await b.post({ ...foreign, scope: first.scope }, 409);
  await b.post({ ...foreign, scope: undefined }, 409);
  const saved = await a.post(foreign);
  assert.ok(saved.studio.tasks.some(t => t.id === saved.id && t.title === foreign.title));
  assert.deepEqual((await b.get()).studio, other.studio);
  assert.ok(!b.sessionStorage.wrote(foreign.title));
  assert.ok(a.updates.some(u => u.scope === first.scope && u.version === saved.studio.version));
  assert.ok(b.updates.every(u => u.scope === other.scope && u.version === other.studio.version));
  assert.equal(a.requests.length + b.requests.length, 0);
});

test('配置只存在于当前 JS 上下文，支持主动清除，刷新后重新配置', async () => {
  const page = openGuest(), other = openGuest();
  const configured = async tab => Boolean((await tab.get()).deepseek.source);
  assert.equal(await configured(page), false);
  await page.configure({ key: page.key, scope: (await other.get()).scope }, 409);
  await page.configure({ key: '无效' }, 422);
  assert.equal(await configured(page), false);
  await page.configure({ key: page.key });
  assert.equal(await configured(page), true);
  assert.equal(await configured(other), false);
  await page.configure({ clear: true });
  assert.equal(await configured(page), false);
  await page.configure({ key: page.key });
  page.leave();
  assert.equal(await configured(page), false);
  await page.configure({ key: page.key });
  const fresh = openGuest(page.sessionStorage, page.key);
  assert.equal(await configured(fresh), false);
  await fresh.mission('deepseek', true, 409);
  assert.equal(page.requests.length + fresh.requests.length + other.requests.length, 0);
});

test('浏览器禁用会话存储时只在当前页操作，刷新不会自动恢复数据', async () => {
  const denied = { ...storage(), getItem() { throw new Error('禁止读取'); }, setItem() { throw new Error('禁止写入'); } };
  const page = openGuest(denied);
  assert.equal(page.temporary, true);
  const saved = await page.post({ action: 'task', title: '当前页草稿' });
  assert.ok((await page.get()).studio.tasks.some(t => t.id === saved.id));
  const reload = openGuest(denied);
  assert.ok(!(await reload.get()).studio.tasks.some(t => t.id === saved.id));
  assert.equal(page.requests.length + reload.requests.length, 0);
});

test('本地任务并行起草、互审和修订，刷新后保留交付、看板与讨论，不携带密钥', async () => {
  const page = openGuest();
  await page.configure({ key: page.key });
  const { id } = await page.mission('mock');
  const done = await page.finish(id, 'done');
  assert.ok(done.steps.filter(s => !s.dependsOn.length).length >= 6);
  assert.ok(done.steps.some(s => s.dependsOn.length));
  assert.equal(new Set(done.reviews.map(r => r.agentId)).size, 2);
  const changes = done.reviews.flatMap(r => r.changes);
  assert.ok(changes.length > 0);
  for (const { index } of changes) {
    const step = done.steps[index];
    assert.ok(step.revisedAt && step.originalResult && step.result !== step.originalResult);
  }
  assert.match(done.summary, /本地演示/);
  assert.equal(done.tokens, 0);
  const { studio, scope } = await page.get();
  assert.equal(studio.tasks.filter(t => t.missionId === id && t.status === 'done').length, done.steps.length);
  assert.ok(studio.rooms.some(r => r.messages.some(m => m.missionId === id && m.kind === 'handoff')));
  assert.ok(new Set(page.updates.map(u => u.version)).size > 3);
  for (const event of page.updates) {
    assert.deepEqual(Object.keys(event).sort(), ['scope', 'version']);
    assert.equal(event.scope, scope);
  }
  const fresh = openGuest(page.sessionStorage, page.key);
  const snapshot = await fresh.get();
  assert.ok(!snapshot.deepseek.source);
  assert.deepEqual(snapshot.studio, studio);
  assert.equal(page.requests.length + fresh.requests.length, 0);
});

test('只有显式确认后才能发起付费请求，直接面向官方域名，不经站点，不自动重试', async () => {
  const page = openGuest();
  await page.configure({ key: page.key });
  const denied = await page.mission('deepseek', false, 409);
  assert.equal(denied.code, 'EXTERNAL_CONFIRM');
  assert.equal(page.requests.length, 0);
  const { id } = await page.mission('deepseek', true);
  const failed = await page.finish(id, 'failed');
  assert.equal(failed.calls, 1);
  assert.equal(failed.summary, '');
  assert.deepEqual(page.requests, [directOnly]);
});

test('普通会话单独确认，模拟供应商拒绝时不写入虚构答复', async () => {
  const page = openGuest();
  await page.configure({ key: page.key });
  const { studio, models } = await page.get();
  const model = models.find(m => m.provider === 'deepseek');
  assert.ok(model?.available);
  const room = studio.rooms.find(r => r.main);
  const agent = studio.agents.find(a => a.id === room.agentIds[0]);
  await page.post({ ...agent, action: 'agent', modelId: model.id });
  const send = { action: 'send', id: room.id, agentId: agent.id, text: goal, requestId: randomUUID() };
  assert.equal((await page.post(send, 409)).code, 'EXTERNAL_CONFIRM');
  assert.equal(page.requests.length, 0);
  const failed = await page.post({ ...send, allowExternal: true }, 502);
  assert.equal(failed.code, 'MODEL_FAILED');
  assert.deepEqual(page.requests, [directOnly]);
  assert.deepEqual((await page.get()).studio.rooms.find(r => r.id === room.id).messages, room.messages);
});

test('云端模式在新上下文恢复工作台，密钥清除后不会恢复，不写访客缓存', async()=>{
  const cache=storage(),key=token();
  const cloud={state:{},save(value){this.state=structuredClone(value)}};
  const a=openGuest(cache,key,cloud);
  await a.configure({key});
  const saved=await a.post({action:'task',title:'测试云端任务'});
  const b=openGuest(cache,key,cloud);
  const fresh=await b.get();
  assert.equal(fresh.deepseek.source,'vault');
  assert.deepEqual(fresh.studio,saved.studio);
  await b.configure({clear:true});
  assert.equal((await openGuest(cache,key,cloud).get()).deepseek.source,'');
  assert.equal(cache.length,0);
});
