#!/usr/bin/env node
/* 在临时工作区真实启动 HTTP 服务。只复制运行代码，排除工作区配置、资料与账号。 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');

async function subscribe(request, route) {
  const res = await request(route, null, 200, true);
  assert.match(res.headers.get('content-type'), /^text\/event-stream/);
  assert.match(res.headers.get('cache-control'), /no-store/);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  async function next() {
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end < 0) {
        const { done, value } = await reader.read();
        if (done) { assert.equal(buffer, ''); return null; }
        buffer += decoder.decode(value, { stream: true });
        continue;
      }
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (frame === ': ping') continue;
      assert.match(frame, /^data: [^\n]+$/);
      return JSON.parse(frame.slice(6));
    }
  }
  return { next, cancel: () => reader.cancel() };
}

test('新建工作区 → 学员邀请 → 工作台隔离 → 训练任务 → 重启恢复', { timeout: 35000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'achen-access-'));
  const data = path.join(root, 'data');
  const boot = path.join(data, 'marvis', 'owner.env');
  let child, origin, logs = '';
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const done = once(child, 'exit');
    child.kill('SIGTERM');
    await done;
  }
  t.after(async () => {
    await stop();
    fs.rmSync(root, { recursive: true, force: true });
  });
  for (const file of ['server.js', 'engine.js', 'lib', 'public', 'marvis']) {
    fs.cpSync(path.resolve(__dirname, '..', file), path.join(root, file), { recursive: true });
  }
  // 即使鉴权回归，测试子进程也不能带着测试凭据请求真实模型。
  fs.writeFileSync(path.join(root, 'offline.cjs'),
    "globalThis.fetch = () => { throw Error('HTTP_TEST_FORBIDS_PROVIDER_FETCH'); };\n");
  async function start() {
    child = spawn(process.execPath, ['--require', './offline.cjs', 'server.js'], {
      cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
      env: { HOME: root, HOST: '127.0.0.1', PORT: '0', OFFICE_PORT: '0', DATA_DIR: data, LOG_REQUESTS: '1' }
    });
    child.stderr.on('data', chunk => { logs += chunk; });
    const port = await new Promise((resolve, reject) => {
      let log = '';
      const timer = setTimeout(() => reject(Error('启动超时')), 10000);
      child.once('error', reject);
      child.once('exit', () => { clearTimeout(timer); reject(Error('服务提前退出')); });
      child.stdout.on('data', chunk => {
        log += chunk;
        logs += chunk;
        const match = log.match(/localhost:(\d+)\/studio/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    origin = 'http://127.0.0.1:' + port;
    await client()('/ready', null, 200);
  }
  function client(headers = {}) {
    let cookie = '';
    return async (route, body, status, stream = false, extra = {}) => {
      const res = await fetch(origin + route, {
        method: body ? 'POST' : 'GET', headers: { ...headers, cookie, 'Content-Type': 'application/json', ...extra },
        redirect: 'manual', body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(stream ? 12000 : 5000)
      });
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      assert.equal(res.status, status, route + ' HTTP ' + res.status);
      if (stream) return res;
      return res.json().catch(() => ({}));
    };
  }

  await start();
  const prefix = '/api/marvis/';
  const anon = client(), owner = client(), student = client();
  await anon('/studio', null, 200);
  await anon('/workbench', null, 200);
  await anon(prefix + 'studio', null, 401);
  await anon(prefix + 'studio/events', null, 401);
  const initial = fs.readFileSync(boot, 'utf8');
  if (process.platform !== 'win32') assert.equal(fs.statSync(boot).mode & 0o777, 0o600);
  const fields = Object.fromEntries(initial.trim().split('\n').map(line => line.split('=')));
  assert.ok(fields.OWNER_PASSWORD.length >= 32);
  const login = { email: fields.OWNER_EMAIL, password: fields.OWNER_PASSWORD };
  const auth = await owner(prefix + 'auth/login', login, 200, true);
  const { user: ownerUser } = await auth.json();
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'marvis', 'marvis.json'))).apiKeys.length, 0);
  const email = 'student@example.test';
  const { invite } = await owner(prefix + 'invites', { email }, 201);
  const registration = { email, name: '演示学员', inviteCode: invite.code, password: randomUUID() };
  const { user: memberUser } = await student(prefix + 'auth/register', registration, 201);
  await anon(prefix + 'auth/register', registration, 422);
  assert.equal((await student(prefix + 'workbench', null, 200)).canAdmin, false);
  await student(prefix + 'bootstrap', null, 403);
  await student('/office.html', null, 302);
  await student('/api/state', null, 403);
  await student('/api/reset', {}, 403);
  const route = prefix + 'studio';
  const events = route + '/events';
  const scopeOf = user => createHash('sha256').update(JSON.stringify([user.workspaceId, user.id])).digest('hex').slice(0, 16);
  const ownerScope = scopeOf(ownerUser);
  const { studio, scope } = await student(route, null, 200);
  assert.equal(scope, scopeOf(memberUser));
  assert.ok(studio.agents[0].id.startsWith('sa_' + scope + '_'));
  assert.notEqual(scope, ownerScope);
  const credentials = route + '/deepseek';
  const secret = randomUUID();
  const setup = { scope: ownerScope, key: secret };
  const local = { Origin: origin };
  const safe = value => assert.ok(!JSON.stringify(value).includes(secret), '响应、存储及日志不可包含凭据');
  async function configure(body, status, headers = local, client = owner) {
    const res = await client(credentials, body, status, true, headers);
    assert.match(res.headers.get('cache-control'), /no-store/);
    const out = await res.json();
    safe(out);
    return out;
  }
  await configure(setup, 401, local, anon);
  await configure({ scope, key: secret }, 403, local, student);
  await configure({ scope, key: secret, remember: true }, 403, local, student);
  const proxy = { ...local, 'X-Forwarded-Host': new URL(origin).host };
  await configure({ ...setup, remember: true }, 403, proxy);
  await configure({ scope: ownerScope, clear: true, forget: true }, 403, proxy);
  await configure(null, 405);
  await configure(setup, 415, { ...local, 'Content-Type': 'text/plain;application/json' });
  const cookie = auth.headers.get('set-cookie').split(';')[0];
  const broken = await fetch(origin + credentials, {
    method: 'POST', headers: { ...local, cookie, 'Content-Type': 'application/json' },
    body: '{"key":"' + secret, signal: AbortSignal.timeout(5000)
  });
  assert.equal(broken.status, 409);
  safe(await broken.json());
  for (const headers of [{}, { Origin: 'null' }, { Origin: 'https://site.example.test' },
    { Origin: origin.replace('127.0.0.1', 'localhost') }, { ...local, 'X-Forwarded-For': '127.0.0.1' },
    { ...local, 'X-Forwarded-Proto': 'https' }, { ...local, Via: '1.1 example.test' },
    { ...local, Forwarded: 'for=127.0.0.1' }]) await configure(setup, 403, headers);
  // 即便 Host 与 Origin 同时伪装为同一个非本机地址，也不能设置密钥。
  await new Promise((resolve, reject) => {
    const req = http.request(origin + credentials, {
      method: 'POST', signal: AbortSignal.timeout(5000), headers: {
        Host: 'site.example.test', Origin: 'http://site.example.test',
        cookie, 'Content-Type': 'application/json'
      }
    }, res => {
      res.resume();
      if (res.statusCode !== 403) reject(Error('应拒绝非本机 Host'));
      else resolve();
    });
    req.on('error', reject);
    req.end(JSON.stringify(setup));
  });
  for (const attemptedScope of [scope, null, undefined]) {
    assert.equal((await configure({ ...setup, scope: attemptedScope }, 409)).code, 'SCOPE_MISMATCH');
  }
  for (const invalid of [{ ...setup, clear: true }, { ...setup, key: secret + '\n' },
    { ...setup, remember: 'true' }, { ...setup, forget: true }, { ...setup, key: {} },
    { scope: ownerScope, clear: true, remember: true }, { scope: ownerScope, clear: false }]) await configure(invalid, 422);
  assert.deepEqual(await configure(setup, 200), { source: 'temporary', scope: ownerScope });
  assert.deepEqual(await configure({ scope: ownerScope, clear: true }, 200), { source: '', scope: ownerScope });
  await configure(setup, 200);
  const configured = await owner(route, null, 200);
  safe(configured);
  assert.equal(configured.deepseek.source, 'temporary');
  assert.equal(configured.deepseek.remembered, false);
  assert.equal(typeof configured.deepseek.canRemember, 'boolean');
  const offline = await owner(route, null, 200, false, proxy);
  assert.deepEqual(offline.deepseek, { source: '', remembered: false, canRemember: false });
  assert.equal(offline.models.find(m => m.id === 'studio_deepseek').available, false);
  const project = configured.studio.projects[0];
  const mission = { action: 'missionStart', provider: 'deepseek', goal: '校对集合点',
    projectId: project.id, leadId: project.agentIds[0], scope: ownerScope, version: 0, allowExternal: true };
  for (const headers of [proxy, {}, { Origin: 'https://site.example.test' }]) {
    await owner(route, { ...mission, requestId: randomUUID() }, 409, false, headers);
  }
  assert.equal((await owner(route, null, 200)).studio.missions.length, 0);
  await student(events, {}, 405);
  // URL 提供其他账号的标识也只能订阅自己。严格比较整个事件，确保没有聊天和个人资料。
  const a = await subscribe(student, events + '?scope=' + ownerScope + '&userId=' + ownerUser.id);
  const b = await subscribe(owner, events);
  assert.deepEqual(await a.next(), { version: 0, scope });
  assert.deepEqual(await b.next(), { version: 0, scope: ownerScope });
  // 两个工作台的版本相同，旧标签页切换 Cookie 后，新建个人待办也不能写入另一账号。
  const browser = client({ Origin: origin });
  await browser(prefix + 'auth/login', login, 200);
  const stale = await browser(route, null, 200);
  await browser(prefix + 'auth/login', { email, password: registration.password }, 200);
  const personal = { action: 'task', title: '原账号的待办', version: stale.studio.version };
  for (const attemptedScope of [stale.scope, undefined, null]) {
    const refused = await browser(route, { ...personal, scope: attemptedScope }, 409);
    assert.equal(refused.code, 'SCOPE_MISMATCH');
    assert.equal(refused.scope, scope);
    assert.ok(!refused.studio);
  }
  assert.equal((await student(route, { ...personal, scope: ownerScope }, 409)).code, 'SCOPE_MISMATCH');
  assert.deepEqual((await browser(route, null, 200)).studio, studio);
  const note = { action: 'memory', agentId: studio.agents[0].id, text: '按周复盘', version: studio.version, requestId: randomUUID() };
  const saved = await student(route, note, 200);
  assert.equal(saved.scope, scope);
  assert.deepEqual(await a.next(), { version: 1, scope });
  assert.deepEqual(await browser(route, { ...note, scope }, 200), saved);
  assert.equal((await browser(route, { ...note, scope: ownerScope }, 409)).code, 'SCOPE_MISMATCH');
  await student(route, { ...note, requestId: randomUUID() }, 409);
  await student(route, { action: 'send', id: studio.rooms[0].id, text: '仅学员可见', requestId: randomUUID(), version: 1 }, 200);
  assert.deepEqual(await a.next(), { version: 2, scope });
  const own = await owner(route, { action: 'task', title: '独立任务', version: 0 }, 200);
  assert.equal(own.scope, ownerScope);
  assert.deepEqual(await b.next(), { version: 1, scope: ownerScope });
  const lead = configured.studio.agents.find(a => a.id === project.agentIds[0]);
  const room = configured.studio.rooms.find(r => r.projectId === project.id && r.main);
  const updated = await owner(route, { ...lead, action: 'agent', scope: ownerScope, modelId: 'studio_deepseek',
    version: 1, requestId: randomUUID() }, 200, false, local);
  assert.deepEqual(await b.next(), { version: 2, scope: ownerScope });
  for (const headers of [proxy, {}, { Origin: 'https://site.example.test' }]) {
    await owner(route, { action: 'send', scope: ownerScope, agentId: lead.id, id: room.id, text: '整理清单',
      version: 2, requestId: randomUUID(), allowExternal: true }, 503, false, headers);
  }
  assert.deepEqual((await owner(route, null, 200)).studio, updated.studio);
  await owner(prefix + 'auth/logout', {}, 200);
  assert.equal(await b.next(), null);
  await owner(events, null, 401);
  await owner(prefix + 'auth/login', login, 200);
  assert.equal((await owner(route, null, 200)).deepseek.source, '');
  safe(fs.readFileSync(path.join(data, 'marvis', 'marvis.json'), 'utf8'));
  await browser(route, { action: 'read', id: studio.rooms[0].id, version: 2, scope }, 200);
  assert.deepEqual(await a.next(), { version: 3, scope });
  await a.cancel();
  assert.equal((await owner(route, null, 200)).studio.memories.length, 0);
  const question = '备战 5 公里跑步，每周 3 练，每次 30 分钟，只有跑步机。';
  const { run } = await student(prefix + 'runs', {
    teamId: 'tm_core', scenarioId: 'sc_gym_qa', task: question, input: { question }
  }, 201);
  assert.equal(run.status, 'completed');
  assert.ok(run.steps.some(s => s.type === 'agent'));
  assert.ok(run.steps.filter(s => s.type === 'agent').every(s => s.provider === 'mock'));
  const program = run.output.program;
  assert.equal(program.goal, 'running');
  assert.equal(program.days[0].minutes, 30);
  const payload = { program, sourceRunId: run.id };
  const tasks = prefix + 'training/tasks';
  const { task } = await student(tasks, payload, 201);
  assert.equal((await student(tasks, payload, 200)).task.id, task.id);
  const step = task.steps[0];
  assert.equal(step.exercises.length, 3);
  const action = tasks + '/' + task.id + '/steps/' + step.id;
  await student(action, { action: 'complete', minutes: 301, rpe: 7 }, 422);
  await student(action, { action: 'complete', minutes: 30, rpe: 7 }, 200);
  assert.equal((await owner(tasks, null, 200)).tasks.length, 0);
  const reconnect = await subscribe(student, events);
  assert.deepEqual(await reconnect.next(), { version: 3, scope });
  // 保持订阅跨越 SIGTERM，确保长连接不会阻碍服务重启。
  await stop();
  safe(logs);
  await start();
  assert.ok(fs.readFileSync(boot, 'utf8') === initial, '重启覆盖了初始凭据');
  const again = client();
  await again(prefix + 'auth/login', { email, password: registration.password }, 200);
  const afterRestart = await subscribe(again, events);
  assert.deepEqual(await afterRestart.next(), { version: 3, scope });
  await afterRestart.cancel();
  assert.equal((await again(route, null, 200)).studio.memories[0].text, note.text);
  assert.equal((await again(tasks, null, 200)).tasks[0].steps[0].actualMinutes, 30);
});
