/* ============================================================
   SSP Office · 单一 Agent 档案与设置
   六个分区：概览 / 身份 / 人格 / 能力 / 边界 / 运行
   数据走 /api/agents/:id PATCH；并发、速度、边界、重试、
   时长、交接、工作时段都会真实影响执行引擎。
   ============================================================ */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const S = () => window.S || { agents: [], tasks: [], metrics: null };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clone = o => JSON.parse(JSON.stringify(o == null ? null : o));
  const getAgent = id => (S().agents || []).find(a => a.id === id);
  const toast = t => window.toast && window.toast(t);

  const STATUS_CN = { idle: '待命', working: '专注', thinking: '思考', meeting: '会议', break: '休息', offline: '离线' };
  const SPECIES = [['fox', '狐狸'], ['owl', '猫头鹰'], ['dog', '柴犬'], ['panda', '熊猫'], ['cat', '猫'], ['frog', '青蛙'], ['rabbit', '兔'], ['bird', '蜂鸟'], ['octopus', '章鱼']];
  const TONES = ['冷静', '元气', '机械', '严谨', '活泼', '温和', '毒舌'];
  const VERBS = ['简短', '适中', '详细'];
  const TOOLS = ['文件', '检索', '网页', '系统', '应用', '数据', '设计', '通知'];
  const TOOL_DESC = { 文件: '读写沙箱文件', 检索: '关键词匹配', 网页: '抓取与解析', 系统: '统计与清理', 应用: '桌面操作', 数据: '汇总计算', 设计: '版式与出图', 通知: '对外同步' };
  const MODELS = [['ssp-fast', 'ssp-fast · 快'], ['ssp-balanced', 'ssp-balanced · 均衡'], ['ssp-deep', 'ssp-deep · 深']];
  const AUTOS = [['low', '低'], ['mid', '标准'], ['high', '高']];
  const HANDOFFS = [['auto', '自动交接'], ['solo', '只做本段'], ['ask', '交接前确认']];
  const SCARFS = [['red', '红'], ['green', '绿'], ['blue', '蓝'], ['none', '无']];
  const CAPS = ['调度', '文件', '系统', '应用', '网页', '检索', '数据', '设计', '通用'];
  const TONE_SAMPLE = {
    冷静: '收到。目标是整理这批文件，我先扫一遍目录。',
    元气: '好耶！交给我，这就开工！',
    机械: '任务已接收。开始执行第 1/4 步。',
    严谨: '收到。我会先复核输入，再逐步执行并留下记录。',
    活泼: '来啦来啦～这块我最熟，等我好消息！',
    温和: '好的，我慢慢来，做完就告诉你。',
    毒舌: '行吧，又是这种活。给你做完就是了。'
  };
  const TAB_LABEL = { overview: '概览', identity: '身份', persona: '人格', ability: '能力', bounds: '边界', runtime: '运行' };
  const TABS = Object.keys(TAB_LABEL);
  const KEYS = ['name', 'role', 'capability', 'kind', 'species', 'scarf', 'deskId', 'bio', 'greeting', 'addressAs',
    'verbosity', 'emoji', 'tone', 'skills', 'tools', 'speed', 'capacity', 'autonomy', 'boundaries',
    'requireApproval', 'maxRuntime', 'retries', 'workHours', 'model', 'temperature', 'maxTokens', 'handoffPolicy'];

  const DEFAULTS = {
    bio: '', greeting: '', addressAs: '你', verbosity: '适中', emoji: true,
    skills: [], tools: [], speed: 1, capacity: 3, autonomy: 'mid',
    boundaries: { can: [], cannot: [] }, requireApproval: false,
    maxRuntime: 0, retries: 0, workHours: { on: false, start: '09:30', end: '19:00' },
    model: 'ssp-balanced', temperature: 0.4, maxTokens: 2048, handoffPolicy: 'auto'
  };

  let root = null, curId = null, tab = 'overview', draft = null, orig = null;
  let saving = false, closeAt = 0;

  /* ============================ 小工具 ============================ */
  const val = k => {
    if (!draft) return '';
    return k.split('.').reduce((o, p) => (o == null ? undefined : o[p]), draft);
  };
  const setVal = (k, v) => {
    const ps = k.split('.');
    let o = draft;
    for (let i = 0; i < ps.length - 1; i++) { if (!o[ps[i]] || typeof o[ps[i]] !== 'object') o[ps[i]] = {}; o = o[ps[i]]; }
    o[ps[ps.length - 1]] = v;
  };
  const dirtyKeys = () => {
    if (!draft || !orig) return [];
    return KEYS.filter(k => JSON.stringify(draft[k]) !== JSON.stringify(orig[k]));
  };
  const isDirty = () => dirtyKeys().length > 0;

  function pick(a) {
    const o = {};
    KEYS.forEach(k => { o[k] = clone(a[k] === undefined ? DEFAULTS[k] : a[k]); });
    o.name = a.name || '';
    o.role = a.role || '';
    o.capability = a.capability || '通用';
    o.kind = a.kind === 'emp' ? 'emp' : 'agent';
    o.species = a.species || 'dog';
    o.scarf = a.scarf || 'none';
    o.deskId = a.deskId || '';
    o.tone = a.tone || '冷静';
    o.skills = Array.isArray(o.skills) ? o.skills.slice() : [];
    o.tools = Array.isArray(o.tools) ? o.tools.slice() : [];
    const b = o.boundaries || {};
    o.boundaries = {
      can: Array.isArray(b.can) ? b.can.slice() : [],
      cannot: Array.isArray(b.cannot) ? b.cannot.slice() : []
    };
    const w = o.workHours || {};
    o.workHours = { on: Boolean(w.on), start: w.start || '09:30', end: w.end || '19:00' };
    return o;
  }

  function statusOf(a) {
    const st = a.status || 'idle';
    return { txt: STATUS_CN[st] || st, color: 'var(--st-' + st + ')' };
  }

  function loadOf(a) {
    const row = (S().metrics && S().metrics.load || []).find(l => l.id === a.id);
    if (row) return row;
    const active = (S().tasks || []).some(t => t.agentId === a.id && t.status === 'running');
    const q = (S().tasks || []).filter(t => t.agentId === a.id && t.status === 'queued').length;
    return { loadPct: Math.round(((active ? 1 : 0) + q) / (a.capacity || 3) * 100), currentTask: null, currentStep: null };
  }

  function sampleLine(a) {
    let line = TONE_SAMPLE[a.tone] || TONE_SAMPLE['冷静'];
    if (a.greeting) line = a.greeting + ' ' + line;
    if (a.verbosity === '简短') {
      const i = line.search(/[。！？!?]/);
      if (i > 0) line = line.slice(0, i + 1);
    } else if (a.verbosity === '详细') {
      line += ' 完成后我会把每一步的结果整理给你。';
    }
    if (a.emoji && a.tone !== '机械') line += ' 🙂';
    return line;
  }

  /* ============================ 确认弹层 ============================ */
  function askConfirm(o) {
    return new Promise(resolve => {
      const el = document.createElement('div');
      el.className = 'as-confirm';
      el.innerHTML =
        '<div class="mask" data-r="0"></div>' +
        '<div class="box" role="dialog" aria-modal="true">' +
        '  <h4>' + esc(o.title || '确认') + '</h4>' +
        '  <p>' + esc(o.body || '') + '</p>' +
        '  ' + (o.kv ? '<div class="kv">' + o.kv.map(x => '<span>' + esc(x[0]) + '：<b>' + esc(x[1]) + '</b></span>').join('') + '</div>' : '') +
        '  <div class="acts"><button class="as-btn" data-r="0">取消</button>' +
        '  <button class="as-btn main" data-r="1"' + (o.danger ? ' style="background:#c4373c;border-color:#c4373c"' : '') + '>' + esc(o.ok || '确认') + '</button></div>' +
        '</div>';
      document.body.appendChild(el);
      const done = v => { el.remove(); resolve(v); };
      el.addEventListener('click', e => {
        const b = e.target.closest('[data-r]');
        if (b) done(b.dataset.r === '1');
      });
      const onKey = e => {
        if (e.key === 'Escape') { document.removeEventListener('keydown', onKey, true); done(false); }
        if (e.key === 'Enter') { document.removeEventListener('keydown', onKey, true); done(true); }
      };
      document.addEventListener('keydown', onKey, true);
    });
  }

  /* 派活时如果服务端要求确认，统一在这里接住 */
  (function wrapApproval() {
    const raw = window.api;
    if (typeof raw !== 'function' || raw.__approve) return;
    const wrapped = async function (u, m, b) {
      const out = await raw(u, m, b);
      if (out && out.needsApproval && out.approval && !(b && b.confirmed)) {
        const ap = out.approval;
        const kindText = ap.kind === 'handoff'
          ? '「' + ap.name + '」设置了「交接前确认」，这条任务会往下交。'
          : ap.kind === 'autonomy'
            ? '「' + ap.name + '」的自主度设成了「低」，每次派活都要你点头。'
            : '这条任务命中了「' + ap.name + '」的高风险动作，人工确认已开启。';
        const ok = await askConfirm({
          title: '派活前需要确认',
          body: kindText,
          kv: [['任务', ap.title], ['团队', ap.team], ['步骤', ap.steps + ' 步']],
          ok: '确认派发'
        });
        if (!ok) return { error: '已取消派发', cancelled: true };
        return raw(u, m, Object.assign({}, b, { confirmed: true }));
      }
      return out;
    };
    wrapped.__approve = true;
    window.api = wrapped;
  })();

  /* ============================ 抽屉骨架 ============================ */
  function ensure() {
    if (root) return;
    root = document.createElement('div');
    root.className = 'as-root';
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML =
      '<div class="as-mask" data-close="1"></div>' +
      '<aside class="as-drawer" role="dialog" aria-modal="true" aria-label="Agent 档案与设置">' +
      '  <header class="as-head"></header>' +
      '  <nav class="as-tabs" role="tablist"></nav>' +
      '  <div class="as-body"></div>' +
      '  <footer class="as-foot"></footer>' +
      '</aside>';
    document.body.appendChild(root);

    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onInput);
    root.addEventListener('keydown', onKeydown);
  }

  function renderShell() {
    const a = getAgent(curId);
    if (!a) return;
    const st = statusOf(a);
    const desk = a.deskId ? a.deskId + ' 工位' : '未分配工位';
    const av = window.avatarHTML ? window.avatarHTML(a, 'as', 48) : '';
    root.querySelector('.as-head').innerHTML =
      '<span class="as-av">' + av + '</span>' +
      '<div class="as-id">' +
      '  <b data-live="name">' + esc(a.name) + '</b>' +
      '  <span class="sub"><span class="dot" data-s="' + (a.status || 'idle') + '" style="background:' + st.color + '"></span>' +
      '  <span data-live="status">' + st.txt + '</span> · ' + esc(desk) + ' · ' + esc(a.role || '') + '</span>' +
      '  <span class="as-tagline"><span class="as-tg">' + (a.kind === 'emp' ? '人类员工' : '智能体') + '</span>' +
      '  <span class="as-tg">' + esc(a.capability || '通用') + '</span><span class="as-tg" data-live="tone">' + esc(a.tone || '冷静') + '</span>' +
      '  <span class="as-tg">今日 ' + (a.todayDone || 0) + ' 单</span></span>' +
      '</div>' +
      '<button class="as-x" data-close="1" aria-label="关闭">✕</button>';

    root.querySelector('.as-tabs').innerHTML = TABS.map(t =>
      '<button class="as-tab ' + (t === tab ? 'on' : '') + '" data-tab="' + t + '">' + TAB_LABEL[t] + '</button>').join('');
    renderFoot();
  }

  function renderFoot() {
    const a = getAgent(curId);
    const n = dirtyKeys().length;
    root.querySelector('.as-foot').innerHTML =
      '<button class="as-del" data-act="delete" title="' + (a && a.builtin ? '内置 Agent 也可以删除' : '从办公室移除') + '">删除</button>' +
      '<span class="as-dirty ' + (n ? 'on' : '') + '">' + (n ? '未保存 · ' + n + ' 项修改' : '所有改动已保存') + '</span>' +
      '<button class="as-btn" data-act="reset" ' + (n ? '' : 'disabled') + '>撤销</button>' +
      '<button class="as-btn main" data-act="save" ' + (n && !saving ? '' : 'disabled') + '>' + (saving ? '保存中…' : '保存') + '</button>';
  }

  function markDirty(force) {
    if (!root) return;
    const n = dirtyKeys().length;
    const el = root.querySelector('.as-dirty');
    if (el) {
      el.classList.toggle('on', n > 0);
      el.textContent = n ? '未保存 · ' + n + ' 项修改' : '所有改动已保存';
    }
    const save = root.querySelector('[data-act="save"]');
    const reset = root.querySelector('[data-act="reset"]');
    if (save) save.disabled = !n || saving;
    if (reset) reset.disabled = !n;
    if (force) renderFoot();
  }

  /* ============================ 概览 ============================ */
  function tabOverview(a) {
    const tasks = S().tasks || [];
    const active = tasks.find(t => t.agentId === a.id && t.status === 'running');
    const queued = tasks.filter(t => t.agentId === a.id && t.status === 'queued').length;
    const mine = tasks.filter(t => (t.participants || [t.agentId]).indexOf(a.id) >= 0);
    const done = a.totalDone || 0, failed = a.totalFailed || 0;
    const rate = (done + failed) ? Math.round(done / (done + failed) * 100) : null;
    const l = loadOf(a);
    const st = statusOf(a);

    let hero;
    if (active) {
      const step = (active.steps || []).find(s => s.status === 'running');
      hero = '<b>正在执行「' + esc(active.title) + '」</b><p>' + (step ? '当前：' + esc(step.label) : '准备下一步') +
        ' · ' + (active.doneCount || 0) + '/' + (active.steps || []).length + ' 步</p>';
    } else if (queued) {
      hero = '<b>空闲，队列里还有 ' + queued + ' 条</b><p>下一条开始前可以继续派活，或让 TA 先休息。</p>';
    } else if (a.status === 'offline') {
      hero = '<b>已下班</b><p>不在工位上。叫回来就会重新落座并接活。</p>';
    } else if (a.status === 'break') {
      hero = '<b>正在休息</b><p>咖啡角待着，回来后会继续接活。</p>';
    } else {
      hero = '<b>待命中，桌面干净</b><p>' + (a.greeting ? '「' + esc(a.greeting) + '」' : '随时可以派活，也可以先调一下档案。') + '</p>';
    }

    const taskCard = active
      ? '<div class="as-task">' +
        '  <div class="r1"><span class="t">' + esc(active.title) + '</span><span class="st">' + Math.round(active.pct || 0) + '%</span></div>' +
        '  <div class="bar"><i style="width:' + Math.round(active.pct || 0) + '%"></i></div>' +
        '  <div class="meta"><span>' + (active.doneCount || 0) + '/' + (active.steps || []).length + ' 步</span>' +
        '  <span>' + esc(active.teamName || '') + '</span>' +
        '  <button class="as-chip" style="height:22px;margin-left:auto" data-open-trace="' + active.id + '">执行详情</button></div>' +
        '</div>'
      : '';

    const recent = mine.slice(0, 5);
    const list = recent.length ? recent.map(t => {
      const stt = t.status === 'done' ? ['已完成', 's-done'] : t.status === 'failed' ? ['失败', 's-fail'] :
        t.status === 'queued' ? ['排队', 's-queue'] : ['进行中', 's-run'];
      const d = new Date(t.createdAt);
      const hm = isNaN(d) ? '' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      return '<div class="as-li"><span class="s ' + stt[1] + '">' + stt[0] + '</span>' +
        '<span class="t">' + esc(t.title) + '</span><time>' + hm + '</time></div>';
    }).join('') : '<div class="as-meta">本次会话还没有任务记录。派一个活试试。</div>';

    return '' +
      '<div class="as-hero"><span class="dot" data-s="' + (a.status || 'idle') + '" style="background:' + st.color + '"></span>' +
      '<div class="tx" data-live="hero">' + hero + '</div></div>' +

      '<div class="as-stats">' +
      '  <div class="as-stat"><b data-live="today">' + (a.todayDone || 0) + '</b><span>今日完成</span></div>' +
      '  <div class="as-stat"><b data-live="total">' + done + '</b><span>累计完成</span></div>' +
      '  <div class="as-stat"><b data-live="rate">' + (rate == null ? '—' : rate + '%') + '</b><span>成功率</span></div>' +
      '  <div class="as-stat"><b data-live="load">' + l.loadPct + '%</b><span>当前负载</span></div>' +
      '</div>' +

      '<div class="as-chips">' +
      '  <button class="as-chip" data-act="task">派个活</button>' +
      '  <button class="as-chip" data-act="rest">' + (a.status === 'break' ? '回来上班' : '去休息') + '</button>' +
      '  <button class="as-chip" data-act="off">' + (a.status === 'offline' ? '叫回工位' : '让 TA 下班') + '</button>' +
      '  <a class="as-chip" href="/characters.html" target="_blank" rel="noopener">换像素形象</a>' +
      '</div>' +

      taskCard +

      '<div class="as-sec"><div class="as-sec-h">最近任务<span class="hint">含协作参与</span></div>' +
      '<div class="as-sec-b" style="gap:0"><div class="as-list">' + list + '</div></div></div>' +

      '<div class="as-sec"><div class="as-sec-h">档案摘要</div><div class="as-sec-b" style="gap:9px">' +
      '  <div class="as-meta">技能：' + (a.skills || []).map(esc).join(' · ') + '</div>' +
      '  <div class="as-meta">边界：可以做 ' + ((a.boundaries && a.boundaries.can) || []).length + ' 项 · 不做 ' + ((a.boundaries && a.boundaries.cannot) || []).length + ' 项</div>' +
      '  <div class="as-meta">并发：最多排队 ' + (a.capacity || 3) + ' 条 · 速度 ×' + (a.speed || 1).toFixed(1) + ' · ' + (a.handoffPolicy === 'solo' ? '只做本段' : a.handoffPolicy === 'ask' ? '交接前确认' : '自动交接') + '</div>' +
      '</div></div>';
  }

  /* ============================ 身份 ============================ */
  function tabIdentity(a) {
    const deskOpts = ['<option value="">不坐工位（待命）</option>'].concat((S().desks || []).map(code => {
      const mine = draft.deskId === code;
      const occ = (S().agents || []).find(x => x.deskId === code && x.id !== a.id);
      return '<option value="' + code + '"' + (mine ? ' selected' : '') + '>' + code +
        (mine ? ' · 本人工位' : occ ? ' · ' + esc(occ.name) : ' · 空位') + '</option>';
    })).join('');

    const speciesOpts = SPECIES.map(x => '<option value="' + x[0] + '"' + (draft.species === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('');
    const created = a.createdAt ? new Date(a.createdAt) : null;
    const createdTxt = created && !isNaN(created) ? created.getFullYear() + '-' + String(created.getMonth() + 1).padStart(2, '0') + '-' + String(created.getDate()).padStart(2, '0') : '—';

    return '' +
      '<div class="as-sec"><div class="as-sec-h">基本信息</div><div class="as-sec-b">' +
      '  <div class="as-2">' +
      '    <div class="as-f"><label>显示名称<em>' + draft.name.length + '/24</em></label>' +
      '      <input class="as-in" maxlength="24" data-f="name" data-live="name" value="' + esc(draft.name) + '"></div>' +
      '    <div class="as-f"><label>工位</label><select class="as-sel" data-f="deskId">' + deskOpts + '</select></div>' +
      '  </div>' +
      '  <div class="as-f"><label>一句话职责<em>显示在工位牌与花名册</em></label>' +
      '    <input class="as-in" maxlength="48" data-f="role" value="' + esc(draft.role) + '"></div>' +
      '  <div class="as-2">' +
      '    <div class="as-f"><label>类别</label><div class="as-seg">' +
      '      <button data-seg="kind" data-v="agent" class="' + (draft.kind === 'agent' ? 'on' : '') + '">智能体</button>' +
      '      <button data-seg="kind" data-v="emp" class="' + (draft.kind === 'emp' ? 'on' : '') + '">人类员工</button></div></div>' +
      '    <div class="as-f"><label>主能力<em>决定任务链</em></label>' +
      '      <input class="as-in" list="asCaps" maxlength="12" data-f="capability" value="' + esc(draft.capability) + '">' +
      '      <datalist id="asCaps">' + CAPS.map(c => '<option value="' + c + '">').join('') + '</datalist></div>' +
      '  </div>' +
      '  <div class="as-meta">ID ' + esc(a.id) + ' · 入职 ' + createdTxt + ' · ' + (a.builtin ? '内置成员' : '自建成员') + '</div>' +
      '</div></div>' +

      '<div class="as-sec"><div class="as-sec-h">外在与落座</div><div class="as-sec-b">' +
      '  <div class="as-2">' +
      '    <div class="as-f"><label>像素物种</label><select class="as-sel" data-f="species">' + speciesOpts + '</select></div>' +
      '    <div class="as-f"><label>围巾</label><div class="as-seg">' + SCARFS.map(s =>
      '      <button data-seg="scarf" data-v="' + s[0] + '" class="' + (draft.scarf === s[0] ? 'on' : '') + '">' + s[1] + '</button>').join('') + '</div></div>' +
      '  </div>' +
      '  <div class="as-note">换物种与围巾只影响场景里的像素形象；如果要换成自定义立绘，去 <a href="/characters.html" target="_blank" rel="noopener" style="color:var(--accent-d)">人物智能体</a> 上传头像。</div>' +
      '</div></div>';
  }

  /* ============================ 人格 ============================ */
  function tabPersona() {
    const pv = window.PixelAvatar ? window.PixelAvatar.of({ species: draft.species, scarf: draft.scarf, kind: draft.kind }, 26) : '';
    return '' +
      '<div class="as-sec"><div class="as-sec-h">说话方式<span class="hint">会直接影响场景对话</span></div><div class="as-sec-b">' +
      '  <div class="as-f"><label>语气</label><div class="as-chips">' + TONES.map(t =>
      '    <button class="as-chip ' + (draft.tone === t ? 'on' : '') + '" data-chip="tone" data-v="' + t + '">' + t + '</button>').join('') + '</div></div>' +
      '  <div class="as-f"><label>话量</label><div class="as-seg">' + VERBS.map(v =>
      '    <button data-seg="verbosity" data-v="' + v + '" class="' + (draft.verbosity === v ? 'on' : '') + '">' + v + '</button>').join('') + '</div></div>' +
      '  <div class="as-switch"><div class="tx"><b>气泡带表情</b><span>关掉之后更冷静、更像系统消息</span></div>' +
      '    <button class="as-toggle ' + (draft.emoji ? 'on' : '') + '" data-toggle="emoji" aria-label="气泡带表情"></button></div>' +
      '  <div class="as-2">' +
      '    <div class="as-f"><label>开场白<em>接活时先说这句</em></label>' +
      '      <input class="as-in" maxlength="48" data-f="greeting" placeholder="比如：交给我吧" value="' + esc(draft.greeting) + '"></div>' +
      '    <div class="as-f"><label>怎么称呼你</label>' +
      '      <input class="as-in" maxlength="12" data-f="addressAs" placeholder="你 / 老板 / 教练" value="' + esc(draft.addressAs) + '"></div>' +
      '  </div>' +
      '  <div class="as-f"><label>人物小传<em>' + draft.bio.length + '/180</em></label>' +
      '    <textarea class="as-ta" maxlength="180" data-f="bio" placeholder="背景、习惯、在意的事…">' + esc(draft.bio) + '</textarea></div>' +
      '</div></div>' +

      '<div class="as-sec"><div class="as-sec-h">效果预览<span class="hint">按当前设置生成</span></div><div class="as-sec-b">' +
      '  <div class="as-preview"><span class="pv-av">' + pv + '</span><div class="bub" data-live="preview">' + esc(sampleLine(draft)) + '</div></div>' +
      '  <div class="as-note">语气决定句尾和前缀，话量决定截断长度，开场白会在接第一条任务时先说一遍。这些都会出现在场景气泡与团队对话里。</div>' +
      '</div></div>';
  }

  /* ============================ 能力 ============================ */
  function tabAbility() {
    const skillPool = [];
    (S().agents || []).forEach(a => (a.skills || []).forEach(s => { if (skillPool.indexOf(s) < 0 && s !== draft.skills[0]) skillPool.push(s); }));
    ['文件整理', '检索', '汇总', '复核', '出图', '汇报'].forEach(s => { if (skillPool.indexOf(s) < 0) skillPool.push(s); });
    const suggests = skillPool.filter(s => draft.skills.indexOf(s) < 0).slice(0, 6);

    return '' +
      '<div class="as-sec"><div class="as-sec-h">技能标签<span class="hint">' + draft.skills.length + '/8 · 用于派活建议</span></div><div class="as-sec-b">' +
      '  <div class="as-chips" data-live="skills">' + (draft.skills.length ? draft.skills.map((s, i) =>
      '    <span class="as-tag"><span>' + esc(s) + '</span><button data-del="skills" data-i="' + i + '" aria-label="移除">✕</button></span>').join('') : '<span class="as-meta">还没有标签</span>') + '</div>' +
      '  <div class="as-addrow"><input class="as-in" maxlength="14" data-add-input="skills" placeholder="加一个技能，回车确认">' +
      '    <button data-add="skills">添加</button></div>' +
      '  <div class="as-chips">' + suggests.map(s => '<button class="as-chip" data-suggest="skills" data-v="' + esc(s) + '">＋ ' + esc(s) + '</button>').join('') + '</div>' +
      '</div></div>' +

      '<div class="as-sec"><div class="as-sec-h">产能与节奏<span class="hint">立即影响执行</span></div><div class="as-sec-b">' +
      '  <div class="as-f"><label>队列上限<em>同时只跑 1 条，其余排队</em></label>' +
      '    <div class="as-range"><input type="range" min="1" max="8" step="1" value="' + draft.capacity + '" data-num="capacity" data-out="capOut">' +
      '    <b id="capOut">' + draft.capacity + ' 条</b></div></div>' +
      '  <div class="as-f"><label>执行速度<em>影响真实执行</em></label>' +
      '    <div class="as-range"><input type="range" min="0.5" max="2" step="0.1" value="' + draft.speed + '" data-num="speed" data-out="spdOut">' +
      '    <b id="spdOut">×' + Number(draft.speed).toFixed(1) + '</b></div>' +
      '    <span class="as-meta" data-live="stepms">每步约 ' + Math.round(720 / (draft.speed || 1)) + 'ms</span></div>' +
      '  <div class="as-f"><label>自主度<em>低=每单都要确认</em></label><div class="as-seg">' + AUTOS.map(x =>
      '    <button data-seg="autonomy" data-v="' + x[0] + '" class="' + (draft.autonomy === x[0] ? 'on' : '') + '">' + x[1] + '</button>').join('') + '</div></div>' +
      '</div></div>' +

      '<div class="as-sec"><div class="as-sec-h">工具权限<span class="hint">关闭后这类活会被拦下</span></div><div class="as-sec-b">' +
      '  <div class="as-chips">' + TOOLS.map(t =>
      '    <button class="as-chip ' + (draft.tools.indexOf(t) >= 0 ? 'on' : '') + '" data-chip="tools" data-v="' + t + '" title="' + TOOL_DESC[t] + '">' + t + '</button>').join('') + '</div>' +
      '  <div class="as-note">只勾选这个 Agent 真正会用的工具。清单为空视为「不限制」；勾了清单但缺当前能力对应的工具，派活会被直接拒绝。</div>' +
      '</div></div>';
  }

  /* ============================ 边界 ============================ */
  function tabBounds() {
    const can = draft.boundaries.can || [];
    const cannot = draft.boundaries.cannot || [];
    const list = (arr, kind) => arr.length ? arr.map((s, i) =>
      '<span class="as-tag"><span>' + esc(s) + '</span><button data-del="' + kind + '" data-i="' + i + '" aria-label="移除">✕</button></span>').join('')
      : '<span class="as-meta">还没有条目</span>';

    return '' +
      '<div class="as-sec"><div class="as-sec-h">可以做<span class="hint">' + can.length + '/8</span></div><div class="as-sec-b">' +
      '  <div class="as-chips">' + list(can, 'can') + '</div>' +
      '  <div class="as-addrow"><input class="as-in" maxlength="40" data-add-input="can" placeholder="比如：读取沙箱内文件">' +
      '    <button data-add="can">添加</button></div>' +
      '</div></div>' +

      '<div class="as-sec"><div class="as-sec-h">绝对不做<span class="hint">命中词直接拦截</span></div><div class="as-sec-b">' +
      '  <div class="as-chips">' + list(cannot, 'cannot') + '</div>' +
      '  <div class="as-addrow"><input class="as-in" maxlength="40" data-add-input="cannot" placeholder="比如：删除未标记文件">' +
      '    <button data-add="cannot">添加</button></div>' +
      '  <div class="as-note">任务标题里出现这里的任意一条，服务端会拒绝派发并说明原因。最多 4 条，写关键短语即可。</div>' +
      '</div></div>' +

      '<div class="as-sec"><div class="as-sec-h">执行护栏</div><div class="as-sec-b">' +
      '  <div class="as-switch"><div class="tx"><b>高风险动作需要人工确认</b><span>删除 / 覆盖 / 发布 / 付款等词会先问你</span></div>' +
      '    <button class="as-toggle ' + (draft.requireApproval ? 'on' : '') + '" data-toggle="requireApproval" aria-label="人工确认"></button></div>' +
      '  <div class="as-2">' +
      '    <div class="as-f"><label>单任务时限<em>0 = 不限</em></label>' +
      '      <input class="as-in" type="number" min="0" max="3600" step="30" data-num="maxRuntime" value="' + draft.maxRuntime + '"></div>' +
      '    <div class="as-f"><label>失败自动重试</label><div class="as-seg">' + [0, 1, 2, 3].map(n =>
      '      <button data-seg="retries" data-v="' + n + '" class="' + (Number(draft.retries) === n ? 'on' : '') + '">' + (n === 0 ? '不重试' : n + ' 次') + '</button>').join('') + '</div></div>' +
      '  </div>' +
      '  <div class="as-f"><label>交接策略<em>多段任务怎么往下交</em></label><div class="as-seg">' + HANDOFFS.map(h =>
      '    <button data-seg="handoffPolicy" data-v="' + h[0] + '" class="' + (draft.handoffPolicy === h[0] ? 'on' : '') + '">' + h[1] + '</button>').join('') + '</div></div>' +
      '  <div class="as-note">重试只重跑失败的那一步；时限从任务真正开始执行时计；「只做本段」会跳过后续交接，整条链只由这个 Agent 完成。</div>' +
      '</div></div>';
  }

  /* ============================ 运行 ============================ */
  function tabRuntime() {
    const w = draft.workHours || { on: false, start: '09:30', end: '19:00' };
    return '' +
      '<div class="as-sec"><div class="as-sec-h">工作时段<span class="hint">到点自动上下班</span></div><div class="as-sec-b">' +
      '  <div class="as-switch"><div class="tx"><b>按工作时段自动切换</b><span>时段外自动下班，回到时段自动上工；有任务时不打断</span></div>' +
      '    <button class="as-toggle ' + (w.on ? 'on' : '') + '" data-toggle="workHours.on" aria-label="工作时段"></button></div>' +
      '  <div class="as-2">' +
      '    <div class="as-f"><label>上班</label><input class="as-in" type="time" data-f="workHours.start" value="' + esc(w.start) + '"></div>' +
      '    <div class="as-f"><label>下班</label><input class="as-in" type="time" data-f="workHours.end" value="' + esc(w.end) + '"></div>' +
      '  </div>' +
      '</div></div>' +

      '<div class="as-sec"><div class="as-sec-h">模型与生成参数<span class="hint">接入模型后生效</span></div><div class="as-sec-b">' +
      '  <div class="as-f"><label>模型档位</label><select class="as-sel" data-f="model">' +
      MODELS.map(m => '<option value="' + m[0] + '"' + (draft.model === m[0] ? ' selected' : '') + '>' + m[1] + '</option>').join('') + '</select></div>' +
      '  <div class="as-f"><label>温度<em>越低越稳定</em></label>' +
      '    <div class="as-range"><input type="range" min="0" max="1" step="0.1" value="' + draft.temperature + '" data-num="temperature" data-out="tmpOut">' +
      '    <b id="tmpOut">' + Number(draft.temperature).toFixed(1) + '</b></div></div>' +
      '  <div class="as-f"><label>最大输出 tokens</label>' +
      '    <input class="as-in" type="number" min="256" max="8192" step="256" data-num="maxTokens" value="' + draft.maxTokens + '"></div>' +
      '  <div class="as-note">当前是本地规则引擎：<b>速度、并发、边界、重试、时限、交接、工作时段立即生效</b>；模型与采样参数会保存进档案，等接入模型时直接使用。</div>' +
      '</div></div>' +

      '<div class="as-sec"><div class="as-sec-h">档案元数据</div><div class="as-sec-b">' +
      '  <div class="as-meta">更新于 ' + (function () { try { return new Date(getAgent(curId).updatedAt).toLocaleString('zh-CN'); } catch (e) { return '—'; } })() + '</div>' +
      '  <div class="as-meta">任务驱动状态：' + (getAgent(curId).taskDriven ? '由任务点亮' : '手动设置') + '</div>' +
      '</div></div>';
  }

  /* ============================ 渲染 ============================ */
  function renderBody() {
    const a = getAgent(curId);
    if (!a || !draft) return;
    const map = { overview: tabOverview, identity: tabIdentity, persona: tabPersona, ability: tabAbility, bounds: tabBounds, runtime: tabRuntime };
    root.querySelector('.as-body').innerHTML = (map[tab] || tabOverview)(a);
    root.querySelector('.as-body').scrollTop = 0;
    root.querySelectorAll('.as-tab').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  }

  function renderAll() {
    renderShell();
    renderBody();
    markDirty();
  }

  /* ============================ 交互 ============================ */
  function onClick(e) {
    const close = e.target.closest('[data-close]');
    if (close) { requestClose(); return; }

    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) { tab = tabBtn.dataset.tab; renderBody(); return; }

    const seg = e.target.closest('[data-seg]');
    if (seg) {
      const k = seg.dataset.seg, v = seg.dataset.v;
      setVal(k, (k === 'capacity' || k === 'retries') ? Number(v) : v);
      seg.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === seg));
      markDirty();
      if (k === 'tone' || k === 'verbosity') updateLive('preview');
      if (k === 'retries' || k === 'autonomy' || k === 'handoffPolicy') renderBody();
      return;
    }

    const chip = e.target.closest('[data-chip]');
    if (chip) {
      const k = chip.dataset.chip, v = chip.dataset.v;
      if (k === 'tone') {
        setVal('tone', v);
        chip.parentElement.querySelectorAll('[data-chip="tone"]').forEach(b => b.classList.toggle('on', b === chip));
        updateLive('preview');
        const tg = root.querySelector('[data-live="tone"]');
        if (tg) tg.textContent = v;
      } else if (k === 'tools') {
        const arr = (draft.tools || []).slice();
        const i = arr.indexOf(v);
        if (i >= 0) arr.splice(i, 1); else arr.push(v);
        setVal('tools', arr);
        chip.classList.toggle('on', i < 0);
      }
      markDirty();
      return;
    }

    const tog = e.target.closest('[data-toggle]');
    if (tog) {
      const k = tog.dataset.toggle;
      const next = !Boolean(val(k));
      setVal(k, next);
      tog.classList.toggle('on', next);
      markDirty();
      if (k === 'workHours.on') renderBody();
      return;
    }

    const del = e.target.closest('[data-del]');
    if (del) {
      const k = del.dataset.del, i = Number(del.dataset.i);
      const arr = k === 'skills' ? draft.skills : draft.boundaries[k];
      arr.splice(i, 1);
      markDirty();
      renderBody();
      return;
    }

    const sug = e.target.closest('[data-suggest]');
    if (sug) {
      const k = sug.dataset.suggest;
      const arr = (draft[k] || []).slice();
      if (arr.length >= 8) { toast('最多 8 个标签'); return; }
      if (arr.indexOf(sug.dataset.v) < 0) arr.push(sug.dataset.v);
      setVal(k, arr);
      markDirty();
      renderBody();
      return;
    }

    const add = e.target.closest('[data-add]');
    if (add) { addItem(add.dataset.add); return; }

    const act = e.target.closest('[data-act]');
    if (act) { doAction(act.dataset.act); return; }

    const trace = e.target.closest('[data-open-trace]');
    if (trace) {
      close(true);
      if (window.paw && window.paw.openTrace) window.paw.openTrace(trace.dataset.openTrace);
      return;
    }
  }

  function onInput(e) {
    const el = e.target.closest('[data-f],[data-num],[data-add-input]');
    if (el && el.hasAttribute('data-add-input')) {
      if (e.key === 'Enter') addItem(el.dataset.addInput, el);
      return;
    }
    if (!el) return;
    const k = el.dataset.f || el.dataset.num;
    if (!k) return;
    let v;
    if (el.hasAttribute('data-num')) {
      const n = Number(el.value);
      v = isFinite(n) ? n : 0;
      if (k === 'capacity') v = Math.min(8, Math.max(1, Math.round(v)));
      if (k === 'maxRuntime') v = Math.min(3600, Math.max(0, Math.round(v)));
      if (k === 'maxTokens') v = Math.min(8192, Math.max(256, Math.round(v)));
      if (k === 'temperature') v = Math.min(1, Math.max(0, Math.round(v * 10) / 10));
      if (k === 'speed') v = Math.min(2, Math.max(0.5, Math.round(v * 10) / 10));
    } else {
      v = el.value;
    }
    setVal(k, v);
    markDirty();

    if (el.dataset.out) {
      const out = $id(el.dataset.out);
      if (out) out.textContent = k === 'capacity' ? v + ' 条' : k === 'speed' ? '×' + Number(v).toFixed(1) : Number(v).toFixed(1);
    }
    if (k === 'speed') updateLive('stepms');
    if (k === 'name') {
      const h = root.querySelector('[data-live="name"]');
      if (h) h.textContent = el.value || '未命名';
    }
    if (k === 'tone' || k === 'verbosity' || k === 'emoji' || k === 'greeting' || k === 'addressAs') updateLive('preview');
    if (k === 'bio') {
      const lab = el.closest('.as-f') && el.closest('.as-f').querySelector('em');
      if (lab) lab.textContent = el.value.length + '/180';
    }
  }

  function onKeydown(e) {
    if (e.key === 'Enter' && e.target.hasAttribute('data-add-input')) {
      e.preventDefault();
      addItem(e.target.dataset.addInput, e.target);
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (isDirty() && !saving) save();
    }
  }

  function $id(id) { return document.getElementById(id); }

  function updateLive(which) {
    if (!root || !draft) return;
    if (which === 'preview') {
      const el = root.querySelector('[data-live="preview"]');
      if (el) el.textContent = sampleLine(draft);
    }
    if (which === 'stepms') {
      const el = root.querySelector('[data-live="stepms"]');
      if (el) el.textContent = '每步约 ' + Math.round(720 / (Number(draft.speed) || 1)) + 'ms';
    }
  }

  function addItem(kind, inputEl) {
    const input = inputEl || root.querySelector('[data-add-input="' + kind + '"]');
    if (!input) return;
    const v = input.value.trim();
    if (!v) return;
    if (kind === 'skills') {
      if (draft.skills.length >= 8) { toast('最多 8 个技能标签'); return; }
      if (draft.skills.indexOf(v) >= 0) { toast('这个标签已经有了'); return; }
      draft.skills.push(v);
    } else {
      const arr = draft.boundaries[kind];
      const max = kind === 'cannot' ? 4 : 8;
      if (arr.length >= max) { toast('最多 ' + max + ' 条'); return; }
      if (arr.indexOf(v) >= 0) { toast('这条已经写了'); return; }
      arr.push(v);
    }
    markDirty();
    renderBody();
    const again = root.querySelector('[data-add-input="' + kind + '"]');
    if (again) again.focus();
  }

  async function doAction(act) {
    const a = getAgent(curId);
    if (!a) return;
    if (act === 'save') { save(); return; }
    if (act === 'reset') {
      draft = clone(orig);
      renderAll();
      return;
    }
    if (act === 'delete') {
      const ok = await askConfirm({
        title: '删除「' + a.name + '」？',
        body: '会从办公室移除，TA 的任务记录也会一起清掉。这个操作不能撤销。',
        kv: [['工位', a.deskId || '未分配'], ['今日完成', (a.todayDone || 0) + ' 单']],
        ok: '确认删除', danger: true
      });
      if (!ok) return;
      const out = await window.api('/api/agents/' + a.id, 'DELETE');
      if (out && out.error) { toast(out.error); return; }
      close(true);
      window.refresh && window.refresh();
      toast('已移除「' + a.name + '」');
      return;
    }
    if (act === 'task') {
      const sug = (window.TASK_SUGGEST || {})[a.capability] || ['处理一个临时任务'];
      const out = await window.api('/api/tasks', 'POST', { agentId: a.id, title: sug[0] });
      if (out && out.error) { toast(out.error); return; }
      window.refresh && window.refresh();
      toast('已派给 ' + a.name);
      return;
    }
    if (act === 'rest') {
      await window.api('/api/status', 'POST', { agentId: a.id, status: a.status === 'break' ? 'idle' : 'break' });
      await window.refresh && window.refresh();
      renderShell(); renderBody();
      return;
    }
    if (act === 'off') {
      await window.api('/api/status', 'POST', { agentId: a.id, status: a.status === 'offline' ? 'idle' : 'offline' });
      await window.refresh && window.refresh();
      renderShell(); renderBody();
      return;
    }
  }

  /* ============================ 保存 ============================ */
  async function save() {
    if (!draft || !curId || saving) return;
    const keys = dirtyKeys();
    if (!keys.length) return;
    if (!String(draft.name || '').trim()) { toast('名字不能为空'); tab = 'identity'; renderBody(); return; }

    const patch = {};
    keys.forEach(k => { patch[k] = draft[k]; });
    // 工位为空时传 null，服务端才会真的腾出工位
    if (patch.deskId === '') patch.deskId = null;

    saving = true;
    markDirty(true);
    const out = await window.api('/api/agents/' + curId, 'PATCH', patch);
    saving = false;
    if (out && out.error) {
      markDirty(true);
      toast(out.error);
      return;
    }
    const fresh = (out && out.agent) || getAgent(curId);
    if (fresh) {
      draft = pick(fresh);
      orig = clone(draft);
    }
    await (window.refresh ? window.refresh() : Promise.resolve());
    if (root && root.classList.contains('on') && getAgent(curId)) {
      renderShell(); renderBody(); markDirty(true);
    }
    toast('已保存 · ' + keys.length + ' 项修改');
  }

  /* ============================ 开关 ============================ */
  function openAgentSettings(id) {
    const a = getAgent(id);
    if (!a) { toast('这个 Agent 已经不在办公室了'); return; }
    if (root && root.classList.contains('on') && isDirty() && id !== curId) {
      toast('先保存或撤销当前的修改，再切换');
      return;
    }
    curId = id;
    tab = 'overview';
    draft = pick(a);
    orig = clone(draft);
    ensure();
    renderAll();
    root.classList.add('on');
    root.setAttribute('aria-hidden', 'false');
    window.select && window.select(id);
    setTimeout(() => {
      const first = root.querySelector('.as-body input, .as-body textarea, .as-body select, .as-tab');
      if (first) first.focus({ preventScroll: true });
    }, 60);
  }

  function close(force) {
    if (!root) return;
    root.classList.remove('on');
    root.setAttribute('aria-hidden', 'true');
    curId = null; draft = null; orig = null; closeAt = 0;
    if (force !== true) window.refresh && window.refresh();
  }

  function requestClose() {
    if (!isDirty()) { close(); return; }
    const now = Date.now();
    if (now - closeAt < 2200) { close(); return; }
    closeAt = now;
    toast('还有未保存的修改，再按一次 Esc 放弃');
    markDirty();
  }

  /* ============================ 外部同步 ============================ */
  setInterval(() => {
    if (!root || !root.classList.contains('on') || !curId) return;
    const a = getAgent(curId);
    if (!a) { close(true); return; }
    const st = statusOf(a);
    const dot = root.querySelector('.as-id .dot');
    if (dot) dot.style.background = st.color;
    const stEl = root.querySelector('[data-live="status"]');
    if (stEl) stEl.textContent = st.txt;
    const nm = root.querySelector('[data-live="name"]');
    if (nm && document.activeElement !== nm) nm.textContent = a.name;
    if (tab === 'overview') {
      const set = (k, v) => { const el = root.querySelector('[data-live="' + k + '"]'); if (el) el.textContent = v; };
      const done = a.totalDone || 0, failed = a.totalFailed || 0;
      set('today', a.todayDone || 0);
      set('total', done);
      set('rate', (done + failed) ? Math.round(done / (done + failed) * 100) + '%' : '—');
      set('load', loadOf(a).loadPct + '%');
      const hero = root.querySelector('[data-live="hero"]');
      if (hero && !isDirty()) {
        const active = (S().tasks || []).find(t => t.agentId === a.id && t.status === 'running');
        const q = (S().tasks || []).filter(t => t.agentId === a.id && t.status === 'queued').length;
        const b = hero.querySelector('b');
        const p = hero.querySelector('p');
        if (b) b.textContent = active ? '正在执行「' + active.title + '」' : q ? '空闲，队列里还有 ' + q + ' 条' : st.txt;
        if (p) p.textContent = active ? '共 ' + (active.steps || []).length + ' 步 · 已完成 ' + (active.doneCount || 0) + ' 步' : (a.greeting || '随时可以派活，也可以先调一下档案。');
      }
    }
  }, 900);

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!root || !root.classList.contains('on')) return;
    if (document.querySelector('.as-confirm')) return;
    requestClose();
  }, true);

  /* ============================ 深链 ============================ */
  function openFromHash() {
    const m = /agent=([\w-]+)/.exec(location.hash || '');
    if (!m) return;
    let tries = 0;
    const timer = setInterval(() => {
      const a = getAgent(m[1]);
      if (a) {
        clearInterval(timer);
        openAgentSettings(a.id);
      } else if (++tries > 24) {
        clearInterval(timer);
      }
    }, 250);
  }
  openFromHash();
  window.addEventListener('hashchange', openFromHash);

  /* ============================ 暴露 ============================ */
  window.paw = window.paw || {};
  window.paw.openAgentSettings = openAgentSettings;
  window.paw.confirmApproval = askConfirm;
  window.paw.agentSettingsOpen = () => Boolean(root && root.classList.contains('on'));
})();
