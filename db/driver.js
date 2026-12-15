/* ============================================================
   db/driver.js · SQLite 驱动封装（零依赖，Node 内置 node:sqlite）
   目的：
     1) 把驱动细节收口到一个文件，将来换 better-sqlite3 / pg 只改这里
     2) 统一事务、批量插入、计数与备份的语义
   注意：
     Node 22 的 node:sqlite 仍标记为 experimental，运行时会有 ExperimentalWarning；
     生产部署请固定 Node 大版本（建议 22 LTS），并在驱动层保留可替换入口。
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

let sqlite = null;
function loadSqlite() {
  if (sqlite) return sqlite;
  try {
    sqlite = require('node:sqlite');
  } catch (e) {
    const err = new Error(
      '当前 Node 不支持内置 node:sqlite（需 22.5+）。' +
      '可选方案：升级 Node，或把 db/driver.js 换成 better-sqlite3 实现。原始错误：' + e.message
    );
    err.code = 'NO_SQLITE';
    throw err;
  }
  return sqlite;
}

/**
 * 打开数据库并设置生产可用的 pragma。
 * @param {string} file 数据库文件路径（不存在会自动创建）
 */
function open(file) {
  const { DatabaseSync } = loadSqlite();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');      // 读写并发：读不阻塞写
  db.exec('PRAGMA synchronous = NORMAL');    // WAL 下的合理耐久性/性能平衡
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');     // 单写者竞争时最多等 5s
  return db;
}

/** 执行 schema.sql；可重复执行（全部 IF NOT EXISTS） */
function applySchema(db, schemaPath) {
  const sql = fs.readFileSync(schemaPath || path.join(__dirname, 'schema.sql'), 'utf8');
  db.exec(sql);
  return true;
}

/**
 * 事务包装：BEGIN IMMEDIATE 立刻拿写锁，避免升级锁失败导致的死等。
 * 回调抛错即整体回滚，并把原错误继续抛给调用方。
 */
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) { /* 已回滚 */ }
    throw e;
  }
}

/** 绑定值归一化：undefined → NULL，boolean → 0/1，对象 → JSON 文本 */
function bind(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}

/** 单行写入 */
function run(db, sql, params) {
  return db.prepare(sql).run(...(params || []).map(bind));
}

/** 批量写入（同一事务内），rows 为对象数组，cols 为列名数组 */
function insertMany(db, table, cols, rows) {
  if (!rows || !rows.length) return 0;
  const sql = 'INSERT INTO ' + table + ' (' + cols.join(',') + ') VALUES (' +
    cols.map(() => '?').join(',') + ')';
  const stmt = db.prepare(sql);
  let n = 0;
  for (const row of rows) {
    stmt.run(...cols.map(c => bind(row[c])));
    n++;
  }
  return n;
}

function all(db, sql, params) {
  return db.prepare(sql).all(...(params || []).map(bind));
}

function get(db, sql, params) {
  return db.prepare(sql).get(...(params || []).map(bind));
}

/** 各表行数（用于迁移校验） */
function tableCounts(db) {
  const tables = all(db, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  const out = {};
  tables.forEach(t => {
    try { out[t.name] = get(db, 'SELECT COUNT(*) AS c FROM "' + t.name + '"').c; }
    catch (e) { out[t.name] = null; }
  });
  return out;
}

/** 一致性备份（WAL 模式下不能直接 cp 主库文件） */
async function backupTo(db, dest) {
  const { backup } = loadSqlite();
  if (typeof backup !== 'function') throw new Error('当前 node:sqlite 不提供 backup API');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await backup(db, dest);
  return dest;
}

module.exports = { open, applySchema, tx, bind, run, insertMany, all, get, tableCounts, backupTo };
