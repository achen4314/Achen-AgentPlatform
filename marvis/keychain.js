/* macOS 工作台专用钥匙串。只在用户明确选择保存时构建，其他平台仍可使用临时配置。 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFile, spawnSync } = require('node:child_process');

const sourceFile = path.join(__dirname, 'keychain.m');
const home = os.homedir();
const directory = path.join(home, 'Library', 'Application Support', 'Achen AgentPlatform', 'Keychain');
const env = { PATH: '/usr/bin:/bin' };
const metadata = new Map();
const sha = data => createHash('sha256').update(data).digest('hex');
const absent = 2; // 与 keychain.m 中 errSecItemNotFound 对应
const inaccessible = () => Object.assign(new Error('无法访问登录钥匙串，请检查本机开发工具和钥匙串解锁状态。'),
  { code: 'DEEPSEEK_KEYCHAIN', status: 503 });

// 每个新建工作区会复用同一组初始账号 ID，不能只用 workspaceId 和 user.id。
function account(user) {
  const folder = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
  let instance;
  try { instance = fs.realpathSync(folder); } catch { instance = folder; }
  return sha(JSON.stringify([instance, user.workspaceId, user.id, user.createdAt || '']));
}

function trusted(file, dir = false) {
  try {
    const st = fs.lstatSync(file);
    return (dir ? st.isDirectory() : st.isFile()) && st.uid === process.getuid() && (st.mode & 0o077) === 0;
  } catch { return false; }
}

let helper;
function locate() {
  if (process.platform !== 'darwin' || !fs.existsSync(sourceFile)) return null;
  if (!helper) helper = path.join(directory, 'achen-keychain-' + sha(fs.readFileSync(sourceFile)).slice(0, 16));
  return helper;
}

function canBuild() {
  return fs.existsSync('/Library/Developer/CommandLineTools/usr/bin/clang') ||
    fs.existsSync('/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/clang');
}

function executable() {
  const file = locate();
  if (!file) throw inaccessible();
  if (trusted(directory, true) && trusted(file)) return file;
  if (!canBuild()) throw inaccessible();
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!trusted(directory, true)) throw inaccessible();
  const build = fs.mkdtempSync(path.join(directory, 'build-'));
  const binary = path.join(build, path.basename(file));
  try {
    const result = spawnSync('/usr/bin/clang', ['-fobjc-arc', '-framework', 'Foundation', '-framework', 'Security',
      sourceFile, '-o', binary], { env, stdio: 'ignore', timeout: 15000 });
    if (result.status !== 0) throw inaccessible();
    fs.chmodSync(binary, 0o700);
    fs.renameSync(binary, file);
    return file;
  } finally { fs.rmSync(build, { recursive: true, force: true }); }
}

function inspect(user) {
  const disabled = { canRemember: false, remembered: false };
  try {
    const file = locate();
    if (!file) return disabled;
    if (!trusted(directory, true) || !trusted(file)) return { canRemember: canBuild(), remembered: false };
    const id = account(user), cached = metadata.get(id);
    if (cached && cached.until > Date.now()) return cached.info;
    // 查询只取状态码，不获取密码内容。工作台连发的版本通知共用短期状态。
    const { status } = spawnSync(file, ['exists', id], { env, stdio: 'ignore', timeout: 2000 });
    const info = { canRemember: status === 0 || status === absent, remembered: status === 0 };
    metadata.set(id, { info, until: Date.now() + 1000 });
    return info;
  } catch { return disabled; }
}

async function perform(user, operation, key) {
  const id = account(user);
  try {
    const file = executable();
    return await new Promise((resolve, reject) => {
      // execFile 使用单独的匿名管道。不要把 stdin 放进可被日志打印的命令选项。
      const child = execFile(file, [operation, id], { env, timeout: 5000, encoding: 'buffer', maxBuffer: 1024 },
        (error, stdout) => {
          if (error && !(operation === 'forget' && error.code === absent)) return reject(inaccessible());
          const value = operation === 'read' ? stdout.toString('utf8') : undefined;
          stdout.fill(0);
          resolve(value);
        });
      child.stdin.on('error', () => reject(inaccessible()));
      child.stdin.end(key);
    });
  } catch { throw inaccessible(); }
  finally { metadata.delete(id); }
}

module.exports = {
  inspect, store: (user, key) => perform(user, 'store', key),
  forget: user => perform(user, 'forget'), read: user => perform(user, 'read')
};
