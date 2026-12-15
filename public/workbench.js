/* Achen Workbench · 学员端（vanilla JS，无构建） */
(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const attr = (s) => esc(s).replace(/'/g, '&#39;');
  const S = {
    me: null, ws: null, data: null, view: 'home', authMode: 'login',
    run: null, runId: null, runTimer: null, draft: '', readError: '', savingPlan: false,
    admin: null, adminBusy: false, knowledge: null, knowledgeQ: '',
    agents: null, selected: '', models: [], sceneError: false, paused: matchMedia('(prefers-reduced-motion: reduce)').matches,
    routeId: '', lastSync: null, seenRun: null
  };

  const GOAL = { strength: '力量', hypertrophy: '增肌', fat_loss: '减脂', general: '体能', running: '跑步' };
  const LEVEL = { beginner: '新手', intermediate: '中级', advanced: '进阶' };
  const EQUIP = { barbell: '杠铃', rack: '深蹲架', bench: '卧推凳', dumbbell: '哑铃', machine: '固定器械', cable: '绳索', bodyweight: '自重', treadmill: '跑步机' };
  const INJURY = { knee: '膝', low_back: '腰', shoulder: '肩', wrist: '腕', ankle: '踝' };
  const ROLE = { owner: '管理员', developer: '开发者', member: '学员', viewer: '只读' };
  const STATUS = { completed: '已完成', running: '进行中', failed: '失败', cancelled: '已取消', queued: '排队中' };
  const canTrain = () => ['owner', 'developer', 'member'].includes(S.me?.role);
  const busy = () => ['queued', 'running', 'cancelling'].includes(S.run?.status);
  const paths = {
    home: 'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-8H9v8H4a1 1 0 0 1-1-1Z',
    plans: 'M3 5h18v16H3zM3 10h18M7 3v4m10-4v4M8 15l2.5 2.5L16 13',
    history: 'M3 12a9 9 0 1 0 2-5M3 3v5h5m4-1v5l3 2',
    knowledge: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5Q16 3 12 6v14',
    me: 'M16 8a4 4 0 1 0-8 0 4 4 0 0 0 8 0ZM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
    studio: 'M3 6h18v14H3zM12 6V3M8 11v2m8-2v2m-6 3h4M1 11v4m22-4v4',
    out: 'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5'
  };
  function icon(key) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + paths[key] + '"/></svg>';
  }
  document.querySelectorAll('.nav-item,.tab,[data-icon]').forEach(b => {
    b.insertAdjacentHTML('afterbegin', icon(b.dataset.icon || b.dataset.view));
  });

  async function api(path, method = 'GET', body) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(path, {...opts, cache: 'no-store'});
    let data = {};
    try { data = await res.json(); } catch (e) { /* empty */ }
    if (!res.ok) {
      const err = new Error(data.error || ('请求失败（' + res.status + '）'));
      err.status = res.status;
      if (res.status === 401 && S.me && !path.includes('/auth/')) location.reload();
      throw err;
    }
    return data;
  }

  function toast(msg, bad) {
    const el = $('#toast');
    // 原生对话框在浏览器顶层，打卡失败和复制结果也要在顶层可见。
    ($('#modalRoot').open ? $('#modalRoot') : document.body).append(el);
    el.textContent = String(msg || '');
    el.className = 'toast on' + (bad ? ' bad' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.className = 'toast'; }, 2600);
  }

  function fmt(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function todayLabel() {
    return new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  }

  function nameOf() {
    return (S.data && S.data.profile && S.data.profile.displayName) || (S.me && S.me.name) || '同学';
  }

  function initial() {
    return String(nameOf()).slice(0, 1).toUpperCase();
  }

  function nextStep(task) {
    if (!task || !Array.isArray(task.steps)) return null;
    return task.steps.find(s => s.id === task.currentStep?.id) ||
      task.steps.find(s => s.status === 'doing' || s.status === 'pending') || null;
  }

  function firstTask() {
    const tasks = (S.data && S.data.tasks) || [];
    return tasks.find(t => t.status !== 'completed' && nextStep(t)) || tasks[0] || null;
  }

  /* ------------------------------ auth ------------------------------ */
  function showAuth(msg) {
    $('#bootStatus').hidden = true;
    $('#appView').hidden = true;
    $('#authView').hidden = false;
    $('#authMsg').textContent = msg || '';
    const q = new URLSearchParams(location.search);
    if (q.get('invite')) {
      $('#regInvite').value = q.get('invite');
      history.replaceState(null, '', location.pathname + location.hash);
      setAuthTab('register');
    }
  }

  function setAuthTab(mode) {
    /* 三个页签都要各自可达：早先只区分 register/login，
       导致点「忘记密码」时 authMode 被压成 login，重置表单永远不显示。 */
    S.authMode = ['login', 'register', 'reset'].includes(mode) ? mode : 'login';
    document.querySelectorAll('[data-auth-tab]').forEach(b => {
      const selected = b.dataset.authTab === S.authMode;
      b.classList.toggle('on', selected);
      b.setAttribute('aria-selected', String(selected));
    });
    $('#loginForm').hidden = S.authMode !== 'login';
    $('#registerForm').hidden = S.authMode !== 'register';
    $('#resetForm').hidden = S.authMode !== 'reset';
    $('#authMsg').textContent = '';
    $('#authMsg').style.color = 'var(--red)';
  }

  function showApp() {
    $('#bootStatus').hidden = true;
    $('#authView').hidden = true;
    $('#appView').hidden = false;
  }

  async function login(e) {
    e.preventDefault();
    const btn = $('#loginBtn');
    const email = $('#loginEmail').value.trim();
    const password = $('#loginPassword').value;
    if (!email || !password) return;
    btn.disabled = true; btn.textContent = '登录中…';
    try {
      await api('/api/marvis/auth/login', 'POST', { email, password });
      e.target.reset();
      await boot();
    } catch (err) {
      $('#authMsg').style.color = 'var(--red)';
      $('#authMsg').textContent = err.message;
    } finally {
      btn.disabled = false; btn.textContent = '进入工作台';
    }
  }

  async function register(e) {
    e.preventDefault();
    const btn = $('#registerBtn');
    const payload = {
      inviteCode: $('#regInvite').value.trim(),
      name: $('#regName').value.trim(),
      email: $('#regEmail').value.trim(),
      password: $('#regPassword').value
    };
    btn.disabled = true; btn.textContent = '创建中…';
    try {
      await api('/api/marvis/auth/register', 'POST', payload);
      e.target.reset();
      await boot();
    } catch (err) {
      $('#authMsg').style.color = 'var(--red)';
      $('#authMsg').textContent = err.message;
    } finally {
      btn.disabled = false; btn.textContent = '创建账号';
    }
  }

  async function resetPassword(e) {
    e.preventDefault();
    const btn = $('#resetBtn');
    if (btn.disabled) return;                       // 防连点重复提交
    const email = $('#resetEmail').value.trim();
    const code = $('#resetCode').value.trim();
    const password = $('#resetPassword').value;
    if (!email) return toast('填一下注册邮箱', true);
    if (!code) return toast('填一下重置码（由管理员生成，30 分钟内有效）', true);
    if (String(password).length < 8) return toast('新密码至少 8 位', true);
    btn.disabled = true; btn.textContent = '提交中…';
    try {
      await api('/api/marvis/auth/reset', 'POST', { email, code, password });
      e.target.reset();
      $('#loginEmail').value = email;
      setAuthTab('login');
      /* setAuthTab 会清空提示文案，所以要在切页之后再写状态信息 */
      $('#authMsg').textContent = '密码已更新，请用新密码登录';
      $('#authMsg').style.color = 'var(--green)';
      const pw = $('#loginPassword');
      if (pw) { pw.value = ''; pw.focus(); }
    } catch (err) {
      $('#authMsg').style.color = 'var(--red)';
      $('#authMsg').textContent = err.message;
    } finally {
      btn.disabled = false; btn.textContent = '设置新密码';
    }
  }

  async function logout() {
    try {
      await api('/api/marvis/auth/logout', 'POST', {});
      clearTimeout(S.runTimer);
      // 不能只改片段，退出后需移除当前页的训练记录、成员信息与未发送草稿。
      history.replaceState(null, '', '/workbench');
      location.reload();
    } catch (err) { toast('退出失败，请检查网络后重试', true); }
  }

  /* ------------------------------ boot ------------------------------ */
  async function boot() {
    try {
      await loadApp();
      if (location.search) history.replaceState(null, '', location.pathname + location.hash);
      route();
      loadTeam();
      if ('serviceWorker' in navigator) navigator.serviceWorker.register('/workbench-sw.js').catch(() => {});
    } catch (err) {
      if (!S.me) return showAuth(err.status === 401 ? '' : '加载失败，请检查连接后刷新。');
      toast(err.message, true);
    }
  }

  async function loadApp() {
    const d = await api('/api/marvis/workbench');
    if (S.me && S.me.id !== d.user.id) return location.reload();
    S.data = d;
    S.me = d.user;
    S.ws = d.workspace;
    S.lastSync = new Date();
    showApp();
    paintShell();
  }

  function connectionStatus(failed = false) {
    const el = $('#networkStatus');
    el.hidden = navigator.onLine && !failed;
    if (!el.hidden) {
      el.innerHTML = '同步中断 · 上次更新 ' + fmt(S.lastSync) + ' <button class="btn sm" data-refresh>刷新</button>';
    }
  }

  function avatarHTML(index, label) {
    const src = window.StudioArt?.avatar(index);
    return src ? `<img alt="" src="${attr(src)}">` : esc(label);
  }

  function paintShell() {
    S.selected = '';
    const role = ROLE[S.me.role] || S.me.role;
    $('#sideName').textContent = nameOf();
    $('#sideRole').textContent = role;
    const avatar = avatarHTML(6, initial());
    $('#sideAvatar').innerHTML = avatar;
    $('#kbCount').textContent = (S.data.knowledgeTotal ?? 0) + ' 条证据';
    $('#newQuestion').hidden = $('#homeAsk').hidden = !canTrain();
    const {profile, stats} = S.data;
    const a = profile.athlete || {};
    const equip = (a.equipment || []).map(k => EQUIP[k] || k).join('、');
    const week = (stats.week || []).map(d => `<span class="${d.done ? 'logged' : ''} ${d.today ? 'today' : ''}" title="${attr(d.date)} ${d.done ? '已打卡' : '未打卡'}">
      <i>${d.done ? '✓' : '·'}</i>${d.today ? '今' : esc(d.date.slice(-2))}</span>`).join('');
    $('#inspector').innerHTML = `<h3>个人空间</h3>
      <div class="badge">
        <div class="badge-top"><b>ACHEN</b>训练工牌</div>
        <div class="badge-owner"><div class="avatar">${avatar}</div>
          <strong>${esc(nameOf())}</strong><span>${esc(role)} · ${esc(S.ws?.name)}</span>
        </div>
        <dl><dt>目标</dt><dd>${esc(GOAL[a.goal] || '未设置')} · ${esc(LEVEL[a.level] || '未设置')}</dd>
          <dt>频次</dt><dd>每周 ${Number(a.daysPerWeek)} 练 · ${Number(a.minutesPerSession)} 分钟</dd>
          <dt>器械</dt><dd>${esc(equip || '自重')}</dd></dl>
        <div class="barcode"><i></i>LV · ${String(Number(stats.level)).padStart(3,'0')}</div>
      </div>
      <button class="btn ghost block" data-view="me">${canTrain() ? '编辑档案' : '查看档案'}</button>
      <div class="rail-section"><h3>近 7 天打卡</h3><div class="week">${week}</div>
        <button data-view="history" class="rail-link">${icon('history')}打卡记录<span class="sp"></span>${Number(stats.checkinDays)} 天 ›</button>
        <button data-view="plans" class="rail-link">${icon('plans')}进行中的计划<span class="sp"></span>${Number(stats.activeTasks)} 份 ›</button>
      </div>`;
    connectionStatus();
  }

  // URL 只携带页面和记录标识。详情始终走当前用户权限，禁止把训练内容写入链接。
  function setView(view, id = '', replace = false) {
    const url = '#/' + view + (id ? '/' + encodeURIComponent(id) : '');
    if (location.hash !== url) history[replace ? 'replaceState' : 'pushState'](null, '', url);
    route();
  }

  function route() {
    if (!S.data) return;
    dismissDialog();
    const [, page, id] = location.hash.split('/');
    const view = ['home', 'plans', 'knowledge', 'history', 'me'].includes(page) ? page : 'home';
    const changed = S.view !== view;
    S.view = view;
    S.routeId = /^[\w-]+$/.test(id || '') && ['plans','history'].includes(view) ? id : '';
    document.querySelectorAll('[data-page]').forEach(p => { p.hidden = p.dataset.page !== view; });
    document.querySelectorAll('.nav-item[data-view],.tab').forEach(b => {
      b.classList.toggle('on', b.dataset.view === view);
      if (b.dataset.view === view) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    if (changed) {
      if (S.selected) paintShell();
      window.scrollTo(0, 0);
    }
    renderAll();
    if (S.routeId && view === 'plans') openPlan(S.routeId);
    if (S.routeId && view === 'history') openRun(S.routeId);
  }

  let destroyScene;
  function renderAll() {
    if (!S.data) return;
    if (destroyScene) { destroyScene(); destroyScene = null; }
    const page = S.view;
    if (page === 'home') renderHome();
    else if (page === 'plans') renderPlans();
    else if (page === 'knowledge') renderKnowledge();
    else if (page === 'history') renderHistory();
    else renderMe();
  }

  async function loadTeam() {
    S.sceneError = false;
    try {
      const { studio, models } = await api('/api/marvis/studio');
      S.agents = studio.agents.filter(a => !a.archived);
      S.models = models;
    } catch {
      S.sceneError = true;
    }
    drawScene();
  }

  function showAgent(id) {
    const agent = S.agents.find(a => a.id === id);
    if (!agent) return;
    S.selected = id;
    const model = S.models?.find(m => m.id === agent.modelId);
    const status = {idle:'空闲', working:'工作中', review:'待审批', break:'休息', offline:'离线'};
    const avatar = /^data:image\/(png|webp);base64,/i.test(agent.avatar)
      ? `<img alt="" src="${attr(agent.avatar)}">` : avatarHTML(agent.look, agent.name.slice(0, 1));
    const url = '/studio#/team/' + encodeURIComponent(id) + '?mode=gym';
    const badge = `<a class="badge agent-badge" href="${url}">
      <div class="badge-top"><b>ACHEN</b>智能体工牌</div>
      <div class="badge-owner"><div class="avatar">${avatar}</div>
        <strong>${esc(agent.name)}</strong><span>${esc(agent.role)} · ${esc(status[agent.status] || '状态未知')}</span>
      </div>
      <dl><dt>模型</dt><dd>${esc(model?.name || '未配置')}</dd>
        <dt>语言风格</dt><dd>${esc(agent.style || '未填写')}</dd>
        <dt>Skills</dt><dd>${esc(agent.skills.join('、') || '未分配')}</dd></dl>
      <div class="barcode"><i></i>LV · ${String(Number(agent.serial)).padStart(3,'0')}</div>
    </a><a class="btn primary block" href="${url}">进入智能体工作台 ↗</a>`;
    const rail = $('#inspector');
    if (!rail.clientWidth) {
      openModal('智能体成员', '', badge);
    } else {
      rail.innerHTML = `<div class="card-h"><h3>智能体成员</h3><button class="text-btn" data-personal>返回个人空间</button></div>${badge}`;
      rail.scrollTop = 0;
    }
  }

  function drawScene() {
    const area = $('#trainingScene');
    if (!area || S.view !== 'home') return;
    if (destroyScene) { destroyScene(); destroyScene = null; }
    const agents = S.agents || [];
    $('#onDuty').textContent = S.agents ? agents.length + ' 位成员' : '';
    const pause = $('#pauseScene');
    pause.hidden = true;
    if (!window.StudioArt?.scene || S.sceneError) {
      area.innerHTML = '<div class="empty">工作场景暂不可用。 <button class="btn sm" data-team-retry>重试</button></div>';
    } else if (S.agents && !agents.length) {
      area.innerHTML = '<div class="empty">暂无在岗智能体</div>';
    } else if (agents.length) {
      area.replaceChildren();
      pause.hidden = false;
      pause.textContent = S.paused ? '播放动画' : '暂停动画';
      const open = id => location.assign('/studio#/team/' + encodeURIComponent(id) + '?mode=gym');
      destroyScene = window.StudioArt.scene(area, {
        agents: agents.slice(0, 8), selectedId: S.selected, paused: S.paused, mode: 'gym',
        onSelect: showAgent, onOpen: open, closeOnSelect: true
      });
      if (agents.length > 8) $('#onDuty').textContent = '展示 8 / ' + agents.length + ' 人';
    }
  }

  function statCards() {
    const st = S.data.stats || {};
    return '<div class="stat-grid">' +
      '<div class="stat"><div class="l">活跃计划</div><b>' + Number(st.activeTasks || 0) + '</b><span>共 ' + Number(st.tasks || 0) + ' 份</span></div>' +
      '<div class="stat"><div class="l">已完成步骤</div><b>' + Number(st.doneSteps || 0) + '</b><span>共 ' + Number(st.steps || 0) + ' 步</span></div>' +
      '<div class="stat"><div class="l">训练分钟</div><b>' + Number(st.minutes || 0) + '</b><span>打卡 ' + Number(st.checkinDays || 0) + ' 天</span></div>' +
      '<div class="stat"><div class="l">连续打卡</div><b>' + Number(st.streak || 0) + '</b><span>最佳 ' + Number(st.streakBest || 0) + ' 天</span></div>' +
    '</div>';
  }

  function heroHTML() {
    const task = firstTask();
    if (!task) return `<div class="hero">
      <div><h3>${canTrain() ? '定制第一份训练计划' : '还没有训练计划'}</h3>
      <p>${canTrain() ? '告诉团队你的目标、每周次数和可用器械。' : '当前账号只能查看。'}</p></div>
      ${canTrain() ? '<button class="btn primary" data-scroll-ask>开始提问</button>' : ''}</div>`;
    const step = nextStep(task);
    const pct = Number(task.progress || 0);
    return `<div class="hero">
      <div><span class="tiny">${step ? '下一练 · 第 ' + Number(step.week) + ' 周 ' + esc(step.day) + ' · ' + Number(step.minutes) + ' 分钟' : '计划已结束'}</span>
        <h3>${esc(step?.title || task.title)}</h3>
        <div class="mini-progress"><div class="progress"><i style="width:${pct}%"></i></div>
          <span>${Number(task.doneCount)} / ${Number(task.totalCount)} 步完成</span></div>
      </div>
      <div class="row-actions"><button class="btn ghost" data-plan="${attr(task.id)}">查看计划</button>
      ${step && canTrain() ? `<button class="btn primary" data-checkin="${attr(task.id)}" data-step="${attr(step.id)}">完成打卡</button>` : ''}</div>
    </div>`;
  }

  function askHTML() {
    if (!canTrain()) return '';
    const prompts = ['5 公里跑步，每周 3 练，每次 30 分钟，只有跑步机', '8 周提升深蹲和卧推，每周 4 练', '减脂期每周 3 练，每次 45 分钟', '睡眠不足时今天还练腿吗'];
    return `<section id="askCard">
      <div class="section-title"><h3>问团队</h3><button class="text-btn" data-view="me">训练档案 ›</button></div>
      <form class="composer" id="askForm">
        <textarea id="askText" required rows="3" aria-label="训练目标" placeholder="输入目标、时长和可用器械，会自动带入训练档案…" maxlength="2000">${esc(S.draft)}</textarea>
        <div class="ask-actions"><span id="askHint" class="tiny" role="status"></span>
        <button class="btn primary" id="askBtn" type="submit">让团队拆解</button></div>
      </form>
      <div class="quick">${prompts.map(p => `<button type="button" class="chip" data-quick="${attr(p)}">${esc(p)}</button>`).join('')}</div>
      <div id="runPanel" aria-live="polite"></div>
    </section>`;
  }

  function renderHome() {
    $('#homeDate').textContent = todayLabel();
    $('#homeHello').textContent = '你好，' + nameOf();
    $('#homeBody').innerHTML = heroHTML() + `
      <div class="section-title"><h3>健身工位</h3><span class="tiny" id="onDuty"></span><span class="sp"></span>
        <button id="pauseScene" class="text-btn" hidden>暂停动画</button>
        <a class="text-btn" href="/studio#/team?mode=gym">智能体团队 ↗</a>
      </div>
      <div id="trainingScene"><div class="empty">正在加载工作场景…</div></div>` +
      askHTML() + '<div class="section-title"><h3>训练概览</h3><span>个人累计</span></div>' + statCards() +
      '<div class="section-title"><h3>最近提问</h3><button class="text-btn" data-view="history">历史记录 ›</button></div><div id="recentRuns">' + recentRunsHTML(3) + '</div>';
    bindAsk();
    drawScene();
  }

  /* ------------------------------ run flow ------------------------------ */
  function exercisesHTML(day) {
    const exercises = Array.isArray(day.exercises) ? day.exercises : [];
    if (!exercises.length) return '<p class="tiny">本节未提供动作明细。</p>';
    return '<div class="ex-list">' + exercises.filter(Boolean).map(e => {
      const dose = [e.sets, e.reps].filter(x => x !== '' && x != null).join(' × ');
      const load = e.load || (e.rpe && e.rpe !== '—' ? 'RPE ' + e.rpe : '');
      const details = [dose, load, e.rest && e.rest !== '—' ? '休息 ' + e.rest : ''].filter(Boolean).join(' · ');
      return `<div class="ex"><b>${esc(e.name || '动作')}</b><span>${esc(details)}</span>${e.note ? `<small>${esc(e.note)}</small>` : ''}</div>`;
    }).join('') + '</div>';
  }

  function dayRowHTML(day) {
    return `<section class="day-row">
      <b>${esc(day.day)}　${esc(day.title || '训练')}</b><span class="tiny"> · ${Number(day.minutes || 0)} 分钟</span>
      ${exercisesHTML(day)}${day.notes ? `<p>${esc(day.notes)}</p>` : ''}
    </section>`;
  }

  function programNotes(p) {
    const progression = (p.progression || []).map(w => [w.label, w.load, w.note].filter(Boolean).join(' · '));
    const notes = [...(p.safety || []), ...(p.notes || []), ...progression];
    return notes.length ? `<details class="notes"><summary>注意事项与进阶安排</summary><ul>${notes.map(n => '<li>' + esc(n) + '</li>').join('')}</ul></details>` : '';
  }

  function runPanelHTML(r) {
    if (!r) return '';
    if (['running', 'queued', 'cancelling'].includes(r.status)) {
      return `<div class="run-line"><span class="spinner"></span>团队正在处理 · 已记录 ${(r.steps || []).length} 步</div>`;
    }
    if (r.status === 'failed' || r.status === 'cancelled') {
      return `<div class="run-line"><b>${r.status === 'cancelled' ? '已取消' : '未能生成方案'}</b>${esc(r.error || '')}</div>`;
    }
    const out = r.output || {};
    const p = out.program;
    if (!p) return '<div class="run-detail">' + esc(out.text || r.error || '没有可显示的结论。') + '</div>';
    const mocked = (r.steps || []).some(s => s.provider === 'mock');
    const evidence = (out.evidence || []).map(e => `<li>${esc(e.code)} · ${esc(e.source)}${e.page ? ' · p.' + esc(e.page) : ''}</li>`).join('');
    return `<section class="result">
      <div class="run-line"><b>${esc(p.title || '训练方案')}</b>
      ${mocked ? '<span class="pill warn">本地模拟</span>' : ''}
      <span class="sp"></span>${canTrain() ? `<button class="btn sm primary" data-add-task="${attr(r.id)}">加入我的训练</button>` : ''}</div>
      <p class="tiny">${Number(p.weeks)} 周 · 每周 ${p.days.length} 练 · ${esc(GOAL[p.goal] || p.goal)}</p>
      ${p.days.map(dayRowHTML).join('')}${programNotes(p)}
      ${evidence ? `<details class="notes"><summary>依据与来源</summary><ul>${evidence}</ul></details>` : ''}
      </section>`;
  }

  function updatePanel() {
    const panel = $('#runPanel');
    if (!panel) return;
    panel.innerHTML = S.readError ? `<div class="run-line">${esc(S.readError)}
      <button class="btn sm" data-resume>继续查询</button></div>` : runPanelHTML(S.run);
    $('#askBtn').disabled = busy();
    $('#askBtn').textContent = busy() ? '团队处理中…' : '让团队拆解';
  }

  function askFeedback(q) {
    const a = S.data.profile.athlete;
    const info = [];
    const intent = q.replace(/跑步机|不(?:想|要)?跑步/g, '');
    if (/长跑|慢跑|跑步|马拉松|公里跑|配速/.test(intent) && a.goal !== 'running') {
      info.push('请核对本次跑步目标，档案仍为' + GOAL[a.goal]);
    }
    const available = q.replace(/(?:没有|不含|不用|不使用)(?:跑步机|哑铃|杠铃|卧推凳|固定器械|绳索|深蹲架)/g, '');
    const extras = Object.entries(EQUIP).filter(([key, word]) => available.includes(word) && !(a.equipment || []).includes(key));
    if (extras.length) info.push('档案未勾选' + extras.map(([, word]) => word).join('、') + '，请确认本次可用器械');
    $('#askHint').textContent = info.join('。') || '方案确认后可加入训练计划';
  }

  function bindAsk() {
    const form = $('#askForm');
    if (!form) return;
    updatePanel();
    askFeedback(S.draft);
    $('#askText').addEventListener('input', e => {
      S.draft = e.target.value;
      askFeedback(S.draft);
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const q = $('#askText').value.trim();
      if (!q) return toast('先写一句训练目标', true);
      if (busy()) return;
      S.draft = q;
      S.runId = null;
      S.run = { status: 'queued', steps: [] };
      S.readError = '';
      updatePanel();
      try {
        const out = await api('/api/marvis/runs', 'POST', {
          teamId: 'tm_core', scenarioId: 'sc_gym_qa', task: q, input: { question: q }, async: true
        });
        S.runId = out.runId;
        pollRun();
      } catch (err) {
        S.run = {status: 'failed', error: err.status ? err.message : '提交结果未知，请先到历史记录确认，避免重复提交。'};
        updatePanel();
      }
    });
  }

  async function pollRun() {
    clearTimeout(S.runTimer);
    const id = S.runId;
    if (!id) return;
    S.readError = '';
    updatePanel();
    try {
      const d = await api('/api/marvis/runs/' + encodeURIComponent(id));
      if (S.runId !== id) return;
      S.run = d.run;
    } catch (err) {
      // 读取超时与运行失败分开，继续查询只能发 GET。
      if (err.status === 404 || err.status === 403) S.run = { status: 'failed', error: err.message };
      else S.readError = '查询中断，原任务可能仍在运行。';
      updatePanel();
      return;
    }
    updatePanel();
    if (busy()) {
      S.runTimer = setTimeout(pollRun, 900);
      return;
    }
    if (S.run.status === 'completed') toast(S.run.output?.program ? '方案已生成' : '运行已完成');
    try {
      const d = await api('/api/marvis/workbench');
      if (d.user.id !== S.me.id) return location.reload();
      S.data.recentRuns = d.recentRuns;
      if (S.view === 'history') renderHistory();
      else if (S.view === 'home' && $('#recentRuns')) $('#recentRuns').innerHTML = recentRunsHTML(3);
    } catch { connectionStatus(true); }
  }

  async function addTask(btn) {
    if (S.savingPlan || !canTrain()) return;
    const run = [S.run, S.seenRun].find(r => r && r.id === btn.dataset.addTask);
    const program = run?.output?.program;
    if (!program) return toast('请重新打开方案', true);
    S.savingPlan = true;
    btn.disabled = true; btn.textContent = '正在加入…';
    try {
      const out = await api('/api/marvis/training/tasks', 'POST', {
        program, sourceRunId: run.id, title: (program.title || '训练方案') + ' · ' + Number(program.weeks) + ' 周'
      });
      await loadApp();
      setView('plans');
      toast(out.existed ? '已在你的计划里' : '已加入训练计划');
    } catch (err) {
      toast(err.message, true);
    } finally {
      S.savingPlan = false;
      btn.disabled = false; btn.textContent = '加入我的训练';
    }
  }

  /* ------------------------------ plans ------------------------------ */
  function taskCard(task) {
    const step = nextStep(task);
    const pct = Number(task.progress || 0);
    return `<article class="card plan-card"><div class="plan-top">
      <div><h3>${esc(task.displayTitle || task.title)}</h3>
        <div class="tiny">${Number(task.weeks)} 周 · ${esc(GOAL[task.goal] || task.goal)} · 完成 ${Number(task.doneCount)} / ${Number(task.totalCount)} 步${task.skippedCount ? ' · 跳过 ' + Number(task.skippedCount) : ''}</div>
      </div>
      <div class="row-actions">${step && canTrain() ? `<button class="btn sm primary" data-checkin="${attr(task.id)}" data-step="${attr(step.id)}">打卡</button>` : ''}
      <button class="btn sm" data-plan="${attr(task.id)}">详情</button></div></div>
      <div class="progress"><i style="width:${pct}%"></i></div>
      <div class="tiny">${pct}% 完成 · ${step ? '下一练 ' + esc(step.title) : task.status === 'ended' ? '全部跳过' : '计划结束'}</div></article>`;
  }

  function renderPlans() {
    const tasks = S.data.tasks || [];
    $('#plansBody').innerHTML = tasks.length ? '<div class="grid">' + tasks.map(taskCard).join('') + '</div>' :
      '<div class="empty"><b>还没有训练计划</b>' + (canTrain() ? '<button class="btn primary" data-scroll-ask>去提问</button>' : '当前账号只能查看。') + '</div>';
  }

  const stepState = {done: '完成', doing: '进行中', skipped: '已跳过', pending: '待开始'};
  function actuals(s) {
    const m = s.actualMinutes;
    const minutes = m == null || m === '' ? '时长未填' : Number.isFinite(+m) && m >= 0 && m <= 300 ? m + ' 分钟' : '时长异常';
    const rpe = s.rpe >= 1 && s.rpe <= 10 ? s.rpe : '未填';
    return esc(minutes + ' · RPE ' + rpe);
  }

  function openPlan(taskId) {
    const task = (S.data.tasks || []).find(t => t.id === taskId);
    if (!task) return openModal('计划不可用', '', '计划可能已归档或你没有访问权限。');
    const next = nextStep(task);
    const steps = task.steps || [];
    const rows = steps.map((s, i) => {
      const editable = s.status === 'doing' || s.status === 'pending';
      const props = `data-step="${attr(s.id)}" data-task="${attr(task.id)}"`;
      const feedback = (s.feedback || []).filter(f => f.text).map(f =>
        `<p class="tiny">${fmt(f.at)}　${f.type === 'postpone' ? '延后原因　' : ''}${esc(f.text)}</p>`).join('');
      return `<details class="step" ${(next ? s.id === next.id : i === 0) ? 'open' : ''}>
        <summary><span class="pill ${s.status === 'skipped' ? 'warn' : ''}">${stepState[s.status] || '未记录'}</span>
          <span><b>第 ${Number(s.week)} 周 · ${esc(s.day)}　${esc(s.title)}</b><small>计划 ${Number(s.minutes)} 分钟${s.postponed ? ' · 已延后 ' + Number(s.postponed) + ' 次' : ''}</small></span></summary>
        ${exercisesHTML(s)}
        ${s.status === 'done' ? `<p>实际 ${actuals(s)}　${fmt(s.completedAt)}</p>` : ''}
        ${s.status === 'skipped' ? `<p>跳过原因　${esc(s.skipReason || '未填写')}</p>` : ''}
        ${feedback}
        ${canTrain() && editable ? `<div class="row-actions">
          <button class="btn primary" data-checkin="${attr(task.id)}" ${props}>打卡</button>
          <button class="btn" data-adjust="postpone" ${props}>延后</button>
          <button class="btn ghost" data-adjust="skip" ${props}>跳过</button></div>` : ''}
        ${canTrain() && s.status === 'skipped' ? `<button class="btn" data-adjust="postpone" ${props}>恢复待练</button>` : ''}
      </details>`;
    }).join('');
    openModal('计划详情', esc(task.displayTitle || task.title), programNotes(task.program || {}) + rows);
    const current = $('#modalRoot .step[open]');
    if (current && current.offsetTop > $('#modalRoot').clientHeight / 2) current.scrollIntoView({block:'center'});
  }

  /* ------------------------------ knowledge ------------------------------ */
  function renderKnowledge() {
    const results = (S.knowledge && S.knowledge.results) || [];
    const query = S.knowledgeQ || '';
    const cards = results.length ? results.map(r => '<article class="kb-item"><h3>' + esc(r.title || r.code || '证据') + '</h3><p>' + esc(r.claim || '') + '</p><div class="kb-meta"><span class="pill">' + esc(r.evidenceLevel || '—') + ' 级</span><span class="tag">' + esc(r.code || '') + '</span><span class="src">' + esc(r.source || '') + (r.year ? ' · ' + esc(r.year) : '') + (r.page ? ' · p.' + esc(r.page) : '') + '</span></div>' + (r.applicability ? '<div class="tiny" style="margin-top:7px">适用：' + esc(r.applicability) + '</div>' : '') + '</article>').join('') : '<div class="empty"><b>' + (query ? '没有找到匹配证据' : '搜一条训练问题') + '</b>' + (query ? '换一个关键词，或直接去「今日」问团队。' : '例如：长间歇、增肌容量、心率区间、敏捷训练。') + '</div>';
    $('#knowledgeBody').innerHTML = '<form class="searchrow" id="kbForm"><input id="kbQuery" value="' + attr(query) + '" placeholder="搜索知识库：长间歇、增肌容量、心率区间…"><button class="btn primary" type="submit">搜索</button></form>' +
      '<div class="tiny" style="margin-bottom:10px">' + (S.knowledge ? Number(S.knowledge.count || 0) + ' 条结果 · 可查看来源和证据等级' : '搜索后可查看资料来源和证据等级。') + '</div>' +
      '<div class="kb-list">' + cards + '</div>';
    const f = $('#kbForm');
    if (f) f.addEventListener('submit', (e) => { e.preventDefault(); searchKnowledge($('#kbQuery').value.trim()); });
  }

  async function searchKnowledge(q) {
    if (!q) return toast('输入一个关键词', true);
    S.knowledgeQ = q;
    S.knowledge = null;
    const box = $('#knowledgeBody');
    if (box) box.innerHTML = '<div class="empty"><b>检索中…</b>正在从知识包找证据。</div>';
    try {
      const d = await api('/api/marvis/workbench/knowledge?q=' + encodeURIComponent(q) + '&limit=10');
      if (S.knowledgeQ !== q) return;
      S.knowledge = d;
      renderKnowledge();
    } catch (err) {
      toast(err.message, true);
      renderKnowledge();
    }
  }

  /* ------------------------------ history ------------------------------ */
  function recentRunsHTML(limit = 10) {
    const runs = S.data.recentRuns || [];
    if (!runs.length) return '<div class="empty"><b>还没有提问记录</b>提问后可在这里查看生成的方案。</div>';
    return `<div class="card history-list">${runs.slice(0, limit).map(r =>
      `<button class="list-row history-row" data-run="${attr(r.id)}">
        <span class="pill ${r.status === 'failed' ? 'bad' : ''}">${esc(STATUS[r.status] || r.status)}</span>
        <span class="history-text"><b>${esc(r.task)}</b><small>${fmt(r.startedAt)} · ${esc(r.scenarioName)}</small></span>›
       </button>`).join('')}</div>`;
  }

  function renderHistory() {
    const records = (S.data.tasks || []).flatMap(task => (task.steps || [])
      .filter(s => s.status === 'done' || s.status === 'skipped')
      .map(s => ({task, s, at: s.status === 'done' ? s.completedAt : s.skippedAt})))
      .sort((a,b) => String(b.at).localeCompare(String(a.at)));
    const rows = records.map(({task,s,at}) => `<button class="list-row history-row" data-plan="${attr(task.id)}">
      <span class="pill">${stepState[s.status]}</span><span class="history-text"><b>${esc(s.title)}</b>
      <small>${fmt(at)} · ${s.status === 'done' ? actuals(s) : esc(s.skipReason || '未填写原因')}</small></span>›</button>`).join('');
    $('#historyBody').innerHTML = `<div class="section-title"><h3>打卡记录</h3><span>当前计划 · ${records.length} 条</span></div>
      <div class="card history-list">${rows || '<p class="tiny">打卡、跳过的记录会出现在这里。</p>'}</div>
      <div class="section-title"><h3>最近提问</h3><span>${S.data.canAdmin || S.me.role === 'viewer' ? '当前工作区' : '个人记录'} · 最多 10 条</span></div>${recentRunsHTML()}`;
  }

  async function openRun(runId) {
    openModal('提问详情', '', '正在加载…');
    try {
      const d = await api('/api/marvis/runs/' + encodeURIComponent(runId));
      if (S.routeId !== runId || S.view !== 'history') return;
      S.seenRun = d.run;
      const running = ['queued','running','cancelling'].includes(d.run.status);
      openModal('提问详情', esc(d.run.task), runPanelHTML(d.run) +
        (running ? `<button class="btn" data-run="${attr(runId)}">刷新进度</button>` : ''));
    } catch (err) {
      if (S.routeId === runId) openModal('无法读取记录', '', esc(err.message));
    }
  }

  /* ------------------------------ me / admin ------------------------------ */
  function renderMe() {
    const p = S.data.profile || {};
    const a = p.athlete || {};
    const equip = Array.isArray(a.equipment) ? a.equipment : [];
    const inj = Array.isArray(a.injuries) ? a.injuries : [];
    const adminHTML = S.data.canAdmin ? '<section id="adminSection"></section>' : '';
    $('#meBody').innerHTML = '<div class="grid g2">' +
      '<div class="card"><div class="card-h"><h3>训练档案</h3><span class="sp"></span><span class="tiny">用于自动带入方案</span></div>' +
      '<form id="athleteForm" class="ask-box"><div class="form-grid">' +
      '<label class="field">称呼<input id="pfName" value="' + attr(p.displayName || S.me.name || '') + '" maxlength="20"></label>' +
      '<label class="field">目标<select id="pfGoal">' + Object.entries(GOAL).map(([k, v]) => '<option value="' + k + '"' + (a.goal === k ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label>' +
      '<label class="field">水平<select id="pfLevel">' + Object.entries(LEVEL).map(([k, v]) => '<option value="' + k + '"' + (a.level === k ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label>' +
      '<label class="field">每周次数<input id="pfDays" required type="number" min="1" max="7" value="' + Number(a.daysPerWeek || 3) + '"></label>' +
      '<label class="field">单次分钟<input id="pfMinutes" required type="number" min="20" max="150" value="' + Number(a.minutesPerSession || 60) + '"></label>' +
      '</div><div class="field">器械<div class="check-grid">' + Object.entries(EQUIP).map(([k, v]) => '<label class="check"><input type="checkbox" class="pfEquip" value="' + k + '"' + (equip.includes(k) ? ' checked' : '') + '>' + v + '</label>').join('') + '</div></div>' +
      '<div class="field">限制 / 伤病<div class="check-grid">' + Object.entries(INJURY).map(([k, v]) => '<label class="check"><input type="checkbox" class="pfInjury" value="' + k + '"' + (inj.includes(k) ? ' checked' : '') + '>' + v + '</label>').join('') + '</div></div>' +
      '<div class="ask-actions"><button class="btn primary" type="submit">保存档案</button><span class="tiny">仅影响之后的提问，已有计划保持原样。</span></div></form></div>' +
      '<div class="card"><div class="card-h"><h3>账号</h3></div><div class="list"><div class="list-row"><span class="tiny">邮箱</span><span class="sp"></span><b>' + esc(S.me.email) + '</b></div><div class="list-row"><span class="tiny">工作区</span><span class="sp"></span><b>' + esc(S.ws && S.ws.name || '') + '</b></div><div class="list-row"><span class="tiny">角色</span><span class="sp"></span><b>' + esc(ROLE[S.me.role] || S.me.role) + '</b></div></div>' +
      '<div class="ask-actions" style="margin-top:16px"><button class="btn danger" data-action="logout">退出登录</button></div></div></div>' + adminHTML;
    if (canTrain()) bindAthleteForm();
    else {
      $('#athleteForm').querySelectorAll('input,select').forEach(f => f.disabled = true);
      $('#athleteForm .ask-actions').remove();
    }
    if (S.data.canAdmin) {
      renderAdmin();
      if (!S.admin) loadAdmin();
    }
  }

  function renderAdmin() {
    const section = $('#adminSection');
    if (!section || S.view !== 'me' || !S.data.canAdmin) return;
    const users = S.admin?.users || [];
    const invites = S.admin?.invites || [];
    const list = users.map(u => `<div class="list-row">
      <span class="avatar">${esc(String(u.name).slice(0,1))}</span>
      <div><b>${esc(u.name)}</b> <span class="pill">${esc(ROLE[u.role] || u.role)}</span><small>${esc(u.email)}</small></div>
      <span class="sp"></span>${S.data.canInvite && u.status !== 'disabled' ? `<button class="btn sm" data-reset-user="${attr(u.id)}">重置密码</button>` : ''}
    </div>`).join('');
    const history = invites.slice(0, 6).map(i => `<div class="list-row">
      <span class="pill">${i.usedAt ? '已用' : Date.parse(i.expiresAt) <= Date.now() ? '已过期' : '未用'}</span>
      <div><b>${esc(i.email || '不限邮箱')}</b><small>${fmt(i.createdAt)} · ${esc(i.prefix)}…</small></div>
    </div>`).join('');
    section.innerHTML = `<div class="section-title"><h3>成员管理</h3><span>当前工作区</span></div>
      <div class="grid">
        ${S.data.canInvite ? `<div class="card">
          <div class="card-h"><h3>邀请成员</h3><span class="tiny">7 天有效 · 仅限一次注册</span></div>
          <form id="inviteForm" class="searchrow">
            <input id="inviteEmail" aria-label="邀请邮箱" type="email" placeholder="邮箱（可选，留空则不限邮箱）">
            <button class="btn primary" id="inviteBtn" type="submit">生成邀请码</button>
          </form>
          <div class="tiny">完整邀请码只显示一次，关闭弹窗前请先复制。</div>${history}
        </div>` : ''}
        <div class="card"><div class="card-h"><h3>成员</h3><button class="text-btn" data-admin-refresh>刷新</button></div>
          ${list || '<p class="tiny">正在加载成员…</p>'}</div>
      </div>`;
    $('#inviteForm')?.addEventListener('submit', createInvite);
  }

  function bindAthleteForm() {
    const form = $('#athleteForm');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        displayName: $('#pfName').value.trim(),
        goal: $('#pfGoal').value,
        level: $('#pfLevel').value,
        daysPerWeek: Number($('#pfDays').value),
        minutesPerSession: Number($('#pfMinutes').value),
        equipment: Array.from(document.querySelectorAll('.pfEquip:checked')).map(x => x.value),
        injuries: Array.from(document.querySelectorAll('.pfInjury:checked')).map(x => x.value)
      };
      try {
        if (form.querySelector('button').disabled) return;
        form.querySelector('button').disabled = true;
        await api('/api/marvis/training/profile', 'PATCH', { displayName: payload.displayName });
        await api('/api/marvis/training/athlete', 'PATCH', payload);
        toast('档案已保存');
        await loadApp();
      } catch (err) { toast(err.message, true); }
      finally { form.querySelector('button').disabled = false; }
    });
  }

  async function loadAdmin() {
    if (!S.data?.canAdmin || S.adminBusy) return;
    S.adminBusy = true;
    try {
      const [i, u] = await Promise.all([
        S.data.canInvite ? api('/api/marvis/invites') : { invites: [] },
        api('/api/marvis/users')
      ]);
      S.admin = { invites: i.invites || [], users: u.users || [] };
      renderAdmin();
    } catch (err) {
      toast('成员信息同步失败，请刷新重试', true);
      if (!S.admin && $('#adminSection')) $('#adminSection').innerHTML = '<button class="btn" data-admin-refresh>重试加载成员</button>';
    } finally { S.adminBusy = false; }
  }

  // 一次性码仅放在对话框内，不写到 URL、持久化本地存储或成员列表。
  function showCode(title, email, code, hint) {
    openModal(title, esc(email), `<div class="invite-code"><code id="oneTimeCode">${esc(code)}</code>
      <button class="btn sm" data-copy>复制</button></div><p class="tiny">${esc(hint)}</p>`);
  }

  async function createInvite(e) {
    e.preventDefault();
    const btn = $('#inviteBtn');
    if (btn.disabled || !S.data.canInvite) return;
    const email = $('#inviteEmail').value.trim();
    btn.disabled = true; btn.textContent = '生成中…';
    try {
      const out = await api('/api/marvis/invites', 'POST', { email });
      if (!out.invite?.code) throw new Error('邀请码生成异常，请刷新查看。');
      showCode('邀请成员', email || '不限邮箱', out.invite.code, '7 天内有效，仅可使用一次。关闭后无法再次查看，请先复制。');
      await loadAdmin();
    } catch (err) { toast(err.message, true); }
    finally { btn.disabled = false; btn.textContent = '生成邀请码'; }
  }

  /* ------------------------------ checkin ------------------------------ */
  function openCheckin(taskId, stepId, action = 'complete') {
    const task = S.data.tasks.find(t => t.id === taskId);
    const step = task?.steps.find(s => s.id === stepId);
    if (!canTrain() || !step) return toast('当前无法操作这一练', true);
    const complete = action === 'complete';
    const label = complete ? '完成打卡' : action === 'skip' ? '跳过本次训练' : step.status === 'skipped' ? '恢复待练' : '延后训练';
    const submitLabel = complete ? '提交打卡' : '确认' + label;
    const fields = complete ? `<div class="form-grid">
      <label class="field">实际分钟<input id="ckMinutes" required type="number" inputmode="numeric" min="0" max="300" step="1" placeholder="0–300" value="${attr(step.actualMinutes ?? step.minutes ?? '')}"></label>
      <label class="field">RPE（1–10）<input id="ckRpe" required type="number" inputmode="decimal" min="1" max="10" step="any" placeholder="主观用力程度" value="${attr(step.rpe ?? '')}"></label>
      </div>` : `<p class="tiny">${action === 'skip' ? '本练将标为跳过，不计入打卡。之后可恢复待练。' : '保留原计划顺序，本次训练仍可稍后完成。'}</p>`;
    openModal(label, esc(step.title), `<form id="checkinForm" class="ask-box">
      ${fields}<label class="field">${complete ? '备注' : '原因'}（可选）<textarea id="ckNote" rows="2" maxlength="${complete ? '300' : '120'}"></textarea></label>
      <div class="row-actions"><button class="btn primary" type="submit">${submitLabel}</button><button type="button" class="btn" data-modal-close>取消</button></div>
    </form>`);
    const form = $('#checkinForm');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = form.querySelector('button[type=submit]');
      if (btn.disabled || !form.reportValidity()) return;
      const note = $('#ckNote').value.trim();
      const payload = complete ? {action, minutes: $('#ckMinutes').valueAsNumber, rpe: $('#ckRpe').valueAsNumber, note} : {action, reason: note};
      btn.disabled = true; btn.textContent = '提交中…';
      try {
        const out = await api('/api/marvis/training/tasks/' + encodeURIComponent(taskId) + '/steps/' + encodeURIComponent(stepId), 'POST', payload);
        // 写入接口返回最新任务和统计，无需因后续 GET 超时重复提交。
        S.data.tasks = S.data.tasks.map(t => t.id === task.id ? {...out.task, displayTitle: t.displayTitle} : t);
        S.data.stats = out.stats;
        S.lastSync = new Date();
        paintShell();
        if (form.isConnected) dismissDialog();
        if (S.view !== 'me' && !$('#modalRoot').open) route();
        toast(complete ? '打卡完成' : action === 'skip' ? '已跳过' : '已保留为待练');
      } catch (err) {
        toast(err.status ? err.message : '提交结果未知，请刷新确认后再试。', true);
        btn.disabled = false; btn.textContent = submitLabel;
      }
    });
  }

  /* ------------------------------ modal / events ------------------------------ */
  const modal = $('#modalRoot');
  function openModal(title, sub, body) {
    if ($('#toast')) document.body.append($('#toast'));
    modal.innerHTML = `<div class="modal-inner"><div class="modal-head">
      <h3 id="modalTitle">${esc(title)}</h3><button class="icon-btn" title="关闭" aria-label="关闭" data-modal-close>×</button></div>
      ${sub ? `<p class="modal-sub">${sub}</p>` : ''}${body}</div>`;
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
    document.body.style.overflow = 'hidden';
  }

  function dismissDialog() {
    if ($('#toast')) document.body.append($('#toast'));
    if (modal.open) modal.close();
    modal.replaceChildren();
    S.seenRun = null;
    document.body.style.overflow = '';
  }

  function closeModal() {
    if ($('#checkinForm') && S.routeId && S.view === 'plans') return openPlan(S.routeId);
    if (S.routeId) return setView(S.view, '', true);
    if ($('#modalRoot .agent-badge')) { S.selected = ''; drawScene(); }
    dismissDialog();
  }

  function confirmReset(id) {
    const user = S.admin?.users.find(u => u.id === id);
    if (!user || !S.data.canInvite) return;
    openModal('重置密码', esc(user.email),
      '<p>确认已核对成员身份后，为该账号生成一次性密码重置码。</p><button class="btn primary" id="confirmReset">生成重置码</button>');
    $('#confirmReset').addEventListener('click', async e => {
      const btn = e.currentTarget;
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const out = await api('/api/marvis/users/' + encodeURIComponent(id) + '/reset', 'POST', {});
        showCode('密码重置码', user.email, out.code, '30 分钟内有效，请复制并私下交给本人，在登录页选择「忘记密码」使用。');
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    });
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast('已复制'); }
    catch { toast('复制失败，请手动选择', true); }
  }

  document.addEventListener('click', e => {
    if (e.target === modal) return closeModal();
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.view) return setView(d.view);
    if (d.authTab) return setAuthTab(d.authTab);
    if (d.action === 'logout') return logout();
    if (d.quick) {
      const t = $('#askText');
      const next = [t.value.trim(), d.quick].filter(Boolean).join('，');
      if (next.length > t.maxLength) return toast('字数已达上限，请先精简提问。', true);
      t.value = next;
      t.dispatchEvent(new Event('input'));
      t.focus();
      return;
    }
    if ('scrollAsk' in d) {
      if (S.view !== 'home') setView('home');
      const t = $('#askText');
      t?.focus({preventScroll:true});
      t?.scrollIntoView({block:'center'});
      return;
    }
    if (b.id === 'pauseScene') { S.paused = !S.paused; return drawScene(); }
    if ('personal' in d) { paintShell(); return drawScene(); }
    if ('resume' in d) return pollRun();
    if ('refresh' in d) return location.reload();
    if ('teamRetry' in d) return loadTeam();
    if ('adminRefresh' in d) return loadAdmin();
    if (d.addTask) return addTask(b);
    if (d.checkin) return openCheckin(d.checkin, d.step);
    if (d.adjust) return openCheckin(d.task, d.step, d.adjust);
    if (d.plan) return setView('plans', d.plan);
    if (d.run) return setView('history', d.run);
    if (d.resetUser) return confirmReset(d.resetUser);
    if ('copy' in d) return copyText($('#oneTimeCode').textContent);
    if ('modalClose' in d) closeModal();
  });

  modal.addEventListener('cancel', e => { e.preventDefault(); closeModal(); });
  window.addEventListener('hashchange', route);
  window.addEventListener('offline', () => connectionStatus(true));
  window.addEventListener('online', () => { if (S.readError) pollRun(); });
  window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
  $('#loginForm').addEventListener('submit', login);
  $('#registerForm').addEventListener('submit', register);
  /* 忘记密码：此前既不切页签、也没绑定 submit，点了会走浏览器原生表单提交（整页刷新） */
  $('#resetForm').addEventListener('submit', resetPassword);

  boot();
})();
