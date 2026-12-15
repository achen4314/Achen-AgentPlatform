/* ============================================================
   SSP Office · 可观测层（P0）
   任务 Trace 抽屉 / 快捷键帮助 / 首次引导
   只读 window.S 与既有 DOM，不改业务逻辑
   ============================================================ */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const S = () => window.S || { tasks: [], agents: [] };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const STATUS = {
    running: { txt: '执行中', cls: 'run' },
    queued: { txt: '排队中', cls: 'queue' },
    done: { txt: '已完成', cls: 'done' },
    failed: { txt: '失败', cls: 'fail' }
  };

  const fmtMs = ms => {
    if (!ms || ms < 0) return '—';
    return ms < 1000 ? Math.round(ms) + 'ms' : (ms / 1000).toFixed(1) + 's';
  };
  const clock = iso => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d)) return '—';
    const p = n => String(n).padStart(2, '0');
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  };

  /* ============================ DOM ============================ */
  let root = null, panel = null;

  function ensure() {
    if (root) return;
    root = document.createElement('div');
    root.className = 'trace';
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML =
      '<div class="trace-mask" data-close="1"></div>' +
      '<aside class="trace-panel" role="dialog" aria-modal="true" aria-label="任务执行详情">' +
      '  <header class="trace-head"><div><b class="trace-title">任务详情</b><span class="trace-sub"></span></div>' +
      '    <button class="trace-x" data-close="1" aria-label="关闭">✕</button></header>' +
      '  <div class="trace-meta"></div>' +
      '  <div class="trace-body"></div>' +
      '  <footer class="trace-foot"></footer>' +
      '</aside>';
    document.body.appendChild(root);
    panel = root.querySelector('.trace-panel');
    root.addEventListener('click', e => {
      if (e.target.closest('[data-close]')) closeTrace();
      const r = e.target.closest('[data-act="retry"]');
      if (r) {
        const id = r.dataset.id;
        if (window.paw && window.paw.retryTask) window.paw.retryTask(id).then(() => setTimeout(() => openTrace(id), 400));
        closeTrace();
      }
    });
  }

  function openTrace(taskId) {
    const t = (S().tasks || []).find(x => x.id === taskId);
    if (!t) { window.toast && window.toast('这条任务已经不在缓存里了'); return; }
    ensure();
    render(t);
    root.classList.add('on');
    root.setAttribute('aria-hidden', 'false');
  }

  function closeTrace() {
    if (!root) return;
    root.classList.remove('on');
    root.setAttribute('aria-hidden', 'true');
  }

  function render(t) {
    const st = STATUS[t.status] || STATUS.running;
    const agent = (S().agents || []).find(a => a.id === t.agentId) || {};
    const start = t.createdAt ? new Date(t.createdAt).getTime() : null;
    const endIso = t.doneAt || t.failAt;
    const end = endIso ? new Date(endIso).getTime() : null;
    const elapsed = start && end ? end - start : (start ? Date.now() - start : 0);

    root.querySelector('.trace-title').textContent = t.title || '未命名任务';
    root.querySelector('.trace-sub').textContent = (t.teamName && t.participants && t.participants.length > 1)
      ? t.teamName + ' · ' + (t.capability || '')
      : (agent.name || t.agentName || '') + ' · ' + (t.capability || agent.capability || '');

    const steps = t.steps || [];
    const maxMs = Math.max.apply(null, steps.map(s => s.ms || 0).concat([1]));
    const doneN = steps.filter(s => s.status === 'done').length;

    root.querySelector('.trace-meta').innerHTML =
      '<span class="pill-st ' + st.cls + '">' + st.txt + '</span>' +
      '<span>步骤 <b>' + doneN + '/' + steps.length + '</b></span>' +
      '<span>耗时 <b>' + fmtMs(elapsed) + '</b></span>' +
      '<span>开始 <b>' + clock(t.createdAt) + '</b></span>';

    const rows = steps.map((s, i) => {
      const prev = steps[i - 1];
      const hand = prev && s.seg !== undefined && prev.seg !== undefined && s.seg !== prev.seg
        ? '<div class="tr-hand"><span>交接</span><i></i>' + esc(prev.assigneeName || '') + ' → ' + esc(s.assigneeName || '') + '</div>'
        : '';
      const cls = s.status === 'done' ? 'done' : s.status === 'failed' ? 'fail' : s.status === 'running' ? 'run' : 'wait';
      const icon = s.status === 'done' ? '✓' : s.status === 'failed' ? '✕' : s.status === 'running' ? '▸' : '·';
      const w = Math.max(4, Math.round((s.ms || 0) / maxMs * 100));
      return hand + '<div class="tr-step ' + cls + '">' +
        '<span class="tr-dot">' + icon + '</span>' +
        '<div class="tr-main">' +
        '  <div class="tr-line"><b>' + (i + 1) + '. ' + esc(s.label) + '</b>' +
        '    <span class="tr-who">' + (s.assigneeName ? esc(s.assigneeName) : '') + '</span>' +
        '    <span class="tr-ms">' + (s.ms ? fmtMs(s.ms) : (s.status === 'running' ? '进行中' : '—')) + '</span></div>' +
        (s.detail ? '<div class="tr-detail">' + esc(s.detail) + '</div>' : '') +
        '  <div class="tr-bar"><i style="width:' + w + '%"></i></div>' +
        '</div></div>';
    }).join('') || '<div class="tr-empty">这个任务没有步骤记录</div>';

    const failNote = t.status === 'failed' && t.failReason
      ? '<div class="tr-failnote">失败原因：' + esc(t.failReason) + '</div>' : '';

    root.querySelector('.trace-body').innerHTML = failNote + rows;

    root.querySelector('.trace-foot').innerHTML =
      (t.status === 'failed' ? '<button class="tr-btn main" data-act="retry" data-id="' + t.id + '">重试这个任务</button>' : '') +
      '<button class="tr-btn" data-close="1">关闭</button>';
  }

  /* ============================ 快捷键帮助 ============================ */
  const KEYS = [
    ['1 – 9', '选中第 N 个人'], ['Tab / ← →', '轮换选中'],
    ['E', '打开选中 Agent 的档案与设置'],
    ['Space', '给选中的人派活'], ['/', '聚焦输入框'],
    ['F', '专注模式（只留场景）'], ['R', '重试失败任务'],
    ['D', '切换明暗'], ['M', '开关声音'],
    ['⌘K', '命令面板'], ['?', '打开这份帮助'],
    ['Esc', '关闭浮层']
  ];
  const MOUSE = [
    ['右键工位 / 角色', '派任务、Agent 设置、下班、重试'],
    ['双击名牌', '打开 Agent 的档案与设置'],
    ['拖角色到人身上', '发起协作'],
    ['拖角色到门口', '让 TA 下班'],
    ['Shift + 点花名册', '多选批量派活'],
    ['点任务卡「详情」', '查看每一步的执行记录']
  ];

  let helpEl = null;
  function openHelp() {
    closeHelp();
    helpEl = document.createElement('div');
    helpEl.className = 'help';
    helpEl.innerHTML =
      '<div class="help-mask" data-close="1"></div>' +
      '<div class="help-box" role="dialog" aria-label="快捷键与操作">' +
      '  <header><b>快捷键与操作</b><button data-close="1" aria-label="关闭">✕</button></header>' +
      '  <div class="help-cols">' +
      '    <div><h5>键盘</h5>' + KEYS.map(k => '<div class="help-row"><kbd>' + k[0] + '</kbd><span>' + k[1] + '</span></div>').join('') + '</div>' +
      '    <div><h5>鼠标</h5>' + MOUSE.map(k => '<div class="help-row"><kbd class="wide">' + k[0] + '</kbd><span>' + k[1] + '</span></div>').join('') + '</div>' +
      '  </div>' +
      '  <footer>按 <kbd>?</kbd> 或 <kbd>Esc</kbd> 关闭</footer>' +
      '</div>';
    document.body.appendChild(helpEl);
    helpEl.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeHelp(); });
  }
  function closeHelp() { if (helpEl) { helpEl.remove(); helpEl = null; } }

  /* ============================ 首次引导 ============================ */
  const TOUR = [
    { sel: '#roster', text: '这里是团队。点一个人选中他，Shift 可以多选。' },
    { sel: '#stageWrap', text: '场景里右键工位能派活，拖人过去是协作，拖到门口是下班。' },
    { sel: '.composer', text: '这里写下你要解决的事，主管会拆给对应的人。' }
  ];

  let tourIdx = 0, tourEl = null, ringEl = null;

  function startTour(force) {
    let done = false;
    try { done = localStorage.getItem('ssp.tour') === '1'; } catch (e) {}
    if (done && !force) return;
    tourIdx = 0;
    drawTour();
  }

  function drawTour() {
    stopTour(true);
    const step = TOUR[tourIdx];
    if (!step) return stopTour();
    const target = document.querySelector(step.sel);
    if (!target) return stopTour();
    const r = target.getBoundingClientRect();

    ringEl = document.createElement('div');
    ringEl.className = 'tour-ring';
    ringEl.style.cssText = 'left:' + (r.left - 6) + 'px;top:' + (r.top - 6) + 'px;width:' + (r.width + 12) + 'px;height:' + (r.height + 12) + 'px';
    document.body.appendChild(ringEl);

    tourEl = document.createElement('div');
    tourEl.className = 'tour-box';
    const below = r.bottom + 14;
    const top = Math.min(window.innerHeight - 130, below);
    tourEl.style.cssText = 'left:' + Math.max(12, Math.min(window.innerWidth - 300, r.left)) + 'px;top:' + top + 'px';
    tourEl.innerHTML =
      '<div class="tour-txt">' + esc(step.text) + '</div>' +
      '<div class="tour-acts"><span class="tour-idx">' + (tourIdx + 1) + ' / ' + TOUR.length + '</span>' +
      '<button data-t="skip">跳过</button><button class="main" data-t="next">' + (tourIdx === TOUR.length - 1 ? '开始用' : '下一步') + '</button></div>';
    document.body.appendChild(tourEl);
    tourEl.addEventListener('click', e => {
      const b = e.target.closest('[data-t]');
      if (!b) return;
      if (b.dataset.t === 'skip') return stopTour();
      tourIdx++;
      if (tourIdx >= TOUR.length) return stopTour();
      drawTour();
    });
  }

  function stopTour(silent) {
    if (ringEl) { ringEl.remove(); ringEl = null; }
    if (tourEl) { tourEl.remove(); tourEl = null; }
    if (!silent) {
      try { localStorage.setItem('ssp.tour', '1'); } catch (e) {}
      window.toast && window.toast('随时按 ? 查看全部操作');
    }
  }

  /* ============================ 事件 ============================ */
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-detail]');
    if (!b) return;
    e.stopPropagation();
    openTrace(b.dataset.detail);
  }, true);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeTrace(); closeHelp(); return; }
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;
    if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
      e.preventDefault();
      helpEl ? closeHelp() : openHelp();
    }
  });

  window.addEventListener('resize', () => { if (tourEl) drawTour(); });

  window.paw = window.paw || {};
  window.paw.openTrace = openTrace;
  window.paw.openHelp = openHelp;
  window.paw.startTour = startTour;

  setTimeout(() => startTour(), 2200);
})();
