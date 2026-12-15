#!/usr/bin/env node
/* node scripts/test-deepseek.js · 仅在隔离目录和空环境下使用模拟响应。 */
'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (process.argv[2] !== '--isolated') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'achen-ds-test-')));
  try {
    fs.mkdirSync(path.join(dir, 'marvis'));
    fs.copyFileSync(path.join(__dirname, '..', 'marvis', 'deepseek.js'), path.join(dir, 'marvis', 'deepseek.js'));
    execFileSync(process.execPath, [__filename, '--isolated'], {
      cwd: dir, env: { HOME: dir, TEST_DEEPSEEK_DIR: dir }, stdio: 'inherit'
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return;
}

const { test, beforeEach } = require('node:test');
const dir = process.cwd();
assert.ok(path.basename(dir).startsWith('achen-ds-test-') && dir === process.env.TEST_DEEPSEEK_DIR);
const owner = { role: 'owner', workspaceId: 'workspace-demo', id: 'owner-demo' };
const other = { ...owner, workspaceId: 'another-workspace' };
const key = randomUUID();
const messages = [{ role: 'system', content: '输出 JSON，例如 {"items":[]}' }, { role: 'user', content: '整理清单' }];
const calls = [];
let respond, ds;
global.fetch = async (url, opts) => {
  calls.push({ url, opts });
  return respond(opts);
};

const usage = { prompt_tokens: 8, completion_tokens: 5, total_tokens: 13 };
const reply = (content = '{"items":["确认时间"]}', finish = 'stop', stats = usage) => Response.json({
  choices: [{ finish_reason: finish, message: { content, reasoning_content: '仅用于测试' } }], usage: stats
});
const request = (args = {}) => ds.invoke({ user: owner, messages, json: true, maxTokens: 1500, ...args });
function init() {
  const file = path.join(dir, 'marvis', 'deepseek.js');
  delete require.cache[file];
  ds = require(file);
}
beforeEach(() => {
  calls.length = 0;
  respond = () => reply();
  delete process.env.MARVIS_DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  fs.rmSync(path.join(dir, '.env'), { force: true });
  init();
});

test('临时密钥按工作区和账号隔离，禁止越权，清除及进程重载后失效', async () => {
  ds.configure(owner, key);
  assert.equal(ds.source(owner), 'temporary');
  for (const user of [other, { ...owner, id: 'second' }]) {
    assert.equal(ds.available(user), false);
    await assert.rejects(request({ user }), { code: 'DEEPSEEK_NOT_CONFIGURED' });
    ds.clear(user);
  }
  for (const user of [null, { ...owner, status: 'disabled' },
    ...['member', 'developer', 'viewer'].map(role => ({ ...owner, role }))]) {
    assert.equal(ds.available(user), false);
    assert.throws(() => ds.configure(user, key), { status: 403 });
    assert.throws(() => ds.clear(user), { status: 403 });
    await assert.rejects(request({ user }), { status: 403 });
  }
  assert.ok(ds.available(owner));
  ds.clear(owner);
  assert.equal(ds.available(owner), false);
  ds.configure(owner, key);
  init();
  assert.equal(ds.available(owner), false);
  assert.equal(calls.length, 0);
});

test('临时配置、进程变量和根目录 .env 按顺序生效，忽略其他服务的密钥和自定义地址', async () => {
  const fileKey = randomUUID(), envKey = randomUUID(), priority = randomUUID();
  process.env.OPENAI_API_KEY = randomUUID();
  process.env.DEEPSEEK_BASE_URL = 'https://other.example.test';
  assert.equal(ds.available(owner), false);
  fs.writeFileSync(path.join(dir, '.env'), 'DEEPSEEK_API_KEY="' + fileKey + '"\n', { mode: 0o600 });
  init();
  assert.equal(ds.source(owner), 'server');
  const checkKey = async expected => {
    await request();
    const { url, opts } = calls.at(-1);
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    assert.ok(opts.headers.Authorization === 'Bearer ' + expected);
  };
  await checkKey(fileKey);
  process.env.DEEPSEEK_API_KEY = envKey;
  await checkKey(envKey);
  process.env.MARVIS_DEEPSEEK_API_KEY = priority;
  await checkKey(priority);
  ds.configure(owner, key);
  await checkKey(key);
  ds.clear(owner);
  await checkKey(priority);
});

test('官方非流式 JSON 协议、消息白名单、用户摘要及真实用量字段', async () => {
  ds.configure(owner, key);
  const out = await request({ messages: [...messages, { role: 'user', content: '再复核', hidden: '私有内容' }] });
  const { url, opts } = calls[0];
  assert.equal(url, 'https://api.deepseek.com/chat/completions');
  assert.equal(opts.method, 'POST');
  assert.equal(opts.redirect, 'error');
  assert.ok(opts.signal instanceof AbortSignal);
  assert.equal(opts.headers['Content-Type'], 'application/json');
  const body = JSON.parse(opts.body);
  assert.equal(body.model, 'deepseek-flash');
  assert.equal(body.max_tokens, 1500);
  assert.equal(body.stream, false);
  assert.deepEqual(body.response_format, { type: 'json_object' });
  assert.deepEqual(body.thinking, { type: 'disabled' });
  assert.match(body.user_id, /^[a-f0-9]{64}$/);
  for (const secret of [key, owner.workspaceId, owner.id, '私有内容']) assert.ok(!opts.body.includes(secret));
  assert.deepEqual(out, { text: '{"items":["确认时间"]}', modelId: 'studio_deepseek',
    inputTokens: 8, outputTokens: 5, tokens: 13, cost: null });
  ds.configure(other, key);
  respond = () => reply(' 文本汇总 ');
  assert.equal((await request({ user: other, json: false })).text, '文本汇总');
  const second = JSON.parse(calls.at(-1).opts.body);
  assert.notEqual(second.user_id, body.user_id);
  assert.equal(second.response_format, undefined);
});

test('非法输入在发起网络请求前拒绝，保留已有配置', async () => {
  ds.configure(owner, key);
  for (const bad of ['', '   ', {}, null, key + '\r\n', 'Bearer ' + key]) {
    assert.throws(() => ds.configure(owner, bad), { status: 422 });
  }
  assert.ok(ds.available(owner));
  for (const args of [{ messages: [] }, { messages: [{ role: 'user', content: '普通文本' }] },
    { messages: [{ role: 'tool', content: 'JSON' }] }, { json: 1 }, { maxTokens: 0 },
    { maxTokens: 393217 }, { maxTokens: 1.2 }]) await assert.rejects(request(args), { status: 422 });
  assert.equal(calls.length, 0);
});

test('认证、余额、限流、服务失败和非 JSON 响应不会泄露错误正文或自动重试', async () => {
  ds.configure(owner, key);
  const safe = e => !JSON.stringify(e).includes(key) && !e.message.includes(key);
  for (const status of [400, 401, 402, 403, 422, 429, 500, 503]) {
    respond = () => new Response(key, { status });
    await assert.rejects(request(), e => e.code === 'DEEPSEEK_HTTP_' + status && safe(e));
  }
  for (const fn of [() => { throw Error(key); }, () => new Response(key)]) {
    respond = fn;
    await assert.rejects(request(), e => e.code === 'DEEPSEEK_NETWORK' && safe(e));
  }
  assert.equal(calls.length, 10);
});

test('拒绝截断、空白、非对象 JSON 和凭据回显，计量仍可核对', async () => {
  ds.configure(owner, key);
  const encodedKey = key.replaceAll('-', '\\u002d');
  for (const [content, finish] of [['{}', 'length'], ['{}', 'content_filter'], ['{}', 'tool_calls'],
    ['   '], [null], ['{'], ['[]'], ['1'], [JSON.stringify({ key })], ['{"k":"' + encodedKey + '"}']]) {
    respond = () => reply(content, finish);
    await assert.rejects(request(), e => e.usage.tokens === 13 && !e.message.includes(key) && !JSON.stringify(e).includes(key));
  }
  assert.equal(calls.length, 10);
});

test('缺失、负数、字符串和不一致的用量不能写作有效结果', async () => {
  ds.configure(owner, key);
  for (const stats of [null, {}, { ...usage, total_tokens: 12 }, { ...usage, completion_tokens: '5' },
    { prompt_tokens: -1, completion_tokens: 14, total_tokens: 13 },
    { prompt_tokens: 1.5, completion_tokens: 11.5, total_tokens: 13 }]) {
    respond = () => reply('{}', 'stop', stats);
    await assert.rejects(request(), { code: 'DEEPSEEK_USAGE' });
  }
});

test('取消和 60 秒超时都不自动重试，也不暴露异常详情', async () => {
  ds.configure(owner, key);
  const abort = new AbortController();
  abort.abort(key);
  await assert.rejects(request({ signal: abort.signal }), { code: 'DEEPSEEK_CANCELLED' });
  assert.equal(calls.length, 0);
  const timeout = new AbortController();
  const old = AbortSignal.timeout;
  try {
    AbortSignal.timeout = ms => { assert.equal(ms, 60000); return timeout.signal; };
    respond = () => { timeout.abort(key); return reply(); };
    await assert.rejects(request(), e => e.code === 'DEEPSEEK_TIMEOUT' && !e.message.includes(key));
    assert.equal(calls.length, 1);
  } finally {
    AbortSignal.timeout = old;
  }
});
