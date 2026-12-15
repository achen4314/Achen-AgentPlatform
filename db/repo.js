/**
 * db/repo.js · 仓储层
 *
 * 定位：SQLite 的唯一读写入口。业务层不直接拼 SQL，也不直接碰 driver。
 * 这样将来换 better-sqlite3 / Postgres 时，只改这一个文件。
 *
 * 当前阶段（M2b-1）：
 *   只提供「可验证的读写能力」，不接管运行路径。store.db 仍是内存事实来源，
 *   写盘仍走 JSON。这样可以先证明「schema + 映射 + 一致性」都对，再谈切换。
 *
 * 一致性保障：
 *   - 所有多行写入走同一事务，中途失败整体回滚
 *   - 全量同步时先删子表再删父表（外键 ON），插入时反序
 *   - 每张表的列清单来自 tables.js，与 schema.sql 的列一一对应
 */
'use strict';

const path = require('path');
const driver = require('./driver');
const TABLES = require('./tables');

/** 外键依赖要求父表在前；删除时逆序 */
const ORDER = TABLES.map(t => t.table);

function openDb(file) {
  const db = driver.open(file);
  driver.applySchema(db);
  return db;
}

function resolveTable(name) {
  const def = TABLES.byTable(name);
  if (!def) throw new Error('未定义的表：' + name + '（请在 db/tables.js 中补充）');
  return def;
}

/**
 * 单条 upsert。
 * 用 ON CONFLICT(pk) DO UPDATE，比「先查后写」少一次往返，且天然幂等。
 */
function upsert(db, table, row) {
  const def = resolveTable(table);
  if (def.nested) {
    throw new Error('表 ' + table + ' 是嵌套集合，请用 upsertTrainingStep(task, step)');
  }
  const cols = def.columns;
  const pk = def.pk;
  const updateCols = cols.filter(c => c !== pk);
  const sql =
    'INSERT INTO ' + table + ' (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')' +
    ' ON CONFLICT(' + pk + ') DO UPDATE SET ' +
    updateCols.map(c => c + '=excluded.' + c).join(',');
  driver.run(db, sql, cols.map(c => row[c]));
  return row;
}

/** 批量 upsert（单事务）。rows 为空时不开事务，避免无谓的锁。 */
function upsertMany(db, table, rows) {
  const def = resolveTable(table);
  if (def.nested) throw new Error('表 ' + table + ' 是嵌套集合，请用 syncAll 或 upsertTrainingStep');
  if (!rows || !rows.length) return 0;
  const cols = def.columns;
  const pk = def.pk;
  const updateCols = cols.filter(c => c !== pk);
  const sql =
    'INSERT INTO ' + table + ' (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')' +
    ' ON CONFLICT(' + pk + ') DO UPDATE SET ' +
    updateCols.map(c => c + '=excluded.' + c).join(',');
  const stmt = db.prepare(sql);
  let n = 0;
  driver.tx(db, () => {
    for (const row of rows) {
      stmt.run(...cols.map(c => driver.bind(row[c])));
      n += 1;
    }
  });
  return n;
}

/**
 * 全量同步：把内存库（marvis.json 的结构）整体写进 SQLite。
 *
 * 用途有两个：
 *   1) 迁移预演——证明 schema 能装下真实数据
 *   2) 报表/备份——让 sqlite3 能直接查
 *
 * 语义是「重建」而不是「增量」：先清空再写，所以结果与输入完全一致，
 * 不会残留上一次同步里已被删除的记录。
 */
