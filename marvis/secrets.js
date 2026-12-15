/* ============================================================
   服务端密钥加载（上线版）
   优先级：真实环境变量 > 项目根 .env（本地开发便利）> config/marvis.secrets.json（历史兜底）
   规则：
     - 缺失密钥不让进程崩溃（mock 模型仍可用），但必须留下明确告警
     - 任何日志/错误信息都不得输出密钥内容，只允许输出「是否配置」与长度
     - 历史 JSON 仍然可用，但会提示迁移，避免「把密钥跟着代码发出去」
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const LOG = require('../lib/log');

const ROOT = path.join(__dirname, '..');
const LEGACY_FILE = path.join(ROOT, 'config', 'marvis.secrets.json');
const DOTENV_FILE = path.join(ROOT, '.env');

/* ---------------- .env 解析（零依赖，仅本地开发便利） ---------------- */
function parseDotEnv(text) {
  const out = {};
  String(text || '').split(/\r?\n/).forEach(line => {
    const s = line.trim();
    if (!s || s.startsWith('#')) return;
    const i = s.indexOf('=');
    if (i <= 0) return;
    const key = s.slice(0, i).trim();
    let val = s.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return;
    if (out[key] === undefined) out[key] = val;
  });
  return out;
}

let dotEnv = {};
try {
  if (fs.existsSync(DOTENV_FILE)) {
    dotEnv = parseDotEnv(fs.readFileSync(DOTENV_FILE, 'utf8'));
    try { fs.chmodSync(DOTENV_FILE, 0o600); } catch (e) { /* 非致命 */ }
  }
} catch (e) {
  LOG.warn('secrets.dotenv_read_failed', { err: e.message });
}

/* ---------------- 历史 JSON 兜底 ---------------- */
let fileCfg = {};
let legacyStat = null;
try {
  if (fs.existsSync(LEGACY_FILE)) {
    legacyStat = fs.statSync(LEGACY_FILE);
    fileCfg = JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8')) || {};
  }
} catch (e) {
  LOG.warn('secrets.legacy_read_failed', { err: e.message });
}

/* ---------------- 取值：环境变量 > .env > 历史 JSON ---------------- */
const SOURCES = {};
function pick(envName, cfgName, fallback) {
  const fromEnv = process.env[envName];
  if (fromEnv != null && String(fromEnv).trim() !== '') {
    SOURCES[cfgName] = 'env:' + envName;
    return String(fromEnv).trim();
  }
  const fromDot = dotEnv[envName];
  if (fromDot != null && String(fromDot).trim() !== '') {
    SOURCES[cfgName] = '.env:' + envName;
    return String(fromDot).trim();
  }
  const fromFile = fileCfg[cfgName];
  if (fromFile != null && String(fromFile).trim() !== '') {
    SOURCES[cfgName] = 'file:config/marvis.secrets.json';
    return String(fromFile).trim();
  }
  SOURCES[cfgName] = 'unset';
  return fallback;
}

const zhipuKey = pick('ZHIPU_API_KEY', 'zhipuApiKey', '');
const workbuddyKey = pick('WORKBUDDY_API_KEY', 'workbuddyApiKey', '');
const zhipuBase = pick('ZHIPU_BASE', 'zhipuBase', 'https://open.bigmodel.cn/api/paas/v4');
const workbuddyBase = pick('WORKBUDDY_BASE', 'workbuddyBase', 'https://www.workbuddy.cn/v2');
const zhipuModel = pick('ZHIPU_MODEL', 'zhipuModel', 'glm-4-flash');
const workbuddyModel = pick('WORKBUDDY_MODEL', 'workbuddyModel', 'deepseek-v4.1-flash');

/* ---------------- 启动期校验与告警（只报「有没有」，不报内容） ---------------- */
function assertUrl(name, value) {
  try {
    const u = new URL(value);
    if (!/^https?:$/.test(u.protocol)) throw new Error('协议必须是 http/https');
  } catch (e) {
    LOG.error('secrets.invalid_url', { field: name, err: e.message });
  }
}
assertUrl('zhipuBase', zhipuBase);
assertUrl('workbuddyBase', workbuddyBase);

const fromLegacyFile = Object.keys(SOURCES).filter(k => SOURCES[k].startsWith('file:'));
if (fromLegacyFile.length) {
  LOG.warn('secrets.legacy_file', {
    count: fromLegacyFile.length,
    fields: fromLegacyFile,
    hint: '上线前请改为环境变量（ZHIPU_API_KEY / WORKBUDDY_API_KEY）后删除 config/marvis.secrets.json，否则密钥会随代码一起分发'
  });
  if (legacyStat && (legacyStat.mode & 0o077) !== 0) {
    /* 能自动修的就不要只警告：这个文件里是真实密钥，
       权限过宽意味着同机任何用户可读。chmod 失败（只读挂载等）才提示手动处理。 */
    const before = (legacyStat.mode & 0o777).toString(8);
    let fixed = false;
    try { fs.chmodSync(LEGACY_FILE, 0o600); fixed = true; } catch (e) { /* 见下 */ }
    LOG.warn('secrets.legacy_permissions', {
      mode: before,
      fixed,
      hint: fixed ? '已自动收紧为 600' : '自动修正失败，请手动执行 chmod 600 ' + LEGACY_FILE
    });
  }
}

const missing = [];
if (!zhipuKey) missing.push('ZHIPU_API_KEY');
if (!workbuddyKey) missing.push('WORKBUDDY_API_KEY');
if (missing.length) {
  LOG.warn('secrets.missing', {
    missing,
    hint: '智谱与 WorkBuddy 未配置。工作台的 DeepSeek 直连和本地演示独立配置。'
  });
}

module.exports = {
  zhipuKey,
  zhipuBase,
  zhipuModel,
  workbuddyKey,
  workbuddyBase,
  workbuddyModel,
  /* 诊断用：只暴露来源与布尔值，绝不暴露密钥本身 */
  SOURCES,
  missing,
  summary() {
    return {
      zhipu: { configured: Boolean(zhipuKey), source: SOURCES.zhipuApiKey, base: zhipuBase },
      workbuddy: { configured: Boolean(workbuddyKey), source: SOURCES.workbuddyApiKey, base: workbuddyBase },
      legacyFilePresent: Boolean(legacyStat),
      dotEnvPresent: Object.keys(dotEnv).length > 0
    };
  }
};
