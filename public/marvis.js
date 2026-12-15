/* ============================================================
   marvis · 控制台
   开发者的平台控制面：模型、Agent、工具、场景、运行、扩展、评测
   ============================================================ */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const S = {
    me: null, ws: null, stats: null, metrics: [], models: [], agents: [], teams: [], tools: [],
    scenarios: [], extensions: [], knowledge: [], runs: [], keys: [], evals: [], automation: null,
    page: 'overview', selectedRun: null, loaded: false
  };

  const PAGE = {
    overview: ['概览', '运行状态'],
    agents: ['Agents', '角色与策略'],
    models: ['模型', '路由与健康'],
    tools: ['工具', '白名单契约'],
    sports: ['体育能力', '工具与场景'],
    runs: ['运行', '轨迹与计量'],
    automation: ['自动化', '规则与报告'],
    extensions: ['扩展', '接入能力'],
    eval: ['评测', '隔离自检'],
    keys: ['API Keys', '开放凭证']
  };

  async function api(url, method, body) {
    const res = await fetch(url, {
      method: method || 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    let out = {};
    try { out = await res.json(); } catch {}
    if (res.status === 401 && !url.includes('/auth/login')) { showLogin(); throw new Error('未登录'); }
    return out;
  }

  function toast(text, kind) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    if (kind === 'bad') el.style.background = '#8F3030';
    el.textContent = text;
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  const fmt = n => (n == null ? '—' : Number(n).toLocaleString('zh-CN'));
  const money = n => {
    if (n == null) return '—';
    const v = Number(n);
    if (!isFinite(v)) return '—';
    return '¥' + (Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(4));
  };
  const modelMoney = m => {
    const sym = m.currency === 'USD' ? '$' : '¥';
    return sym + Number(m.costPer1kIn || 0).toFixed(2) + ' / ' + sym + Number(m.costPer1kOut || 0).toFixed(2);
  };
  const modelKeyName = m => {
    if (m.provider === 'zhipu') return 'ZHIPU_API_KEY';
    if (m.provider === 'workbuddy') return 'WORKBUDDY_API_KEY';
    if (m.provider === 'openai') return 'MARVIS_OPENAI_API_KEY';
    return '对应 API Key';
  };
  const modelErrorInfo = m => {
    const raw = String((m && m.healthError) || '');
    if (!raw) return null;
    if (/401|403|令牌|unauthorized|invalid.*(key|token)/i.test(raw)) {
      return { label: '密钥失效/过期', hint: '更新环境变量（或 .env）里的 ' + modelKeyName(m) + ' 后重启服务再点重试' };
    }
    if (/429|quota|额度|rate limit/i.test(raw)) {
      return { label: '额度或频率受限', hint: '检查该模型的配额/账单后点重试' };
    }
    if (/ENOTFOUND|ECONN|fetch failed|timeout|超时|网络/i.test(raw)) {
      return { label: '网络连接失败', hint: '检查网络或 Base URL 后点重试' };
    }
    return { label: '调用失败', hint: '点重试；仍失败可展开原始错误' };
  };
  const modelBadge = m => {
    const err = modelErrorInfo(m);
    if (err) return '<span class="badge bad" title="' + esc(err.label + ' · ' + err.hint) + '">' + esc(err.label) + '</span>';
    const s = !m.available
      ? { cls: 'bad', text: '不可用', title: m.note || '缺少密钥或已停用' }
      : m.verified === true
        ? { cls: 'ok', text: '已验证', title: '最近一次调用成功' }
        : { cls: '', text: '未验证', title: '密钥已配置，尚未调用验证' };
    return '<span class="badge ' + s.cls + '" title="' + esc(s.title) + '">' + s.text + '</span>';
  };
  const escAttr = s => esc(s).replace(/'/g, '&#39;');
  const clock = iso => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d)) return '—';
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };
  const dateTime = iso => {
    if (!iso) return '—';
    const d = new Date(iso);
    return isNaN(d) ? '—' : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + clock(iso);
  };

  const statusBadge = st => {
    const m = { completed: ['ok', '完成'], failed: ['bad', '失败'], running: ['info', '运行中'], cancelling: ['warn', '取消中'], cancelled: ['', '已取消'] };
    const x = m[st] || ['', st || '—'];
    return '<span class="badge ' + x[0] + '">' + x[1] + '</span>';
  };
  const tierBadge = t => {
    const c = t === 'A' ? 'ok' : t === 'B' ? 'warn' : 'bad';
    return '<span class="badge ' + c + '">' + t + ' 级</span>';
  };
  const policyName = { cost: '成本优先', balanced: '均衡', quality: '质量优先', fast: '延迟优先' };
  const kindName = { tool: '工具', agent: 'Agent', knowledge: '知识', model: '模型', scenario: '场景' };

  /* ============================ 登录 ============================ */
  function showLogin() {
    $('loginView').classList.remove('hidden');
    $('appView').classList.add('hidden');
  }
  function showApp() {
    $('loginView').classList.add('hidden');
    $('appView').classList.remove('hidden');
  }

  $('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('loginBtn');
    if (btn.classList.contains('loading')) return;
    btn.classList.add('loading');
    btn.disabled = true;
    btn.querySelector('span').textContent = '登录中';
    const out = await api('/api/marvis/auth/login', 'POST', { email: $('email').value.trim(), password: $('password').value });
    if (out.error) {
      toast(out.error, 'bad');
      const card = $('loginForm');
      card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
      btn.classList.remove('loading'); btn.disabled = false;
      btn.querySelector('span').textContent = '登录';
      return;
    }
    btn.querySelector('span').textContent = '进入工作台';
    // 学员进入成员工作台；owner/developer 进入控制面/工位。
    setTimeout(() => { location.href = out.user.role === 'member' ? '/workbench' : '/studio'; }, 180);
  });

  /* 演示账号快捷填充：DOM 里可能没有这个区块（登录页改版后已移除），
     这里必须容错——顶层解引用 null 会中断整个脚本，导致控制台无法初始化。 */
  const demoBox = $('demoAccounts');
  if (demoBox) {
    demoBox.addEventListener('click', e => {
      const b = e.target.closest('[data-email]');
      if (!b) return;
      const em = $('email'), pw = $('password');
      if (em) em.value = b.dataset.email;
      if (pw) pw.value = b.dataset.password || '';
      demoBox.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    });
  }

  $('btnLogout').addEventListener('click', async () => {
    await api('/api/marvis/auth/logout', 'POST', {});
    S.me = null; S.loaded = false;
    showLogin();
  });

  /* ============================ 启动 ============================ */
  async function boot() {
    const me = await api('/api/marvis/auth/me');
    if (me.error) return showLogin();
    if (me.user.role === 'member') { location.replace('/workbench'); return; }
    S.me = me.user; S.ws = me.workspace;
    const d = await api('/api/marvis/bootstrap');
    if (d.error) { toast(d.error, 'bad'); return; }
    Object.assign(S, {
      stats: d.stats, models: d.models, metrics: d.metrics, agents: d.agents, teams: d.teams,
      tools: d.tools, scenarios: d.scenarios, extensions: d.extensions,
      knowledge: d.knowledge, runs: d.recentRuns || []
    });
    S.loaded = true;
    paintUser();
    showApp();
    await loadAutomation();
    const [hash, runId] = (location.hash || '').replace('#/', '').split('/');
    go(PAGE[hash] ? hash : 'overview', true);
    if (hash === 'runs' && runId) openRun(decodeURIComponent(runId), false);
  }

  async function loadAutomation() {
    try {
      const d = await api('/api/marvis/automation');
      S.automation = d.error ? { installed: false, error: d.error, reports: d.reports || [] } : d;
    } catch (e) {
      S.automation = { installed: false, error: e.message, reports: [] };
    }
  }

  function paintUser() {
    if (!S.me) return;
    $('wsName').textContent = S.ws.name;
    $('wsPlan').textContent = S.ws.plan + ' · ' + fmt(S.ws.usedTokens) + ' / ' + fmt(S.ws.quotaTokens) + ' tokens';
    $('userName').textContent = S.me.name;
    $('userRole').textContent = S.me.role + ' · ' + (S.me.title || '');
    $('userAv').textContent = String(S.me.name || 'M').slice(0, 1);
  }

  const nav = $('nav');
  nav.addEventListener('click', e => {
    const b = e.target.closest('[data-page]');
    if (!b) return;
    go(b.dataset.page);
  });

  function go(page, silent) {
    if (!silent) closeModal();
    S.page = page;
    nav.querySelectorAll('[data-page]').forEach(b => b.classList.toggle('on', b.dataset.page === page));
    $('pageTitle').textContent = PAGE[page][0];
    $('pageSub').textContent = PAGE[page][1];
    if (!silent) history.replaceState(null, '', '#/' + page);
    render();
  }

  function render() {
    const v = $('view');
    if (!S.loaded) { v.innerHTML = '<div class="empty">加载中…</div>'; return; }
    if (S.page === 'overview') v.innerHTML = pageOverview();
    else if (S.page === 'agents') v.innerHTML = pageAgents();
    else if (S.page === 'models') v.innerHTML = pageModels();
    else if (S.page === 'tools') v.innerHTML = pageTools();
    else if (S.page === 'sports') v.innerHTML = pageSports();
    else if (S.page === 'runs') v.innerHTML = pageRuns();
    else if (S.page === 'automation') v.innerHTML = pageAutomation();
    else if (S.page === 'extensions') v.innerHTML = pageExtensions();
    else if (S.page === 'eval') v.innerHTML = pageEval();
    else if (S.page === 'keys') v.innerHTML = pageKeys();
  }

  /* ============================ 概览 ============================ */
  function pageOverview() {
    const st = S.stats || {};
    const max = Math.max.apply(null, (st.series || []).map(x => x.runs).concat([1]));
    const bars = (st.series || []).map(x =>
      '<div class="col ' + (x.runs ? 'on' : '') + '"><i style="height:' + Math.max(2, Math.round(x.runs / max * 68)) + 'px"></i><span>' + x.date.slice(5).replace('-', '/') + '</span></div>'
    ).join('');

    const modelRows = S.models.map(m =>
      '<div class="li"><span class="dot ' + (m.available ? 'ok' : 'off') + '"></span>' +
      '<span class="t">' + esc(m.name) + ' <span class="tiny muted">' + esc(m.provider) + '</span></span>' +
      modelBadge(m) +
      '<span class="tiny muted">Q' + m.qualityScore + '</span></div>'
    ).join('');

    const recent = (S.runs || []).length ? S.runs.map(r =>
      '<tr data-run="' + r.id + '" style="cursor:pointer">' +
      '<td class="t">' + esc(r.task) + '</td>' +
      '<td>' + esc(r.scenarioName || '') + '</td>' +
      '<td>' + statusBadge(r.status) + '</td>' +
      '<td class="mono">' + fmt(r.tokens) + '</td>' +
      '<td class="mono">' + money(r.cost) + '</td>' +
      '<td class="s">' + clock(r.startedAt) + '</td></tr>'
    ).join('') : '<tr><td colspan="6"><div class="empty">还没有运行。从场景或「新建运行」开始。</div></td></tr>';

    return '' +
      '<div class="grid g4">' +
      kpi('运行总数', fmt(st.runs), (st.failed || 0) + ' 次失败 · ' + (st.completed || 0) + ' 次成功') +
      kpi('成功率', st.successRate == null ? '—' : st.successRate + '%', '已完成 / 总运行') +
      kpi('Token 用量', fmt(st.tokens), '工作区配额 ' + fmt(S.ws.quotaTokens)) +
      kpi('已知成本', money(st.cost), '不含 DeepSeek 直连 · 平均延迟 ' + (st.avgLatency || 0) + 'ms', 'lime') +
      '</div>' +

      '<div class="grid g2" style="margin-top:12px">' +
      '  <div class="card"><div class="card-h">近 7 天运行<span class="sp"></span><span class="sub"></span></div>' +
      '    <div class="card-b"><div class="chart">' + bars + '</div>' +
      '      <div class="row" style="margin-top:10px"><span class="tiny muted">总 Token ' + fmt(st.tokens) + '</span><span class="sp"></span><span class="tiny muted">已知成本（不含 DeepSeek 直连）' + money(st.cost) + '</span></div>' +
      '    </div></div>' +
      '  <div class="card"><div class="card-h">模型健康<span class="sp"></span><span class="sub"></span></div>' +
      '    <div class="card-b" style="padding:8px 14px"><div class="list">' + modelRows + '</div>' +
      '      <div class="notice" style="margin-top:8px">缺密钥不路由；失败会回退 mock；成本按人民币折算。</div>' +
      '    </div></div>' +
      '</div>' +

      '<div class="card" style="margin-top:12px"><div class="card-h">最近运行<span class="sp"></span><span class="link" data-go="runs">查看全部</span></div>' +
      '<div style="overflow:auto"><table class="table"><thead><tr><th>任务</th><th>场景</th><th>状态</th><th>Tokens</th><th>成本</th><th>开始</th></tr></thead><tbody>' + recent + '</tbody></table></div></div>' +

      '<div class="grid g2" style="margin-top:12px">' +
      '  <div class="card"><div class="card-h">Agent 团队<span class="sp"></span><span class="link" data-go="agents">管理</span></div>' +
      '    <div class="card-b" style="display:grid;gap:8px">' +
      S.agents.slice(0, 5).map(a => '<div class="row"><span class="agent-av pxsvg" style="width:28px;height:28px;border-radius:8px">' + pixAvatar(a, 26) + '</span><div style="min-width:0"><b style="font-size:11.5px">' + esc(a.name) + '</b><span class="tiny muted" style="display:block">' + esc(a.role) + ' · ' + esc(policyName[a.modelPolicy] || a.modelPolicy) + '</span></div><span class="sp"></span><span class="badge">' + (a.tools || []).length + ' tools</span></div>').join('') +
      '    </div></div>' +
      '  <div class="card"><div class="card-h">从场景开始<span class="sp"></span><span class="sub">体育领域工具已编排好</span></div>' +
      '    <div class="card-b" style="display:grid;gap:7px">' +
      S.scenarios.map(s => '<button class="row" data-scenario="' + s.id + '" style="width:100%;text-align:left;border:1px solid var(--line);border-radius:9px;padding:8px 10px;background:#FBFCF7"><div><b style="font-size:11.5px">' + esc(s.name) + '</b><span class="tiny muted" style="display:block">' + esc(s.description) + '</span></div><span class="sp"></span><span class="badge lime">运行</span></button>').join('') +
      '    </div></div>' +
      '</div>';
  }

  function kpi(label, value, foot, cls) {
    return '<div class="card kpi ' + (cls || '') + '"><div class="lab">' + label + '</div><b>' + value + '</b><div class="foot">' + foot + '</div></div>';
  }

  /* ============================ Agents ============================ */
  function pageAgents() {
    return '<div class="page-head"><div><h2>Agent 团队</h2><p>角色是契约：system prompt、工具白名单、模型策略、边界。点击卡片查看与编辑。</p></div><span class="sp"></span>' +
      '<button class="btn primary" data-new-agent>新建 Agent</button></div>' +
      '<div class="agents">' + S.agents.map(a => agentCard(a)).join('') + '</div>' +
      '<div class="notice" style="margin-top:12px">Agent 不直接持有模型密钥，也不直接写业务数据；模型调用统一走网关，工具调用统一走注册中心。</div>';
  }

  function pixAvatar(a, size) {
    if (window.PixelAvatar && a && a.species) {
      return window.PixelAvatar.of({ species: a.species, scarf: a.scarf || 'green', kind: 'agent' }, size || 36);
    }
    return '<b style="font-size:' + Math.round((size || 36) * 0.36) + 'px">' + esc(String((a && a.name) || 'M').slice(0, 1)) + '</b>';
  }

  function agentCard(a) {
    return '<div class="card agent" data-agent="' + a.id + '">' +
      '<div class="agent-top"><span class="agent-av pxsvg">' + pixAvatar(a, 34) + '</span>' +
      '<div style="min-width:0"><h4>' + esc(a.name) + (a.cn ? ' <span class="tiny muted">' + esc(a.cn) + '</span>' : '') + '</h4>' +
      '<div class="role">' + esc(a.role) + ' · ' + esc(policyName[a.modelPolicy] || a.modelPolicy) + '</div></div>' +
      '<span class="sp"></span><span class="dot ' + (a.status === 'active' ? 'ok' : 'off') + '"></span></div>' +
      '<div class="desc">' + esc(a.persona || a.systemPrompt || '') + '</div>' +
      '<div class="tags">' + (a.skills || []).slice(0, 4).map(s => '<span class="tag">' + esc(s) + '</span>').join('') + '</div>' +
      '<div class="agent-foot"><span>' + (a.tools || []).length + ' 个工具</span><span class="sp"></span><span>' + (a.boundaries || []).length + ' 条边界</span></div>' +
      '</div>';
  }

  function openAgent(id) {
    const a = S.agents.find(x => x.id === id);
    if (!a) return;
    const can = S.me.role !== 'viewer';
    modal('Agent · ' + a.name,
      '<div class="grid g2">' +
      '<div class="field" style="margin-top:0"><label>名称</label><input class="input" id="agName" value="' + escAttr(a.name) + '" ' + (can ? '' : 'disabled') + '></div>' +
      '<div class="field" style="margin-top:0"><label>角色</label><input class="input" id="agRole" value="' + escAttr(a.role) + '" ' + (can ? '' : 'disabled') + '></div>' +
      '</div>' +
      '<div class="field"><label>一句话人设</label><input class="input" id="agPersona" value="' + escAttr(a.persona || '') + '" ' + (can ? '' : 'disabled') + '></div>' +
      '<div class="field"><label>System Prompt</label><textarea class="textarea" id="agPrompt" rows="5" ' + (can ? '' : 'disabled') + '>' + esc(a.systemPrompt || '') + '</textarea></div>' +
      '<div class="grid g2">' +
      '<div class="field"><label>模型策略</label><select class="select" id="agPolicy" ' + (can ? '' : 'disabled') + '>' + ['cost', 'balanced', 'quality', 'fast'].map(p => '<option value="' + p + '"' + (a.modelPolicy === p ? ' selected' : '') + '>' + policyName[p] + '</option>').join('') + '</select></div>' +
      '<div class="field"><label>状态</label><select class="select" id="agStatus" ' + (can ? '' : 'disabled') + '><option value="active"' + (a.status === 'active' ? ' selected' : '') + '>启用</option><option value="paused"' + (a.status !== 'active' ? ' selected' : '') + '>暂停</option></select></div>' +
      '</div>' +
      '<div class="field"><label>技能</label><div class="tags">' + (a.skills || []).map(s => '<span class="tag">' + esc(s) + '</span>').join('') + '</div></div>' +
      '<div class="field"><label>工具白名单</label><div class="tags">' + ((a.tools || []).length ? a.tools.map(t => '<span class="tag">' + esc(t) + '</span>').join('') : '<span class="tiny muted">无工具（只做解释）</span>') + '</div></div>' +
      '<div class="field"><label>边界</label><div class="tags">' + (a.boundaries || []).map(s => '<span class="tag">' + esc(s) + '</span>').join('') + '</div></div>' +
      '<div class="notice">Agent 的数值结论必须来自工具结果；模型只负责理解、编排与解释。</div>',
      can ? '<button class="btn" data-close>取消</button><button class="btn primary" id="agSave">保存</button>' : '<button class="btn" data-close>关闭</button>'
    );
    if (can) $('agSave').onclick = async () => {
      const out = await api('/api/marvis/agents/' + a.id, 'PATCH', {
        name: $('agName').value.trim(), role: $('agRole').value.trim(),
        persona: $('agPersona').value.trim(), systemPrompt: $('agPrompt').value,
        modelPolicy: $('agPolicy').value, status: $('agStatus').value
      });
      if (out.error) return toast(out.error, 'bad');
      closeModal(); await refresh(); toast('Agent 已更新');
    };
  }

  function newAgent() {
    modal('新建 Agent',
      '<div class="grid g2"><div class="field" style="margin-top:0"><label>名称</label><input class="input" id="naName" placeholder="例如 Vega"></div>' +
      '<div class="field" style="margin-top:0"><label>角色</label><input class="input" id="naRole" placeholder="例如 体育数据"></div></div>' +
      '<div class="field"><label>人设</label><input class="input" id="naPersona" placeholder="一句话描述工作方式"></div>' +
      '<div class="field"><label>System Prompt</label><textarea class="textarea" id="naPrompt" rows="4" placeholder="职责、输入输出、边界"></textarea></div>' +
      '<div class="field"><label>模型策略</label><select class="select" id="naPolicy"><option value="balanced">均衡</option><option value="cost">成本优先</option><option value="quality">质量优先</option><option value="fast">延迟优先</option></select></div>' +
      '<div class="field"><label>工具白名单</label><div style="display:grid;gap:4px;max-height:130px;overflow:auto">' + S.tools.map(t => '<label class="row" style="font-size:11px"><input type="checkbox" value="' + escAttr(t.name) + '" class="naTool"> ' + esc(t.name) + ' <span class="tiny muted">' + esc(t.label) + '</span></label>').join('') + '</div></div>',
      '<button class="btn" data-close>取消</button><button class="btn primary" id="naSave">创建</button>'
    );
    $('naSave').onclick = async () => {
      const tools = Array.from(document.querySelectorAll('.naTool:checked')).map(x => x.value);
      const out = await api('/api/marvis/agents', 'POST', {
        name: $('naName').value.trim(), role: $('naRole').value.trim(),
        persona: $('naPersona').value.trim(), systemPrompt: $('naPrompt').value,
        modelPolicy: $('naPolicy').value, tools
      });
      if (out.error) return toast(out.error, 'bad');
      closeModal(); await refresh(); toast('Agent 已创建');
    };
  }

  /* ============================ 模型 ============================ */
  function pageModels() {
    return '<div class="page-head"><div><h2>模型网关</h2><p>统一接入、策略路由、可用性探测与调用计量。</p></div><span class="sp"></span>' +
      (S.me.role === 'owner' ? '<button class="btn primary" data-new-model>添加模型</button>' : '') + '</div>' +
      '<div class="card" style="margin-bottom:12px"><div class="card-b route-box">' +
      '<b style="font-size:12px">路由测试</b><select class="select" id="routePolicy"><option value="balanced">均衡</option><option value="cost">成本优先</option><option value="quality">质量优先</option><option value="fast">延迟优先</option></select>' +
      '<button class="btn sm" id="routeTest">测试</button><span class="tiny muted" id="routeOut">按策略从可用模型中选择</span>' +
      '</div></div>' +
      '<div class="card">' + S.models.map(m => {
        const err = modelErrorInfo(m);
        return '<div class="model" style="border-bottom:1px solid #F0F3EA">' +
        '<div class="nm"><b>' + esc(m.name) + '</b><span>' + esc(m.provider) + ' · ' + esc(m.model) + ' · ' + fmt(m.contextWindow) + ' ctx · ' + esc(m.currency || 'CNY') + '</span>' +
        '<div class="row" style="margin-top:5px"><span class="dot ' + (m.available ? 'ok' : 'off') + '"></span>' + modelBadge(m) + '<span class="badge">' + esc(m.status) + '</span>' + (m.capabilities || []).map(c => '<span class="tag">' + esc(c) + '</span>').join('') + '</div></div>' +
        '<div class="metrics">' +
        metric('质量', m.qualityScore, '%') + metric('延迟', m.latencyScore, '%') + metric('成本 /1k 入/出', Math.min(100, m.costPer1kIn * 20), modelMoney(m)) +
        '</div>' +
        '<div class="row"><button class="btn sm" data-test-model="' + m.id + '">' + (err ? '重试' : '测试调用') + '</button>' +
        (err ? '<span class="tiny" style="color:var(--bad)">' + esc(err.label) + ' · ' + esc(err.hint) + '</span>' +
          '<details class="tiny muted" style="max-width:100%"><summary>原始错误</summary><code style="display:block;white-space:pre-wrap;word-break:break-all">' + esc(m.healthError) + '</code></details>' : '') + '</div>' +
        '</div>';
      }).join('') + '</div>' +
      '<div class="notice" style="margin-top:12px">路由只会选择「可用」模型；未验证的模型显示为「未验证」（密钥已配置但尚未测试）。成本统一折算为人民币（USD→CNY 7.2），mock 不计费；调用失败后 5 分钟内不自动路由，可手动测试恢复。</div>';
  }

  function metric(label, value, display) {
    return '<div class="metric"><div class="lab">' + label + '</div><div class="bar"><i style="width:' + Math.max(2, Math.min(100, value)) + '%"></i></div><div class="val">' + display + '</div></div>';
  }

  function newModel() {
    modal('添加 OpenAI-compatible 模型',
      '<div class="grid g2"><div class="field" style="margin-top:0"><label>显示名</label><input class="input" id="nmName" placeholder="my-model"></div>' +
      '<div class="field" style="margin-top:0"><label>Provider</label><select class="select" id="nmProvider"><option value="openai-compatible">openai-compatible</option><option value="openai">openai</option></select></div></div>' +
      '<div class="grid g2"><div class="field"><label>模型 ID</label><input class="input" id="nmModel" placeholder="gpt-4o-mini"></div>' +
      '<div class="field"><label>Base URL</label><input class="input" id="nmBase" placeholder="https://api.example.com/v1"></div></div>' +
      '<div class="grid g3"><div class="field"><label>计价币种</label><select class="select" id="nmCurrency"><option value="CNY">人民币 CNY</option><option value="USD">美元 USD</option></select></div>' +
      '<div class="field"><label>质量分 0–100</label><input class="input" id="nmQ" type="number" value="75"></div>' +
      '<div class="field"><label>延迟分 0–100</label><input class="input" id="nmL" type="number" value="70"></div></div>' +
      '<div class="grid g2"><div class="field"><label>输入成本 /1k</label><input class="input" id="nmCI" type="number" value="0.1"></div>' +
      '<div class="field"><label>输出成本 /1k</label><input class="input" id="nmCO" type="number" value="0.3"></div></div>' +
      '<div class="notice">兼容服务请在服务端成对设置 <b>MARVIS_COMPAT_BASE_URL</b> 和 <b>MARVIS_COMPAT_API_KEY</b>，这里填写相同的服务地址。OpenAI 官方模型请配置 <b>MARVIS_OPENAI_API_KEY</b>，地址留空。</div>',
      '<button class="btn" data-close>取消</button><button class="btn primary" id="nmSave">添加</button>'
    );
    $('nmProvider').onchange = () => {
      const direct = $('nmProvider').value === 'openai';
      $('nmBase').disabled = direct;
      $('nmBase').placeholder = direct ? '使用官方地址' : 'https://api.example.com/v1';
    };
    $('nmSave').onclick = async () => {
      const out = await api('/api/marvis/models', 'POST', {
        name: $('nmName').value.trim(), provider: $('nmProvider').value,
        model: $('nmModel').value.trim() || $('nmName').value.trim(),
        baseUrl: $('nmBase').disabled ? '' : $('nmBase').value.trim(), currency: $('nmCurrency').value,
        qualityScore: Number($('nmQ').value),
        latencyScore: Number($('nmL').value), costPer1kIn: Number($('nmCI').value),
        costPer1kOut: Number($('nmCO').value)
      });
      if (out.error) return toast(out.error, 'bad');
      closeModal(); await refresh(); toast('模型已添加');
    };
  }

  /* ============================ 工具 ============================ */
  function pageTools() {
    return '<div class="page-head"><div><h2>工具注册中心</h2><p>每个工具都有 Schema、版本与只读标记；Agent 只能调用白名单内工具。</p></div></div>' +
      '<div class="card"><table class="table"><thead><tr><th>工具</th><th>说明</th><th>类型</th><th>版本</th><th></th></tr></thead><tbody>' +
      S.tools.map(t => '<tr><td><b>' + esc(t.name) + '</b><div class="s">' + esc(t.label) + '</div></td>' +
        '<td class="s" style="max-width:420px">' + esc(t.description) + '</td>' +
        '<td><span class="badge ' + (t.readOnly ? 'info' : 'warn') + '">' + (t.readOnly ? '只读' : '写入') + '</span> <span class="badge">' + esc(t.kind) + '</span></td>' +
        '<td class="mono">' + esc(t.version) + '</td>' +
        '<td><button class="btn sm" data-tool="' + escAttr(t.name) + '">调用</button></td></tr>').join('') +
      '</tbody></table></div>';
  }

  function sampleForTool(name) {
    if (name === 'sports.metric.quality') return { metric: 'fatigue', value: 4, unit: '分', at: new Date().toISOString(), deviceFamily: 'self_report' };
    if (name === 'sports.baseline') return { metric: 'srpe_load', windowDays: 28, measurements: Array.from({ length: 8 }, (_, i) => ({ value: 300 + i * 10, unit: 'AU', at: new Date(Date.now() - i * 86400000).toISOString() })) };
    if (name === 'sports.rules.evaluate') return { measurements: sampleMeasurements(520), profile: { daysPerWeek: 4, minutesPerSession: 60, injury: { status: 'cleared' } } };
    if (name === 'sports.plan.solve') return { profile: { daysPerWeek: 4, minutesPerSession: 60, injury: { status: 'cleared' } }, currentTier: 3, targetTier: 4, prevWeekLoad: 1000 };
    if (name === 'sports.knowledge.search') return { query: '睡眠 恢复', limit: 3 };
    if (name === 'platform.model.route') return { policy: 'balanced', require: ['chat'] };
    return {};
  }

  function openTool(name) {
    const t = S.tools.find(x => x.name === name);
    if (!t) return;
    modal('调用 · ' + name,
      '<div class="tiny muted" style="margin-bottom:6px">' + esc(t.description) + '</div>' +
      '<div class="field" style="margin-top:0"><label>输入 JSON</label><textarea class="textarea mono" id="toolInput" rows="9">' + esc(JSON.stringify(sampleForTool(name), null, 2)) + '</textarea></div>' +
      '<div class="field"><label>输出</label><pre class="code" id="toolOut" style="max-height:240px">尚未调用</pre></div>',
      '<button class="btn" data-close>关闭</button><button class="btn primary" id="toolRun">调用</button>'
    );
    $('toolRun').onclick = async () => {
      let input;
      try { input = JSON.parse($('toolInput').value || '{}'); }
      catch { return toast('输入不是合法 JSON', 'bad'); }
      $('toolOut').textContent = '调用中…';
      const out = await api('/api/marvis/tools/' + encodeURIComponent(name) + '/invoke', 'POST', { input });
      $('toolOut').textContent = JSON.stringify(out.output || out, null, 2);
    };
  }

  /* ============================ 体育能力 ============================ */
  function pageSports() {
    return '<div class="page-head"><div><h2>体育领域工具包</h2><p>平台不提供教练端/学员端；这些能力以工具与场景模板的形式供任何 Agent 或外部应用调用。</p></div></div>' +
      '<div class="grid g3" style="margin-bottom:12px">' +
      S.scenarios.map(s => '<div class="card scenario" data-scenario="' + s.id + '"><div class="row"><b>' + esc(s.name) + '</b><span class="sp"></span><span class="badge lime">运行</span></div>' +
        '<p>' + esc(s.description) + '</p><div class="tags">' + (s.steps || []).map(x => '<span class="tag">' + esc(x) + '</span>').join('') + '</div></div>').join('') +
      '</div>' +
      '<div class="split">' +
      '<div class="card"><div class="card-h">指标契约<span class="sp"></span><span class="sub">来自 sports.metrics.catalog</span></div>' +
      '<div style="overflow:auto"><table class="table"><thead><tr><th>指标</th><th>单位</th><th>等级</th><th>最小样本</th><th>算法版本</th><th>口径</th></tr></thead><tbody>' +
      S.metrics.map(m => '<tr><td><b>' + esc(m.name) + '</b><div class="s mono">' + esc(m.code) + '</div></td>' +
        '<td>' + esc(m.unit) + '</td><td>' + tierBadge(m.confidenceTier) + '</td><td class="mono">' + m.minSamples + '</td>' +
        '<td class="mono">' + esc(m.algorithmVersion) + '</td><td class="s" style="max-width:220px">' + esc(m.protocol) + '</td></tr>').join('') +
      '</tbody></table></div></div>' +
      '<div class="card"><div class="card-h">知识包<span class="sp"></span><span class="sub">带来源与等级</span></div><div class="card-b" style="display:grid;gap:8px">' +
      S.knowledge.map(k => '<div><div class="row"><b style="font-size:11px">' + esc(k.title) + '</b><span class="sp"></span><span class="badge">' + esc(k.evidenceLevel) + ' 级</span></div><div class="tiny muted">' + esc(k.source) + ' · ' + k.year + '</div></div>').join('') +
      '</div></div></div>' +
      '<div class="card" style="margin-top:12px"><div class="card-h">规则集<span class="sp"></span><span class="sub">A 级判定 / B 级提示 / C 级仅记录</span></div><div id="rulesBox" class="card-b">加载中…</div></div>';
  }

  async function loadRulesBox() {
    const box = $('rulesBox');
    if (!box) return;
    const out = await api('/api/marvis/tools/sports.rules.evaluate/invoke', 'POST', { input: { measurements: sampleMeasurements(520), profile: {} } });
    if (!out.output) { box.innerHTML = '<div class="empty">规则暂不可用</div>'; return; }
    box.innerHTML = '<div class="row" style="margin-bottom:8px"><span class="badge ' + (out.output.decision === 'down' ? 'warn' : 'ok') + '">示例判定：' + esc(out.output.decision) + '</span><span class="tiny muted">' + out.output.reasons.length + ' 条数值理由</span></div>' +
      '<div class="list">' + out.output.hits.map(h => '<div class="li"><span class="badge ' + (h.decision ? 'warn' : '') + '">' + esc(h.severity) + '</span><span class="t"><b>' + esc(h.code) + '</b> ' + esc(h.name) + '</span><span class="tiny muted">v' + h.version + '</span></div>').join('') + '</div>' +
      '<div class="notice" style="margin-top:8px">规则条件只能引用 A 级指标；B 级仅提示，C 级永远不会进入判定分支。</div>';
  }

  /* ============================ 运行 ============================ */
  function pageRuns() {
    return '<div class="page-head"><div><h2>运行轨迹</h2><p>每次运行包含模型调用、工具调用、交接与计量；可逐进入查看。</p></div><span class="sp"></span><button class="btn lime" data-new-run>新建运行</button></div>' +
      '<div class="card"><table class="table"><thead><tr><th>任务</th><th>场景</th><th>团队</th><th>状态</th><th>Steps</th><th>Tokens</th><th>成本</th><th>时间</th></tr></thead><tbody>' +
      (S.runs.length ? S.runs.map(r => '<tr data-run="' + r.id + '" style="cursor:pointer"><td class="t">' + esc(r.task) + '</td><td>' + esc(r.scenarioName) + '</td><td>' + esc(r.teamName) + '</td><td>' + statusBadge(r.status) + '</td><td class="mono">' + (r.steps || 0) + '</td><td class="mono">' + fmt(r.tokens) + '</td><td class="mono">' + money(r.cost) + '</td><td class="s">' + dateTime(r.startedAt) + '</td></tr>').join('') : '<tr><td colspan="8"><div class="empty">还没有运行</div></td></tr>') +
      '</tbody></table></div>';
  }

  async function openRun(id, updateHash = true) {
    const out = await api('/api/marvis/runs/' + id);
    if (out.error) return toast(out.error, 'bad');
    const r = out.run;
    S.selectedRun = r;
    if (updateHash) history.replaceState(null, '', '#/runs/' + encodeURIComponent(id));
    const canCancel = ['running', 'cancelling'].includes(r.status);
    const canResume = ['cancelled', 'failed'].includes(r.status);
    drawer('运行 · ' + r.task,
      (r.scenarioName || '') + ' · ' + (r.teamName || '') + ' · ' + (r.createdBy || ''),
      statusBadge(r.status) +
      '<span>Tokens <b>' + fmt(r.usage.tokens) + '</b></span>' +
      '<span>成本 <b>' + money(r.usage.cost) + '</b></span>' +
      '<span>步数 <b>' + r.steps.length + '</b></span>' +
      '<span>开始 <b>' + clock(r.startedAt) + '</b></span>' +
      (r.resumedFrom ? '<span>恢复自 <b class="mono">' + esc(r.resumedFrom) + '</b></span>' : ''),
      r.steps.map(s => stepHTML(s)).join('') +
      (r.output ? '<div class="card" style="margin-top:8px"><div class="card-h">最终输出</div><div class="card-b" style="font-size:11.5px;white-space:pre-wrap;line-height:1.65">' + esc(r.output.text || '') + '</div></div>' : '') +
      (r.error ? '<div class="notice" style="border-color:#EBD0D0;background:#FDF4F4;color:#8F3030">' + esc(r.error) + '</div>' : ''),
      '<button class="btn" data-close>关闭</button>' +
      (canCancel ? '<button class="btn danger" data-cancel-run="' + r.id + '">取消运行</button>' : '') +
      (canResume ? '<button class="btn primary" data-resume-run="' + r.id + '">恢复运行</button>' : '') +
      (r.scenarioId ? '<button class="btn" data-rerun="' + r.id + '">再跑一次</button>' : '')
    );
    const cancelAction = $('modalRoot').querySelector('[data-cancel-run]');
    if (cancelAction) cancelAction.onclick = async () => {
      cancelAction.disabled = true;
      const out = await api('/api/marvis/runs/' + encodeURIComponent(r.id) + '/cancel', 'POST', {});
      if (out.error) { cancelAction.disabled = false; return toast(out.error, 'bad'); }
      toast('已请求取消');
      const refreshDrawer = () => { if ($('modalRoot').querySelector('.drawer')) openRun(r.id, false); };
      setTimeout(refreshDrawer, 700);
      setTimeout(refreshDrawer, 1800);
    };
    const resumeAction = $('modalRoot').querySelector('[data-resume-run]');
    if (resumeAction) resumeAction.onclick = async () => {
      resumeAction.disabled = true;
      resumeAction.textContent = '恢复中…';
      const out = await api('/api/marvis/runs/' + encodeURIComponent(r.id) + '/resume', 'POST', {});
      if (out.error) { resumeAction.disabled = false; resumeAction.textContent = '恢复运行'; return toast(out.error, 'bad'); }
      toast('已恢复为新一轮');
      closeModal();
      setTimeout(() => openRun(out.runId, true), 400);
    };
  }

  function stepHTML(s) {
    if (s.type === 'agent') {
      const badges = [];
      if (s.provider === 'mock' || /mock/i.test(s.modelName || '')) badges.push('<span class="badge">mock</span>');
      if (s.fallback) badges.push('<span class="badge bad">fallback</span>');
      return '<div class="step agent"><span class="step-i">A</span><div class="step-b"><div class="step-t"><b>' + esc(s.agentName) + '</b><span>' + esc(s.role || '') + '</span><span class="sp"></span><span>' + esc(s.modelName || '') + (badges.length ? ' ' + badges.join(' ') : '') + ' · ' + fmt(s.tokens) + 'tk · ' + (s.ms || 0) + 'ms</span></div><div class="step-x">' + esc(s.text || '') + '</div></div></div>';
    }
    if (s.type === 'tool') {
      return '<div class="step tool"><span class="step-i">T</span><div class="step-b"><div class="step-t"><b>' + esc(s.tool) + '</b><span>' + esc(s.agentName || '') + '</span><span class="sp"></span><span>' + (s.ms || 0) + 'ms</span></div>' +
        (s.error ? '<div class="step-x" style="color:var(--bad)">' + esc(s.error) + '</div>' : '<pre class="code">' + esc(s.output || '') + '</pre>') + '</div></div>';
    }
    if (s.type === 'handoff') {
      return '<div class="step handoff"><span class="step-i">H</span><div class="step-b"><div class="step-t"><b>' + esc(s.from) + ' → ' + esc(s.to) + '</b><span class="sp"></span><span>交接</span></div><div class="step-x">' + esc(s.artifact || '') + '</div></div></div>';
    }
    return '<div class="step error"><span class="step-i">!</span><div class="step-b"><div class="step-t"><b>错误</b></div><div class="step-x">' + esc(s.text || '') + '</div></div></div>';
  }

  function sampleMeasurements(load) {
    const out = [];
    for (let d = 9; d >= 0; d--) {
      const at = new Date(Date.now() - d * 86400000).toISOString();
      out.push({ metric: 'sleep_hours', value: 6.2, unit: 'h', at, deviceFamily: 'self_report' });
      out.push({ metric: 'fatigue', value: 4.2, unit: '分', at, deviceFamily: 'self_report' });
      if (d % 2 === 0) {
        out.push({ metric: 'srpe_load', value: load, unit: 'AU', at, deviceFamily: 'manual' });
        out.push({ metric: 'completion_pct', value: 82, unit: '%', at, deviceFamily: 'manual' });
      }
    }
    return out;
  }

  function sampleScenario(id) {
    if (id === 'sc_gym_qa') return { task: '我想 8 周提升深蹲和卧推，每周 4 练', input: { question: '我想 8 周提升深蹲和卧推，每周 4 练' } };
    if (id === 'sc_load_review') return { task: '评估本周负荷并给出档位建议', input: { measurements: sampleMeasurements(520), profile: { daysPerWeek: 4, minutesPerSession: 60, injury: { status: 'cleared' } }, currentTier: 3, prevWeekLoad: 1000 } };
    if (id === 'sc_testing') return { task: '生成本次纵跳测试的基线报告', input: { metric: 'cmj_cm', measurements: Array.from({ length: 6 }, (_, i) => ({ value: 32 + i * 0.7, unit: 'cm', at: new Date(Date.now() - i * 7 * 86400000).toISOString(), deviceFamily: 'jump_mat_v1' })) } };
    if (id === 'sc_knowledge') return { task: '睡眠不足时训练负荷应该怎么调', input: { query: '睡眠 恢复 负荷' } };
    return { task: '设计一个体育数据接入的验收流程', input: { context: 'Agent 平台 P0' } };
  }

  function openRunModal(scenarioId) {
    const sid = scenarioId || 'sc_gym_qa';
    const sample = sampleScenario(sid);
    modal('新建运行',
      '<div class="grid g2"><div class="field" style="margin-top:0"><label>团队</label><select class="select" id="runTeam">' + S.teams.map(t => '<option value="' + t.id + '">' + esc(t.name) + ' · ' + t.agentIds.length + ' agents</option>').join('') + '</select></div>' +
      '<div class="field" style="margin-top:0"><label>场景</label><select class="select" id="runScenario">' + S.scenarios.map(s => '<option value="' + s.id + '"' + (s.id === sid ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select></div></div>' +
      '<div class="field"><label>任务</label><input class="input" id="runTask" value="' + escAttr(sample.task) + '"></div>' +
      '<div class="field"><label>输入 JSON</label><textarea class="textarea mono" id="runInput" rows="10">' + esc(JSON.stringify(sample.input, null, 2)) + '</textarea></div>' +
      '<div class="notice">运行会真实调用模型网关与体育工具；本地 mock 零成本，OpenAI 模型按 Token 计量。</div>',
      '<button class="btn" data-close>取消</button><button class="btn primary" id="runGo">运行</button>'
    );
    $('runScenario').onchange = e => {
      const s = sampleScenario(e.target.value);
      $('runTask').value = s.task;
      $('runInput').value = JSON.stringify(s.input, null, 2);
    };
    $('runGo').onclick = async () => {
      let input;
      try { input = JSON.parse($('runInput').value || '{}'); }
      catch { return toast('输入不是合法 JSON', 'bad'); }
      const btn = $('runGo');
      btn.disabled = true; btn.textContent = '运行中…';
      const out = await api('/api/marvis/runs', 'POST', {
        teamId: $('runTeam').value, scenarioId: $('runScenario').value,
        task: $('runTask').value.trim(), input
      });
      if (out.error) { btn.disabled = false; btn.textContent = '运行'; return toast(out.error, 'bad'); }
      closeModal();
      await refresh();
      openRun(out.run.id);
      toast('运行完成 · ' + out.run.usage.tokens + ' tokens');
    };
  }

  /* ============================ 自动化 ============================ */
  function autoTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  function usd(n) {
    const v = Number(n) || 0;
    return v > 0 && v < 0.01 ? '<$0.01' : '$' + v.toFixed(4);
  }
  function pageAutomation() {
    const a = S.automation;
    if (!a) return '<div class="empty">正在读取自动化状态…</div>';
    if (!a.installed) {
      return '<div class="page-head"><div><h2>自动化</h2><p>本机还没有安装 agent-autoloop。</p></div><span class="sp"></span><button class="btn" data-auto-refresh>重试</button></div>' +
        '<div class="notice warn">' + esc(a.error || '未安装') + '</div>';
    }
    if (a.error) {
      return '<div class="page-head"><div><h2>自动化</h2><p>规则与报告</p></div><span class="sp"></span><button class="btn" data-auto-refresh>刷新</button></div>' +
        '<div class="notice warn">读取自动化状态失败：' + esc(a.error) + '</div>' + reportsCard(a.reports || []);
    }
    const today = (a.spending && a.spending.today) || {};
    const week = (a.spending && a.spending.week) || {};
    const rules = a.rules || [];
    const online = (a.agents || []).filter(x => x.online).map(x => x.name).join('、') || '无';
    const agentsOnline = (a.agents || []).some(x => x.online);
    const channelsOnline = (a.channels || []).some(x => x.online);
    const next = rules.map(r => r.next).filter(Boolean).sort()[0];
    const ruleRows = rules.map(r => {
      const paused = Boolean(r.paused);
      const last = r.lastRun;
      const lastText = last ? (last.state === 'done' ? '上次完成' : last.state === 'failed' ? '上次失败' : last.state) : '还没跑过';
      const lastWhen = last ? autoTime(last.finishedAt || last.claimedAt || last.createdAt) : '';
      const schedule = r.every || (r.source ? r.source + ((r.types || []).length ? ' · ' + (r.types || []).join('、') : '') : '—');
      const writable = r.agent !== 'reader' && r.id !== '试一下';
      const mode = r.id === '试一下' ? '试跑' : writable ? '可写' : '只读';
      return '<div class="auto-rule">' +
        '<div class="auto-rule-h"><b>' + esc(r.name) + '</b>' +
          (paused ? '<span class="badge bad">已暂停</span>' : '<span class="badge ok">启用</span>') +
          '<span class="tag ' + (writable ? 'warn' : '') + '">' + mode + '</span>' +
          (r.tags || []).map(t => '<span class="tag">' + esc(t) + '</span>').join('') +
        '</div>' +
        '<div class="auto-rule-meta"><span>' + esc(schedule) + '</span>' +
          '<span>下次 ' + autoTime(r.next) + '</span><span>执行 ' + esc(r.agent || '—') + '</span></div>' +
        '<div class="auto-rule-last">' + esc(lastText) + (lastWhen ? ' · ' + esc(lastWhen) : '') +
          (last && last.summary ? '<span class="tiny muted"> · ' + esc(String(last.summary).slice(0, 90)) + '</span>' : '') + '</div>' +
        '<div class="row auto-rule-actions">' +
          ((S.me && S.me.role !== 'viewer')
            ? '<button class="btn sm" data-auto-action="run" data-rule="' + escAttr(r.name) + '">立即运行</button>' +
              (paused
                ? '<button class="btn sm" data-auto-action="resume" data-rule="' + escAttr(r.name) + '">恢复</button>'
                : '<button class="btn sm" data-auto-action="pause" data-rule="' + escAttr(r.name) + '">暂停</button>')
            : '<span class="tiny muted">只读</span>') +
        '</div>' +
      '</div>';
    }).join('');
    return '<div class="page-head"><div><h2>自动化</h2><p>规则、运行结果与报告。</p></div><span class="sp"></span>' +
      '<button class="btn" data-auto-refresh>刷新</button></div>' +
      '<div class="grid g4">' +
        '<div class="card kpi"><div class="lab">规则</div><b>' + rules.length + '</b><div class="foot">' + (pausedCount(rules)) + ' 条暂停</div></div>' +
        '<div class="card kpi"><div class="lab">今天运行</div><b>' + Number(today.rounds || 0) + '</b><div class="foot">近 7 天 ' + Number(week.rounds || 0) + ' 轮</div></div>' +
        '<div class="card kpi"><div class="lab">下次运行</div><b class="auto-next">' + autoTime(next) + '</b><div class="foot">' + esc(online) + ' 在线</div></div>' +
        '<div class="card kpi"><div class="lab">Token / 费用</div><b class="auto-cost">' + fmt(today.tokens || 0) + '</b><div class="foot">' + usd(today.cost) + ' USD' + (today.missingTokens ? ' · ' + today.missingTokens + ' 轮未上报' : '') + '</div></div>' +
      '</div>' +
      (today.missingTokens || today.missingCost
        ? '<div class="notice" style="margin-top:10px">有 ' + Math.max(today.missingTokens || 0, today.missingCost || 0) + ' 轮历史运行没有 Token/费用（旧 Hermes 命令没有 usage）；新规则已改用 usage 上报。</div>'
        : '') +
      '<div class="card" style="margin-top:12px"><div class="card-h">规则<span class="sp"></span><span class="sub">暂停 / 立即运行</span></div>' +
        '<div class="card-b auto-rules">' + (ruleRows || '<div class="empty">没有规则</div>') + '</div></div>' +
      '<div class="grid g2" style="margin-top:12px">' + reportsCard(a.reports || []) +
        '<div class="card"><div class="card-h">运行环境<span class="sp"></span><span class="sub">agent-autoloop</span></div><div class="card-b">' +
          '<div class="auto-env"><span class="dot ok"></span><span class="ae-lab">中台</span><span class="ae-val">' + esc(location.host) + '</span></div>' +
          '<div class="auto-env"><span class="dot ' + (agentsOnline ? 'ok' : 'off') + '"></span><span class="ae-lab">Agent</span><span class="ae-val">' + esc(online) + '</span></div>' +
          '<div class="auto-env"><span class="dot ' + (channelsOnline ? 'ok' : 'off') + '"></span><span class="ae-lab">通知通道</span><span class="ae-val">' + esc((a.channels || []).map(x => x.name).join('、') || '无') + '</span></div>' +
          '<div class="notice" style="margin-top:8px">规则文件在 <code>~/.agent-autoloop/rules.json</code>；报告写入 <code>data/workspace/reports/</code>。Token/费用来自 Hermes 的 usage 文件。</div>' +
          '<div class="notice" style="margin-top:6px">只读规则用 Reader；归档只处理 <code>data/workspace/inbox</code>；操作仅 owner / developer。</div>' +
        '</div></div>' +
      '</div>';
  }
  function pausedCount(rules) { return (rules || []).filter(r => r.paused).length; }
  function reportsCard(reports) {
    return '<div class="card"><div class="card-h">自动化报告<span class="sp"></span><span class="sub">' + (reports || []).length + ' 份</span></div><div class="card-b">' +
      ((reports || []).length ? reports.map(r =>
        '<button class="auto-report" data-auto-report="' + escAttr(r.name) + '"><span><b>' + esc(r.title || r.name) + '</b><em>' + esc(r.name) + '</em></span><span class="tiny muted">' + autoTime(r.mtime) + '</span></button>'
      ).join('') : '<div class="empty">还没有自动化报告；规则跑完会出现在这里。</div>') + '</div></div>';
  }

  async function openAutoReport(name) {
    const d = await api('/api/marvis/automation/reports/' + encodeURIComponent(name));
    if (d.error) return toast(d.error, 'bad');
    modal('自动化报告 · ' + d.name,
      '<div class="auto-report-meta">' + autoTime(d.mtime) + ' · ' + Math.round((d.size || 0) / 1024 * 10) / 10 + ' KB</div>' +
      '<pre class="auto-report-body">' + esc(d.content || '') + '</pre>',
      '<button class="btn" data-close>关闭</button>');
  }


  /* ============================ 扩展 ============================ */
  function pageExtensions() {
    return '<div class="page-head"><div><h2>扩展</h2><p>以清单接入工具、Agent、知识、模型或场景；安装后进入同一注册中心。</p></div><span class="sp"></span><button class="btn primary" data-install-ext>安装扩展</button></div>' +
      '<div class="grid g2">' + S.extensions.map(e =>
        '<div class="card"><div class="card-b" style="display:grid;gap:8px">' +
        '<div class="row"><b style="font-size:13px">' + esc(e.name) + '</b><span class="sp"></span><span class="badge ' + (e.status === 'enabled' ? 'ok' : '') + '">' + (e.status === 'enabled' ? '启用' : '停用') + '</span></div>' +
        '<div class="tiny muted">' + esc(kindName[e.kind] || e.kind) + ' · v' + esc(e.version) + ' · ' + dateTime(e.installedAt) + '</div>' +
        '<div class="tiny">' + esc(e.description || '') + '</div>' +
        '<div class="row"><button class="btn sm" data-toggle-ext="' + e.id + '" data-status="' + (e.status === 'enabled' ? 'disabled' : 'enabled') + '">' + (e.status === 'enabled' ? '停用' : '启用') + '</button></div>' +
        '</div></div>').join('') + '</div>';
  }

  function installExtension() {
    const demo = {
      name: 'My Sports Tool', kind: 'tool', version: '1.0.0',
      description: '示例：注册一个只读工具',
      spec: { tools: [{ name: 'my.tool.echo', label: 'Echo', description: '回显输入', kind: 'builtin', handler: 'sports.metrics.catalog', inputSchema: { type: 'object' }, readOnly: true }] }
    };
    const kbDemo = {
      name: '我的体育知识包', kind: 'knowledge', version: '1.0.0',
      description: '体育垂类知识条目',
      spec: { items: [{
        code: 'KB-001', title: '示例：一条可检索的体育事实',
        claim: '这里写一条可独立引用的事实，一条只写一件事。',
        evidenceLevel: 'B', source: '填写出处（书籍/论文/官方规则）', year: 2026,
        tags: ['示例', '体育'], applicability: '成人训练'
      }] }
    };
    modal('安装扩展',
      '<div class="row" style="margin-bottom:8px;gap:8px;flex-wrap:wrap">' +
        '<label class="btn sm" style="cursor:pointer;margin:0">选择 JSON 文件<input id="extFile" type="file" accept=".json,application/json" style="display:none" /></label>' +
        '<button class="btn sm" id="extKnowledgeDemo">填入知识包模板</button>' +
      '</div>' +
      '<div class="field" style="margin-top:0"><label>清单 JSON</label><textarea class="textarea mono" id="extSpec" rows="13">' + esc(JSON.stringify(demo, null, 2)) + '</textarea></div>' +
      '<div class="notice">kind 支持 tool / agent / knowledge / model / scenario。知识包用 <span class="mono">knowledge</span>，<span class="mono">spec.items</span> 每条一个事实。</div>',
      '<button class="btn" data-close>取消</button><button class="btn primary" id="extGo">安装</button>'
    );
    const file = $('extFile');
    if (file) file.onchange = async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      try {
        const text = await f.text();
        JSON.parse(text);
        $('extSpec').value = text;
        toast('已载入 ' + f.name);
      } catch (e) {
        toast('JSON 文件不合法', 'bad');
      }
    };
    const template = $('extKnowledgeDemo');
    if (template) template.onclick = () => {
      $('extSpec').value = JSON.stringify(kbDemo, null, 2);
      toast('已填入知识包模板');
    };
    $('extGo').onclick = async () => {
      let spec;
      try { spec = JSON.parse($('extSpec').value); }
      catch { return toast('清单不是合法 JSON', 'bad'); }
      const out = await api('/api/marvis/extensions', 'POST', spec);
      if (out.error) return toast(out.error, 'bad');
      closeModal(); await refresh(); toast('扩展已安装');
    };
  }

  /* ============================ 评测 ============================ */
  function pageEval() {
    const last = S.evals && S.evals[0];
    return '<div class="page-head"><div><h2>平台评测</h2><p>隔离临时库运行，不污染工作区；覆盖模型路由、工具契约、编排、计量与审计。</p></div><span class="sp"></span><button class="btn primary" id="evalRun">运行评测</button></div>' +
      (last ? '<div class="grid g4"><div class="card kpi"><div class="lab">通过率</div><b>' + last.passRate + '%</b><div class="foot">' + last.passed + '/' + last.total + ' · ' + last.status + '</div></div>' +
        '<div class="card kpi"><div class="lab">套件</div><b style="font-size:18px">' + esc(last.suiteVersion) + '</b><div class="foot">' + dateTime(last.at) + '</div></div>' +
        '<div class="card kpi"><div class="lab">环境</div><b style="font-size:15px">隔离</b><div class="foot">' + esc(last.environment) + '</div></div>' +
        '<div class="card kpi"><div class="lab">失败项</div><b>' + last.failed + '</b><div class="foot">按结果逐项定位</div></div></div>' +
        '<div class="card" style="margin-top:12px"><div class="card-h">用例结果</div><table class="table"><thead><tr><th>用例</th><th>结果</th><th>错误</th></tr></thead><tbody>' +
        last.results.map(r => '<tr><td>' + esc(r.name) + '</td><td><span class="badge ' + (r.ok ? 'ok' : 'bad') + '">' + (r.ok ? '通过' : '失败') + '</span></td><td class="s">' + esc(r.error || '') + '</td></tr>').join('') +
        '</tbody></table></div>' : '<div class="card"><div class="empty">还没有评测记录。点击「运行评测」。</div></div>');
  }

  /* ============================ Keys ============================ */
  function pageKeys() {
    return '<div class="page-head"><div><h2>API Keys</h2><p>开放 API <span class="mono">/api/v1</span> 的凭证；按工作区隔离，创建后只显示一次。</p></div><span class="sp"></span>' +
      (S.me.role === 'owner' ? '<button class="btn primary" data-new-key>创建 Key</button>' : '') + '</div>' +
      '<div class="card"><table class="table"><thead><tr><th>名称</th><th>前缀</th><th>创建</th><th>最近使用</th><th>状态</th><th></th></tr></thead><tbody>' +
      S.keys.map(k => '<tr><td class="t">' + esc(k.name) + '</td><td class="mono">' + esc(k.prefix) + '…</td><td class="s">' + dateTime(k.createdAt) + '</td><td class="s">' + (k.lastUsedAt ? dateTime(k.lastUsedAt) : '—') + '</td>' +
        '<td><span class="badge ' + (k.revokedAt ? 'bad' : 'ok') + '">' + (k.revokedAt ? '已撤销' : '有效') + '</span></td>' +
        '<td>' + (!k.revokedAt && S.me.role === 'owner' ? '<button class="btn sm danger" data-revoke="' + k.id + '">撤销</button>' : '') + '</td></tr>').join('') +
      '</tbody></table></div>' +
      '<div class="notice" style="margin-top:12px">调用示例：<span class="mono">curl -H "x-api-key: mv_..." -H "Content-Type: application/json" -d \'{"teamId":"tm_core","scenarioId":"sc_knowledge","task":"...","input":{"query":"睡眠"}}\' /api/v1/runs</span></div>';
  }

  /* ============================ 通用交互 ============================ */
  function modal(title, body, footer) {
    $('modalRoot').innerHTML =
      '<div class="modal-mask"><div class="modal"><div class="modal-h"><b>' + esc(title) + '</b><span class="sp"></span><button class="close" data-close>✕</button></div>' +
      '<div class="modal-b">' + body + '</div>' +
      (footer ? '<div class="modal-f">' + footer + '</div>' : '') + '</div></div>';
    $('modalRoot').querySelectorAll('[data-close]').forEach(b => b.onclick = closeModal);
    $('modalRoot').querySelector('.modal-mask').addEventListener('click', e => { if (e.target.classList.contains('modal-mask')) closeModal(); });
  }
  function closeModal() {
    $('modalRoot').innerHTML = '';
    if ((location.hash || '').startsWith('#/runs/')) history.replaceState(null, '', '#/runs');
  }

  function drawer(title, sub, meta, body, footer) {
    $('modalRoot').innerHTML =
      '<div class="drawer-mask on" data-close></div>' +
      '<aside class="drawer on"><div class="drawer-h"><div><h3>' + esc(title) + '</h3><p>' + esc(sub || '') + '</p></div><button class="drawer-x" data-close>✕</button></div>' +
      '<div class="drawer-meta">' + meta + '</div><div class="drawer-b">' + body + '</div><div class="drawer-f">' + (footer || '') + '</div></aside>';
    $('modalRoot').querySelectorAll('[data-close]').forEach(b => b.onclick = closeModal);
    const rr = $('modalRoot').querySelector('[data-rerun]');
    if (rr) rr.onclick = () => {
      const r = S.selectedRun;
      closeModal();
      if (r) openRunModal(r.scenarioId || 'sc_freeform');
    };
  }

  async function refresh() {
    const d = await api('/api/marvis/bootstrap');
    if (d.error) return;
    Object.assign(S, { stats: d.stats, models: d.models, metrics: d.metrics, agents: d.agents, teams: d.teams, tools: d.tools, scenarios: d.scenarios, extensions: d.extensions, knowledge: d.knowledge, runs: d.recentRuns || [] });
    await loadAutomation();
    paintUser();
    render();
  }

  async function loadKeys() {
    const out = await api('/api/marvis/keys');
    S.keys = out.keys || [];
  }
  async function loadEvals() {
    const out = await api('/api/marvis/eval');
    S.evals = out.evals || [];
  }
  async function loadAllRuns() {
    const out = await api('/api/marvis/runs');
    S.runs = out.runs || [];
  }

  /* ============================ 事件 ============================ */
  document.addEventListener('click', async e => {
    const t = e.target;
    if (t.closest('[data-auto-refresh]')) { await loadAutomation(); render(); return; }
    const autoReport = t.closest('[data-auto-report]');
    if (autoReport) { return openAutoReport(autoReport.dataset.autoReport); }
    const autoAction = t.closest('[data-auto-action]');
    if (autoAction) {
      if (!S.me || S.me.role === 'viewer') return toast('只读账号不能操作自动化规则', 'bad');
      const rule = autoAction.dataset.rule;
      const kind = autoAction.dataset.autoAction;
      const all = Array.from(document.querySelectorAll('[data-auto-action]'));
      all.forEach(b => { b.disabled = true; });
      const out = await api('/api/marvis/automation/rules/' + encodeURIComponent(rule) + '/' + kind, 'POST', {});
      if (out.error) toast(out.error, 'bad');
      else toast(kind === 'run' ? '已排上：' + rule : kind === 'pause' ? '已暂停：' + rule : '已恢复：' + rule);
      await loadAutomation();
      render();
      return;
    }
    const run = t.closest('[data-run]');
    if (run) return openRun(run.dataset.run);
    const agent = t.closest('[data-agent]');
    if (agent) return openAgent(agent.dataset.agent);
    const tool = t.closest('[data-tool]');
    if (tool) return openTool(tool.dataset.tool);
    const sc = t.closest('[data-scenario]');
    if (sc) return openRunModal(sc.dataset.scenario);
    const goBtn = t.closest('[data-go]');
    if (goBtn) return go(goBtn.dataset.go);
    if (t.closest('[data-new-agent]')) return newAgent();
    if (t.closest('[data-new-model]')) return newModel();
    if (t.closest('[data-new-run]') || t.closest('#btnNewRun')) return openRunModal('sc_gym_qa');
    if (t.closest('[data-install-ext]')) return installExtension();

    const testModel = t.closest('[data-test-model]');
    if (testModel) {
      const m = S.models.find(x => x.id === testModel.dataset.testModel);
      toast('测试 ' + m.name + '…');
      const out = await api('/api/marvis/models/' + m.id + '/test', 'POST', { prompt: 'ping' });
      try { await refresh(); } catch (e) {}
      if (out.output) toast(out.output.text.slice(0, 70));
      else {
        const err = modelErrorInfo({ healthError: out.error, provider: m.provider });
        toast(err ? err.label + ' · ' + err.hint : (out.error || '模型不可用'), 'bad');
      }
      return;
    }

    const toggleExt = t.closest('[data-toggle-ext]');
    if (toggleExt) {
      const out = await api('/api/marvis/extensions/' + toggleExt.dataset.toggleExt, 'PATCH', { status: toggleExt.dataset.status });
      if (out.error) return toast(out.error, 'bad');
      await refresh(); return toast('扩展状态已更新');
    }

    const revoke = t.closest('[data-revoke]');
    if (revoke) {
      const out = await api('/api/marvis/keys/' + revoke.dataset.revoke, 'DELETE');
      if (out.error) return toast(out.error, 'bad');
      await loadKeys(); render(); return toast('Key 已撤销');
    }

    if (t.closest('[data-new-key]')) {
      const name = prompt('Key 名称', 'SDK Key');
      if (!name) return;
      const out = await api('/api/marvis/keys', 'POST', { name });
      if (out.error) return toast(out.error, 'bad');
      modal('API Key 已创建',
        '<div class="notice">只显示一次，请立即保存：</div><pre class="code" style="margin-top:8px">' + esc(out.key) + '</pre>',
        '<button class="btn primary" data-close>我已保存</button>');
      await loadKeys(); return;
    }

    if (t.closest('#evalRun')) {
      const btn = t.closest('#evalRun'); btn.disabled = true; btn.textContent = '运行中…';
      const out = await api('/api/marvis/eval', 'POST', {});
      btn.disabled = false; btn.textContent = '运行评测';
      if (out.error) return toast(out.error, 'bad');
      await loadEvals(); render();
      return toast('评测完成：' + out.report.passRate + '%');
    }

    if (t.closest('#routeTest')) {
      const out = await api('/api/marvis/models/route', 'POST', { policy: $('routePolicy').value, require: ['chat'] });
      $('routeOut').textContent = out.route ? (out.route.name + ' · ' + out.route.reason) : (out.error || '无可用模型');
      return;
    }

    if (t.closest('#btnDocs')) {
      modal('API 文档',
        '<div class="tiny muted">开放 API 使用 <b>x-api-key</b>，控制台 API 使用会话 Cookie。</div>' +
        '<pre class="code" style="margin-top:8px;max-height:320px">' + esc([
          '# 运行一个场景',
          'curl -X POST http://localhost:3400/api/v1/runs \\',
          '  -H "x-api-key: <YOUR_API_KEY>" \\',
          '  -H "Content-Type: application/json" \\',
          '  -d \'{"teamId":"tm_core","scenarioId":"sc_knowledge",',
          '       "task":"睡眠不足怎么调负荷",',
          '       "input":{"query":"睡眠 恢复"}}\'',
          '',
          '# 直接调用体育工具',
          'curl -X POST http://localhost:3400/api/v1/tools/sports.rules.evaluate/invoke \\',
          '  -H "x-api-key: <YOUR_API_KEY>" \\',
          '  -H "Content-Type: application/json" \\',
          '  -d \'{"input":{"measurements":[...],"profile":{}}}\'',
          '',
          '# 查询运行',
          'curl -H "x-api-key: <YOUR_API_KEY>" \\',
          '  http://localhost:3400/api/v1/runs/<run_id>',
          '',
          '# 模型列表',
          'curl -H "x-api-key: <YOUR_API_KEY>" http://localhost:3400/api/v1/models'
        ].join('\n')) + '</pre>',
        '<button class="btn" data-close>关闭</button>');
      return;
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeModal();
  });

  window.addEventListener('hashchange', () => {
    const [h, runId] = (location.hash || '').replace('#/', '').split('/');
    if (PAGE[h]) {
      if (h !== S.page) go(h, true);
      if (h === 'runs' && runId) openRun(decodeURIComponent(runId), false);
    }
  });

  /* 页面切换时补数据 */
  const origRender = render;
  render = function () {
    origRender();
    if (S.page === 'sports') loadRulesBox();
    if (S.page === 'eval' && !S.evals.length) loadEvals().then(render);
    if (S.page === 'keys' && !S.keys.length) loadKeys().then(render);
    if (S.page === 'runs') loadAllRuns().then(() => { if (S.page === 'runs') origRender(); });
  };

  /* 启动 */
  boot().catch(() => showLogin());
})();
