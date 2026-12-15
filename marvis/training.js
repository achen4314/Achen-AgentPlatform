/* ============================================================
   marvis · 个人训练任务
   任务卡 / 步骤 / 打卡 / 反馈 / 进度 / 成就 / 个人偏好
   ============================================================ */
'use strict';

const { id, nowISO, appendAudit } = require('./store');

const SPECIES = ['fox', 'owl', 'dog', 'panda', 'cat', 'frog', 'rabbit', 'bird', 'octopus'];
const SCARFS = ['red', 'green', 'blue', 'none'];

function createTraining(store) {
  const db = () => store.db;

  function defaultProfile(user) {
    return {
      userId: user.id, workspaceId: user.workspaceId,
      displayName: user.name, avatar: { species: 'fox', scarf: 'red' },
      prefs: { reminders: true, units: 'kg', weekStart: 'mon', guide: true },
      athlete: {
        goal: 'strength', level: 'intermediate',
        daysPerWeek: 3, minutesPerSession: 60,
        equipment: ['barbell', 'rack', 'bench'],
        injuries: [], restrictions: [],
        updatedAt: nowISO()
      },
      xp: 0, createdAt: nowISO(), updatedAt: nowISO()
    };
  }

  function ensureProfile(user) {
    let p = db().trainingProfiles.find(x => x.userId === user.id && x.workspaceId === user.workspaceId);
    if (!p) {
      p = defaultProfile(user);
      store.mutate(d => { d.trainingProfiles.push(p); });
    }
    return p;
  }

  const ATHLETE_ENUM = {
    goal: ['strength', 'hypertrophy', 'fat_loss', 'general', 'running'],
    level: ['beginner', 'intermediate', 'advanced'],
    equipment: ['barbell', 'rack', 'bench', 'dumbbell', 'machine', 'cable', 'bodyweight', 'treadmill'],
    injuries: ['knee', 'low_back', 'shoulder', 'wrist', 'ankle']
  };

  const ATHLETE_DEFAULT = {
    goal: 'strength', level: 'intermediate',
    daysPerWeek: 3, minutesPerSession: 60,
    equipment: ['barbell', 'rack', 'bench'],
    injuries: [], restrictions: []
  };

  /* 数据边界：写入时拒绝，读取时隔离。
     历史脏数据（如 99999 分钟）不静默改写，但不参与统计与基线。 */
  const LIMITS = {
    minutesMin: 0, minutesMax: 300,
    rpeMin: 1, rpeMax: 10,
    weeksMin: 1, weeksMax: 12,
    daysMin: 1, daysMax: 7,
    exercisesPerDay: 20,
    titleMax: 200,
    textMax: 300,
    programBytes: 64 * 1024,
    stepsMax: 84
  };

  function fail(code, message) {
    const e = new Error(message); e.code = code; return e;
  }

  function assertRange(value, min, max, label) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < min || n > max) {
      throw fail(422, label + ' 必须在 ' + min + '–' + max + ' 之间（收到 ' + value + '）');
    }
    return n;
  }

  function validateProgram(p) {
    if (!p || !Array.isArray(p.days) || !p.days.length) throw fail(422, '缺少可执行的训练方案');
    if (p.days.length < LIMITS.daysMin || p.days.length > LIMITS.daysMax) {
      throw fail(422, '每周训练天数必须在 ' + LIMITS.daysMin + '–' + LIMITS.daysMax + ' 之间');
    }
    const weeks = Number(p.weeks) || 4;
    assertRange(weeks, LIMITS.weeksMin, LIMITS.weeksMax, '周期周数');
    if (weeks * p.days.length > LIMITS.stepsMax) throw fail(422, '计划步骤数超过上限 ' + LIMITS.stepsMax);
    if (Buffer.byteLength(JSON.stringify(p), 'utf8') > LIMITS.programBytes) {
      throw fail(422, '训练方案内容超过 ' + Math.round(LIMITS.programBytes / 1024) + 'KB 上限');
    }
    p.days.forEach((d, i) => {
      const label = '第 ' + (i + 1) + ' 天';
      assertRange(d.minutes == null ? 60 : d.minutes, LIMITS.minutesMin, LIMITS.minutesMax, label + '时长（分钟）');
      const ex = d.exercises == null ? [] : d.exercises;
      if (!Array.isArray(ex)) throw fail(422, label + '动作列表格式错误');
      if (ex.length > LIMITS.exercisesPerDay) throw fail(422, label + '动作数超过 ' + LIMITS.exercisesPerDay + ' 个');
      ex.forEach(e => {
        if (e && e.name != null && String(e.name).length > 100) throw fail(422, label + '动作名称过长');
      });
    });
    return weeks;
  }

  /* 只接受有限、非负、≤300 的分钟；其余视为缺失（不按 0 计入，也不进基线）。 */
  function saneMinutes(step) {
    const n = Number(step && step.actualMinutes);
    if (!Number.isFinite(n) || n < LIMITS.minutesMin || n > LIMITS.minutesMax) return null;
    return n;
  }

  function loadOf(steps) {
    return steps.reduce((sum, s) => {
      const m = saneMinutes(s);
      if (m == null) return sum;
      const r = Number(s.rpe);
      const rpe = Number.isFinite(r) && r >= LIMITS.rpeMin && r <= LIMITS.rpeMax ? r : 6;
      return sum + m * rpe;
    }, 0);
  }

  function saneRpe(value, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(LIMITS.rpeMin, Math.min(LIMITS.rpeMax, n));
  }

  function minutesOf(steps) {
    return steps.reduce((sum, s) => sum + (saneMinutes(s) || 0), 0);
  }

  function athleteOf(user) {
    const p = ensureProfile(user);
    if (!p.athlete) {
      p.athlete = Object.assign({}, ATHLETE_DEFAULT, { updatedAt: nowISO() });
      store.mutate(() => {});
    }
    return p.athlete;
  }

  function updateAthlete(user, patch) {
    const p = ensureProfile(user);
    const a = p.athlete || (p.athlete = {});
    const out = {};
    if (patch.goal && ATHLETE_ENUM.goal.includes(patch.goal)) out.goal = patch.goal;
    if (patch.level && ATHLETE_ENUM.level.includes(patch.level)) out.level = patch.level;
    if (patch.daysPerWeek != null) out.daysPerWeek = Math.min(7, Math.max(1, Math.round(Number(patch.daysPerWeek) || 3)));
    if (patch.minutesPerSession != null) out.minutesPerSession = Math.min(150, Math.max(20, Math.round(Number(patch.minutesPerSession) || 60)));
    if (Array.isArray(patch.equipment)) out.equipment = [...new Set(patch.equipment.filter(x => ATHLETE_ENUM.equipment.includes(x)))];
    if (Array.isArray(patch.injuries)) out.injuries = patch.injuries.filter(x => ATHLETE_ENUM.injuries.includes(x)).slice(0, 5);
    if (Array.isArray(patch.restrictions)) out.restrictions = patch.restrictions.map(x => String(x).slice(0, 40)).filter(Boolean).slice(0, 6);
    Object.assign(a, out, { updatedAt: nowISO() });
    p.updatedAt = nowISO();
    store.mutate(d => appendAudit(d, {
      workspaceId: user.workspaceId, actorId: user.id, action: 'training.athlete.update',
      objectType: 'athleteProfile', objectId: user.id, meta: { fields: Object.keys(out) }
    }));
    return a;
  }

  function baselineOf(user) {
    const p = ensureProfile(user);
    const tasks = allTasksOf(user);
    const done = tasks.flatMap(t => t.steps || []).filter(s => s.status === 'done' && s.completedAt);
    const since = new Date(); since.setDate(since.getDate() - 28);
    const recent = done.filter(s => new Date(s.completedAt) >= since);
    const weeks = Math.max(1, new Set(recent.map(s => {
      const t = new Date(s.completedAt); const mon = new Date(t);
      mon.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return dayKey(mon);
    })).size);
    const rpes = recent.map(s => Number(s.rpe)).filter(n => n >= 1 && n <= 10);
    const load = loadOf(recent);
    if (!p.baseline) p.baseline = {};
    const snapshot = {
      capturedAt: p.baseline.capturedAt || null,
      sessions: recent.length,
      perWeekSessions: Math.round(recent.length / weeks * 10) / 10,
      weeklyLoad: Math.round(load / weeks),
      avgRpe: rpes.length ? Math.round(rpes.reduce((a, b) => a + b, 0) / rpes.length * 10) / 10 : null,
      ready: recent.length >= 2
    };
    // 首次满足条件时固定基线快照
    if (!p.baseline.capturedAt && snapshot.ready) {
      p.baseline = Object.assign({}, snapshot, { capturedAt: nowISO() });
      snapshot.capturedAt = p.baseline.capturedAt;
      store.mutate(() => {});
    }
    return snapshot;
  }

  /* 训练任务有两个正交维度，别把它们混成一个 status：
       status      = 执行生命周期：active（在练）/ completed（全部步骤 done 或 skipped）
       archivedAt  = 可见性：归档只把卡片从列表隐藏，不改 status、不动打卡记录
     因此「活跃」的准确定义是：!archivedAt && status !== 'completed'。
     统计口径见 statsOf()：steps/minutes 基于未归档计划，done/打卡天数基于全量历史。 */
  function allTasksOf(user) {
    return db().trainingTasks.filter(t => t.userId === user.id && t.workspaceId === user.workspaceId);
  }

  function tasksOf(user) {
    return allTasksOf(user).filter(t => !t.archivedAt);
  }

  function planSig(program, weeks) {
    const days = (program && program.days) || [];
    /* 签名必须覆盖动作/组次/负荷/限制替代，否则“同一目标、不同处方”会被误复用。 */
    return JSON.stringify([
      String((program && program.title) || '').trim(),
      Number(weeks) || 0,
      String((program && program.goal) || ''),
      String((program && program.level) || ''),
      days.map(d => [
        d.day, d.title, d.minutes,
        (d.exercises || []).map(e => [e.name, e.sets, e.reps, e.load, e.rest, e.note || ''])
      ]),
      (program && program.progression || []).map(x => [x.week, x.label, x.load, x.note || '']),
      (program && program.safety || []).slice(),
      (program && program.notes || []).slice()
    ]);
  }

  function taskSig(task) {
    return planSig(task.program || {}, task.weeks);
  }

  function dueStats(task, now) {
    const at = now || new Date();
    const start = new Date(task.startDate || task.createdAt);
    const totalWeeks = Math.max(1, Number(task.weeks) || 1);
    let elapsed = totalWeeks;
    if (!isNaN(start.getTime())) {
      elapsed = Math.floor((at.getTime() - start.getTime()) / (7 * 86400000)) + 1;
    }
    const week = Math.min(totalWeeks, Math.max(1, elapsed));
    const due = (task.steps || []).filter(s => s.week <= week);
    const done = due.filter(s => s.status === 'done').length;
    return {
      week, due: due.length, done,
      adherence: due.length ? Math.round(done / due.length * 100) : 0
    };
  }

  function decorate(task) {
    const steps = task.steps || [];
    const done = steps.filter(s => s.status === 'done').length;
    const doing = steps.find(s => s.status === 'doing') || steps.find(s => s.status === 'pending') || null;
    const pct = steps.length ? Math.round(done / steps.length * 100) : 0;
    const weeks = {};
    steps.forEach(s => {
      weeks[s.week] = weeks[s.week] || { week: s.week, total: 0, done: 0 };
      weeks[s.week].total++;
      if (s.status === 'done') weeks[s.week].done++;
    });
    const skipped = steps.filter(s => s.status === 'skipped').length;
    /* 依从率只看“截至今天应做”的步骤；整份计划完成度用 progress。
       没有 scheduledDate 时按 startDate/createdAt + week 估算，并标注 estimated。 */
    const due = dueStats(task);
    const totalMinutes = steps.reduce((n, s) => n + (Number(s.minutes) || 0), 0);
    return Object.assign({}, task, {
      progress: pct, doneCount: done, skippedCount: skipped, totalCount: steps.length,
      version: (task.versions || []).length,
      adherence: due.adherence,
      dueWeek: due.week, dueSteps: due.due, dueDone: due.done,
      adherenceEstimated: !task.startDate,
      totalMinutes,
      currentStep: doing ? { id: doing.id, title: doing.title, week: doing.week, day: doing.day } : null,
      weekStats: Object.values(weeks).sort((a, b) => a.week - b.week)
    });
  }

  /* 同名同周数但内容不同的计划，按总训练量给强度档位，避免列表里出现两个完全一样的标题 */
  function decorateList(list) {
    const out = list.map(decorate);
    const groups = new Map();
    out.forEach(t => {
      const k = t.title + '|' + t.weeks;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    });
    groups.forEach(arr => {
      if (arr.length < 2) return;
      arr.sort((a, b) => (b.totalMinutes || 0) - (a.totalMinutes || 0));
      const used = new Set();
      arr.forEach((t, i) => {
        let label;
        if (i === 0) label = '强化';
        else if (i === arr.length - 1) label = '轻量';
        else if (arr.length === 3) label = '标准';
        else label = '标准 ' + i;                 // 4 份以上：序号区分
        if (used.has(label)) {                    // 极端情况兜底，保证展示唯一
          let k = 2;
          while (used.has(label + '-' + k)) k++;
          label = label + '-' + k;
        }
        used.add(label);
        t.variant = label;
        t.displayTitle = t.title + ' · ' + label;
      });
    });
    return out;
  }

  function createTask(user, payload) {
    const p = payload.program;
    const weeks = validateProgram(p);
    const sourceRunId = payload.sourceRunId || null;
    if (sourceRunId) {
      /* 同一 run 只能对应一份任务：即使被归档，也恢复它，而不是再建一份（D-22）。 */
      const existing = allTasksOf(user).find(t => t.sourceRunId === sourceRunId);
      if (existing) {
        let restored = false;
        if (existing.archivedAt) {
          const before = existing.archivedAt;
          existing.archivedAt = null;
          restored = true;
          store.mutate(d => appendAudit(d, {
            workspaceId: user.workspaceId, actorId: user.id, action: 'training.task.restore_for_run',
            objectType: 'trainingTask', objectId: existing.id,
            meta: { before, after: null, sourceRunId }
          }));
        }
        return { task: decorate(existing), existed: true, restored };
      }
    }
    const sig = planSig(p, weeks);
    const samePlan = tasksOf(user)
      .filter(t => t.status === 'active' && taskSig(t) === sig)
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0];
    if (samePlan) return { task: decorate(samePlan), existed: true, reused: true };
    const steps = [];
    for (let w = 1; w <= weeks; w++) {
      p.days.forEach(d => {
        steps.push({
          id: id('st'), week: w, day: d.day, title: d.title,
          exercises: d.exercises || [], minutes: d.minutes || 60,
          status: 'pending', progress: 0, startedAt: null, completedAt: null,
          rpe: null, actualMinutes: null, feedback: []
        });
      });
    }
    const title = String(payload.title || ((p.title || '训练计划') + ' · ' + weeks + ' 周')).slice(0, LIMITS.titleMax);
    const task = {
      id: id('tt'), workspaceId: user.workspaceId, userId: user.id,
      sourceRunId, title,
      goal: p.goal, level: p.level, weeks,
      program: {
        title: p.title, goal: p.goal, level: p.level, weeks,
        days: p.days, progression: p.progression, safety: p.safety,
        notes: p.notes, version: p.version
      },
      steps, status: 'active',
      versions: [{
        version: 1, at: nowISO(), reason: '初始生成',
        snapshot: { goal: p.goal, weeks, daysPerWeek: (p.days || []).length, level: p.level, minutes: steps.map(s => [s.id, s.minutes]) }
      }],
      createdAt: nowISO(), updatedAt: nowISO(), completedAt: null,
      startDate: nowISO(), endedAt: null, endedReason: null
    };
    ensureProfile(user);
    const prof = db().trainingProfiles.find(x => x.userId === user.id);
    prof.xp += 20;
    store.mutate(d => {
      d.trainingTasks.unshift(task);
      /* 上限按用户计算，且只归档“已完成的旧计划”，绝不跨用户删除、也不物理删。 */
      const mine = d.trainingTasks.filter(t => t.userId === user.id);
      if (mine.length > 300) {
        const overflow = mine.slice(300).filter(t => t.status === 'completed' && !t.archivedAt);
        overflow.forEach(t => { t.archivedAt = nowISO(); });
        if (overflow.length) appendAudit(d, {
          workspaceId: user.workspaceId, actorId: 'system', action: 'training.task.autocap',
          objectType: 'trainingTask', objectId: user.id, meta: { archived: overflow.length }
        });
      }
      appendAudit(d, { workspaceId: user.workspaceId, actorId: user.id, action: 'training.task.create', objectType: 'trainingTask', objectId: task.id, meta: { weeks, steps: steps.length } });
    });
    return { task: decorate(task), existed: false };
  }

  function findTask(user, taskId) {
    const t = allTasksOf(user).find(x => x.id === taskId);
    if (!t) { const e = new Error('任务不存在'); e.code = 404; throw e; }
    return t;
  }

  function updateTask(task) {
    task.updatedAt = nowISO();
    const steps = task.steps || [];
    const done = steps.filter(s => s.status === 'done').length;
    const skipped = steps.filter(s => s.status === 'skipped').length;
    const resolved = steps.length > 0 && done + skipped === steps.length;
    if (resolved && done > 0) {
      /* 只有“至少完成一步”才算完成；全部跳过不算。 */
      if (task.status !== 'completed') { task.status = 'completed'; task.completedAt = nowISO(); }
      task.endedAt = null; task.endedReason = null;
    } else if (resolved && done === 0) {
      if (task.status !== 'ended') { task.status = 'ended'; task.endedAt = nowISO(); task.endedReason = 'all_skipped'; }
      task.completedAt = null;
    } else if (task.status === 'completed' || task.status === 'ended') {
      /* 被推迟/重新打开：回到进行中，避免“已完成”却还有待做步骤。 */
      task.status = 'active'; task.completedAt = null; task.endedAt = null; task.endedReason = null;
    }
    return task;
  }

  function addXp(user, amount) {
    const p = ensureProfile(user);
    p.xp = Math.max(0, (p.xp || 0) + amount);
    p.updatedAt = nowISO();
    return p;
  }

  function stepAction(user, taskId, stepId, action, body) {
    const beforeXp = ensureProfile(user).xp || 0;
    const task = findTask(user, taskId);
    const step = task.steps.find(s => s.id === stepId);
    if (!step) { const e = new Error('步骤不存在'); e.code = 404; throw e; }
    body = body || {};

    if (action === 'start') {
      if (step.status === 'done') { const e = new Error('这一步已经完成'); e.code = 409; throw e; }
      const firstStart = step.status !== 'doing';
      step.status = 'doing';
      step.startedAt = step.startedAt || nowISO();
      step.skippedAt = null;
      task.status = 'active';
      task.endedAt = null; task.endedReason = null;
      if (firstStart && !step.xpStart) { step.xpStart = true; addXp(user, 2); }
    } else if (action === 'progress') {
      if (step.status === 'done') { const e = new Error('已完成，不能修改进度'); e.code = 409; throw e; }
      /* 先校验、后落状态：422 必须让这一步保持原样（API 读回仍是 pending）。
         顺序反过来会「接口报错、内存已改」，下一次成功写入就把非法状态固化。 */
      const minutes = body.minutes == null ? null : Math.round(assertRange(body.minutes, LIMITS.minutesMin, LIMITS.minutesMax, '训练时长（分钟）'));
      const rpe = body.rpe == null ? null : saneRpe(body.rpe, step.rpe);
      if (step.status === 'pending') step.status = 'doing';
      step.startedAt = step.startedAt || nowISO();
      step.progress = Math.max(0, Math.min(100, Math.round(Number(body.progress) || 0)));
      if (minutes !== null) step.actualMinutes = minutes;
      if (rpe !== null) step.rpe = rpe;
      if (body.note) step.feedback.push({ id: id('fb'), type: 'progress', text: String(body.note).slice(0, LIMITS.textMax), at: nowISO(), by: user.id });
      if (step.progress >= 100) {
        step.status = 'done'; step.completedAt = nowISO();
        if (!step.xpComplete) { step.xpComplete = true; addXp(user, 10); }
      } else if (!step.xpProgress) {
        step.xpProgress = true;
        addXp(user, 3);
      }
    } else if (action === 'complete') {
      if (step.status === 'done') { const e = new Error('这一步已经完成'); e.code = 409; throw e; }
      /* 同 progress：校验全部通过后才改 status/progress/completedAt。 */
      const minutes = body.minutes == null ? null : Math.round(assertRange(body.minutes, LIMITS.minutesMin, LIMITS.minutesMax, '训练时长（分钟）'));
      const rpe = body.rpe == null ? null : saneRpe(body.rpe, step.rpe);
      step.status = 'done';
      step.progress = 100;
      step.completedAt = nowISO();
      step.startedAt = step.startedAt || nowISO();
      if (minutes !== null) step.actualMinutes = minutes;
      if (rpe !== null) step.rpe = rpe;
      if (body.note) step.feedback.push({ id: id('fb'), type: 'complete', text: String(body.note).slice(0, LIMITS.textMax), at: nowISO(), by: user.id });
      if (!step.xpComplete) { step.xpComplete = true; addXp(user, 10); }
    } else if (action === 'skip') {
      if (step.status === 'done') { const e = new Error('这一步已经完成'); e.code = 409; throw e; }
      step.status = 'skipped';
      step.skipReason = String(body.reason || '').slice(0, 120);
      step.skippedAt = nowISO();
      step.progress = step.progress || 0;
    } else if (action === 'postpone') {
      if (step.status === 'done') { const e = new Error('这一步已经完成'); e.code = 409; throw e; }
      step.status = 'pending';
      step.postponed = (step.postponed || 0) + 1;
      step.postponedAt = nowISO();
      step.postponeReason = String(body.reason || '').trim().slice(0, 120);
      step.feedback.push({ id: id('fb'), type: 'postpone', text: step.postponeReason, at: step.postponedAt, by: user.id });
      task.status = 'active';
      task.endedAt = null; task.endedReason = null;
    } else if (action === 'feedback') {
      const text = String(body.text || '').trim();
      if (!text) { const e = new Error('反馈不能为空'); e.code = 422; throw e; }
      step.feedback.push({ id: id('fb'), type: 'feedback', text: text.slice(0, LIMITS.textMax), at: nowISO(), by: user.id });
      if (!step.xpFeedback) { step.xpFeedback = true; addXp(user, 2); }
    } else {
      const e = new Error('未知操作'); e.code = 400; throw e;
    }

    const wasCompleted = task.status === 'completed';
    updateTask(task);
    const dec = decorate(task);
    const st = statsOf(user);
    const xpGain = Math.max(0, (ensureProfile(user).xp || 0) - beforeXp);
    const award = {
      action,
      xp: xpGain,
      level: st.level,
      levelUp: Math.floor((beforeXp + xpGain) / 100) > Math.floor(beforeXp / 100),
      streak: st.streak,
      streakBest: st.streakBest,
      stepDone: step.status === 'done',
      taskCompleted: task.status === 'completed' && !wasCompleted,
      weekDone: (dec.weekStats || []).find(w => w.week === step.week) || null
    };
    store.mutate(d => appendAudit(d, {
      workspaceId: user.workspaceId, actorId: user.id, action: 'training.step.' + action,
      objectType: 'trainingStep', objectId: step.id,
      meta: { taskId: task.id, status: step.status, progress: step.progress }
    }));
    return { task: dec, step, award, stats: st };
  }

  /* 固定按北京时间（UTC+8）切日，不依赖服务器系统时区；否则部署到 UTC 机器后 0–8 点仍会错。 */
  function dayKey(input) {
    const d = input instanceof Date ? input : new Date(input);
    if (!d || isNaN(d.getTime())) return String(input || '').slice(0, 10);
    const bj = new Date(d.getTime() + 8 * 3600 * 1000);
    return bj.getUTCFullYear() + '-' + String(bj.getUTCMonth() + 1).padStart(2, '0') + '-' + String(bj.getUTCDate()).padStart(2, '0');
  }
  function streakOf(days) {
    if (!days.length) return 0;
    const set = new Set(days);
    const cursor = new Date();
    if (!set.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);
    if (!set.has(dayKey(cursor))) return 0;
    let n = 0;
    while (set.has(dayKey(cursor))) { n++; cursor.setDate(cursor.getDate() - 1); }
    return n;
  }
  function bestStreak(days) {
    let best = 0, run = 0, prev = null;
    days.forEach(d => {
      if (prev && (new Date(d) - new Date(prev)) / 86400000 === 1) run += 1; else run = 1;
      best = Math.max(best, run);
      prev = d;
    });
    return best;
  }
  function weekStrip(days) {
    const set = new Set(days);
    const out = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      out.push({ date: dayKey(d).slice(5), done: set.has(dayKey(d)), today: i === 0 });
    }
    return out;
  }

  function plannedMinutes(task) {
    return (task.steps || []).reduce((n, s) => n + (Number(s.minutes) || 0), 0);
  }

  function versionSnapshot(task) {
    return {
      goal: task.goal, weeks: task.weeks,
      daysPerWeek: ((task.program && task.program.days) || []).length, level: task.level,
      /* 分钟按 stepId 存全量，rollback 直接恢复，不再做百分比逆运算。 */
      minutes: (task.steps || []).map(s => [s.id, Number(s.minutes) || 0])
    };
  }

  function reviseTask(user, taskId, opts) {
    opts = opts || {};
    const task = findTask(user, taskId);
    const pct = Math.max(-40, Math.min(40, Math.round(Number(opts.minutesPct) || 0)));
    const beforeTotal = plannedMinutes(task);
    let touched = 0;
    let clamped = 0;
    (task.steps || []).forEach(st => {
      if (st.status === 'pending' || st.status === 'doing') {
        const raw = Math.round((st.minutes || 60) * (1 + pct / 100));
        const next = Math.max(15, Math.min(LIMITS.minutesMax, raw));
        if (next !== raw) clamped++;
        st.minutes = next;
        touched++;
      }
    });
    task.versions = task.versions || [];
    const version = task.versions.length + 1;
    const afterTotal = plannedMinutes(task);
    task.versions.push({
      version, at: nowISO(), reason: String(opts.reason || '按评估建议调整').slice(0, 120),
      changes: { minutesPct: pct, pendingSteps: touched, clamped, beforeTotal, afterTotal },
      snapshot: versionSnapshot(task)
    });
    task.updatedAt = nowISO();
    store.mutate(d => appendAudit(d, {
      workspaceId: user.workspaceId, actorId: user.id, action: 'training.task.revise',
      objectType: 'trainingTask', objectId: task.id,
      meta: { version, minutesPct: pct, pendingSteps: touched, clamped, beforeTotal, afterTotal }
    }));
    return { task: decorate(task), version, clamped, beforeTotal, afterTotal };
  }

  function rollbackTask(user, taskId, version) {
    const task = findTask(user, taskId);
    const vs = task.versions || [];
    const target = Math.max(1, Math.min(vs.length, Number(version) || 1));
    if (target >= vs.length) {
      const e = new Error('已经是最新版本'); e.code = 400; throw e;
    }
    const snap = vs.find(v => v.version === target);
    if (!snap || !snap.snapshot || !Array.isArray(snap.snapshot.minutes)) {
      /* 旧版本没有分钟快照：宁可拒绝，也不做“百分比逆运算”的假回滚。 */
      const e = new Error('v' + target + ' 没有可还原的快照（旧版本），请用调量手动修正'); e.code = 409; throw e;
    }
    const beforeTotal = plannedMinutes(task);
    let restored = 0;
    snap.snapshot.minutes.forEach(([id, minutes]) => {
      const st = (task.steps || []).find(s => s.id === id);
      if (st && (st.status === 'pending' || st.status === 'doing')) {
        st.minutes = Math.max(15, Math.min(LIMITS.minutesMax, Number(minutes) || 60));
        restored++;
      }
    });
    const nextVersion = vs.length + 1;
    task.versions.push({
      version: nextVersion, at: nowISO(), reason: '回滚到 v' + target,
      changes: { rolledBackTo: target, restored, beforeTotal, afterTotal: plannedMinutes(task) },
      snapshot: versionSnapshot(task)
    });
    task.updatedAt = nowISO();
    store.mutate(d => appendAudit(d, {
      workspaceId: user.workspaceId, actorId: user.id, action: 'training.task.rollback',
      objectType: 'trainingTask', objectId: task.id,
      meta: { version: nextVersion, rolledBackTo: target, restored, beforeTotal, afterTotal: plannedMinutes(task) }
    }));
    return { task: decorate(task), version: nextVersion, rolledBackTo: target, restored,
      beforeTotal, afterTotal: plannedMinutes(task) };
  }

  function evaluate(user, taskId) {
    const tasks = allTasksOf(user);
    /* 任务数组是新任务在前；默认评估“当前在练”的最新未完成计划，而不是最旧的一份。 */
    const activeTasks = tasksOf(user);
    const current = activeTasks.find(t => t.status === 'active') || activeTasks[0] || null;
    const task = taskId ? findTask(user, taskId) : current;
    const b = baselineOf(user);
    const done = tasks.flatMap(t => t.steps || []).filter(s => s.status === 'done' && s.completedAt);
    const since = new Date(); since.setDate(since.getDate() - 14);
    const recent = done.filter(s => new Date(s.completedAt) >= since);
    const rpes = recent.map(s => Number(s.rpe)).filter(n => n >= 1 && n <= 10);
    const load = loadOf(recent);
    const weekKeys = new Set(recent.map(s => {
      const t = new Date(s.completedAt); const mon = new Date(t);
      mon.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return dayKey(mon);
    }));
    const weeksRecent = Math.max(1, weekKeys.size);
    const weeklyLoad = Math.round(load / weeksRecent);
    const avgRpe = rpes.length ? Math.round(rpes.reduce((a, b2) => a + b2, 0) / rpes.length * 10) / 10 : null;
    /* 原始 task 不带 adherence（它由 decorate 计算），这里必须现算，否则评估永远看不到依从率。 */
    const adherence = task ? decorate(task).adherence : null;
    const taskSteps = task ? (task.steps || []) : [];
    const taskExecuted = taskSteps.filter(s => s.status === 'done' || s.status === 'skipped').length;
    const loadDelta = b.weeklyLoad ? Math.round((weeklyLoad - b.weeklyLoad) / b.weeklyLoad * 100) : null;

    let verdict = 'insufficient', label = '证据不足', confidence = 'low';
    const reasons = [];
    if (!b.ready || recent.length < 2 || (task && !taskExecuted)) {
      verdict = 'insufficient'; label = '证据不足'; confidence = 'low';
      if (task && !taskExecuted) reasons.push('这份计划还没有打卡记录，先完成 1–2 次再评估');
      else reasons.push('基线或近期样本不足（需要至少 2 次有效训练）');
    } else {
      confidence = recent.length >= 6 ? 'high' : 'medium';
      const adh = adherence == null ? 100 : adherence;
      if (adh < 50) { verdict = 'unmet'; label = '未达成'; reasons.push('依从率 ' + adh + '%，训练未按计划执行'); }
      else if (loadDelta != null && loadDelta >= 15) { verdict = 'met'; label = '达成'; reasons.push('周负荷高于基线 ' + loadDelta + '%，并按计划完成'); }
      else if (loadDelta != null && loadDelta <= -15) { verdict = 'unmet'; label = '未达成'; reasons.push('周负荷低于基线 ' + Math.abs(loadDelta) + '%，刺激不足'); }
      else { verdict = 'partial'; label = '部分达成'; reasons.push('负荷与基线接近（' + (loadDelta == null ? '—' : loadDelta + '%') + '），进展有限'); }
      if (adherence != null && adherence >= 80) reasons.push('依从率 ' + adherence + '%，执行稳定');
    }

    let suggestion = { code: 'hold', text: '保持当前安排，继续积累样本。', minutesPct: 0 };
    if (verdict === 'insufficient') {
      suggestion = { code: 'hold', text: '先完成 1–2 次训练，等基线可用后再调整。', minutesPct: 0 };
    } else if (verdict === 'unmet' && adherence != null && adherence < 50) {
      suggestion = { code: 'reduce_load', text: '先把单次训练量降低约 10%，优先保证每周能稳定完成。', minutesPct: -10 };
    } else if (verdict === 'unmet') {
      suggestion = { code: 'progress', text: '刺激不足，下一版本把单次训练量提高约 10%。', minutesPct: 10 };
    } else if (verdict === 'met' && loadDelta != null && loadDelta > 30) {
      suggestion = { code: 'deload', text: '负荷已明显高于基线：先把未完成步骤的单次训练量降低约 20%，观察恢复。', minutesPct: -20 };
    } else if (verdict === 'met') {
      suggestion = { code: 'progress', text: '负荷推进有效，下一版本可小幅加量（约 +5%）。', minutesPct: 5 };
    } else if (verdict === 'partial') {
      suggestion = { code: 'hold', text: '维持当前负荷，优先保证每周次数。', minutesPct: 0 };
    }

    return {
      taskId: task ? task.id : null,
      taskTitle: task ? task.title : null,
      at: nowISO(),
      verdict, label, confidence,
      reasons,
      metrics: {
        recentSessions: recent.length,
        weeklyLoad, baselineLoad: b.weeklyLoad, loadDelta,
        avgRpe, baselineRpe: b.avgRpe,
        adherence,
        taskExecuted, taskTotal: taskSteps.length,
        baselineAt: b.capturedAt
      },
      baseline: b,
      suggestion
    };
  }

  function archiveTask(user, taskId) {
    const t = findTask(user, taskId);
    if (t.archivedAt) return { ok: true, id: t.id, already: true, archivedAt: t.archivedAt };
    const before = t.archivedAt || null;
    t.archivedAt = nowISO();
    store.mutate(d => appendAudit(d, {
      workspaceId: user.workspaceId, actorId: user.id, action: 'training.task.archive',
      objectType: 'trainingTask', objectId: t.id,
      meta: { before, after: t.archivedAt, status: t.status }
    }));
    return { ok: true, id: t.id, archivedAt: t.archivedAt };
  }

  function unarchiveTask(user, taskId) {
    const t = findTask(user, taskId);
    if (!t.archivedAt) return { ok: true, id: t.id, already: true, archivedAt: null };
    const before = t.archivedAt;
    t.archivedAt = null;
    store.mutate(d => appendAudit(d, {
      workspaceId: user.workspaceId, actorId: user.id, action: 'training.task.unarchive',
      objectType: 'trainingTask', objectId: t.id,
      meta: { before, after: null, status: t.status }
    }));
    return { ok: true, id: t.id, archivedAt: null };
  }

  function duplicateReport(user) {
    const groups = new Map();
    tasksOf(user).forEach(t => {
      const k = taskSig(t);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    });
    const out = [];
    groups.forEach((list, sig) => {
      if (list.length < 2) return;
      list.sort((a, b) => (decorate(b).progress - decorate(a).progress) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      out.push({
        plan: list[0].title, weeks: list[0].weeks, count: list.length,
        keep: list[0].id, archive: list.slice(1).map(x => x.id)
      });
    });
    return { groups: out, total: out.reduce((n, g) => n + g.archive.length, 0) };
  }

  function dedupeTasks(user) {
    const groups = new Map();
    tasksOf(user).forEach(t => {
      const k = taskSig(t);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    });
    const archivedIds = [];
    const kept = [];
    groups.forEach(list => {
      if (list.length < 2) { kept.push(list[0]); return; }
      list.sort((a, b) => (decorate(b).progress - decorate(a).progress) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      kept.push(list[0]);
      list.slice(1).forEach(t => { t.archivedAt = nowISO(); archivedIds.push(t.id); });
    });
    if (archivedIds.length) {
      store.mutate(d => appendAudit(d, {
        workspaceId: user.workspaceId, actorId: user.id, action: 'training.task.dedupe',
        objectType: 'trainingTask', objectId: user.id,
        meta: { archived: archivedIds.length, ids: archivedIds.slice(0, 50), remaining: kept.length }
      }));
    }
    return { archived: archivedIds.length, remaining: kept.length, ids: archivedIds };
  }

  function statsOf(user) {
    const all = allTasksOf(user);
    const tasks = all.filter(t => !t.archivedAt);
    const steps = tasks.flatMap(t => t.steps || []);
    const activeDone = steps.filter(s => s.status === 'done').length;
    const done = all.flatMap(t => t.steps || []).filter(s => s.status === 'done' && s.completedAt);
    const days = Array.from(new Set(done.map(s => dayKey(s.completedAt)))).sort();
    const minutes = minutesOf(done);
    const rpes = done.map(s => Number(s.rpe)).filter(n => n >= 1 && n <= 10);
    const invalidMinutes = done.filter(s => saneMinutes(s) == null).length;
    const profile = ensureProfile(user);
    return {
      tasks: tasks.length,
      totalTasks: all.length,
      archivedTasks: all.length - tasks.length,
      activeTasks: tasks.filter(t => t.status === 'active').length,
      endedTasks: tasks.filter(t => t.status === 'ended').length,
      /* 完成数是历史事实，不因归档而减少（D-23）。 */
      completedTasks: all.filter(t => t.status === 'completed').length,
      steps: steps.length,
      /* 分子分母必须同一集合：未归档计划；历史累计单独给。 */
      doneSteps: activeDone,
      allDoneSteps: done.length,
      activeDoneSteps: activeDone,
      historyDoneSteps: done.length - activeDone,
      minutes, checkinDays: days.length, invalidMinutes,
      avgRpe: rpes.length ? Math.round(rpes.reduce((a, b) => a + b, 0) / rpes.length * 10) / 10 : null,
      xp: profile.xp || 0, level: Math.floor((profile.xp || 0) / 100) + 1,
      streak: streakOf(days), streakBest: bestStreak(days),
      week: weekStrip(days),
      weekly: weeklySeries(done)
    };
  }

  function bucketDefs(range, now) {
    const out = [];
    const d = new Date(now);
    if (range === 'day') {
      for (let i = 13; i >= 0; i--) {
        const start = new Date(d); start.setDate(start.getDate() - i); start.setHours(0, 0, 0, 0);
        const end = new Date(start); end.setDate(end.getDate() + 1);
        out.push({ start, end, label: dayKey(start).slice(5).replace('-', '/') });
      }
    } else if (range === 'month') {
      for (let i = 5; i >= 0; i--) {
        const start = new Date(d.getFullYear(), d.getMonth() - i, 1);
        const end = new Date(d.getFullYear(), d.getMonth() - i + 1, 1);
        out.push({ start, end, label: (start.getMonth() + 1) + '月' });
      }
    } else {
      const monday = new Date(d); monday.setHours(0, 0, 0, 0);
      monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
      for (let i = 7; i >= 0; i--) {
        const start = new Date(monday); start.setDate(start.getDate() - i * 7);
        const end = new Date(start); end.setDate(end.getDate() + 7);
        out.push({ start, end, label: (start.getMonth() + 1) + '/' + start.getDate() });
      }
    }
    return out;
  }

  function metricsOf(user, range) {
    range = ['day', 'week', 'month'].includes(range) ? range : 'week';
    const tasks = allTasksOf(user);
    const done = tasks.flatMap(t => t.steps || []).filter(s => s.status === 'done' && s.completedAt);
    const now = new Date();
    const buckets = bucketDefs(range, now);
    const rows = buckets.map(b => {
      const list = done.filter(s => { const t = new Date(s.completedAt); return t >= b.start && t < b.end; });
      const minutes = minutesOf(list);
      const load = loadOf(list);
      const rpes = list.map(s => Number(s.rpe)).filter(n => n >= 1 && n <= 10);
      return {
        label: b.label,
        sessions: list.length,
        minutes,
        load: Math.round(load),
        rpe: rpes.length ? Math.round(rpes.reduce((a, b2) => a + b2, 0) / rpes.length * 10) / 10 : null,
        invalidSamples: list.filter(s => saneMinutes(s) == null).length,
        current: b.end > now && b.start <= now
      };
    });

    const cur = rows[rows.length - 1] || { sessions: 0, minutes: 0, load: 0, rpe: null };
    const prev = rows[rows.length - 2] || { sessions: 0, minutes: 0, load: 0, rpe: null };
    const histStart = new Date(now); histStart.setDate(histStart.getDate() - 56);
    const histEnd = new Date(); histEnd.setDate(histEnd.getDate() - 7);
    const hist = done.filter(s => { const t = new Date(s.completedAt); return t >= histStart && t < histEnd; });
    const histWeeks = new Set(hist.map(s => {
      const t = new Date(s.completedAt); const mon = new Date(t); mon.setDate(t.getDate() - ((t.getDay() + 6) % 7));
      return dayKey(mon);
    })).size || 1;
    const baseMinutes = Math.round(minutesOf(hist) / histWeeks);
    const baseLoad = Math.round(loadOf(hist) / histWeeks);
    const baseSessions = Math.round(hist.length / histWeeks * 10) / 10;
    const hr = hist.map(s => Number(s.rpe)).filter(n => n >= 1 && n <= 10);
    const baseRpe = hr.length ? Math.round(hr.reduce((a, b2) => a + b2, 0) / hr.length * 10) / 10 : null;

    const pct = (v, b) => (b > 0 ? Math.round((v - b) / b * 100) : null);
    const peak = Math.max.apply(null, rows.map(r => r.load).concat([1]));

    return {
      range,
      buckets: rows,
      peak,
      summary: { sessions: cur.sessions, minutes: cur.minutes, load: cur.load, rpe: cur.rpe },
      baseline: { weeks: histWeeks, sessions: baseSessions, minutes: baseMinutes, load: baseLoad, rpe: baseRpe, ready: hist.length >= 2, samples: hist.length },
      prev: { sessions: prev.sessions, minutes: prev.minutes, load: prev.load, rpe: prev.rpe },
      hasPrev: prev.sessions > 0,
      deltas: {
        load: pct(cur.load, baseLoad),
        minutes: pct(cur.minutes, baseMinutes),
        sessions: pct(cur.sessions, baseSessions),
        rpe: cur.rpe != null && baseRpe ? Math.round((cur.rpe - baseRpe) * 10) / 10 : null
      },
      deltasPrev: {
        load: pct(cur.load, prev.load),
        minutes: pct(cur.minutes, prev.minutes),
        sessions: pct(cur.sessions, prev.sessions),
        rpe: cur.rpe != null && prev.rpe ? Math.round((cur.rpe - prev.rpe) * 10) / 10 : null
      }
    };
  }

  function weeklySeries(done) {
    const out = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
      const key = dayKey(d);
      out.push({ date: key, count: done.filter(s => dayKey(s.completedAt) === key).length });
    }
    return out;
  }

  function achievementsOf(user) {
    const tasks = allTasksOf(user);
    const steps = tasks.flatMap(t => t.steps || []);
    const done = steps.filter(s => s.status === 'done' && s.completedAt);
    const feedback = steps.reduce((a, s) => a + (s.feedback || []).length, 0);
    const firstTask = tasks.length >= 1;
    const all = [
      { code: 'first_task', name: '第一次开练', desc: '创建第一份训练任务', unlocked: firstTask },
      { code: 'first_checkin', name: '第一滴汗', desc: '完成第一个训练步骤', unlocked: done.length >= 1 },
      { code: 'three_steps', name: '节奏起来了', desc: '累计完成 3 个训练步骤', unlocked: done.length >= 3 },
      { code: 'week_one', name: '首周通关', desc: '完成第一周全部训练', unlocked: tasks.some(t => t.steps.filter(s => s.week === 1).every(s => s.status === 'done')) },
      { code: 'three_days', name: '三天不断', desc: '累计 3 天有训练打卡', unlocked: Array.from(new Set(done.map(s => dayKey(s.completedAt)))).length >= 3 },
      { code: 'task_complete', name: '完整交付', desc: '完成一整份训练任务', unlocked: tasks.some(t => t.status === 'completed') },
      { code: 'feedback_three', name: '会复盘的人', desc: '留下 3 条训练反馈', unlocked: feedback >= 3 },
      { code: 'level_three', name: '渐入佳境', desc: '达到 Lv.3', unlocked: (ensureProfile(user).xp || 0) >= 200 }
    ];
    return all;
  }

  function updateProfile(user, patch) {
    const p = ensureProfile(user);
    if (patch.displayName !== undefined) p.displayName = String(patch.displayName).slice(0, 20) || user.name;
    if (patch.avatar) {
      if (patch.avatar.species && SPECIES.includes(patch.avatar.species)) p.avatar.species = patch.avatar.species;
      if (patch.avatar.scarf && SCARFS.includes(patch.avatar.scarf)) p.avatar.scarf = patch.avatar.scarf;
    }
    if (patch.prefs) {
      if (patch.prefs.reminders !== undefined) p.prefs.reminders = Boolean(patch.prefs.reminders);
      if (patch.prefs.guide !== undefined) p.prefs.guide = Boolean(patch.prefs.guide);
      if (['kg', 'lb'].includes(patch.prefs.units)) p.prefs.units = patch.prefs.units;
      if (['mon', 'sun'].includes(patch.prefs.weekStart)) p.prefs.weekStart = patch.prefs.weekStart;
    }
    p.updatedAt = nowISO();
    store.mutate(d => appendAudit(d, { workspaceId: user.workspaceId, actorId: user.id, action: 'training.profile.update', objectType: 'trainingProfile', objectId: user.id, meta: { avatar: p.avatar, prefs: p.prefs } }));
    return p;
  }

  return {
    ensureProfile,
    createTask,
    listTasks: user => decorateList(tasksOf(user)),
    archiveTask,
    unarchiveTask,
    rollbackTask,
    dedupeTasks,
    duplicateReport,
    getTask: (user, taskId) => {
      const target = findTask(user, taskId);            // 权限与存在性校验
      /* 标签只在活跃任务之间比较，归档的历史记录不参与，否则序号会被撑大 */
      const hit = decorateList(tasksOf(user)).find(t => t.id === target.id);
      return hit || decorate(target);
    },
    stepAction,
    stats: statsOf,
    metrics: metricsOf,
    athlete: athleteOf,
    updateAthlete,
    baseline: baselineOf,
    revise: reviseTask,
    evaluate,
    achievements: achievementsOf,
    profile: user => ensureProfile(user),
    updateProfile
  };
}

module.exports = { createTraining, SPECIES, SCARFS };