function syncAll(db, mv) {
  const result = {};
  driver.tx(db, () => {
    // 1) 逆序清空（先子后父，否则外键拦）
    for (let i = ORDER.length - 1; i >= 0; i--) {
      db.exec('DELETE FROM "' + ORDER[i] + '"');
    }
    // 2) 正序写入（先父后子）
    for (const def of TABLES) {
      const rows = TABLES.rowsFor(def, mv);
      const cols = def.columns;
      if (!rows.length) { result[def.table] = 0; continue; }
      const sql = 'INSERT INTO ' + def.table + ' (' + cols.join(',') + ') VALUES (' +
        cols.map(() => '?').join(',') + ')';
      const stmt = db.prepare(sql);
      rows.forEach(r => stmt.run(...cols.map(c => driver.bind(r[c]))));
      result[def.table] = rows.length;
    }
    driver.run(db, 'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?) ON CONFLICT(version) DO NOTHING',
      ['m2b_sync', new Date().toISOString()]);
  });
  return result;
}

/** 各表行数 */
function counts(db) { return driver.tableCounts(db); }

/** 通用查询（读路径将来从这里接） */
function select(db, sql, params) { return driver.all(db, sql, params); }
function selectOne(db, sql, params) { return driver.get(db, sql, params); }

/* ---------------- 面向业务对象的便捷方法 ---------------- */

/** 写一条运行记录（含步骤 JSON） */
function upsertRun(db, run) { return upsert(db, 'runs', TABLES.byTable('runs').map(run)); }

/** 写一条用量事件 */
function upsertUsage(db, u) { return upsert(db, 'usage_events', TABLES.byTable('usage_events').map(u)); }

/** 写一条审计（哈希链已由调用方算好） */
function appendAudit(db, a) { return upsert(db, 'audits', TABLES.byTable('audits').map(a)); }

/** 写一条训练任务（含其全部步骤，同事务） */
function upsertTrainingTask(db, task) {
  const t = TABLES.byTable('training_tasks').map(task);
  const steps = (Array.isArray(task.steps) ? task.steps : []).map(s => TABLES.mapStep(s, task));
  driver.tx(db, () => {
    const cols = TABLES.byTable('training_tasks').columns;
    const upd = cols.filter(c => c !== 'id');
    driver.run(db,
      'INSERT INTO training_tasks (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')' +
      ' ON CONFLICT(id) DO UPDATE SET ' + upd.map(c => c + '=excluded.' + c).join(','),
      cols.map(c => t[c]));
    if (steps.length) {
      const scols = TABLES.byTable('training_steps').columns;
      const supd = scols.filter(c => c !== 'id');
      const ssql = 'INSERT INTO training_steps (' + scols.join(',') + ') VALUES (' +
        scols.map(() => '?').join(',') + ') ON CONFLICT(id) DO UPDATE SET ' +
        supd.map(c => c + '=excluded.' + c).join(',');
      const stmt = db.prepare(ssql);
      steps.forEach(s => stmt.run(...scols.map(c => driver.bind(s[c]))));
    }
  });
  return { task: 1, steps: steps.length };
}

/** 写一条打卡/步骤进度（高频路径，单行 update） */
function upsertTrainingStep(db, task, step) {
  const row = TABLES.mapStep(step, task);
  const cols = TABLES.byTable('training_steps').columns;
  const upd = cols.filter(c => c !== 'id');
  driver.run(db,
    'INSERT INTO training_steps (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')' +
    ' ON CONFLICT(id) DO UPDATE SET ' + upd.map(c => c + '=excluded.' + c).join(','),
    cols.map(c => row[c]));
  return row;
}

/** 写一条训练画像 */
function upsertProfile(db, p) { return upsert(db, 'training_profiles', TABLES.byTable('training_profiles').map(p)); }

/** 写一个用户 */
function upsertUser(db, u) { return upsert(db, 'users', TABLES.byTable('users').map(u)); }

/** 写一条会话（只存哈希） */
function upsertSession(db, s) {
  const row = TABLES.byTable('sessions').map(s);
  if (!row.token_hash) throw new Error('会话缺少 tokenHash，拒绝写入');
  return upsert(db, 'sessions', row);
}

module.exports = {
  openDb, upsert, upsertMany, syncAll, counts, select, selectOne,
  upsertRun, upsertUsage, appendAudit, upsertTrainingTask, upsertTrainingStep,
  upsertProfile, upsertUser, upsertSession,
  ORDER
};
