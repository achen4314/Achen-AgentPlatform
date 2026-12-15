/* ============================================================
   UX 增强层（加载于 scene.js 之后）
   主题 / 折叠 / KPI / 数字滚动 / 悬浮卡 / 拖拽 / 快捷键 /
   命令面板 / 完成与失败动作 / 空位呼吸 / 失败重试 / 撤销
   ============================================================ */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const qs = s => document.querySelector(s);
  const qsa = s => Array.from(document.querySelectorAll(s));

  /* ---------------- 主题 ---------------- */
  const THEME_KEY = 'paw.theme';
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    try { document.dispatchEvent(new CustomEvent('paw:theme', { detail: t })); } catch (e) {}
    try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
  }
  const saved = (() => { try { return localStorage.getItem(THEME_KEY); } catch (e) { return null; } })();
  const urlTheme = (new URLSearchParams(location.search)).get('theme');
  applyTheme(urlTheme === 'dark' || urlTheme === 'light' ? urlTheme : (saved || 'light'));
  const themeBtn = $('btnTheme');
  if (themeBtn) themeBtn.onclick = () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  };

  /* ---------------- 折叠左栏 ---------------- */
  const mainEl = qs('.main');
  const chatPanel = qs('.chat-panel');
  const foldBtn = $('btnFold');
  const FOLD_KEY = 'paw.fold';
  function setFold(v) {
    if (!mainEl || !chatPanel) return;
    mainEl.classList.toggle('folded', v);
    chatPanel.classList.toggle('closed', v);
    if (foldBtn) foldBtn.textContent = v ? '»' : '«';
    try { localStorage.setItem(FOLD_KEY, v ? '1' : '0'); } catch (e) {}
  }
  if (foldBtn) foldBtn.onclick = () => setFold(!mainEl.classList.contains('folded'));
  try { if (localStorage.getItem(FOLD_KEY) === '1') setFold(true); } catch (e) {}

  /* ---------------- KPI ---------------- */
  function updateKPI() {
    const m = window.S && window.S.metrics;
    if (!m) return;
    const on = (window.S.agents || []).filter(a => a.status && a.status !== 'offline').length;
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set('kOn', on);
    set('kRun', m.flow.running);
    set('kFail', m.flow.failed);
    set('kLoad', m.balance.avg + '%');
    const kp = $('kpFail');
    if (kp) kp.classList.toggle('hot', m.flow.failed > 0);
  }

  /* ---------------- 数字滚动 ---------------- */
  function roll(el) {
    if (!el) return;
    const target = parseInt(el.textContent, 10);
    if (isNaN(target)) return;
    const prev = parseInt(el.dataset.v || String(target), 10);
    if (prev === target) { el.dataset.v = target; return; }
    el.dataset.v = target;
    const t0 = performance.now(), dur = 520;
    function step(t) {
      const p = Math.min(1, (t - t0) / dur);
      el.textContent = Math.round(prev + (target - prev) * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step); else el.textContent = target;
    }
    requestAnimationFrame(step);
  }

  /* ---------------- 挂载钩子 ---------------- */
  const _rsl = window.renderStatusLine;
  window.renderStatusLine = function () {
    _rsl && _rsl();
    updateKPI();
    try { a11yDesks(); } catch (e) {}
    try { fixEmptyCopy(); } catch (e) {}
    try { mountSpark(); } catch (e) {}
  };
  const _sss = window.syncSceneState;
  window.syncSceneState = function () {
    _sss && _sss();
    ['wbDone', 'wbFail', 'wbOn'].forEach(id => roll($(id)));
  };

  /* ---------------- 骨架屏移除 ---------------- */
  const wrap = $('stageWrap');
  let skelTimer = setInterval(() => {
    if (window.S && window.S.agents && window.S.agents.length) {
      wrap && wrap.classList.remove('loading');
      clearInterval(skelTimer);
    }
  }, 300);
  setTimeout(() => wrap && wrap.classList.remove('loading'), 6000);

  /* ---------------- 悬浮卡 ---------------- */
  const tip = document.createElement('div');
  tip.className = 'tip';
  document.body.appendChild(tip);
  let tipHideTimer = null;

  function tipHTML(agent) {
    const m = (window.S.metrics && window.S.metrics.load || []).find(l => l.id === agent.id) || {};
    const t = (window.S.tasks || []).find(x => x.agentId === agent.id && x.status === 'running');
    const q = (window.S.tasks || []).filter(x => x.agentId === agent.id && x.status === 'queued').length;
    const f = (window.S.tasks || []).find(x => x.agentId === agent.id && x.status === 'failed');
    const step = t ? (t.steps || []).find(s => s.status === 'running') : null;
    let h = '<div class="r"><b>' + agent.name + '</b><span>' + (agent.capability || '') + '</span></div>';
    h += '<div class="r"><span>状态</span><b>' + ({ idle: '待命', working: '专注', thinking: '思考', meeting: '会议', break: '休息', offline: '离线' }[agent.status] || agent.status) + '</b></div>';
    h += '<div class="r"><span>负荷</span><b>' + (m.loadPct || 0) + '%（' + (m.capacity || 3) + '）' + (q ? ' +' + q + '排队' : '') + '</b></div>';
    if (t) h += '<div class="r"><span>当前</span><b>' + (step ? step.label : t.title) + '</b></div>';
    h += '<div class="bar"><i style="width:' + (t ? t.pct : 0) + '%"></i></div>';
    if (f) h += '<div style="margin-top:7px"><button class="undo" data-retry="' + f.id + '" style="padding:3px 9px;border-radius:99px;background:#e5484d;color:#fff;font-size:10.5px;font-weight:700">重试失败任务</button></div>';
    return h;
  }

  function showTip(deskEl, x, y) {
    const code = deskEl.dataset.desk;
    const agent = (window.S.agents || []).find(a => a.deskId === code);
    if (!agent) {
      tip.innerHTML = '<div class="r"><b>' + code + '</b><span>空位</span></div><div style="color:rgba(255,255,255,.6);margin-top:3px">点击或拖人过来分配</div>';
    } else {
      tip.innerHTML = tipHTML(agent);
    }
    tip.classList.add('on');
    const w = 240, h = tip.offsetHeight || 120;
    tip.style.left = Math.min(window.innerWidth - w - 12, x + 14) + 'px';
    tip.style.top = Math.max(8, Math.min(window.innerHeight - h - 12, y + 14)) + 'px';
  }
  function hideTip() { tip.classList.remove('on'); }

  document.addEventListener('pointermove', e => {
    const desk = e.target.closest && e.target.closest('.desk-front');
    if (desk) {
      clearTimeout(tipHideTimer);
      showTip(desk, e.clientX, e.clientY);
    } else if (!e.target.closest || !e.target.closest('.tip')) {
      tipHideTimer = setTimeout(hideTip, 220);
    }
  }, true);
  tip.addEventListener('pointerenter', () => clearTimeout(tipHideTimer));
  tip.addEventListener('pointerleave', () => { tipHideTimer = setTimeout(hideTip, 180); });
  tip.addEventListener('click', async e => {
    const b = e.target.closest('[data-retry]');
    if (!b) return;
    tip.innerHTML = '<div style="padding:2px 0">正在重试…</div>';
    if (window.paw && window.paw.retryTask) await window.paw.retryTask(b.dataset.retry);
    else await window.api('/api/tasks/' + b.dataset.retry + '/retry', 'POST');
    await window.refresh();
    hideTip();
  });

  /* ---------------- 拖拽分配 ---------------- */
  let drag = null, ghost = null, moved = false;
  document.addEventListener('pointerdown', e => {
    const el = e.target.closest && e.target.closest('.char');
    if (!el) return;
    drag = { id: el.dataset.id, x: e.clientX, y: e.clientY, started: false };
    moved = false;
  });
  document.addEventListener('pointermove', e => {
    if (!drag) return;
    if (!drag.started) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
      drag.started = true; moved = true;
      const agent = (window.S.agents || []).find(a => a.id === drag.id);
      if (!agent) return;
      ghost = document.createElement('div');
      ghost.className = 'ghost';
      ghost.innerHTML = window.avatarHTML(agent, 'gh', 72);
      document.body.appendChild(ghost);
      const real = window.S.els[drag.id];
      if (real) real.classList.add('dragging');
    }
    if (ghost) { ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px'; }
  });
  document.addEventListener('pointerup', async e => {
    if (drag && drag.started) {
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const desk = under && under.closest ? under.closest('.desk-front') : null;
      qsa('.desk-front.drop-ok').forEach(d => d.classList.remove('drop-ok'));
      if (desk) await dropTo(drag.id, desk.dataset.desk);
      if (ghost) ghost.remove();
      ghost = null;
      const real = window.S.els[drag.id];
      if (real) real.classList.remove('dragging');
      setTimeout(() => { drag = null; moved = false; }, 60);
    } else {
      drag = null;
    }
  });
  document.addEventListener('pointerover', e => {
    if (!drag || !drag.started) return;
    const desk = e.target.closest && e.target.closest('.desk-front');
    qsa('.desk-front.drop-ok').forEach(d => d.classList.toggle('drop-ok', d === desk));
  });

  async function dropTo(agentId, code) {
    const agent = (window.S.agents || []).find(a => a.id === agentId);
    if (!agent) return;
    const prev = agent.deskId;
    if (prev === code) return;
    const out = await window.api('/api/assign', 'POST', { agentId, deskId: code });
    if (out.error) { window.toast && window.toast(out.error); return; }
    const seat = window.seatPoint(code);
    if (seat) await window.walk(agentId, seat);
    await window.refresh();
    window.logEvent && window.logEvent('assign', agent.name + ' 拖到 ' + code + ' 工位');
    undoToast(agentId, prev, code);
  }

  /* ---------------- 撤销 ---------------- */
  let undoState = null;
  function undoToast(agentId, prevDesk, newDesk) {
    undoState = { agentId, prevDesk };
    const host = document.querySelector('.toasts');
    if (!host) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = '已安排工位 <button class="undo">撤销</button>';
    host.appendChild(el);
    el.querySelector('.undo').onclick = async () => {
      el.remove();
      await window.api('/api/assign', 'POST', { agentId: undoState.agentId, deskId: undoState.prevDesk });
      await window.refresh();
    };
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, 3600);
  }

  /* ---------------- 空位呼吸提示 ---------------- */
  const _select = window.select;
  window.select = function (id) {
    _select && _select(id);
    const agent = (window.S.agents || []).find(a => a.id === id);
    if (!agent || agent.deskId) return;
    Object.keys(window.S.els).forEach(k => {
      if (!k.startsWith('desk_')) return;
      const code = k.slice(5);
      if ((window.S.agents || []).some(a => a.deskId === code)) return;
      const holder = window.S.els[k];
      if (holder && holder.front) {
        holder.front.classList.add('breath');
        setTimeout(() => holder.front.classList.remove('breath'), 2600);
      }
    });
  };

  /* ---------------- 完成 / 失败 动作 ---------------- */
  const seenDone = new Set(), seenFail = new Set();
  setInterval(() => {
    (window.S.tasks || []).forEach(t => {
      const el = window.S.els[t.agentId];
      if (!el) return;
      if (t.status === 'done' && !seenDone.has(t.id)) {
        seenDone.add(t.id);
        el.classList.add('done-jump');
        setTimeout(() => el.classList.remove('done-jump'), 700);
      }
      if (t.status === 'failed' && !seenFail.has(t.id)) {
        seenFail.add(t.id);
        el.classList.add('fail-shake');
        setTimeout(() => el.classList.remove('fail-shake'), 600);
        const a = (window.S.agents || []).find(x => x.id === t.agentId);
        if (a) window.say(a, '这一步没过：' + (t.title || '') + '，等你决定要不要重试。');
      }
    });
  }, 1100);

  /* ---------------- 快捷键 ---------------- */
  document.addEventListener('keydown', e => {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea';

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault(); openPalette(); return;
    }
    if (e.key === 'Escape') { closePalette(); return; }
    if (typing) return;

    if (e.key === '/') { e.preventDefault(); const ta = $('ask'); if (ta) ta.focus(); return; }
    if (/^[1-9]$/.test(e.key)) {
      const list = (window.S.agents || []).slice(0, 9);
      const a = list[Number(e.key) - 1];
      if (a) { e.preventDefault(); window.select(a.id); }
      return;
    }
    if (e.key === 'Tab' && document.activeElement === document.body) {
      const list = window.S.agents || [];
      if (!list.length) return;
      e.preventDefault();
      const i = list.findIndex(a => a.id === window.S.sel);
      const next = list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length];
      window.select(next.id);
      return;
    }
    if (e.key === ' ' && document.activeElement === document.body) {
      const a = (window.S.agents || []).find(x => x.id === window.S.sel);
      if (!a) return;
      e.preventDefault();
      const sug = (window.TASK_SUGGEST || {})[a.capability] || ['处理一个临时任务'];
      window.api('/api/tasks', 'POST', { agentId: a.id, title: sug[0] }).then(() => window.refresh());
    }
  });

  /* ---------------- 命令面板 ---------------- */
  let cmdEl = null, cmdIdx = 0, cmdItems = [];
  function buildItems() {
    const out = [];
    (window.S.agents || []).forEach(a => out.push({
      k: '人', t: a.name + ' · ' + (a.capability || ''), d: a.deskId ? '工位 ' + a.deskId : '未分配工位',
      run: () => window.select(a.id)
    }));
    Object.keys(window.S.els).filter(k => k.startsWith('desk_')).forEach(k => {
      const code = k.slice(5);
      const occ = (window.S.agents || []).find(a => a.deskId === code);
      out.push({
        k: '桌', t: code + (occ ? ' · ' + occ.name : ' · 空位'), d: occ ? '点击选中该员工' : '把当前选中的人放这',
        run: async () => {
          if (!window.S.sel) return;
          await window.api('/api/assign', 'POST', { agentId: window.S.sel, deskId: code });
          await window.refresh();
        }
      });
    });
    out.push({ k: '动作', t: '全员上班', d: '把所有 Agent 置为专注', run: () => $('btnAll') && $('btnAll').click() });
    out.push({ k: '动作', t: '全员摸鱼', d: '全部回到待命', run: () => $('btnIdle') && $('btnIdle').click() });
    out.push({ k: '动作', t: '切换明暗主题', d: '当前：' + (document.documentElement.dataset.theme || 'light'), run: () => themeBtn && themeBtn.click() });
    return out;
  }
  function openPalette() {
    if (cmdEl) return;
    cmdItems = buildItems(); cmdIdx = 0;
    cmdEl = document.createElement('div');
    cmdEl.className = 'cmdk';
    cmdEl.innerHTML = '<div class="cmdk-box"><input class="cmdk-in" placeholder="搜人 / 搜工位 / 执行动作…"><div class="cmdk-list"></div></div>';
    document.body.appendChild(cmdEl);
    const input = cmdEl.querySelector('.cmdk-in');
    const list = cmdEl.querySelector('.cmdk-list');
    const draw = () => {
      list.innerHTML = cmdItems.map((it, i) =>
        '<button class="cmdk-item ' + (i === cmdIdx ? 'on' : '') + '" data-i="' + i + '"><span class="k">' + it.k + '</span><div><div class="t">' + it.t + '</div><div class="d">' + it.d + '</div></div></button>'
      ).join('') || '<div style="padding:14px;color:#7d8996;font-size:12px">没有匹配项</div>';
    };
    const filter = q => {
      const all = buildItems();
      cmdItems = q ? all.filter(x => (x.t + x.d).toLowerCase().includes(q.toLowerCase())) : all;
      cmdIdx = 0; draw();
    };
    draw();
    input.oninput = () => filter(input.value);
    input.onkeydown = e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); cmdIdx = Math.min(cmdItems.length - 1, cmdIdx + 1); draw(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); cmdIdx = Math.max(0, cmdIdx - 1); draw(); }
      if (e.key === 'Enter') { e.preventDefault(); runCmd(); }
    };
    list.onclick = e => {
      const b = e.target.closest('[data-i]');
      if (b) { cmdIdx = Number(b.dataset.i); runCmd(); }
    };
    cmdEl.onclick = e => { if (e.target === cmdEl) closePalette(); };
    input.focus();
  }
  async function runCmd() {
    const it = cmdItems[cmdIdx];
    closePalette();
    if (it && it.run) await it.run();
  }
  function closePalette() { if (cmdEl) { cmdEl.remove(); cmdEl = null; } }


  /* ---------------- 顶栏「更多」菜单 ---------------- */
  const moreBtn = $('btnMore'), moreMenu = $('moreMenu');
  if (moreBtn && moreMenu) {
    moreBtn.onclick = e => {
      e.stopPropagation();
      const on = moreMenu.classList.toggle('on');
      moreBtn.setAttribute('aria-expanded', on ? 'true' : 'false');
    };
    document.addEventListener('click', e => {
      if (!moreMenu.contains(e.target) && !moreBtn.contains(e.target)) {
        moreMenu.classList.remove('on');
        moreBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  /* ---------------- 移动端分栏 ---------------- */
  const mTabs = $('mTabs');
  const logEl = $('stageLog');
  function relocateLog(mobile) {
    if (!logEl) return;
    const host = mobile ? mainEl : $('stageWrap');
    if (host && logEl.parentElement !== host) host.appendChild(logEl);
    logEl.classList.toggle('moved', !!mobile);
  }
  function setMobileView(v) {
    document.body.dataset.mv = v;
    relocateLog(true);
    if (mTabs) qsa('#mTabs button').forEach(b => b.classList.toggle('on', b.dataset.mv === v));
    if (v === 'scene') setTimeout(() => window.fitStage && window.fitStage(), 50);
  }
  if (mTabs) {
    mTabs.onclick = e => { const b = e.target.closest('[data-mv]'); if (b) setMobileView(b.dataset.mv); };
    if (window.innerWidth <= 1060) setMobileView('scene');
    else relocateLog(false);
  }
  const mvParam = (new URLSearchParams(location.search)).get('mv');
  if (mvParam === 'scene' || mvParam === 'chat' || mvParam === 'panel') {
    setTimeout(function () { setMobileView(mvParam); }, 30);
  }
  window.addEventListener('resize', () => {
    if (window.innerWidth > 1060) relocateLog(false);
    else relocateLog(true);
  });

  /* ---------------- 无障碍：工位可聚焦操作 ---------------- */
  function a11yDesks() {
    qsa('.desk-front .hit').forEach(el => {
      const code = el.dataset.desk;
      if (!code) return;
      if (!el.hasAttribute('tabindex')) { el.setAttribute('tabindex', '0'); el.setAttribute('role', 'button'); }
      const occ = (window.S.agents || []).find(a => a.deskId === code);
      el.setAttribute('aria-label', code + (occ ? '，' + occ.name + '，' + (occ.capability || '') : '，空位，可分配'));
    });
  }
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const hit = e.target.closest && e.target.closest('.desk-front .hit');
    if (!hit) return;
    e.preventDefault(); e.stopPropagation();
    const code = hit.dataset.desk;
    if (window.S.sel) dropTo(window.S.sel, code);
    else { const occ = (window.S.agents || []).find(a => a.deskId === code); if (occ) window.select(occ.id); }
  }, true);
  document.addEventListener('focusin', e => {
    const hit = e.target.closest && e.target.closest('.desk-front .hit');
    if (!hit) return;
    const r = hit.getBoundingClientRect();
    clearTimeout(tipHideTimer);
    showTip(hit.closest('.desk-front'), r.left + r.width / 2, r.top);
  });
  document.addEventListener('focusout', e => {
    if (e.target.closest && e.target.closest('.desk-front .hit')) tipHideTimer = setTimeout(hideTip, 200);
  });

  /* ---------------- 屏幕阅读器播报 ---------------- */
  const liveEl = document.createElement('div');
  liveEl.id = 'a11yLive';
  liveEl.setAttribute('role', 'status');
  liveEl.setAttribute('aria-live', 'polite');
  liveEl.setAttribute('aria-atomic', 'true');
  liveEl.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap';
  document.body.appendChild(liveEl);
  let lastEvtId = '';
  function announce() {
    const ev = (window.S.events || [])[0];
    if (!ev || ev.id === lastEvtId) return;
    lastEvtId = ev.id;
    liveEl.textContent = ev.text;
  }

  /* ---------------- 近 30 分钟任务量 ---------------- */
  function mountSpark() {
    const host = $('mgmt');
    if (!host) return;
    const old = host.querySelector('[data-mg-spark]');
    const buckets = new Array(6).fill(0);
    const now = Date.now();
    (window.S.events || []).forEach(ev => {
      const t = new Date(ev.at).getTime();
      const d = now - t;
      if (d < 0 || d > 30 * 60000) return;
      const i = 5 - Math.min(5, Math.floor(d / 300000));
      buckets[i]++;
    });
    const max = Math.max(1, ...buckets);
    const w = 100, gap = 2, bw = (w - gap * 5) / 6;
    const bars = buckets.map((v, i) => {
      const hh = v ? Math.max(2, Math.round(v / max * 16)) : 1;
      const x = i * (bw + gap), y = 18 - hh;
      const on = i === 5;
      return '<rect x="' + x.toFixed(1) + '" y="' + y + '" width="' + bw.toFixed(1) + '" height="' + hh +
        '" rx="1" fill="' + (on ? '#8FAE2B' : (v ? 'rgba(143,174,43,.42)' : 'rgba(125,137,150,.2)')) + '"/>';
    }).join('');
    const total = buckets.reduce((a, b) => a + b, 0);
    if (!total) {
      const empty = '<div class="mg-h" style="margin-top:2px">近 30 分钟操作<span class="sp"></span>0 条</div>' +
        '<div class="mg-occ" style="justify-content:flex-start">这段时间还没有操作，派一个活就有了</div>';
      if (old) old.outerHTML = '<div data-mg-spark>' + empty + '</div>';
      else host.insertAdjacentHTML('beforeend', '<div data-mg-spark>' + empty + '</div>');
      announce();
      return;
    }
    const html = '<div data-mg-spark><div class="mg-h" style="margin-top:2px">近 30 分钟操作<span class="sp"></span>' + total + ' 条</div>' +
      '<svg class="mg-spark" viewBox="0 0 100 20" preserveAspectRatio="none" aria-label="近 30 分钟操作量趋势">' + bars + '</svg></div>';
    if (old) old.outerHTML = html;
    else host.insertAdjacentHTML('beforeend', html);
    announce();
  }

  function fixEmptyCopy() {
    const box = document.querySelector('#insp .empty-insp');
    if (!box) return;
    const span = box.querySelector('.empty-copy') || box.querySelector('div > span') || box.querySelector('span:not(.paw)');
    if (!span) return;
    const want = window.innerWidth <= 1060 ? '从上方花名册点一位 Agent' : '从左侧点一位 Agent';
    span.innerHTML = want + '<br>它会跑到你指定的工位开始干活';
  }

  /* 首次进入的引导 */
  setTimeout(() => {
    if (!window.S || !window.S.agents.length) return;
    const tipEl = document.createElement('div');
    tipEl.className = 'toast';
    tipEl.innerHTML = '拖人上工位 · 右键菜单 · 双击改名 · F 专注 · ⌘K 搜索';
    const host = document.querySelector('.toasts');
    if (host) { host.appendChild(tipEl); setTimeout(() => tipEl.remove(), 4200); }
  }, 1500);
})();
