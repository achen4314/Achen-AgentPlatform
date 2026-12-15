/* ============================================================
   marvis · 自动化中台适配层
   读取 agent-autoloop 的本地状态与工作台报告；不接触其配置密钥。
   ============================================================ */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const HOME = os.homedir();
const BIN = process.env.AGENT_AUTOLOOP_BIN || path.join(HOME, '.local', 'bin', 'agent-autoloop');
const RULES_FILE = path.join(HOME, '.agent-autoloop', 'rules.json');
const REPORT_DIR = path.join(__dirname, '..', 'data', 'workspace', 'reports');

function installed() {
  return fs.existsSync(BIN);
}

function readRuleNames() {
  try {
    const data = JSON.parse(fs.readFileSync(RULES_FILE, 'utf8'));
    return new Set((data.rules || []).map(r => String(r.name || '')).filter(Boolean));
  } catch {
    return new Set();
  }
}

async function runCli(args, timeout = 20000) {
  const out = await execFileAsync(BIN, args, {
    timeout,
    maxBuffer: 4 * 1024 * 1024,
    env: process.env
  });
  return String(out.stdout || '');
}

function reportTitle(name) {
  const map = [
    ['auto-vork-daily-', 'VORK / HYROX 资料早报'],
    ['auto-workbench-health-', '工作台健康巡检'],
    ['auto-mini-brief-', '每日最小早报'],
    ['auto-training-assets-', '资料归档索引'],
    ['auto-archive-index-', '资料归档索引']
  ];
  for (const [prefix, title] of map) if (name.startsWith(prefix)) return title;
  return name;
}

function listReports() {
  let entries = [];
  try {
    entries = fs.readdirSync(REPORT_DIR, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter(e => e.isFile() && /^auto-[A-Za-z0-9._-]+\.md$/.test(e.name))
    .map(e => {
      const full = path.join(REPORT_DIR, e.name);
      const st = fs.statSync(full);
      let title = reportTitle(e.name);
      if (title === e.name) {
        try {
          const first = fs.readFileSync(full, 'utf8').split('\n').find(Boolean) || '';
          if (/^#+\s/.test(first)) title = first.replace(/^#+\s*/, '').trim() || e.name;
        } catch {}
      }
      return { name: e.name, title, size: st.size, mtime: st.mtime.toISOString() };
    })
    .sort((a, b) => b.mtime.localeCompare(a.mtime))
    .slice(0, 50);
}

async function state() {
  if (!installed()) {
    return { installed: false, error: 'agent-autoloop 未安装或找不到可执行文件', reports: listReports() };
  }
  let raw;
  try {
    raw = JSON.parse(await runCli(['status', '--json'], 5000));
  } catch (e) {
    return { installed: true, error: e.message, reports: listReports() };
  }
  const lastByRule = new Map();
  for (const run of raw.runs || []) {
    const key = String(run.rule || '');
    const old = lastByRule.get(key);
    if (!old || Number(run.id) > Number(old.id)) lastByRule.set(key, run);
  }
  const rules = (raw.lines || []).map(r => ({
    id: r.id,
    name: r.name,
    tags: r.tags || [],
    agent: r.agent,
    source: r.source,
    types: r.types || [],
    every: r.every || null,
    next: r.next || null,
    paused: r.paused || null,
    totals: r.totals || null,
    lastRun: lastByRule.get(String(r.name)) || null
  }));
  return {
    installed: true,
    generatedAt: new Date().toISOString(),
    timezone: raw.timezone,
    spending: raw.spending || null,
    totals: raw.totals || null,
    agents: raw.agents || [],
    channels: raw.channels || [],
    rules,
    reports: listReports()
  };
}

function report(name) {
  const clean = path.basename(String(name || ''));
  if (!/^auto-[A-Za-z0-9._-]+\.md$/.test(clean)) {
    const e = new Error('报告文件名不合法');
    e.code = 400;
    throw e;
  }
  const full = path.join(REPORT_DIR, clean);
  if (!full.startsWith(REPORT_DIR + path.sep)) {
    const e = new Error('报告路径不合法');
    e.code = 400;
    throw e;
  }
  const content = fs.readFileSync(full, 'utf8');
  const st = fs.statSync(full);
  return { name: clean, content, size: st.size, mtime: st.mtime.toISOString() };
}

async function action(kind, name) {
  if (!['run', 'pause', 'resume'].includes(kind)) {
    const e = new Error('不支持的自动化操作');
    e.code = 400;
    throw e;
  }
  if (!installed()) {
    const e = new Error('agent-autoloop 未安装');
    e.code = 503;
    throw e;
  }
  const names = readRuleNames();
  if (!names.has(name)) {
    const e = new Error('规则不存在：' + name);
    e.code = 404;
    throw e;
  }
  const args = kind === 'run' ? ['run', name] : kind === 'pause' ? ['pause', name, '--reason', '从工作台手动暂停'] : ['resume', name];
  const output = await runCli(args, 30000);
  return { ok: true, action: kind, rule: name, output: output.trim() };
}

module.exports = { installed, state, report, action, listReports };
