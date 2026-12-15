#!/usr/bin/env node
/* 在临时工作区真实启动 HTTP 服务。只复制运行代码，排除工作区配置、资料与账号。 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

test('新建工作区 → 学员邀请 → 工作台隔离 → 训练任务 → 重启恢复', { timeout: 35000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'achen-access-'));
  const data = path.join(root, 'data');
  const boot = path.join(data, 'marvis', 'owner.env');
  let child, origin;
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
  async function start() {
    child = spawn(process.execPath, ['server.js'], {
      cwd: root, stdio: ['ignore', 'pipe', 'ignore'],
      env: { HOME: root, HOST: '127.0.0.1', PORT: '0', OFFICE_PORT: '0', DATA_DIR: data, LOG_REQUESTS: '0' }
    });
    const port = await new Promise((resolve, reject) => {
      let log = '';
      const timer = setTimeout(() => reject(Error('启动超时')), 10000);
      child.once('error', reject);
      child.once('exit', () => { clearTimeout(timer); reject(Error('服务提前退出')); });
      child.stdout.on('data', chunk => {
        log += chunk;
        const match = log.match(/localhost:(\d+)\/studio/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    origin = 'http://127.0.0.1:' + port;
    await client()('/ready', null, 200);
  }
  function client() {
    let cookie = '';
    return async (route, body, status) => {
      const res = await fetch(origin + route, {
        method: body ? 'POST' : 'GET', headers: { cookie, 'Content-Type': 'application/json' },
        redirect: 'manual', body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000)
      });
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      assert.equal(res.status, status, route + ' HTTP ' + res.status);
      return res.json().catch(() => ({}));
    };
  }

  await start();
  const prefix = '/api/marvis/';
  const anon = client(), owner = client(), student = client();
  await anon('/studio', null, 200);
  await anon('/workbench', null, 200);
  await anon(prefix + 'studio', null, 401);
  const initial = fs.readFileSync(boot, 'utf8');
  if (process.platform !== 'win32') assert.equal(fs.statSync(boot).mode & 0o777, 0o600);
  const fields = Object.fromEntries(initial.trim().split('\n').map(line => line.split('=')));
  assert.ok(fields.OWNER_PASSWORD.length >= 32);
  const login = { email: fields.OWNER_EMAIL, password: fields.OWNER_PASSWORD };
  await owner(prefix + 'auth/login', login, 200);
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'marvis', 'marvis.json'))).apiKeys.length, 0);
  const email = 'student@example.test';
  const { invite } = await owner(prefix + 'invites', { email }, 201);
  const registration = { email, name: '演示学员', inviteCode: invite.code, password: randomUUID() };
  await student(prefix + 'auth/register', registration, 201);
  await anon(prefix + 'auth/register', registration, 422);
  assert.equal((await student(prefix + 'workbench', null, 200)).canAdmin, false);
  await student(prefix + 'bootstrap', null, 403);
  await student('/office.html', null, 302);
  await student('/api/state', null, 403);
  await student('/api/reset', {}, 403);
  const route = prefix + 'studio';
  const { studio } = await student(route, null, 200);
  const note = { action: 'memory', agentId: studio.agents[0].id, text: '按周复盘', version: studio.version };
  await student(route, note, 200);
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
  await stop();
  await start();
  assert.ok(fs.readFileSync(boot, 'utf8') === initial, '重启覆盖了初始凭据');
  const again = client();
  await again(prefix + 'auth/login', { email, password: registration.password }, 200);
  assert.equal((await again(route, null, 200)).studio.memories[0].text, note.text);
  assert.equal((await again(tasks, null, 200)).tasks[0].steps[0].actualMinutes, 30);
});
