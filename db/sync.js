/**
 * db/sync.js · JSON → SQLite 同步与一致性校验
 *
 * 用法：
 *   node db/sync.js                同步到 data/app.db 并输出各表行数
 *   node db/sync.js --out /tmp/x.db 指定输出
 *   node db/sync.js --check        只校验不落 data/：同步到临时库逐行比对源 JSON
 *
 * 设计取舍：
 *   - 默认不碰 data/marvis/marvis.json，只读；写的是独立的 app.db
 *   - --check 用临时文件，跑完即删，不会在 data/ 留下任何东西
 *   - 同步语义是「重建」，所以结果必然与输入一致，不存在残留旧行
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const repo = require('./repo');
const driver = require('./driver');
const TABLES = require('./tables');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'data', 'marvis', 'marvis.json');
const DEFAULT_OUT = path.join(ROOT, 'data', 'app.db');

function parseArgs(argv) {
  const out = { check: false, out: DEFAULT_OUT, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') out.check = true;
    else if (a === '--json') out.json = true;
    else if (a === '--out') out.out = path.resolve(argv[++i] || '');
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

function loadSource() {
  if (!fs.existsSync(SRC)) {
    throw new Error('源文件不存在：' + SRC + '\n先运行一次服务让数据目录初始化，或用 --out 指定其他来源');
  }
  const raw = fs.readFileSync(SRC, 'utf8');
  const mv = JSON.parse(raw);
  if (!mv || !Array.isArray(mv.agents)) throw new Error('源文件结构异常（缺少 agents 数组），拒绝同步');
  return { mv, bytes: Buffer.byteLength(raw) };
}

/** 逐表比对 SQLite 与源 JSON 的行数（源侧用同一套 rowsFor 计算，保证口径一致） */
function compareCounts(db, mv) {
  const actual = repo.counts(db);
  const rows = [];
  let ok = true;
  for (const def of TABLES) {
    const expected = TABLES.rowsFor(def, mv).length;
    const got = actual[def.table] === undefined ? 0 : actual[def.table];
    if (expected !== got) ok = false;
    rows.push({ table: def.table, expected, actual: got, ok: expected === got });
  }
  return { ok, rows };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
    return 0;
  }

  const { mv, bytes } = loadSource();
  const target = args.check ? path.join(os.tmpdir(), 'achen-dbcheck-' + process.pid + '.db') : args.out;

  if (!args.check && fs.existsSync(target)) {
    // 重建语义，覆盖是安全的；但要让操作者知道
    console.log('[db:sync] 目标已存在，将按源数据重建：' + target);
  }

  let db;
  try {
    db = repo.openDb(target);
    const t0 = Date.now();
    const written = repo.syncAll(db, mv);
    const ms = Date.now() - t0;
    const cmp = compareCounts(db, mv);
    const total = Object.values(written).reduce((a, b) => a + b, 0);

    if (args.json) {
      console.log(JSON.stringify({ ok: cmp.ok, ms, total, tables: cmp.rows, target }, null, 2));
    } else {
      console.log('');
      console.log('  源文件  ' + SRC);
      console.log('  源大小  ' + (bytes / 1048576).toFixed(2) + ' MB');
      console.log('  目标    ' + target);
      console.log('  耗时    ' + ms + ' ms ｜ 写入 ' + total + ' 行 / ' + cmp.rows.length + ' 张表');
      console.log('');
      const width = Math.max(...cmp.rows.map(r => r.table.length));
      cmp.rows.forEach(r => {
        console.log('  ' + (r.ok ? '✓' : '✗') + ' ' + r.table.padEnd(width) +
          String(r.actual).padStart(7) + ' / ' + String(r.expected).padStart(7));
      });
      console.log('');
      console.log(cmp.ok ? '  校验通过：所有表行数与源数据一致。' : '  校验失败：存在行数不一致的表，请检查 db/tables.js 的映射。');
      if (args.check) console.log('  （--check 模式：临时库已随进程退出清理，未写入 data/）');
    }
    return cmp.ok ? 0 : 1;
  } finally {
    if (db) { try { db.close(); } catch (e) { /* 已关闭 */ } }
    if (args.check && fs.existsSync(target)) {
      ['', '-wal', '-shm'].forEach(s => { try { fs.unlinkSync(target + s); } catch (e) { /* 不存在 */ } });
    }
  }
}

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error('[db:sync] 失败：' + e.message);
    process.exitCode = 1;
  }
}

module.exports = { main, compareCounts, SRC };
