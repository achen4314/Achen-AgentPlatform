/* 工作台专用 DeepSeek 官方接口。凭据只传给固定域名，不进入模型路由、工牌、审计或数据文件。 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const { createHash } = require('node:crypto');
const keychain = require('./keychain');

const { cleanKey, model, invoke: send } = require('./deepseek-client');
const temporary = new Map();
const scope = user => JSON.stringify([user.workspaceId, user.id]);
const owner = user => user?.role === 'owner' && user.status !== 'disabled' &&
  typeof user.workspaceId === 'string' && user.workspaceId && typeof user.id === 'string' && !!user.id;

function failure(code, message, status) {
  return Object.assign(new Error(message), { code: 'DEEPSEEK_' + code, status });
}

function requireOwner(user) {
  if (!owner(user)) throw failure('FORBIDDEN', '仅工作区所有者可以使用 DeepSeek。', 403);
}

let fileKey;
function serverKey() {
  const env = process.env.MARVIS_DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_KEY;
  if (env) return cleanKey(env);
  if (fileKey === undefined) {
    // 与项目的密钥配置一致，从项目根目录读取，文件变动在重启后生效。
    try {
      const values = parseEnv(fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8'));
      fileKey = cleanKey(values.MARVIS_DEEPSEEK_API_KEY || values.DEEPSEEK_API_KEY);
    } catch { fileKey = ''; }
  }
  return fileKey;
}

function info(user) {
  if (!owner(user)) return { source: '', canRemember: false, remembered: false };
  const state = keychain.inspect(user);
  const source = temporary.has(scope(user)) ? 'temporary' :
    state.remembered ? 'keychain' : serverKey() ? 'server' : '';
  return { source, ...state };
}

function source(user) { return info(user).source; }

function configure(user, value, { remember = false } = {}) {
  requireOwner(user);
  const key = cleanKey(value);
  if (!key) throw failure('INVALID_KEY', '请检查 DeepSeek API Key 的格式，直接填写密钥，无需 Bearer 前缀。', 422);
  if (remember) return keychain.store(user, key).then(() => temporary.delete(scope(user)));
  temporary.set(scope(user), key);
}

function clear(user, { forget = false } = {}) {
  requireOwner(user);
  if (forget) return keychain.forget(user).then(() => temporary.delete(scope(user)));
  temporary.delete(scope(user));
}

async function invoke({ user, messages, json, maxTokens, signal }) {
  requireOwner(user);
  const account = scope(user);
  const sourceName = source(user);
  const key = sourceName === 'keychain' ? cleanKey(await keychain.read(user)) :
    sourceName === 'temporary' ? temporary.get(account) : serverKey();
  if (!key) throw failure('NOT_CONFIGURED', '请先配置 DeepSeek API Key。', 409);
  const userId = createHash('sha256').update('studio-deepseek:' + account).digest('hex');
  return send({ key, userId, messages, json, maxTokens, signal });
}

// 代理或远程请求不应知道本机密钥是否存在。后台执行要沿用发起请求时传入的能力。
const restricted = Object.freeze({
  model, source: () => '', available: () => false, info: () => info(null),
  invoke: async () => { throw failure('FORBIDDEN', '请在本机直接使用 DeepSeek。', 403); }
});
module.exports = { model, source, info, available: user => !!source(user), configure, clear, invoke, restricted };
