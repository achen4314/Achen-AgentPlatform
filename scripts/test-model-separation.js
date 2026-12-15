#!/usr/bin/env node
/* node scripts/test-model-separation.js · 临时目录仅复制 JS 源码，子进程不继承环境变量，所有模型请求都由本地桩处理。 */
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

if (process.argv[2] !== '--isolated') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'achen-model-test-')));
  try {
    for (const folder of ['marvis', 'lib']) {
      fs.cpSync(path.join(__dirname, '..', folder), path.join(dir, folder), {
        recursive: true, filter: p => fs.lstatSync(p).isDirectory() || p.endsWith('.js')
      });
    }
    execFileSync(process.execPath, [__filename, '--isolated'], {
      cwd: dir, env: { HOME: dir, DATA_DIR: path.join(dir, 'data'), LOG_LEVEL: 'error' }, stdio: 'inherit'
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return;
}

const { test } = require('node:test');
const root = process.cwd();
assert.ok(path.basename(root).startsWith('achen-model-test-') && process.env.DATA_DIR === path.join(root, 'data'));
const env = process.env;
env.ZHIPU_BASE = 'https://zhipu.example.test/api';
env.WORKBUDDY_BASE = 'https://workbuddy.example.test/v2';
env.MARVIS_COMPAT_BASE_URL = 'https://compat.example.test/v1/';
env.MARVIS_COMPAT_TEAM_BASE_URL = 'http://127.0.0.1:8080/v1';
const names = ['MARVIS_OPENAI_API_KEY', 'OPENAI_API_KEY', 'ZHIPU_API_KEY', 'WORKBUDDY_API_KEY',
  'MARVIS_COMPAT_API_KEY', 'MARVIS_COMPAT_TEAM_API_KEY'];
for (const key of names) env[key] = crypto.randomUUID();

const calls = [];
let respond;
global.fetch = async (url, opts) => {
  calls.push({ url, opts });
  return respond();
};
const gateway = require(path.join(root, 'marvis/models'));
const sample = (provider, rest) => ({
  id: crypto.randomUUID(), name: '测试模型', provider, model: 'example', status: 'active',
  costPer1kIn: 0, costPer1kOut: 0, capabilities: ['chat'], ...rest
});
const compat = { baseUrl: 'https://compat.example.test/v1', provider: 'openai-compatible' };
const invoke = model => gateway.invoke({ model, messages: [{ role: 'user', content: '测试' }] });
function nonSensitive(value) {
  const s = JSON.stringify(value);
  for (const key of names) assert.ok(!s.includes(env[key]), '不应回传或持久化凭据');
}

test('旧模型数据、跨服务密钥引用和不完整环境变量不会进入路由或发起请求', async () => {
  calls.length = 0;
  const blocked = [
    ...['zhipu', 'workbuddy', 'openai', 'other'].map(provider => sample(provider, { baseUrl: compat.baseUrl })),
    sample('openai', { apiKeyEnv: 'MARVIS_COMPAT_API_KEY' }),
    sample('openai-compatible', { baseUrl: 'https://unknown.example.test/v1' }),
    sample('openai-compatible', { ...compat, apiKeyEnv: 'MARVIS_OPENAI_API_KEY' }),
    sample('openai-compatible', { ...compat, apiKeyEnv: 'MARVIS_COMPAT_TEAM_API_KEY' }),
    sample('openai-compatible', { ...compat, apiKeyEnv: 'HOME' }),
    sample('openai-compatible', { ...compat, status: 'disabled' })
  ];
  assert.equal(gateway.route(blocked).model, null);
  for (const model of blocked) await assert.rejects(invoke(model), { code: 503 });
  for (const key of ['MARVIS_COMPAT_API_KEY', 'MARVIS_COMPAT_BASE_URL']) {
    const value = env[key];
    try {
      delete env[key];
      await assert.rejects(invoke(sample('openai-compatible', compat)), { code: 503 });
    } finally { env[key] = value; }
  }
  assert.equal((await invoke(sample('mock'))).provider, 'mock');
  assert.equal(calls.length, 0);
});

test('内置与兼容服务仅获得各自的凭据，禁止跟随跳转，保留用量与跨块中文流', async () => {
  calls.length = 0;
  const usage = { prompt_tokens: 0, completion_tokens: 2 };
  for (const [model, base, key] of [
    [sample('openai'), 'https://api.openai.com/v1', 'MARVIS_OPENAI_API_KEY'],
    [sample('zhipu'), env.ZHIPU_BASE, 'ZHIPU_API_KEY'],
    [sample('workbuddy'), env.WORKBUDDY_BASE, 'WORKBUDDY_API_KEY'],
    [sample('openai-compatible', compat), compat.baseUrl, 'MARVIS_COMPAT_API_KEY'],
    [sample('openai-compatible', { baseUrl: env.MARVIS_COMPAT_TEAM_BASE_URL, apiKeyEnv: 'MARVIS_COMPAT_TEAM_API_KEY' }),
      env.MARVIS_COMPAT_TEAM_BASE_URL, 'MARVIS_COMPAT_TEAM_API_KEY']
  ]) {
    const stream = model.provider === 'workbuddy';
    respond = () => {
      if (!stream) return Response.json({ choices: [{ message: { content: '你好' } }], usage });
      const event = JSON.stringify({ choices: [{ delta: { content: '你好' } }], usage });
      const bytes = Buffer.from('data: ' + event + '\r\n\r\ndata: [DONE]\n\n');
      const split = bytes.indexOf('你') + 1;
      return new Response(new ReadableStream({ start(c) {
        c.enqueue(bytes.subarray(0, split)); c.enqueue(bytes.subarray(split)); c.close();
      } }));
    };
    const out = await invoke(model);
    assert.equal(out.text, '你好');
    assert.equal(out.tokens, 2);
    const { url, opts } = calls.at(-1);
    assert.equal(url, base + '/chat/completions');
    assert.ok(opts.headers.Authorization === 'Bearer ' + env[key]);
    assert.equal(opts.redirect, 'error');
    assert.equal(Boolean(JSON.parse(opts.body).stream), stream);
    nonSensitive([opts.body, out]);
  }
  assert.equal(calls.length, 5);
});

test('上游错误与凭据回显不会进入回复、错误提示或健康记录，后续测试可恢复', async () => {
  const model = sample('openai-compatible', compat);
  const echoed = env.MARVIS_COMPAT_API_KEY;
  for (const fn of [
    () => new Response(echoed, { status: 403 }),
    () => new Response(echoed),
    () => { throw new Error(echoed); },
    () => { throw new DOMException(echoed, 'TimeoutError'); },
    () => Response.json({ choices: [{ message: { content: echoed } }] })
  ]) {
    respond = fn;
    await assert.rejects(invoke(model), e => { nonSensitive(e.message); return true; });
    nonSensitive(gateway.healthOf(model));
    assert.equal(gateway.available(model), false);
  }
  respond = () => Response.json({ choices: [{ message: { content: '已恢复' } }] });
  assert.equal((await invoke(model)).text, '已恢复');
  assert.equal(gateway.available(model), true);
});

test('模型注册和扩展同等限制 owner，阻止原始凭据、非法地址及半包写入', async () => {
  calls.length = 0;
  const { createStore, sha256 } = require(path.join(root, 'marvis/store'));
  const dir = path.join(env.DATA_DIR, 'marvis');
  await createStore(dir).init();
  const api = require(path.join(root, 'marvis/api'));
  await api.ready;
  const db = api.store.db;
  const sessions = {};
  for (const role of ['owner', 'developer', 'viewer']) {
    const { id, workspaceId } = db.users.find(u => u.role === role);
    sessions[role] = crypto.randomUUID();
    db.sessions.push({ userId: id, workspaceId, tokenHash: sha256(sessions[role]), expiresAt: new Date(Date.now() + 60000).toISOString() });
  }
  async function post(role, body, expected) {
    const req = { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'mv_sid=' + sessions[role] } };
    const endpoint = body.kind ? '/api/marvis/extensions' : '/api/marvis/models';
    const res = await api.handle(req, {}, endpoint, {
      readBody: async () => body, sendJSON: (_, status, data) => ({ status, data })
    });
    assert.equal(res.status, expected);
    nonSensitive(res.data);
    return res.data;
  }
  const good = { name: '默认服务', ...compat, qualityScore: 0 };
  const pack = (...models) => ({ kind: 'model', name: '测试扩展', spec: { models } });
  const initial = db.models.length, initialExt = db.extensions.length;
  for (const role of ['developer', 'viewer']) {
    await post(role, good, 403);
    await post(role, pack(good), 403);
  }
  for (const patch of [
    { apiKey: env.MARVIS_COMPAT_API_KEY }, { apiKeyEnv: 'WORKBUDDY_API_KEY' }, { provider: 'openai' },
    { baseUrl: 'http://compat.example.test/v1' }, { baseUrl: 'https://example.test/v1?token=placeholder' },
    { baseUrl: 'https://name@example.test/v1' }, { baseUrl: 'file:///tmp/' }, { baseUrl: '' },
    { costPer1kOut: -1 }, { capabilities: [{ token: env.ZHIPU_API_KEY }] }
  ]) {
    await post('owner', { ...good, ...patch }, 422);
    await post('owner', pack(good, { ...good, ...patch }), 422);
  }
  assert.equal(db.models.length, initial);
  assert.equal(db.extensions.length, initialExt);
  const { model } = await post('owner', good, 201);
  assert.ok(model.available && !('apiKeyEnv' in model) && !('baseUrl' in model));
  assert.equal(model.qualityScore, 0);
  await post('owner', pack({ name: '团队服务', baseUrl: env.MARVIS_COMPAT_TEAM_BASE_URL, apiKeyEnv: 'MARVIS_COMPAT_TEAM_API_KEY' }), 201);
  const reloaded = (await createStore(dir).init()).db;
  assert.equal(reloaded.models.length, initial + 2);
  assert.equal(reloaded.models.at(-1).apiKeyEnv, 'MARVIS_COMPAT_TEAM_API_KEY');
  assert.ok(gateway.keyAvailable(reloaded.models.at(-1)));
  nonSensitive(reloaded);
  assert.equal(calls.length, 0);
});
