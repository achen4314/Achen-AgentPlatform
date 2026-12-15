/* ============================================================
   Paw Office · 交互层（加载于 scene.js / ux.js 之后）
   右键菜单 / 双击改名 / 多选批量 / 拖到人=协作 拖到门=下班 /
   快捷键 F R D M ←→ / 日志定位 / 失败低头 / 声音
   只调用 scene.js 暴露的全局函数，不改动其内部实现
   ============================================================ */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const qsa = s => Array.from(document.querySelectorAll(s));
  const S = () => window.S || { agents: [], tasks: [], els: {} };
  const api = (u, m, b) => window.api(u, m, b);
  const toast = t => window.toast && window.toast(t);
  const typing = () => {
    const a = document.activeElement;
    if (!a) return false;
    const tag = (a.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || a.isContentEditable;
  };
  const agentOf = id => (S().agents || []).find(a => a.id === id);
  const STATUS_CN = { idle: '待命', working: '专注', thinking: '思考', meeting: '会议', break: '休息', offline: '离线' };
  const isReadOnly = () => { const m = S().me; return !!(m && m.role === 'viewer'); };

  /* ============================ 错误文案 ============================ */
  const ERR_MAP = [
    [/没有可归档|归档/, '这批文件已经整理过了，没有新的可归档文件'],
    [/没有命中|未命中/, '按这几个关键词没找到匹配的文件'],
    [/目录为空/, '目标目录是空的，没有可处理的文件'],
    [/队列已满/, '这个人的队列排满了，等一会儿再派'],
    [/手上还有任务|没完成/, '他还有任务在执行，先等这一步完成'],
    [/工位不存在/, '这个工位编号不存在'],
    [/状态非法/, '状态值不合法'],
    [/step-failed/, '某一步执行失败了，可以重试']
  ];
  function humanize(msg) {
    if (!msg) return msg;
    for (const [re, txt] of ERR_MAP) if (re.test(msg)) return txt;
    return msg;
  }
  (function wrapApi() {
    const raw = window.api;
    if (typeof raw !== 'function' || raw.__wrapped) return;
    const wrapped = async function (u, m, b) {
      const out = await raw(u, m, b);
      if (out && out.error) out.error = humanize(out.error);
      return out;
    };
    wrapped.__wrapped = true;
    window.api = wrapped;
  })();

  /* ============================ 桌面通知 ============================ */
  let notifyOn = false;
  try { notifyOn = localStorage.getItem('ssp.notify') === '1'; } catch (e) {}

  async function toggleNotify() {
    if (!('Notification' in window)) { toast('这个浏览器不支持通知'); return; }
    if (notifyOn) {
      notifyOn = false;
      try { localStorage.setItem('ssp.notify', '0'); } catch (e) {}
      toast('桌面通知已关闭');
      syncNotifyBtn();
      return;
    }
    let perm = Notification.permission;
    if (perm === 'default') perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('浏览器没有授权通知'); return; }
    notifyOn = true;
    try { localStorage.setItem('ssp.notify', '1'); } catch (e) {}
    toast('桌面通知已开启');
    syncNotifyBtn();
    try { new Notification('Achen Office', { body: '通知已开启，任务完成或失败会提醒你' }); } catch (e) {}
  }

  function pushNotify(title, body) {
    if (!notifyOn) return;
    try { new Notification(title, { body: body, silent: true }); } catch (e) {}
  }

  function syncNotifyBtn() {
    const b = document.querySelector('[data-paw="notify"]');
    if (b) b.textContent = '桌面通知：' + (notifyOn ? '开' : '关');
  }

  /* ============================ 声音 ============================ */
  let actx = null, soundOn = false;
  try { soundOn = localStorage.getItem('paw.sound') === '1'; } catch (e) {}

  function beep(kind) {
    if (!soundOn) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      const cfg = { done: [760, 0.12], fail: [210, 0.18], pick: [880, 0.05], tap: [520, 0.04] }[kind] || [600, 0.05];
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = kind === 'fail' ? 'triangle' : 'sine';
      o.frequency.value = cfg[0];
      o.connect(g); g.connect(actx.destination);
      const t = actx.currentTime;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.07, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + cfg[1]);
      o.start(t); o.stop(t + cfg[1] + 0.03);
    } catch (e) { /* 静默失败 */ }
  }

  function toggleSound() {
    soundOn = !soundOn;
    try { localStorage.setItem('paw.sound', soundOn ? '1' : '0'); } catch (e) {}
    toast(soundOn ? '声音已开启' : '声音已关闭');
    if (soundOn) beep('pick');
  }

  /* ============================ 失败 / 完成 侦测 ============================ */
  const seenDone = new Set(), seenFail = new Set();

  function flashPlate(agentId, color) {
    const a = agentOf(agentId);
    if (!a || !a.deskId) return;
    const holder = S().els['desk_' + a.deskId];
    const plate = holder && holder.front ? holder.front.querySelector('.plate') : null;
    if (!plate || !plate.animate) return;
    plate.animate(
      [{ boxShadow: '0 0 0 0 ' + color }, { boxShadow: '0 0 0 7px rgba(0,0,0,0)' }],
      { duration: 760, easing: 'ease-out' }
    );
  }

  function scanTasks() {
    (S().tasks || []).forEach(t => {
      const el = S().els[t.agentId];
      if (t.status === 'done' && !seenDone.has(t.id)) {
        seenDone.add(t.id);
        beep('done');
        pushNotify('任务完成：' + (t.title || ''), (t.agentName || agentOf(t.agentId) ? (t.agentName || (agentOf(t.agentId) || {}).name) : '') + ' · ' + (t.steps || []).length + ' 个步骤');
        flashPlate(t.agentId, 'rgba(14,159,110,.55)');
      }
      if (t.status === 'failed' && !seenFail.has(t.id)) {
        seenFail.add(t.id);
        beep('fail');
        pushNotify('任务失败：' + (t.title || ''), (t.failReason || '某一步没有通过'));
        flashPlate(t.agentId, 'rgba(229,72,77,.6)');
        if (el) {
          el.classList.remove('sad');
          void el.offsetWidth;
          el.classList.add('sad');
          setTimeout(() => el.classList.remove('sad'), 1150);
        }
      }
    });
  }

  /* ============================ 重试 ============================ */
  async function retryTask(id) {
    if (!id) return;
    const el0 = (S().tasks || []).find(t => t.id === id);
    const out = await api('/api/tasks/' + id + '/retry', 'POST');
    if (out && out.error) { toast(out.error); return; }
    const el = el0 ? S().els[el0.agentId] : null;
    if (el) {
      el.classList.remove('sad');
      el.classList.add('revive');
      setTimeout(() => el.classList.remove('revive'), 700);
    }
    await window.refresh();
    toast('已重新开始');
    beep('pick');
  }

  const failedTaskOf = agentId =>
    (S().tasks || []).find(t => t.agentId === agentId && t.status === 'failed');

  /* ============================ 右键菜单 ============================ */
  let ctxEl = null;

  function closeCtx() {
    if (ctxEl) { ctxEl.remove(); ctxEl = null; }
  }

  function openCtx(x, y, code, agent) {
    closeCtx();
    const failed = agent ? failedTaskOf(agent.id) : null;
    const rows = [];
    rows.push('<div class="hd">工位 ' + code + (agent ? ' · ' + agent.name : ' · 空位') + '</div>');
    if (agent) {
      rows.push('<button data-act="task">派一个任务</button>');
      rows.push('<button data-act="rest">' + (agent.status === 'break' ? '回来上班' : '去休息一下') + '</button>');
      if (failed) rows.push('<button data-act="retry">重试「' + String(failed.title).slice(0, 10) + '」</button>');
      rows.push('<div class="sep"></div>');
      rows.push('<button data-act="settings">Agent 设置…</button>');
      rows.push('<button data-act="rename">改名字…</button>');
      rows.push('<button data-act="focus">只关注这个人</button>');
      rows.push('<div class="sep"></div>');
      rows.push('<button class="danger" data-act="off">让 TA 下班</button>');
    } else {
      const sel = agentOf(S().sel);
      rows.push('<button data-act="assign">' + (sel ? '把「' + sel.name + '」放这' : '先选一个人再放这') + '</button>');
    }
    rows.push('<div class="sep"></div>');
    rows.push('<button data-act="copy">复制工位号</button>');

    ctxEl = document.createElement('div');
    ctxEl.className = 'ctxmenu';
    ctxEl.innerHTML = rows.join('');
    document.body.appendChild(ctxEl);

    const rect = ctxEl.getBoundingClientRect();
    ctxEl.style.left = Math.min(window.innerWidth - rect.width - 8, x) + 'px';
    ctxEl.style.top = Math.min(window.innerHeight - rect.height - 8, y) + 'px';

    ctxEl.addEventListener('click', async e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      closeCtx();
      try {
        if (act === 'task' && agent) {
          const sug = (window.TASK_SUGGEST || {})[agent.capability] || ['处理一个临时任务'];
          await api('/api/tasks', 'POST', { agentId: agent.id, title: sug[0] });
          await window.refresh();
          toast('已派给 ' + agent.name);
          beep('pick');
        } else if (act === 'rest' && agent) {
          await api('/api/status', 'POST', { agentId: agent.id, status: agent.status === 'break' ? 'idle' : 'break' });
          await window.refresh();
        } else if (act === 'retry' && failed) {
          await retryTask(failed.id);
        } else if (act === 'settings' && agent) {
          if (window.paw && window.paw.openAgentSettings) window.paw.openAgentSettings(agent.id);
        } else if (act === 'rename' && agent) {
          openRename(agent, x, y);
        } else if (act === 'focus' && agent) {
          window.select && window.select(agent.id);
          document.body.classList.add('focus-mode');
          toast('已进入专注模式（F 退出）');
        } else if (act === 'off' && agent) {
          await api('/api/status', 'POST', { agentId: agent.id, status: 'offline' });
          await window.refresh();
          toast(agent.name + ' 已下班');
        } else if (act === 'assign') {
          if (!S().sel) { toast('先在左侧点一个人'); return; }
          await api('/api/assign', 'POST', { agentId: S().sel, deskId: code });
          await window.refresh();
        } else if (act === 'copy') {
          try { await navigator.clipboard.writeText(code); toast('已复制 ' + code); }
          catch (e2) { toast('工位号：' + code); }
        }
      } catch (err) { toast('操作失败：' + err.message); }
    });
  }

  document.addEventListener('contextmenu', e => {
    const desk = e.target.closest && e.target.closest('.desk-front');
    if (desk) {
      e.preventDefault();
      const code = desk.dataset.desk;
      openCtx(e.clientX, e.clientY, code, (S().agents || []).find(a => a.deskId === code));
      return;
    }
    if (e.target.closest && e.target.closest('.char')) {
      e.preventDefault();
      const a = agentOf(e.target.closest('.char').dataset.id);
      if (a) openCtx(e.clientX, e.clientY, a.deskId || '—', a);
    }
  });

  document.addEventListener('click', e => {
    if (ctxEl && !e.target.closest('.ctxmenu')) closeCtx();
  }, true);
  window.addEventListener('blur', closeCtx);

  /* ============================ 双击改名 ============================ */
  let renameEl = null;

  function closeRename() {
    if (renameEl) { renameEl.remove(); renameEl = null; }
  }

  function openRename(agent, x, y) {
    closeRename();
    renameEl = document.createElement('div');
    renameEl.className = 'rename';
    renameEl.innerHTML =
      '<label>显示名称（最多 24 字）</label>' +
      '<input maxlength="24" value="' + String(agent.name).replace(/"/g, '&quot;') + '">' +
      '<div class="row"><button data-r="cancel">取消</button><button class="ok" data-r="ok">保存</button></div>';
    document.body.appendChild(renameEl);
    const rect = renameEl.getBoundingClientRect();
    renameEl.style.left = Math.min(window.innerWidth - rect.width - 8, Math.max(8, x - 40)) + 'px';
    renameEl.style.top = Math.min(window.innerHeight - rect.height - 8, y) + 'px';
    const input = renameEl.querySelector('input');
    input.focus();
    input.select();

    const save = async () => {
      const v = input.value.trim();
      if (!v) { toast('名字不能为空'); return; }
      const out = await api('/api/agents/' + agent.id, 'PATCH', { name: v });
      closeRename();
      if (out && out.error) { toast(out.error); return; }
      await window.refresh();
      toast('已改名');
    };
    renameEl.addEventListener('click', e => {
      const b = e.target.closest('[data-r]');
      if (!b) return;
      if (b.dataset.r === 'ok') save(); else closeRename();
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); save(); }
      if (e.key === 'Escape') closeRename();
    });
  }

  /* 单击名牌 = 选中这个人（不触发工位分配） */
  document.addEventListener('click', e => {
    const plate = e.target.closest && e.target.closest('.plate');
    if (!plate) return;
    const desk = plate.closest('.desk-front');
    const code = desk && desk.dataset.desk;
    const a = (S().agents || []).find(x => x.deskId === code);
    if (!a) return;
    e.stopPropagation();
    e.preventDefault();
    window.select && window.select(a.id);
  }, true);

  document.addEventListener('dblclick', e => {
    const plate = e.target.closest && e.target.closest('.plate');
    if (!plate) return;
    const code = plate.closest('.desk-front') && plate.closest('.desk-front').dataset.desk;
    const a = (S().agents || []).find(x => x.deskId === code);
    if (!a) { toast(code + ' 是空位'); return; }
    if (window.paw && window.paw.openAgentSettings) window.paw.openAgentSettings(a.id);
  });

  /* ============================ 多选批量 ============================ */
  const multi = new Set();

  function paintMulti() {
    qsa('#roster .chip').forEach(c => c.classList.toggle('msel', multi.has(c.dataset.id)));
    const bar = $('selbar');
    if (!bar) return;
    const n = multi.size;
    bar.classList.toggle('on', n > 0);
    const label = bar.querySelector('.cnt');
    if (label) label.textContent = '已选 ' + n + ' 人';
  }

  function buildSelBar() {
    if ($('selbar')) return;
    const bar = document.createElement('div');
    bar.className = 'selbar';
    bar.id = 'selbar';
    bar.innerHTML =
      '<span class="cnt">已选 0 人</span>' +
      '<button data-b="task">批量派活</button>' +
      '<button data-b="idle">批量待命</button>' +
      '<button data-b="clear">清空</button>' +
      '<button class="x" data-b="close">✕</button>';
    document.body.appendChild(bar);

    bar.addEventListener('click', async e => {
      const b = e.target.closest('[data-b]');
      if (!b) return;
      const act = b.dataset.b;
      if (act === 'clear' || act === 'close') { multi.clear(); paintMulti(); return; }
      const ids = Array.from(multi);
      if (!ids.length) return;
      try {
        const created = [];
        const prev = [];
        for (const id of ids) {
          if (act === 'task') {
            const a = agentOf(id);
            const sug = (a && (window.TASK_SUGGEST || {})[a.capability]) || ['处理一个临时任务'];
            const out = await api('/api/tasks', 'POST', { agentId: id, title: sug[0] });
            if (out && out.task) created.push(out.task.id);
          } else {
            const a = agentOf(id);
            prev.push({ id: id, status: a ? a.status : 'idle' });
            await api('/api/status', 'POST', { agentId: id, status: 'idle' });
          }
        }
        await window.refresh();
        toast(act === 'task' ? '已批量派活 ' + ids.length + ' 人' : '已置为待命');
        beep('pick');
        batchUndo(act, created, prev);
        multi.clear();
        paintMulti();
      } catch (err) { toast('批量操作失败：' + err.message); }
    });
  }

  function batchUndo(act, taskIds, prevStatuses) {
    const host = document.querySelector('.toasts');
    if (!host) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = (act === 'task' ? '已派 ' + taskIds.length + ' 个任务' : '已置为待命')
      + ' <button class="undo">撤销</button>';
    host.appendChild(el);
    el.querySelector('.undo').onclick = async () => {
      el.remove();
      try {
        if (act === 'task') {
          for (const id of taskIds) await api('/api/tasks/' + id, 'DELETE');
        } else {
          for (const p of prevStatuses) await api('/api/status', 'POST', { agentId: p.id, status: p.status });
        }
        await window.refresh();
        toast('已撤销');
      } catch (e) { toast('撤销失败：' + e.message); }
    };
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, 5000);
  }

  document.addEventListener('click', e => {
    const chip = e.target.closest && e.target.closest('#roster .chip');
    if (!chip) return;
    if (e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      const id = chip.dataset.id;
      if (multi.has(id)) multi.delete(id); else multi.add(id);
      paintMulti();
      beep('tap');
    } else if (multi.size) {
      multi.clear();
      paintMulti();
    }
  }, true);

  /* ============================ 拖到人 / 拖到门 ============================ */
  let dragId = null, dragFrom = null;

  document.addEventListener('pointerdown', e => {
    if (isReadOnly()) { toast('只读账号不能拖拽分配'); return; }
    const c = e.target.closest && e.target.closest('.char');
    if (!c) return;
    dragId = c.dataset.id;
    dragFrom = { x: e.clientX, y: e.clientY };
  });

  document.addEventListener('pointerup', e => {
    const id = dragId;
    if (!id) return;
    dragId = null;
    if (!dragFrom) return;
    const moved = Math.hypot(e.clientX - dragFrom.x, e.clientY - dragFrom.y) > 12;
    dragFrom = null;
    if (!moved) return;
    const under = document.elementFromPoint(e.clientX, e.clientY) || document.body;

    const near = nearestChar(e.clientX, e.clientY, id);
    if (near && !(under.closest && under.closest('#doorFrame'))) {
      assistByDrag(id, near.id);
      return;
    }
    // 门口：用几何距离判断，避免被底部流水条挡住
    const door = document.getElementById('doorFrame');
    if (door) {
      const dr = door.getBoundingClientRect();
      const cx = dr.left + dr.width / 2, cy = dr.top + dr.height / 2;
      const nearDoor = Math.hypot(e.clientX - cx, e.clientY - cy) < Math.max(78, dr.width * 0.7);
      if (nearDoor) { goHome(id); return; }
    }
    if (under.closest('#doorFrame')) goHome(id);
  });

  /* 落点找人：按屏幕距离判断，避免角色被桌子盖住时 elementFromPoint 命中桌子 */
  function nearestChar(x, y, excludeId) {
    let best = null, bd = 1e9;
    (S().agents || []).forEach(a => {
      if (a.id === excludeId) return;
      const el = S().els[a.id];
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (!r.width) return;
      const cx = r.left + r.width / 2, cy = r.top + r.height * 0.55;
      const d = Math.hypot(x - cx, y - cy);
      if (d < bd) { bd = d; best = { id: a.id, d: d }; }
    });
    return bd <= 74 ? best : null;
  }

  async function assistByDrag(helperId, hostId) {
    const helper = agentOf(helperId), host = agentOf(hostId);
    if (!helper || !host || !window.walk) return;
    const seat = host.deskId && window.seatPoint ? window.seatPoint(host.deskId) : null;
    if (!seat) { toast('对方还没有工位'); return; }
    toast(helper.name + ' 去帮 ' + host.name);
    beep('pick');
    try {
      window.say(host, helper.name + '，帮我看下这个。');
      await window.walk(helperId, { x: seat.x + 84, y: seat.y + 8 }, 170);
      await new Promise(r => setTimeout(r, 200));
      window.say(helper, '我看过了，问题不大，按你说的走。');
      await new Promise(r => setTimeout(r, 2200));
      if (window.showBubble) window.showBubble(helper, null);
      const home = helper.deskId ? window.seatPoint(helper.deskId) : null;
      if (home) await window.walk(helperId, home, 170);
    } catch (e) { /* 动画失败不影响数据 */ }
  }

  async function goHome(id) {
    const a = agentOf(id);
    if (!a) return;
    const out = await api('/api/status', 'POST', { agentId: id, status: 'offline' });
    if (out && out.error) { toast(out.error); return; }
    await window.refresh();
    toast(a.name + ' 下班了');
    beep('tap');
  }

  /* ============================ 日志定位 ============================ */
  document.addEventListener('click', e => {
    const item = e.target.closest && e.target.closest('#stageLog .lg-item');
    if (!item) return;
    const text = item.textContent || '';
    const hit = (S().agents || []).find(a => text.includes(a.name));
    const target = hit || agentOf(S().sel);
    if (!target) return;
    const el = S().els[target.id];
    const a = target.deskId ? S().els['desk_' + target.deskId] : null;
    const plate = a && a.front ? a.front.querySelector('.plate') : null;
    if (plate && plate.animate) {
      plate.animate(
        [{ boxShadow: '0 0 0 0 rgba(143,174,43,.75)' }, { boxShadow: '0 0 0 9px rgba(143,174,43,0)' }],
        { duration: 820, easing: 'ease-out' }
      );
    }
    if (el && el.animate) {
      el.animate([{ transform: el.style.transform + ' scale(1)' }, { transform: el.style.transform + ' scale(1.12)' },
        { transform: el.style.transform + ' scale(1)' }], { duration: 520, easing: 'ease-out' });
    }
    window.select && window.select(target.id);
  });

  /* ============================ 快捷键与专注模式 ============================ */
  function toggleFocus(force) {
    const on = typeof force === 'boolean' ? force : !document.body.classList.contains('focus-mode');
    document.body.classList.toggle('focus-mode', on);
    setTimeout(() => window.fitStage && window.fitStage(), 80);
    toast(on ? '专注模式：只留场景（F 退出）' : '已退出专注模式');
  }

  document.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (typing()) return;
    const k = e.key.toLowerCase();

    if (k === 'e') {
      if (document.querySelector('.as-root.on')) return;
      const sel = agentOf(S().sel);
      if (sel && window.paw && window.paw.openAgentSettings) { e.preventDefault(); window.paw.openAgentSettings(sel.id); }
      else toast('先选中一个人');
      return;
    }
    if (k === 'f') { e.preventDefault(); toggleFocus(); return; }
    if (k === 'm') { e.preventDefault(); toggleSound(); return; }
    if (k === 'd') {
      e.preventDefault();
      const b = $('btnTheme');
      if (b) b.click();
      return;
    }
    if (k === 'r') {
      const sel = agentOf(S().sel);
      const failed = (sel && failedTaskOf(sel.id)) || (S().tasks || []).find(t => t.status === 'failed');
      if (failed) { e.preventDefault(); retryTask(failed.id); }
      else toast('没有可重试的失败任务');
      return;
    }
    if (k === 'arrowleft' || k === 'arrowright') {
      const list = S().agents || [];
      if (!list.length) return;
      e.preventDefault();
      const i = list.findIndex(a => a.id === S().sel);
      const next = list[(i + (k === 'arrowright' ? 1 : -1) + list.length) % list.length];
      window.select && window.select(next.id);
      beep('tap');
    }
  });

  /* ============================ 挂载 ============================ */
  function boot() {
    buildSelBar();
    paintMulti();

    /* 每次刷新后重新上色（花名册是整块重绘的） */
    const wrap = fn => {
      if (typeof window[fn] !== 'function') return;
      const orig = window[fn];
      window[fn] = function () {
        const r = orig.apply(this, arguments);
        try { paintMulti(); } catch (e) {}
        return r;
      };
    };
    wrap('renderRoster');
    wrap('renderStatusLine');

    /* 失败/完成侦测挂到状态同步之后 */
    if (typeof window.renderStatusLine === 'function') {
      const orig = window.renderStatusLine;
      window.renderStatusLine = function () {
        const r = orig.apply(this, arguments);
        try { scanTasks(); } catch (e) {}
        return r;
      };
    }

    /* ⋯ 菜单追加：声音 / 专注模式 */
    const menu = document.getElementById('moreMenu');
    if (menu && !menu.querySelector('[data-paw]')) {
      menu.insertAdjacentHTML('beforeend',
        '<div class="sep"></div>' +
        '<button data-paw="sound">声音：' + (soundOn ? '开' : '关') + '</button>' +
        '<button data-paw="focus">专注模式开关（F）</button>' +
        '<button data-paw="notify">桌面通知：' + (notifyOn ? '开' : '关') + '</button>' +
        '<button data-paw="help">快捷键与操作（?）</button>');
      menu.addEventListener('click', e => {
        const b = e.target.closest('[data-paw]');
        if (!b) return;
        if (b.dataset.paw === 'sound') { toggleSound(); b.textContent = '声音：' + (soundOn ? '开' : '关'); }
        if (b.dataset.paw === 'focus') toggleFocus();
        if (b.dataset.paw === 'notify') toggleNotify();
        if (b.dataset.paw === 'help') { menu.classList.remove('on'); window.paw && window.paw.openHelp(); }
        menu.classList.remove('on');
      });
    }

    /* 日志条加可点样式 */
    setInterval(() => {
      qsa('#stageLog .lg-item').forEach(el => el.classList.add('btn'));
    }, 1500);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  /* 暴露给外部（ux.js 的重试按钮改用同一实现） */
  window.paw = window.paw || {};
  window.paw.retryTask = retryTask;
  window.paw.toggleFocus = toggleFocus;
  window.paw.toggleSound = toggleSound;
  window.paw.isSoundOn = () => soundOn;
})();
