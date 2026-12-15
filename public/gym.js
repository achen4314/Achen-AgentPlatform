/* ============================================================
   marvis · 健身房协作训练台
   登录 → 提问 → 多 Agent 在深蹲架/卧推凳/硬拉台走动交接
   → 结构化训练方案
   ============================================================ */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);

  /* 场景美术来自 gym-art.js：纯 SVG 生成器，无状态 */
  const ART = window.MVArt || {};
  if (!ART.floorSVG) console.error('[marvis] gym-art.js 未加载，舞台会空白');
  const bgSVG = ART.bgSVG, boardSVG = ART.boardSVG, rackSVG = ART.rackSVG,
    benchSVG = ART.benchSVG, deadliftSVG = ART.deadliftSVG, cableSVG = ART.cableSVG,
    shelfSVG = ART.shelfSVG, reviewSVG = ART.reviewSVG, floorSVG = ART.floorSVG,
    rackMini = ART.rackMini, deadliftMini = ART.deadliftMini, benchMini = ART.benchMini,
    plateTreeMini = ART.plateTreeMini, wallProps = ART.wallProps, floorProps = ART.floorProps;

  /* 个人中心视图（纯渲染，数据由调用方传入） */
  const ME = window.MVMe || {};
  if (!ME.metricsBody) console.error('[marvis] gym-me-views.js 未加载，个人中心会缺内容');
  const ringSVG = ME.ringSVG, deltaChip = ME.deltaChip,
    metricsBody = ME.metricsBody, athleteBody = ME.athleteBody, evalBody = ME.evalBody;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cleanText = s => String(s == null ? '' : s)
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[-*]\s+/gm, '')
    .replace(/^【[^】]+】\s*/, '')
    .trim();
  const RM_MQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  /* ?motion=off/on 优先；其次记住用户选择；否则跟随系统设置 */
  const RM_OVERRIDE = (new URLSearchParams(location.search).get('motion') || '').toLowerCase();
  const MOTION_KEY = 'marvis.motion';
  const savedMotion = () => { try { return localStorage.getItem(MOTION_KEY) || ''; } catch { return ''; } };
  const rm = () => RM_OVERRIDE === 'off' ? true
    : RM_OVERRIDE === 'on' ? false
    : savedMotion() === 'off' ? true
    : savedMotion() === 'on' ? false
    : !!(RM_MQ && RM_MQ.matches);
  const applyMotionClass = () => document.documentElement.classList.toggle('reduce-motion', rm());
  applyMotionClass();
  function setMotionPref(mode) {
    try { localStorage.setItem(MOTION_KEY, mode); } catch {}
    applyMotionClass();
  }
  if (RM_MQ) {
    if (RM_MQ.addEventListener) RM_MQ.addEventListener('change', applyMotionClass);
    else if (RM_MQ.addListener) RM_MQ.addListener(applyMotionClass);
  }
  /* 减少动态效果时，把所有演出节奏压短，保留信息但去掉等待 */
  const sleep = ms => new Promise(r => setTimeout(r, (rm() || (typeof S !== 'undefined' && S.skipAnim)) ? Math.min(ms, 40) : ms));
  const smoothScroll = () => (rm() ? 'auto' : 'smooth');

  /* 首屏加载态收尾：正常结束或兜底超时都会移除 */
  let bootDone = false;
  function endBoot() {
    if (bootDone) return;
    bootDone = true;
    const sp = $('bootSplash');
    if (!sp) return;
    sp.classList.add('out');
    setTimeout(() => { if (sp.isConnected) sp.remove(); }, 380);
  }
  setTimeout(endBoot, 8000);

  /* 运行期异常兜底：给一条能复制的线索，而不是干瞪眼的白屏 */
  let faultShown = false;
  /* ResizeObserver 回环兜底：ResizeObserver 触发的布局抖动不是业务故障，不弹红条。 */
  function showFault(msg) {
    if (faultShown) return;
    if (/ResizeObserver loop (completed with undelivered notifications|limit exceeded)/i.test(String(msg || ''))) return;
    faultShown = true;
    endBoot();
    try {
      const bar = document.createElement('div');
      bar.className = 'fault-bar';
      bar.setAttribute('role', 'alert');
      bar.innerHTML = '<b>页面出错了</b><span>' + esc(String(msg || '未知错误').slice(0, 120)) + '</span>' +
        '<button class="btn sm" data-fault-copy>复制详情</button>' +
        '<button class="btn sm primary" data-fault-reload>刷新</button>';
      document.body.appendChild(bar);
      bar.querySelector('[data-fault-copy]').onclick = () => {
        const txt = [String(msg || ''), location.href, navigator.userAgent, new Date().toISOString()].join('\n');
        (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject())
          .then(() => toast('详情已复制'))
          .catch(() => toast('复制失败，请手动选择', 'warn'));
      };
      bar.querySelector('[data-fault-reload]').onclick = () => location.reload();
    } catch (e) {}
  }
  window.addEventListener('error', e => { if (e && e.message) showFault(e.message); });
  window.addEventListener('unhandledrejection', e => {
    const r = e && e.reason;
    showFault((r && (r.message || r)) || '请求异常');
  });

  /* 6 个固定台位：深蹲架 / 硬拉台 / 卧推台，2 排 × 3 列 */
  const STATION_DEFS = [
    { code: 'A1', kind: 'rack', label: '深蹲架 01' },
    { code: 'A2', kind: 'platform', label: '硬拉台 01' },
    { code: 'A3', kind: 'bench', label: '卧推台 01' },
    { code: 'B1', kind: 'rack', label: '深蹲架 02' },
    { code: 'B2', kind: 'platform', label: '硬拉台 02' },
    { code: 'B3', kind: 'bench', label: '卧推台 02' },
    { code: 'C1', kind: 'rack', label: '深蹲架 03' },
    { code: 'C2', kind: 'platform', label: '硬拉台 03' },
    { code: 'C3', kind: 'bench', label: '卧推台 03' },
    { code: 'D1', kind: 'rack', label: '深蹲架 04' },
    { code: 'D2', kind: 'platform', label: '硬拉台 04' },
    { code: 'D3', kind: 'bench', label: '卧推台 04' }
  ];
  const STAGE_W = 960, STAGE_H = 1050;

  function stationPos(i) {
    const col = i % 3, row = Math.floor(i / 3);
    return { x: 160 + col * 320, y: 340 + row * 212, s: 0.80 + row * 0.07 };
  }
  const STATION_INDEX = {};
  STATION_DEFS.forEach((d, i) => { STATION_INDEX[d.code] = i; });

  /* 每个 Agent 落在哪个台位（服务端 stationId 优先，否则按顺序） */
  const stationOf = {};   // name -> code
  const agentOfStation = {}; // code -> name
  const STAND_OFFSET = { rack: { x: 0, y: 0 }, platform: { x: -104, y: 2 }, bench: { x: 96, y: 4 } };
  const feetOf = name => {
    const code = stationOf[name];
    const i = STATION_INDEX[code];
    if (i === undefined) return { x: 560, y: 620, s: 1 };
    const p = stationPos(i);
    const off = STAND_OFFSET[STATION_DEFS[i].kind] || { x: 0, y: 0 };
    return { x: p.x + off.x, y: p.y + off.y, s: p.s, kind: STATION_DEFS[i].kind };
  };

  const ROLE = { Atlas: '编排', Orion: '训练科学', Vega: '体育数据', Lyra: '知识情报', Nova: '质量复核', Echo: '模型调度' };
  const GOAL = { strength: '力量', hypertrophy: '增肌', fat_loss: '减脂', general: '基础体能', running: '跑步' };
  const LEVEL = { beginner: '新手', intermediate: '中级', advanced: '高级' };

  const S = { me: null, ws: null, agents: [], run: null, busy: false, log: [], view: 'gym', task: null, week: 1, tasks: [], meData: null, meTab: 'tasks', sel: null, dispatchTo: null, metrics: null, metricRange: 'week', athlete: null, baseline: null, evalData: null, taskSort: 'recent', taskFilter: 'all', taskQuery: '', readOnly: false, resultProgram: null, automation: null, feedRestored: false, cancelWait: false, lastRunId: null, skipAnim: false, mobileTab: 'ask' };

  async function api(url, method, body) {
    if (S.readOnly && (method || 'GET') !== 'GET' && !url.includes('/auth/logout')) {
      toast('只读账号不能修改数据', 'warn');
      return { error: '只读账号不能修改数据' };
    }
    const res = await fetch(url, {
      method: method || 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    let out = {};
    try { out = await res.json(); } catch {}
    if (res.status === 401 && !url.includes('/logout')) {
      location.replace('/marvis.html');
      throw new Error('未登录');
    }
    return out;
  }

  function bumpEl(el) {
    if (!el) return;
    el.classList.remove('bumpNum');
    void el.offsetWidth;
    el.classList.add('bumpNum');
    setTimeout(() => el.classList.remove('bumpNum'), 420);
  }

  function toast(text, kind, action) {
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    const label = document.createElement('span');
    label.textContent = text;
    el.appendChild(label);
    const box = $('toasts');
    while (box.children.length >= 4) box.firstElementChild.remove();
    box.appendChild(el);
    let ttl = 3000;
    if (action && action.label) {
      const btn = document.createElement('button');
      btn.className = 'toast-act';
      btn.textContent = action.label;
      btn.onclick = () => {
        el.classList.add('out');
        setTimeout(() => el.remove(), 200);
        action.fn && action.fn();
      };
      el.appendChild(btn);
      ttl = 6000;
    }
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 220);
    }, ttl);
  }

  const FLOW = ['ask', 'run', 'plan', 'log'];
  function setFlow(stage) {
    S.flow = stage;
    const cur = FLOW.indexOf(stage);
    document.querySelectorAll('#flow li').forEach(li => {
      const i = FLOW.indexOf(li.dataset.flow);
      li.classList.toggle('on', i === cur);
      li.classList.toggle('done', i < cur);
    });
  }


  function openModal(title, body, footer) {
    document.body.classList.add('modal-open');
    $('modalRoot').innerHTML = '<div class="modal-mask"><div class="modal" style="width:min(520px,96vw);background:var(--panel);border:1px solid var(--line);border-radius:16px;max-height:88vh;overflow:auto">' +
      '<div class="modal-h" style="display:flex;align-items:center;padding:13px 16px;border-bottom:1px solid var(--line)"><b style="font-size:14px">' + esc(title) + '</b><span style="flex:1"></span><button class="close" data-close style="width:26px;height:26px;border-radius:7px;color:var(--ink3)">✕</button></div>' +
      '<div style="padding:14px 16px">' + body + '</div>' +
      (footer ? '<div style="display:flex;justify-content:flex-end;gap:8px;padding:11px 16px;border-top:1px solid var(--line);background:var(--panel2)">' + footer + '</div>' : '') + '</div></div>';
    $('modalRoot').querySelectorAll('[data-close]').forEach(b => b.onclick = closeModal);
    const mask = $('modalRoot').querySelector('.modal-mask');
    if (mask) mask.addEventListener('pointerdown', e => { if (e.target === mask) closeModal(); });
  }
  function closeModal() {
    const root = $('modalRoot');
    const mask = root && root.querySelector('.modal-mask');
    if (!mask) {
      if (root) root.innerHTML = '';
      document.body.classList.remove('modal-open');
      return;
    }
    if (mask.classList.contains('out')) return;
    mask.classList.add('out');
    setTimeout(() => {
      if (mask.isConnected) {
        root.innerHTML = '';
        document.body.classList.remove('modal-open');
      }
    }, 170);
  }

  function showView(v) {
    if (S.view === 'gym' && v !== 'gym') S.gymScroll = window.scrollY;
    S.view = v;
    $('gymView').classList.toggle('hidden', v !== 'gym');
    $('taskView').classList.toggle('hidden', v !== 'task');
    $('meView').classList.toggle('hidden', v !== 'me');
    if (v === 'gym') {
      history.replaceState(null, '', '/');
      const y = S.gymScroll || 0;
      setMobileTab(S.mobileTab === 'stage' ? 'stage' : 'ask');
      requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'auto' }));
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  const pad2 = n => String(n).padStart(2, '0');
  function fmtDayKey(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return String(iso).slice(0, 10);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return String(iso).slice(0, 16).replace('T', ' ');
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  const clock = () => {
    const d = new Date();
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };

  /* 训练分析沿用平台角色。像素场景与原台位管理读取相同的运行状态。 */
  let pixelMode=false, pixelPaused=false, pixelStamp='', stopPixels;
  function renderPixelStage(){
    if(!pixelMode)return;
    const agents=S.agents.map((a,look)=>({
      id:a.id, name:a.name, look,
      status:a.status==='disabled'?'offline':a.stationStatus==='rest'?'break':a.stationStatus||'idle'
    }));
    const selectedId=agents.find(a=>a.name===S.sel)?.id;
    const stamp=JSON.stringify([agents,selectedId,pixelPaused]);
    if(stamp===pixelStamp)return;
    pixelStamp=stamp;
    stopPixels?.();
    const byId=id=>agents.find(a=>a.id===id).name;
    stopPixels=window.StudioArt.scene($('gymPixels'),{
      mode:'gym',agents,selectedId,paused:pixelPaused,
      onSelect:id=>{
        pixelStamp=JSON.stringify([agents,id,pixelPaused]);
        selectAgent(byId(id));
      },
      onOpen:id=>{
        if(S.readOnly)return selectAgent(byId(id));
        if(window.innerWidth<=700)setMobileTab('ask');
        dispatchTo(byId(id));
      }
    });
  }
  function bindPixelStage(){
    if(!window.StudioArt || !S.agents.length || S.agents.length>8)return;
    const swap=$('stageSwitch'),pause=$('pixelPause');
    swap.hidden=false;
    pixelPaused=rm();
    const update=()=>{
      pixelMode=!pixelMode;
      swap.textContent=pixelMode?'台位管理':'像素健身房';
      $('stageViewport').hidden=pixelMode;
      $('gymPixels').hidden=pause.hidden=!pixelMode;
      swap.closest('.stage-card').classList.toggle('pixel-mode',pixelMode);
      pause.textContent=pixelPaused?'继续动画':'暂停动画';
      if(pixelMode)renderPixelStage();
      else {
        stopPixels?.();
        pixelStamp='';
        fit();
      }
    };
    pause.onclick=()=>{
      pixelPaused=!pixelPaused;
      pause.textContent=pixelPaused?'继续动画':'暂停动画';
      renderPixelStage();
    };
    swap.onclick=update;
    update();
  }

  function buildScene() {
    const kindLabel = { rack: '深蹲架', platform: '硬拉台', bench: '卧推台' };
    const platforms = STATION_DEFS.map((d, i) => {
      const p = stationPos(i);
      const svg = d.kind === 'rack' ? rackMini() : d.kind === 'platform' ? deadliftMini() : benchMini();
      return `<div class="plt" data-code="${d.code}" tabindex="0" role="button" aria-label="台位 ${d.code}" style="left:${p.x}px;top:${p.y}px;--s:${p.s}">
        <div class="plt-mat"></div>
        <span class="plt-code">${d.code}</span>
        <div class="plt-rack">${svg}</div>
        ${d.kind === 'rack' ? '<div class="plt-tree-wrap">' + plateTreeMini() + '</div>' : ''}
        <div class="plt-plate" data-plate="${d.code}">
          <div class="pp-row"><span class="pp-code">${d.code}</span><b class="pp-name">—</b><span class="pp-state"><i class="pp-dot"></i><em>待命</em></span></div>
          <div class="pp-row2"><span class="pp-role">—</span><span class="pp-task">空闲</span></div>
          <div class="pp-bar"><i style="width:0%"></i></div>
        </div>
      </div>`;
    }).join('');

    const dust = Array.from({ length: 14 }, (_, i) => {
      const x = 6 + Math.random() * 88, y = 12 + Math.random() * 76;
      const t = (13 + Math.random() * 12).toFixed(1), d = (-Math.random() * 14).toFixed(1);
      const mx = (Math.random() * 26 - 13).toFixed(0);
      return '<i style="left:' + x.toFixed(1) + '%;top:' + y.toFixed(1) + '%;--t:' + t + 's;--d:' + d + 's;--mx:' + mx + 'px"></i>';
    }).join('');
    $('gymStage').innerHTML = floorSVG() + wallProps() + platforms +
      `<div class="gym-door" id="gymDoor" title="把 Agent 拖到这里下班"><span>出口</span></div>` +
      '<div class="g-ambient"></div><div class="g-dust">' + dust + '</div><div class="stage-vignette"></div>';

    // 台位分配：服务端 stationId 优先
    const used = new Set();
    S.agents.forEach((a, i) => {
      if (a.stationId && STATION_INDEX[a.stationId] !== undefined && !used.has(a.stationId)) {
        stationOf[a.name] = a.stationId;
        used.add(a.stationId);
      }
    });
    S.agents.forEach(a => {
      if (stationOf[a.name]) return;
      const free = STATION_DEFS.find(d => !used.has(d.code));
      if (!free) return;
      stationOf[a.name] = free.code;
      used.add(free.code);
      a.stationId = free.code;
    });
    Object.keys(stationOf).forEach(n => { agentOfStation[stationOf[n]] = n; });

    S.agents.forEach((a, i) => {
      const feet = feetOf(a.name);
      const el = document.createElement('div');
      el.className = 'gym-agent';
      el.dataset.agent = a.name;
      el.style.left = feet.x + 'px';
      el.style.top = feet.y + 'px';
      el.style.setProperty('--s', feet.s);
      el.style.setProperty('--rs', (1 / feet.s).toFixed(3));
      el.style.setProperty('--in', (i * 55) + 'ms');
      el.innerHTML = '<i class="ag-shadow"></i><i class="beacon"></i><div class="bubble"></div><div class="agent-working-ring"></div>' +
        '<span class="who">' + esc(a.name) + '</span>' +
        '<div class="body"><div class="sprite">' + window.PixelAvatar.of(a, feet.s < 1 ? 76 : 100) + '</div></div>';
      $('gymStage').appendChild(el);
    });

    renderPlates();
    fit();
  }

  function renderPlates() {
    S.plateStamp = S.plateStamp || {};
    const stage = $('gymStage');
    let occupied = 0, online = 0, working = 0;

    STATION_DEFS.forEach(d => {
      const code = d.code;
      const name = agentOfStation[code];
      const a = name ? agentByName(name) : null;
      const plate = stage.querySelector('[data-plate="' + code + '"]');
      const plt = stage.querySelector('.plt[data-code="' + code + '"]');
      if (!plate) return;

      if (a) {
        occupied++;
        const st = a.stationStatus || (a.status === 'disabled' ? 'offline' : 'idle');
        if (st !== 'offline') online++;
        if (st === 'working') working++;
        const stMap = { idle: ['待命', ''], working: ['训练中', 'run'], rest: ['休息', 'rest'], offline: ['下班', 'off'] };
        const [label, cls] = stMap[st] || stMap.idle;
        plate.classList.remove('empty');
        if (plt) { plt.classList.remove('empty'); plt.classList.toggle('working', st === 'working'); plt.classList.toggle('off', st === 'offline'); plt.classList.toggle('sel', S.sel === a.name); }
        plate.querySelector('.pp-name').textContent = a.name;
        plate.querySelector('.pp-role').textContent = ROLE[a.name] || a.role || '';
        plate.querySelector('.pp-state em').textContent = label;
        plate.querySelector('.pp-state').className = 'pp-state ' + cls;
        plate.querySelector('.pp-task').textContent = a.stationNote || (st === 'working' ? '执行中' : '');
        const pct = a.stationProgress || 0;
        plate.querySelector('.pp-bar i').style.width = pct + '%';
        const stamp = st + '|' + a.name + '|' + (a.stationNote || '');
        if (S.plateStamp[code] && S.plateStamp[code] !== stamp) {
          plate.classList.remove('bump'); void plate.offsetWidth; plate.classList.add('bump');
          setTimeout(() => plate.classList.remove('bump'), 480);
        }
        S.plateStamp[code] = stamp;
        plate.classList.toggle('sel', S.sel === a.name);
        const ag = agentEl(a.name);
        if (ag) { ag.classList.toggle('sel', S.sel === a.name); ag.classList.toggle('offline', st === 'offline'); }
      } else {
        plate.classList.add('empty');
        plate.classList.remove('sel', 'bump');
        if (plt) { plt.classList.add('empty'); plt.classList.remove('working', 'off', 'sel', 'focus'); }
        plate.querySelector('.pp-name').textContent = '空闲';
        plate.querySelector('.pp-role').textContent = '可分配';
        plate.querySelector('.pp-state em').textContent = '空闲';
        plate.querySelector('.pp-state').className = 'pp-state';
        plate.querySelector('.pp-task').textContent = '';
        plate.querySelector('.pp-bar i').style.width = '0%';
        delete S.plateStamp[code];
      }
    });

    const slots = occupied + '/12';
    const sc = $('stageCount'); if (sc) sc.textContent = occupied + ' / 12 台位';
    const so = $('statOnline'); if (so) so.textContent = String(online);
    const sw = $('statWorking'); if (sw) sw.textContent = String(working);
    const ss = $('statSlots'); if (ss) ss.textContent = slots;
    const tc = $('teamCount'); if (tc) tc.textContent = occupied + ' / 12 台位';

    renderStageTags();
    renderSelCard();
    renderPixelStage();
  }

  function renderRoster(current, doneSet) {
    const box = $('rosterGrid');
    if (!box) return;
    if (!box.children.length) {
      box.innerHTML = STATION_DEFS.map(d =>
        '<button class="slot" data-station="' + d.code + '">' +
          '<span class="s-top"><b class="s-code">' + d.code + '</b><i class="s-dot"></i></span>' +
          '<span class="s-name">—</span>' +
        '</button>'
      ).join('');
    }
    STATION_DEFS.forEach(d => {
      const b = box.querySelector('[data-station="' + d.code + '"]');
      if (!b) return;
      const name = agentOfStation[d.code];
      const a = name ? agentByName(name) : null;
      const st = a ? (a.stationStatus || 'idle') : 'empty';
      b.dataset.pick = name || '';
      b.classList.toggle('empty', !a);
      b.classList.toggle('sel', !!a && S.sel === a.name);
      b.classList.toggle('run', !!a && current === a.name);
      b.classList.toggle('done', !!a && !!(doneSet && doneSet.has(a.name)));
      b.classList.toggle('working', st === 'working');
      b.classList.toggle('rest', st === 'rest');
      b.classList.toggle('offline', st === 'offline');
      const nm = b.querySelector('.s-name');
      const v = name || '空闲';
      if (nm.textContent !== v) nm.textContent = v;
      b.title = d.label + ' · ' + (name || '空闲可分配');
    });
  }

  function renderStageTags() {
    renderRoster(S.runCurrent || '', S.runDone || new Set());
  }

  function teamPortrait(a,size) {
    const index=S.agents.findIndex(agent=>agent.id===a.id);
    if(!window.StudioArt || index<0 || index>=8)return window.PixelAvatar.of(a,size);
    return '<img class="team-portrait" alt="" width="'+size+'" height="'+size+'" src="'+window.StudioArt.avatar(index)+'">';
  }

  function renderTeamStrip() {
    const box = $('teamStrip');
    if (!box) return;
    if (!box.children.length) {
      box.innerHTML = S.agents.map(a =>
        '<button class="ts" data-pick="' + esc(a.name) + '" title="' + esc(a.name) + ' · ' + esc(ROLE[a.name] || a.role || '') + '">' +
          '<span class="ts-av">' + teamPortrait(a, 26) + '</span>' +
          '<span class="ts-nm">' + esc(a.name) + '</span>' +
        '</button>'
      ).join('');
      box.addEventListener('click', e => {
        const b = e.target.closest('[data-pick]');
        if (b) selectAgent(b.dataset.pick);
      });
    }
    [...box.children].forEach(b => b.classList.toggle('sel', b.dataset.pick === S.sel));
  }

  function bindParallax() {
    const vp = $('stageViewport'), stage = $('gymStage');
    if (!vp || !stage || vp.dataset.par) return;
    vp.dataset.par = '1';
    if (rm()) return;              /* 减少动态效果：不做视差跟随 */
    let tx = 0, ty = 0, x = 0, y = 0, raf = 0;
    const loop = () => {
      raf = 0;
      x += (tx - x) * .09; y += (ty - y) * .09;
      stage.style.setProperty('--px', (x * 7).toFixed(2) + 'px');
      stage.style.setProperty('--py', (y * 5).toFixed(2) + 'px');
      if (Math.abs(tx - x) > .002 || Math.abs(ty - y) > .002) raf = requestAnimationFrame(loop);
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };
    vp.addEventListener('pointermove', e => {
      const r = vp.getBoundingClientRect();
      tx = ((e.clientX - r.left) / Math.max(1, r.width) - .5) * 2;
      ty = ((e.clientY - r.top) / Math.max(1, r.height) - .5) * 2;
      kick();
    });
    vp.addEventListener('pointerleave', () => { tx = 0; ty = 0; kick(); });
  }

  let fitRaf = 0, lastFitW = 0, lastFitH = 0;
  function fit() {
    if (fitRaf) return;
    fitRaf = requestAnimationFrame(() => { fitRaf = 0; fitNow(); });
  }
  function fitNow() {
    const vp = $('stageViewport');
    /* 观察器自己触发的高度变化不算新布局，避免 ResizeObserver 回环。 */
    if (vp.hidden || !vp.clientWidth) return;
    if (vp.clientWidth === lastFitW && window.innerHeight === lastFitH && vp.style.height) return;
    lastFitW = vp.clientWidth;
    lastFitH = window.innerHeight;
    const stacked = window.innerWidth <= 1080;
    const availH = Math.max(500, window.innerHeight - 190);
    const cap = window.innerWidth <= 700 ? 0.62 : stacked ? 0.86 : 0.82;
    let s = stacked
      ? Math.min(vp.clientWidth / STAGE_W, cap)
      : Math.min(vp.clientWidth / STAGE_W, availH / STAGE_H, cap);
    if (window.innerWidth <= 700) s = Math.max(s, 0.62);
    const contentW = STAGE_W * s, contentH = STAGE_H * s;
    vp.style.height = Math.round(contentH) + 'px';
    const scale = $('gymScale');
    scale.style.transform = 'scale(' + s + ')';
    const stageEl = $('gymStage');
    if (stageEl) stageEl.style.setProperty('--iscale', (1 / s).toFixed(3));
    scale.style.width = STAGE_W + 'px';
    scale.style.height = STAGE_H + 'px';
    scale.style.left = Math.round(Math.max(0, (vp.clientWidth - contentW) / 2)) + 'px';
    scale.style.top = '0px';
    vp.style.overflowX = contentW > vp.clientWidth ? 'auto' : 'hidden';
  }

  /* ============================ Agent 动画 ============================ */
  const agentEl = name => $('gymStage').querySelector('[data-agent="' + name + '"]');
  const stationEl = name => $('gymStage').querySelector('[data-station="' + name + '"]');

  function setAgent(name, state, kind) {
    const el = agentEl(name);
    if (!el) return;
    el.classList.remove('walking', 'squat', 'bench', 'deadlift', 'talk', 'working');
    if (state === 'walking') el.classList.add('walking');
    if (state === 'working') {
      el.classList.add('working');
      if (kind === 'rack' || kind === 'squat') el.classList.add('squat');
      else if (kind === 'bench') el.classList.add('bench');
      else if (kind === 'platform' || kind === 'deadlift') el.classList.add('deadlift');
      else el.classList.add('talk');
    }
    if (state === 'done') el.classList.remove('working');
  }

  function startWaitBeats() {
    stopWaitBeats();
    const beats = [
      [1500, '正在连接模型、调度团队…', true],
      [3400, '读取训练画像与限制…', false],
      [5200, '检索证据与动作库…', false],
      [7000, '正在求解每周安排…', false]
    ];
    S.waitTimers = beats.map(([ms, label, feedIt]) => setTimeout(() => {
      if (!S.busy) return;
      const st = $('askState').querySelector('span');
      if (st) st.textContent = label;
      setRunState('run', '协作中', label);
      if (feedIt) feed('系统', label, 'sys');
    }, ms));
  }
  function stopWaitBeats() {
    (S.waitTimers || []).forEach(clearTimeout);
    S.waitTimers = [];
  }

  function startAssembly() {
    stopAssembly();
    let i = 0;
    S.assembleTimer = setInterval(() => {
      const alive = S.agents.filter(a => (a.stationStatus || 'idle') !== 'offline');
      if (!alive.length) return;
      const a = alive[i++ % alive.length];
      stationPulse(a.name);
      const el = agentEl(a.name);
      if (el) {
        el.classList.add('ack');
        setTimeout(() => el.classList.remove('ack'), 420);
      }
    }, 520);
  }
  function stopAssembly() {
    if (S.assembleTimer) { clearInterval(S.assembleTimer); S.assembleTimer = null; }
  }

  function focusAgents(names) {
    const stage = $('gymStage');
    if (!stage) return;
    stage.classList.add('focus-mode');
    stage.querySelectorAll('.plt.focus,.gym-agent.focus').forEach(el => el.classList.remove('focus'));
    names.forEach(n => {
      const code = stationOf[n];
      const plt = code ? stage.querySelector('.plt[data-code="' + code + '"]') : null;
      if (plt) plt.classList.add('focus');
      const ag = agentEl(n);
      if (ag) ag.classList.add('focus');
    });
  }
  function clearFocus() {
    const stage = $('gymStage');
    if (!stage) return;
    stage.classList.remove('focus-mode');
    stage.querySelectorAll('.plt.focus,.gym-agent.focus').forEach(el => el.classList.remove('focus'));
  }
  function stationPulse(name) {
    const code = stationOf[name];
    if (!code) return;
    const plt = $('gymStage').querySelector('.plt[data-code="' + code + '"]');
    if (!plt) return;
    plt.classList.remove('pulse');
    void plt.offsetWidth;
    plt.classList.add('pulse');
    setTimeout(() => plt.classList.remove('pulse'), 900);
  }

  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
  const moveSeq = {};

  function tweenTo(el, x, y, ms) {
    return new Promise(resolve => {
      if (S.skipAnim) {
        el.style.transition = 'none';
        el.style.left = x + 'px';
        el.style.top = y + 'px';
        resolve();
        return;
      }
      el.style.transition = 'left ' + ms + 'ms var(--e-out), top ' + ms + 'ms var(--e-inout)';
      requestAnimationFrame(() => {
        el.style.left = x + 'px';
        el.style.top = y + 'px';
      });
      setTimeout(resolve, ms + 24);
    });
  }

  async function moveTo(name, station) {
    const el = agentEl(name);
    if (!el) return;
    const token = (moveSeq[name] || 0) + 1;
    moveSeq[name] = token;
    /* 减少动态效果或跳过演示：直接落位，不走两段式行走 */
    if (rm() || S.skipAnim) {
      el.style.transition = 'none';
      el.style.left = station.x + 'px';
      el.style.top = station.y + 'px';
      return;
    }
    const cur = { x: parseFloat(el.style.left) || 0, y: parseFloat(el.style.top) || 0 };
    const dx = station.x - cur.x, dy = station.y - cur.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 2) return;

    el.classList.remove('landed');
    el.classList.add('walking');
    if (Math.abs(dx) > 8) el.classList.toggle('face-left', dx < 0);

    const dur = clampN(dist * 2.2, 240, 860);
    const legs = (Math.abs(dx) > 26 && Math.abs(dy) > 26)
      ? [{ x: cur.x + dx * .6, y: cur.y, ms: dur * .42 }, { x: station.x, y: station.y, ms: dur * .58 }]
      : [{ x: station.x, y: station.y, ms: dur }];

    for (const leg of legs) {
      if (moveSeq[name] !== token) return;
      await tweenTo(el, leg.x, leg.y, leg.ms);
    }
    if (moveSeq[name] !== token) return;
    el.classList.remove('walking');
    el.classList.add('landed');
    setTimeout(() => { if (moveSeq[name] === token) el.classList.remove('landed'); }, 260);
    setTimeout(() => { if (moveSeq[name] === token) el.classList.remove('face-left'); }, 1100);
  }

  function say(name, text) {
    const el = agentEl(name);
    if (!el) return;
    const b = el.querySelector('.bubble');
    b.textContent = cleanText(text).slice(0, 34) + (cleanText(text).length > 34 ? '…' : '');
    b.classList.add('show');
  }
  function sayThinking(name, text) {
    const el = agentEl(name);
    if (!el) return;
    const b = el.querySelector('.bubble');
    b.innerHTML = esc(text) + '<i class="tdots"><b></b><b></b><b></b></i>';
    b.classList.add('show');
  }
  function hush(name) {
    const el = agentEl(name);
    if (!el) return;
    const b = el.querySelector('.bubble');
    if (b) b.classList.remove('show');
  }

  function linkLine(from, to) {
    $('gymStage').querySelectorAll('.link-line:not(.out)').forEach(el => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 360);
    });
    const f = feetOf(from), t = feetOf(to);
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'link-line');
    svg.setAttribute('viewBox', '0 0 ' + STAGE_W + ' ' + STAGE_H);
    const lift = 58 + Math.min(70, Math.abs(t.x - f.x) * .1);
    const d = 'M' + f.x + ' ' + (f.y - 54) + ' Q ' + ((f.x + t.x) / 2) + ' ' + (Math.min(f.y, t.y) - lift) + ' ' + t.x + ' ' + (t.y - 54);
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);

    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('r', '3');
    const motion = document.createElementNS(ns, 'animateMotion');
    motion.setAttribute('dur', '.62s');
    motion.setAttribute('begin', '.16s');
    motion.setAttribute('fill', 'freeze');
    motion.setAttribute('path', d);
    dot.appendChild(motion);
    svg.appendChild(dot);

    $('gymStage').appendChild(svg);
    try {
      const len = path.getTotalLength();
      path.style.strokeDasharray = len;
      path.style.strokeDashoffset = len;
      path.style.transition = 'stroke-dashoffset .3s var(--e-out)';
      requestAnimationFrame(() => { path.style.strokeDashoffset = '0'; });
    } catch (e) {}

    setTimeout(() => svg.classList.add('out'), 760);
    setTimeout(() => svg.remove(), 1100);
  }

  async function handoff(from, to) {
    const a = agentEl(from), b = agentEl(to);
    if (!a || !b) return;
    focusAgents([from, to]);
    linkLine(from, to);
    /* 减少动态效果或跳过演示：保留连线与焦点，去掉飞卡位移 */
    if (rm() || S.skipAnim) return;
    const card = document.createElement('div');
    card.className = 'fly-card';
    card.style.left = a.style.left;
    card.style.top = (parseFloat(a.style.top) - 30) + 'px';
    $('gymStage').appendChild(card);
    const dx = parseFloat(b.style.left) - parseFloat(a.style.left);
    const dy = parseFloat(b.style.top) - parseFloat(a.style.top) - 30;
    const anim = card.animate([
      { transform: 'translate(-50%,-50%) rotate(-7deg) scale(.88)', opacity: 0 },
      { transform: 'translate(-50%,-50%) translate(0,-12px) rotate(-3deg) scale(1)', opacity: 1, offset: .16 },
      { transform: 'translate(calc(-50% + ' + dx * .55 + 'px), calc(-50% + ' + (dy * .55 - 46) + 'px)) rotate(9deg) scale(1.02)', opacity: 1, offset: .58 },
      { transform: 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px)) rotate(-2deg) scale(.9)', opacity: 0 }
    ], { duration: 600, easing: 'cubic-bezier(.22,1,.36,1)' });
    await anim.finished.catch(() => {});
    card.remove();
    b.classList.add('ack');
    setTimeout(() => b.classList.remove('ack'), 440);
    await sleep(90);
  }

  function toolFlash(name, label) {
    const el = agentEl(name);
    if (!el) return;
    const f = document.createElement('div');
    f.className = 'tool-flash';
    f.style.left = el.style.left;
    f.style.top = (parseFloat(el.style.top) - 54) + 'px';
    f.textContent = label;
    $('gymStage').appendChild(f);
    setTimeout(() => f.remove(), 1000);
  }

  function feed(name, text, kind) {
    const t = clock();
    S.log.push({ t, name, text: cleanText(text), kind });
    S.log = S.log.slice(-40);
    saveFeed();
    renderFeed();
  }

  function saveFeed() {
    try {
      localStorage.setItem('marvis.last.feed', JSON.stringify({
        at: Date.now(),
        items: S.log.slice(-24).map(x => ({ t: x.t, name: x.name, text: String(x.text || '').slice(0, 500), kind: x.kind }))
      }));
    } catch {}
  }

  function restoreFeed() {
    try {
      const saved = JSON.parse(localStorage.getItem('marvis.last.feed') || 'null');
      if (!saved || !Array.isArray(saved.items) || !saved.items.length) return false;
      const items = saved.items.filter(x => x && x.text && ['agent', 'tool', 'handoff', 'sys', 'err'].includes(x.kind));
      if (!items.some(x => x.kind === 'agent')) return false;
      S.log = items.slice(-24);
      S.feedRestored = true;
      return true;
    } catch { return false; }
  }

  function renderFeed() {
    const box = $('feed');
    if (!box) return;
    if (!S.log.length) {
      box.innerHTML = '<div class="chat-empty">说一句训练目标，团队开始拆解。</div>';
      return;
    }
    const talk = S.log.filter(x => x.kind !== 'sys').length;
    const guide = talk ? '' :
      '<div class="chat-empty-state"><span class="ce-ic">⌁</span>' +
      '<b>还没有对话</b><p>说清目标、频率和限制，团队接手。</p></div>';
    const divider = S.feedRestored ? '<div class="feed-divider"><span>上次协作</span></div>' : '';
    box.innerHTML = divider + S.log.slice(-40).map(x => {
      if (x.kind === 'sys') {
        return '<div class="msg sys"><span>' + esc(x.text) + '</span><time>' + x.t + '</time></div>';
      }
      if (x.kind === 'handoff') {
        return '<div class="msg handoff"><span class="m-av">⇄</span><div class="m-main">' +
          '<div class="m-head"><b>' + esc(x.name) + '</b><span class="m-kind">交接</span><time>' + x.t + '</time></div>' +
          '<p>' + esc(x.text) + '</p></div></div>';
      }
      const initial = String(x.name || '?').slice(0, 1);
      const role = ROLE[x.name] || (x.kind === 'tool' ? '工具调用' : '');
      return '<div class="msg ' + esc(x.kind || 'agent') + '"><span class="m-av">' + esc(initial) + '</span>' +
        '<div class="m-main"><div class="m-head"><b>' + esc(x.name) + '</b>' +
        (role ? '<span class="m-role">' + esc(role) + '</span>' : '') +
        (x.kind === 'tool' ? '<span class="m-kind">工具</span>' : '') +
        '<time>' + x.t + '</time></div><p>' + esc(x.text) + '</p></div></div>';
    }).join('') + guide;
    box.classList.toggle('only-sys', !talk);
    const collab = box.closest('.collab');
    if (collab) collab.classList.toggle('has-talk', S.log.some(x => x.kind !== 'sys'));
    box.scrollTop = box.scrollHeight;
  }

  const PHASES = ['理解目标', '调度团队', '生成方案', '质量复核', '汇总交付'];
  function renderPhaseRail(active = -1, done = false) {
    const box = $('stagePhases');
    if (!box) return;
    box.innerHTML = PHASES.map((label, i) => {
      const state = done || (active >= 0 && i < active) ? 'done' : (i === active ? 'on' : '');
      return '<span class="sp-phase ' + state + '"><i></i>' + label + '</span>';
    }).join('');
  }
  function setPhase(n, done = false) {
    S.phase = n;
    renderPhaseRail(n, done);
  }
  function phaseForStep(s) {
    if (!s) return 0;
    if (s.type === 'tool') return 2;
    if (s.type === 'handoff') return 1;
    const who = s.agentName || '';
    if (/Nova|Orion/.test(who) || /复核|质量/.test(s.role || '')) return 3;
    return 1;
  }

  function setRunState(kind, title, sub) {
    const el = $('runState');
    el.className = 'run-state ' + (kind || '');
    el.innerHTML = '<span class="dot"></span><span><b>' + esc(title) + '</b>' + (sub ? ' · ' + esc(sub) : '') + '</span>';
    const pill = $('runPill');
    if (pill) {
      pill.textContent = kind === 'run' ? '协作中' : kind === 'done' ? '已完成' : kind === 'err' ? '失败' : '待命';
      pill.className = 'side-pill ' + (kind || '');
    }
    const card = document.querySelector('.run-card');
    if (card) card.classList.toggle('active', kind === 'run');
  }

  function setProgress(p) {
    if (p == null) {
      const ring = $('runRing');
      if (ring) ring.style.strokeDashoffset = '182.2';
      const pct = $('runPct');
      if (pct) pct.textContent = '—';
      return;
    }
    const v = Math.max(0, Math.min(100, Math.round(p * 100)));
    const ring = $('runRing');
    if (ring) ring.style.strokeDashoffset = String(182.2 * (1 - v / 100));
    const pct = $('runPct');
    if (pct) {
      const txt = v + '%';
      if (pct.textContent !== txt) { pct.textContent = txt; if (v > 0) bumpEl(pct); }
    }
  }

  let runT0 = 0, runTk = null;
  function timerStart() {
    runT0 = Date.now();
    clearInterval(runTk);
    timerTick();
    runTk = setInterval(timerTick, 1000);
  }
  function timerStop() { clearInterval(runTk); runTk = null; timerTick(); }
  function timerTick() {
    const el = $('runTime');
    if (!el) return;
    const s = runT0 ? Math.floor((Date.now() - runT0) / 1000) : 0;
    el.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  function setStepCount(done, total) {
    const el = $('runStep');
    if (!el) return;
    if (done == null || total == null) {
      if (el.textContent !== '—') el.textContent = '—';
      return;
    }
    const v = (done || 0) + '/' + (total || 0);
    if (el.textContent !== v) { el.textContent = v; bumpEl(el); }
  }

  function renderAgentList(current, doneSet) {
    S.runCurrent = current || '';
    S.runDone = doneSet || new Set();
    renderRoster(S.runCurrent, S.runDone);
    renderTeamStrip();
    const tc = $('teamCount');
    if (tc) {
      const busy = S.agents.filter(a => a.stationStatus === 'working').length;
      const occupied = Object.keys(agentOfStation).filter(k => agentOfStation[k]).length;
      tc.textContent = occupied + ' / 12 台位' + (busy ? ' · ' + busy + ' 训练中' : '');
    }
  }

  /* ============================ 提问与运行 ============================ */
  async function ask() {
    if (S.readOnly) return toast('只读账号不能生成方案', 'warn');
    if (S.busy) return;
    if ($('btnAsk').dataset.mode === 'again') {
      $('question').value = '';
      $('question').style.height = '';
      $('askCount').textContent = '0 字';
      $('btnAsk').dataset.mode = '';
      $('btnAsk').querySelector('span').textContent = '让团队开始';
      syncAskEnabled();
      setFlow('ask');
      $('question').focus();
      return;
    }
    const q = $('question').value.trim();
    if (!q) {
      toast('先说说你想练什么', 'warn');
      $('question').focus();
      $('heroCard').classList.add('shake');
      setTimeout(() => $('heroCard').classList.remove('shake'), 420);
      return;
    }
    S.busy = true;
    S.cancelWait = false;
    S.skipAnim = false;
    S.lastRunId = null;
    const controls = $('runControls');
    if (controls) controls.hidden = false;
    const skipBtn = $('btnSkipAnim');
    if (skipBtn) { skipBtn.disabled = false; skipBtn.textContent = '跳过演示'; }
    const stopWait = $('btnStopWait');
    if (stopWait) { stopWait.disabled = false; stopWait.textContent = '停止等待'; }
    const cancelRun = $('btnCancelRun');
    if (cancelRun) { cancelRun.disabled = true; cancelRun.textContent = '取消运行'; }
    $('btnAsk').disabled = true;
    $('btnAsk').classList.add('loading');
    $('btnAsk').querySelector('span').textContent = '团队协作中';
    $('askState').classList.remove('done');
    $('askState').classList.add('busy');
    $('askState').querySelector('span').textContent = 'Atlas 正在拆解问题…';
    $('result').innerHTML = '';
    setFlow('run');
    clearFocus();
    S.log = [];
    S.feedRestored = false;
    saveFeed();
    $('feed').innerHTML = '';
    setProgress(0.04);
    setStepCount(0, 0);
    $('runTokens').textContent = '0';
    timerStart();
    $('suggest').querySelectorAll('button').forEach(b => b.disabled = true);
    setRunState('run', '协作中', '团队正在健身房集合');
    if (window.innerWidth <= 700) setMobileTab('stage');
    setPhase(0);
    document.querySelector('.run-card')?.classList.add('waiting');
    startAssembly();
    S.agents.forEach(a => {
      const el = agentEl(a.name);
      if (el) {
        const st = feetOf(a.name);
        el.style.left = st.x + 'px'; el.style.top = st.y + 'px';
        hush(a.name); setAgent(a.name, 'idle');
      }
    });
    renderAgentList('Atlas', new Set());
    feed('系统', '收到问题，团队集合', 'sys');

    const assigned = S.dispatchTo;
    S.dispatchTo = null; syncAssignChip();
    const pending = api('/api/marvis/runs', 'POST', {
      teamId: 'tm_core', scenarioId: 'sc_gym_qa', task: q,
      input: { question: q, assignedTo: assigned || null }, async: true
    });
    await prelude();
    if (S.cancelWait) return finishCancelled(null);
    startWaitBeats();
    let started;
    try {
      started = await pending;
    } catch (e) {
      return finishError(e.message || '运行没有启动');
    }
    if (started.error || !started.runId) {
      return finishError(started.error || '运行没有启动');
    }
    S.lastRunId = started.runId;
    if (cancelRun) cancelRun.disabled = false;
    if (S.cancelWait) return finishCancelled(started.runId);
    $('runId').textContent = started.runId;
    try {
      const run = await followRun(started.runId);
      if (run.status === 'cancelled') return finishServerCancelled(run);
      if (run.status === 'failed') return finishError(run.error || '运行失败');
      S.run = run;
      showResult(run);
      timerStop();
      setFlow('plan');
      $('askState').classList.remove('busy');
      $('askState').classList.add('done');
      $('askState').querySelector('span').textContent = '完成 · ' + (run.usage ? run.usage.tokens : 0) + ' tokens';
      setRunState('done', '方案已生成', (run.usage ? run.usage.tokens : 0) + ' tokens');
      $('runTokens').textContent = String((run.usage && run.usage.tokens) || 0);
      bumpEl($('runTokens')); bumpEl($('runPct'));
      setProgress(1);
      $('btnAsk').querySelector('span').textContent = '再问一个';
      $('btnAsk').dataset.mode = 'again';
    } catch (e) {
      if (e && e.cancelled) return finishCancelled(S.lastRunId);
      finishError(e.message);
    } finally {
      S.busy = false;
      const controls = $('runControls');
      if (controls) controls.hidden = true;
      S.skipAnim = false;
      $('btnAsk').disabled = false;
      $('btnAsk').classList.remove('loading');
      $('suggest').querySelectorAll('button').forEach(b => b.disabled = false);
    }
  }

  function finishError(msg) {
    if (/failed to fetch|networkerror|load failed/i.test(String(msg || ''))) msg = '网络连接中断，请确认服务还在运行';
    S.busy = false;
    stopWaitBeats();
    stopAssembly();
    clearFocus();
    S.agents.forEach(a => {
      if (a.stationStatus === 'working') { a.stationStatus = 'idle'; a.stationNote = ''; a.stationProgress = 0; }
    });
    renderPlates();
    document.querySelector('.run-card')?.classList.remove('waiting');
    timerStop();
    $('btnAsk').disabled = false;
    $('btnAsk').classList.remove('loading');
    $('btnAsk').querySelector('span').textContent = '重试';
    $('btnAsk').dataset.mode = '';
    $('askState').classList.remove('busy');
    $('askState').classList.remove('done');
    $('askState').querySelector('span').textContent = '出错了 · 可以重试';
    setRunState('err', '运行失败', msg);
    setPhase(-1);
    setFlow('ask');
    if (window.innerWidth <= 700) setMobileTab('ask');
    $('suggest').querySelectorAll('button').forEach(b => b.disabled = false);
    $('result').innerHTML = '<div class="result"><div class="result-h"><div><h2>这次没有跑完</h2><p>' + esc(msg) + '</p></div></div>' +
      '<div class="result-b"><div class="note-box warn">可以把问题拆得更具体一些（目标、每周次数、器械、疼痛限制），或直接重试。</div>' +
      '<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary sm" id="errRetry">重试这次提问</button></div></div></div>';
    if ($('errRetry')) $('errRetry').onclick = () => ask();
  }

  function cancelError() {
    const e = new Error('已停止等待');
    e.cancelled = true;
    return e;
  }

  function finishCancelled(runId, server) {
    const title = server ? '运行已取消' : '已停止等待';
    const desc = server ? '后台已停止，未完成的步骤不会再执行。' : '前端不再轮询，后台任务可能仍在完成。';
    S.busy = false;
    S.cancelWait = false;
    stopWaitBeats();
    stopAssembly();
    clearFocus();
    S.agents.forEach(a => {
      if (a.stationStatus === 'working') { a.stationStatus = 'idle'; a.stationNote = ''; a.stationProgress = 0; }
    });
    renderPlates();
    renderAgentList('', new Set());
    document.querySelector('.run-card')?.classList.remove('waiting');
    timerStop();
    const controls = $('runControls');
    if (controls) controls.hidden = true;
    S.skipAnim = false;
    const askBtn = $('btnAsk');
    if (askBtn) {
      askBtn.disabled = false;
      askBtn.classList.remove('loading');
      askBtn.querySelector('span').textContent = '重新提问';
      askBtn.dataset.mode = '';
    }
    $('askState').classList.remove('busy', 'done');
    $('askState').querySelector('span').textContent = title;
    setRunState('', title, server ? '不会继续执行' : '后台可能仍在完成');
    setProgress(null);
    setStepCount(null, null);
    if ($('runTokens')) $('runTokens').textContent = '—';
    setPhase(-1);
    const stageState = $('stageState');
    if (stageState) { stageState.className = ''; stageState.textContent = '等待提问'; }
    setFlow('ask');
    if (window.innerWidth <= 700) setMobileTab('ask');
    $('suggest').querySelectorAll('button').forEach(b => b.disabled = false);
    feed('系统', server ? '运行已取消，未完成的步骤不再执行' : '已停止等待前端动画；服务器可能仍在完成这次运行', 'sys');
    const resume = server && runId ? '<button class="btn primary sm" id="resumeRun">恢复运行</button>' : '';
    $('result').innerHTML = '<div class="result"><div class="result-h"><div><h2>' + esc(title) + '</h2><p>' + esc(desc) + '</p></div></div>' +
      '<div class="result-b"><div class="note-box">' + (server ? '可以从这里恢复为新一轮；已完成的步骤会保留在原记录中。' : '可以重新提问；这次运行的记录稍后可在控制台「运行」里查看。') + '</div>' +
      '<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">' + resume + '<button class="btn sm" id="cancelRetry">重新提问</button>' +
      '<a class="btn sm" href="/marvis.html#/runs' + (runId ? '/' + encodeURIComponent(runId) : '') + '">查看运行记录</a></div></div></div>';
    if ($('cancelRetry')) $('cancelRetry').onclick = () => ask();
    if ($('resumeRun')) $('resumeRun').onclick = async () => {
      const b = $('resumeRun');
      b.disabled = true; b.textContent = '恢复中…';
      const out = await api('/api/marvis/runs/' + encodeURIComponent(runId) + '/resume', 'POST', {});
      if (out.error) { b.disabled = false; b.textContent = '恢复运行'; return toast(out.error, 'warn'); }
      toast('已恢复为新一轮');
      location.href = '/marvis.html#/runs/' + encodeURIComponent(out.runId);
    };
    if (server && $('result')) $('result').scrollIntoView({ behavior: smoothScroll(), block: 'start' });
  }

  function finishServerCancelled(run) {
    finishCancelled(run && run.id, true);
  }

  function resetIdleAgents() {
    if (S.busy || S.run) return;
    S.agents.forEach(a => {
      if (a.stationStatus === 'working') {
        a.stationStatus = 'idle';
        a.stationNote = '';
        a.stationProgress = 0;
      }
    });
  }

  async function prelude() {
    setRunState('run', '团队集合', 'Atlas 拆解问题');
    $('stageState').className = 'run';
    $('stageState').textContent = '团队集合中';
    const at = agentByName('Atlas');
    if (at) { at.stationStatus = 'working'; at.stationNote = '拆解问题'; at.stationProgress = 18; }
    renderPlates();
    await moveTo('Atlas', feetOf('Atlas'));
    setAgent('Atlas', 'working', 'board');
    sayThinking('Atlas', '收到，先拆解目标与限制');
    feed('Atlas', '拆解目标与限制', 'agent');
    renderAgentList('Atlas', new Set());
    await sleep(650);
  }

  async function followRun(runId) {
    const state = { current: '' };
    const done = new Set();
    let seen = 0;
    $('stageState').className = 'run';
    $('stageState').textContent = '团队协作中';
    while (true) {
      if (S.cancelWait) throw cancelError();
      const out = await api('/api/marvis/runs/' + runId);
      if (out.error) throw new Error(out.error);
      const run = out.run;
      const steps = run.steps || [];
      while (seen < steps.length) {
        if (S.cancelWait) throw cancelError();
        const s = steps[seen];
        setPhase(phaseForStep(s));
        const total = Math.max(6, steps.length);
        setStepCount(seen + 1, total);
        setProgress(Math.min(0.96, (seen + .35) / total * .94));
        setRunState('run', '协作中', '第 ' + (seen + 1) + '/' + total + ' 步');
        $('askState').querySelector('span').textContent = '协作中 · 第 ' + (seen + 1) + ' 步';
        await animateStep(steps[seen], state, done);
        seen++;
        const accTok = steps.slice(0, seen).reduce((n, x) => n + (x.tokens || 0), 0);
        const tokNow = $('runTokens');
        if (tokNow && accTok && String(accTok) !== tokNow.textContent) { tokNow.textContent = String(accTok); bumpEl(tokNow); }
        if (seen === 1) {
          stopWaitBeats();
          stopAssembly();
          document.querySelector('.run-card')?.classList.remove('waiting');
        }
        setStepCount(seen, total);
        setProgress(Math.min(0.96, seen / total * .94));
      }
      if (run.status === 'cancelling') {
        $('stageState').className = 'run';
        $('stageState').textContent = '正在取消';
        setRunState('run', '正在取消', '等待当前步骤结束');
        await sleep(380);
        continue;
      }
      if (run.status === 'cancelled') return run;
      $('stageState').textContent = run.status === 'completed' ? '正在汇总' : '协作中';
      if (['completed', 'failed'].includes(run.status) && seen >= steps.length) {
        S.agents.forEach(a => { setAgent(a.name, 'done'); if (a.stationStatus === 'working') { a.stationStatus = 'idle'; a.stationNote = ''; a.stationProgress = 0; } });
        renderPlates();
        renderAgentList('', done);
        $('stageState').className = 'done';
        $('stageState').textContent = '方案完成';
        setPhase(4, true);
        clearFocus();
        stopWaitBeats();
        stopAssembly();
        document.querySelector('.run-card')?.classList.remove('waiting');
        return run;
      }
      await sleep(380);
    }
  }

  async function stepForward(name) {
    const f = feetOf(name);
    if (!f) return;
    await moveTo(name, { x: f.x, y: f.y + 15 });
    await sleep(90);
  }
  function stepBack(name) {
    const f = feetOf(name);
    if (f) moveTo(name, { x: f.x, y: f.y });
  }

  async function animateStep(s, state, done) {
    if (s.type === 'agent') {
      const who = s.agentName;
      state.current = who;
      renderAgentList(who, done);
      focusAgents([who]);
      const ag = agentByName(who);
      if (ag) { ag.stationStatus = 'working'; ag.stationNote = '推演中'; ag.stationProgress = 18; renderPlates(); }
      const st = feetOf(who);
      if (st) {
        await moveTo(who, st);
        await stepForward(who);
        setAgent(who, 'working', st.kind);
      }
      const firstLine = cleanText(s.text).split('\n').filter(Boolean)[0] || '';
      const firstSent = firstLine.split(/[。！？!?]/)[0] || firstLine;
      let text = (firstSent.length > 30 ? firstSent.slice(0, 30) + '…' : firstSent) || s.role || '处理中';
      if (/^已处理任务/.test(text)) text = (s.role || '处理') + '完成';
      say(who, text);
      feed(who, text, 'agent');
      await sleep(clampN(560 + text.length * 26, 780, 1600));
      hush(who);
      setAgent(who, 'done');
      stationPulse(who);
      stepBack(who);
      if (ag) { ag.stationStatus = 'idle'; ag.stationNote = ''; ag.stationProgress = 0; renderPlates(); }
      done.add(who);
      renderAgentList('', done);
      await sleep(130);
    } else if (s.type === 'tool') {
      const who = s.agentName || state.current;
      state.current = who;
      const toolLabel = (s.tool || '').replace('sports.', '').replace('program.build', '方案生成').replace('knowledge.search', '证据检索');
      renderAgentList(who, done);
      focusAgents([who]);
      const agT = agentByName(who);
      if (agT) { agT.stationStatus = 'working'; agT.stationNote = toolLabel; agT.stationProgress = 48; renderPlates(); }
      const st = feetOf(who);
      if (st) {
        await moveTo(who, st);
        await sleep(70);
        setAgent(who, 'working', st.kind);
      }
      stationPulse(who);
      toolFlash(who, toolLabel);
      say(who, '调用 ' + toolLabel + '…');
      feed(who, String(s.tool || '').replace('sports.', ''), 'tool');
      await sleep(680);
      hush(who);
      setAgent(who, 'done');
      if (agT) { agT.stationStatus = 'idle'; agT.stationNote = ''; agT.stationProgress = 0; renderPlates(); }
      done.add(who);
      renderAgentList('', done);
      await sleep(110);
    } else if (s.type === 'handoff') {
      feed(s.from + ' → ' + s.to, '交接上游产物', 'handoff');
      await handoff(s.from, s.to);
      await sleep(140);
    } else if (s.type === 'error') {
      feed('系统', s.text || '错误', 'err');
    }
  }

  /* ============================ 结果 ============================ */
  function openExerciseModal(day, idx) {
    const p = S.resultProgram;
    const running = p?.goal === 'running';
    const d = p && (p.days || []).find(x => String(x.day) === String(day));
    const e = d && (d.exercises || [])[Number(idx)];
    if (!e) return;
    openModal('动作说明 · ' + e.name,
      '<div class="ci-sum"><span class="ci-badge">' + esc(d.day) + '</span>' +
        '<div><b>' + esc(e.name) + '</b><span>' + esc(d.title) + ' · ' + d.minutes + ' min</span></div></div>' +
      '<div class="ci-grid">' +
        '<div class="ci-field"><label>' + (running ? '段数 × 时长' : '组数 × 次数') + '</label><div class="ci-input"><b>' + e.sets + ' × ' + esc(e.reps) + '</b></div></div>' +
        '<div class="ci-field"><label>负荷</label><div class="ci-input"><b>' + esc(e.load || '按计划') + '</b></div></div>' +
        '<div class="ci-field"><label>组间休息</label><div class="ci-input"><b>' + esc(e.rest || '—') + '</b></div></div>' +
      '</div>' +
      (running ? '<div class="note-box">每段列出可用时间。跑走交替时，步行时间计入该段，打卡时按实际用时和感受填写。</div>'
        : '<div class="note-box">RPE 是主观用力程度：RPE 7 ≈ 还能做 3 次，RPE 8 ≈ 还能做 2 次，RPE 9 ≈ 还能做 1 次。动作质量优先于完成次数。</div>') +
      (e.note ? '<div class="note-box warn" style="margin-top:8px">' + esc(e.note) + '</div>' : ''),
      '<button class="btn" data-close>关闭</button>');
  }

  function showResult(run, opts) {
    const history = !!(opts && opts.history);
    const out = run.output || {};
    const p = out.program;
    S.resultProgram = p || null;
    const steps = Array.isArray(run.steps) ? run.steps : [];
    const mockCount = steps.filter(s => s.type === 'agent' && (s.provider === 'mock' || /mock/i.test(s.modelName || ''))).length || Number(run.mockCount) || 0;
    const fallbackCount = steps.filter(s => s.type === 'agent' && s.fallback).length || Number(run.fallbackCount) || 0;
    const modeNote = [mockCount ? 'mock ' + mockCount : '', fallbackCount ? 'fallback ' + fallbackCount : ''].filter(Boolean).join(' · ');
    const seenAgents = Array.from(new Set(steps.filter(s => s.type === 'agent' && s.agentName).map(s => s.agentName)));
    const savedAgents = Array.isArray(run.agentNames) ? run.agentNames : [];
    const activeAgents = seenAgents.length ? seenAgents : savedAgents;
    const agentCount = activeAgents.length || Number(run.agentCount) || 0;
    const agentLabel = agentCount
      ? agentCount + ' 位 Agent' + (activeAgents.length && activeAgents.length < S.agents.length ? '（' + activeAgents.join('、') + '）' : '')
      : '团队';
    if (!p) {
      $('result').innerHTML = '<div class="result"><div class="result-h"><div><h2>团队结论</h2><p>' + esc(run.task) + '</p></div></div>' +
        '<div class="result-b"><div class="answer">' + esc(out.text || '没有生成结果') + '</div>' +
        (modeNote ? '<div class="notice">本次回答含 ' + esc(modeNote) + ' 步骤</div>' : '') + '</div></div>';
      return;
    }

    const days = (p.days || []).map(d =>
      '<div class="day"><div class="day-h"><b>' + esc(d.day) + ' · ' + esc(d.title) + '</b><span>' + d.minutes + 'min</span></div>' +
      d.exercises.map((e, ei) => '<div class="ex ex-click" data-ex-day="' + esc(d.day) + '" data-ex-idx="' + ei + '" role="button" tabindex="0" aria-label="查看动作说明：' + esc(e.name) + '"><b>' + esc(e.name) + '</b><div class="dos">' + e.sets + ' × ' + esc(e.reps) + '</div>' +
        '<div class="muted tiny">' + esc(e.load) + (e.rest && e.rest !== '—' ? ' · 休息 ' + esc(e.rest) : '') + '</div>' +
        (e.note ? '<div class="note">' + esc(e.note) + '</div>' : '') + '</div>').join('') + '</div>').join('');

    const prog = (p.progression || []).map(x =>
      '<div class="pr"><b>' + esc(x.label) + '</b><span>' + esc(x.load) + ' · ' + esc(x.note) + '</span></div>').join('');

    const safety = (p.safety || []).map(x => '<div class="e">· ' + esc(x) + '</div>').join('');
    const notes = (p.notes || []).map(x => '<div class="e">· ' + esc(x) + '</div>').join('');
    const dur = run.startedAt && run.endedAt ? Math.max(1, Math.round((new Date(run.endedAt) - new Date(run.startedAt)) / 1000)) : null;
    const stepCount = (run.steps || []).length || Number(run.stepCount) || 0;
    const fromProfile = Boolean(run.input && run.input.profile && run.input.profile.source === 'training-profile');
    const summaryHTML = '<div class="run-summary"><span>本次协作 · ' + esc(agentLabel) +
      (stepCount ? ' · ' + stepCount + ' 步' : '') +
      (dur ? ' · ' + dur + 's' : '') + ' · ' + ((run.usage && run.usage.tokens) || 0) + ' tokens' +
      (modeNote ? ' · ' + modeNote : '') + '</span>' +
      '<button class="linkbtn" id="btnBackStage">回到协作现场 ↑</button></div>';
    const evidence = (out.evidence || []).map(e =>
      '<div class="e"><b>' + esc(e.code || '') + ' ' + esc(e.title) + '</b> · ' + esc(e.source || '') + ' · ' + (e.year || '') + ' · ' + esc(e.evidenceLevel || '') + ' 级</div>').join('');

    $('result').innerHTML =
      '<div class="result" id="planCard">' +
      '<div class="result-h"><div><div class="r-kicker">训练方案 · ' + esc(p.version || 'v1') + '</div><h2>' + esc(p.title) + ' · ' + p.weeks + ' 周可执行方案</h2>' +
      '<p>' + esc(run.task) + '</p>' + summaryHTML + '<div class="chips">' +
      '<span class="chip lime">' + esc(GOAL[p.goal] || p.goal) + '</span>' +
      (fromProfile ? '<span class="chip lime">按训练画像</span>' : '') +
      '<span class="chip">' + esc(LEVEL[p.level] || p.level) + '</span>' +
      '<span class="chip">每周 ' + p.daysPerWeek + ' 练</span>' +
      '<span class="chip">' + p.weeks + ' 周' + (p.deloadWeek ? ' · 第 ' + p.deloadWeek + ' 周减量' : '') + '</span>' +
      '</div></div><div class="sp"></div>' +
      '<div class="r-acts"><button class="btn sm" id="btnCopy">复制</button>' +
      (history || S.readOnly ? '' : '<button class="btn sm primary" id="btnPlanTask">去打卡</button>') + '</div></div>' +
      '<div class="result-b"><section id="taskHook"><div class="notice">正在生成可追踪的训练任务…</div></section>' +
      (p.readiness === 'low' ? '<section><div class="notice warn">恢复不足，请先查看本次调整和安全提示，必要时休息。</div></section>' : '') +
      '<section><div class="sec-t">每周安排<span class="sp"></span><span>' + (p.goal === 'running' ? '点击阶段查看时长与说明' : '点击动作按 RPE 执行') + '</span></div><div class="week">' + days + '</div></section>' +
      '<section class="two">' +
      '<div><div class="sec-t">进阶规则</div><div class="prog">' + prog + '</div></div>' +
      '<div><div class="sec-t">安全与注意</div><div class="note-box warn">' + safety + (notes || '') + '</div></div>' +
      '</section>' +
      (evidence ? '<section><div class="sec-t">证据来源</div><div class="ev">' + evidence + '</div></section>' : '') +
      '<section><details><summary class="tiny muted" style="cursor:pointer">查看团队解释与复核</summary><div class="answer" style="margin-top:8px">' + esc(out.text || '') + '</div></details></section>' +
      '</div>' +
      '<div class="result-f"><button class="btn" id="btnAgain">调整问题</button>' +
      '<button class="btn" id="btnShare" title="生成只读链接，可发给别人或用手机打开">分享方案</button>' +
      '<a class="btn" href="/marvis.html#/runs/' + encodeURIComponent(run.id) + '">在控制台查看运行</a>' +
      (history
        ? '<button class="btn" id="btnCopy2">复制方案</button>' +
          (S.readOnly ? '' : '<button class="btn primary" id="btnTaskFromHistory" title="按这份历史方案新建可打卡的训练任务">新建训练任务</button>')
        : '<button class="btn" id="btnCopy2">复制并开始</button>') +
      '</div>' +
      '</div>';

    const copy = () => {
      const txt = p.title + ' · ' + p.weeks + ' 周\n' + p.days.map(d => d.day + ' ' + d.title + '\n' + d.exercises.map(e => '  ' + e.name + ' ' + e.sets + '×' + e.reps + ' ' + e.load).join('\n')).join('\n\n');
      navigator.clipboard.writeText(txt).then(() => {
        toast('方案已复制');
        const b = $('btnCopy');
        if (b) { b.textContent = '已复制'; setTimeout(() => { if (b.isConnected) b.textContent = '复制'; }, 1400); }
      }).catch(() => toast('复制失败，请手动选择', 'warn'));
    };
    const back = $('btnBackStage');
    if (back) back.onclick = () => {
      document.querySelector('.stage-card').scrollIntoView({ behavior: smoothScroll(), block: 'start' });
    };
    const c1 = $('btnCopy'), c2 = $('btnCopy2');
    if (c1) c1.onclick = copy;
    if (c2) c2.onclick = () => {
      copy();
      if (history) return;
      if (S.task && S.task.id) setTimeout(() => openTask(S.task.id), 300);
    };
    const fromHistory = $('btnTaskFromHistory');
    if (fromHistory) fromHistory.onclick = async () => {
      if (S.readOnly) return toast('只读账号不能新建训练任务', 'warn');
      const old = fromHistory.textContent;
      fromHistory.disabled = true;
      fromHistory.textContent = '生成中…';
      const task = await ensureTrainingTask(run);
      if (!task) {
        fromHistory.disabled = false;
        fromHistory.textContent = old;
        return;
      }
      toast('已按这份历史方案新建训练任务');
      openTask(task.id);
    };
    const planBtn = $('btnPlanTask');
    if (planBtn) planBtn.onclick = () => {
      if (S.task && S.task.id) return openTask(S.task.id);
      const mini = $('taskHook');
      if (mini) mini.scrollIntoView({ behavior: smoothScroll(), block: 'center' });
      toast('任务正在生成，稍等一下', 'warn');
    };
    /* 分享：方案数据编码进 URL，收到链接的人无需登录即可查看 */
    const share = $('btnShare');
    if (share) share.onclick = () => {
      /* 紧凑数组格式：省掉所有重复的 key，链接长度约降 40%
         [版本, 标题, 周数, 目标, [[日, 标题, 分钟, [[动作, 组, 次, 负荷, 休息, 备注], ...]], ...]] */
      const payload = [2,
        p.title, p.weeks, p.goal || '',
        (p.days || []).map(d => [
          d.day, d.title, d.minutes,
          (d.exercises || []).map(e => [
            e.name, e.sets, e.reps, e.load || '', e.rest || '', e.note || ''
          ])
        ])
      ];
      let b64;
      try {
        const bytes = new TextEncoder().encode(JSON.stringify(payload));
        let bin = '';
        bytes.forEach(x => { bin += String.fromCharCode(x); });
        b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      } catch (err) { toast('生成链接失败', 'warn'); return; }
      const link = location.origin + '/plan.html#p=' + b64;
      const done = () => toast(link.length < 1400
        ? '分享链接已复制'
        : '分享链接已复制（较长，若被截断可用「下载图片」）');
      if (navigator.clipboard) navigator.clipboard.writeText(link).then(done).catch(() => {
        window.prompt('复制下面的链接：', link);
      });
      else window.prompt('复制下面的链接：', link);
    };
    const again = $('btnAgain');
    if (again) again.onclick = () => {
      $('result').innerHTML = '';
      $('question').focus();
      $('question').select();
    };
    try { localStorage.setItem('marvis.last.program', JSON.stringify({ at: Date.now(), run: { task: run.task, output: run.output, usage: run.usage, id: run.id, stepCount: (run.steps || []).length, mockCount: (run.steps || []).filter(s => s.type === 'agent' && (s.provider === 'mock' || /mock/i.test(s.modelName || ''))).length, fallbackCount: (run.steps || []).filter(s => s.type === 'agent' && s.fallback).length, agentCount: activeAgents.length, agentNames: activeAgents, startedAt: run.startedAt, endedAt: run.endedAt } })); } catch {}
    if (history) {
      const hook = $('taskHook');
      if (hook) hook.innerHTML = '<div class="notice">这是上次生成的方案，仅作回看；训练任务请到「我的空间」继续。</div>';
      setFlow('plan');
    } else {
      ensureTrainingTask(run);
    }
    $('result').scrollIntoView({ behavior: smoothScroll(), block: 'start' });
  }


  /* ============================ 训练任务 ============================ */
  function syncSideScroll() {
    const box = document.querySelector('.side-b');
    if (!box) return;
    requestAnimationFrame(() => {
      box.classList.toggle('is-scroll', box.scrollHeight - box.clientHeight > 6);
    });
  }

  function renderSideRecent() {
    const box = $('sideRecent');
    if (!box) return;
    const rows = [];
    (S.tasks || []).forEach(t => {
      (t.steps || []).forEach(st => {
        if (st.status === 'done' || st.completedAt) {
          rows.push({ t, st, at: st.completedAt || '' });
        }
      });
    });
    rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const seen = new Set();
    const uniq = rows.filter(r => {
      const day = fmtDayKey(r.at);
      const key = [r.st.day, r.st.title, day].join('|');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const top = uniq.slice(0, 3);
    if (!top.length) {
      box.innerHTML = '<div class="re-empty">还没有打卡记录 · 完成后会出现在这里</div>';
      return;
    }
    box.innerHTML = top.map(r => {
      const when = r.at ? new Date(r.at) : null;
      const label = when && !isNaN(when) ? (when.getMonth() + 1) + '/' + when.getDate() : '';
      return '<button class="rc-item" data-open-task="' + r.t.id + '">' +
        '<b class="rc-day">' + esc(r.st.day || 'D') + '</b>' +
        '<span class="rc-t">' + esc(r.st.title || '训练') + '</span>' +
        '<span class="rc-m">' + (r.st.actualMinutes || '—') + 'min</span>' +
        '<span class="rc-d">' + label + '</span>' +
      '</button>';
    }).join('');
  }

  function renderSideStats() {
    const el = $('sideStats');
    if (!el) return;
    const st = S.taskStats || {};
    el.innerHTML =
      '<span><b>' + (st.doneSteps || 0) + '</b>步</span>' +
      '<span title="' + (st.minutes || 0) + ' 分钟"><b>' + (st.minutes ? ((st.minutes / 60) >= 100 ? Math.round(st.minutes / 60) : ((st.minutes / 60).toFixed(1).replace(/\.0$/, ''))) : 0) + '</b>小时</span>' +
      '<span><b>' + (st.streak || 0) + '</b>天连续</span>';
    const week = $('sideWeek');
    if (week) {
      const wd = ['日', '一', '二', '三', '四', '五', '六'];
      const days = Array.isArray(st.week) ? st.week : [];
      week.innerHTML = days.map(x => {
        let label = '';
        try { label = wd[new Date('2026-' + x.date).getDay()]; } catch (e) { label = ''; }
        return '<div class="wd' + (x.done ? ' done' : '') + (x.today ? ' today' : '') + '" title="' + esc(x.date) + (x.done ? ' 已打卡' : ' 未打卡') + '">' +
          '<b>' + label + '</b><i></i></div>';
      }).join('');
      week.hidden = !days.length;
    }
    renderSideRecent();
    syncSideScroll();
  }

  function renderSideNext() {
    const el = $('sideNext');
    if (!el) return;
    if (S.readOnly) {
      el.innerHTML = '<div class="nc-txt"><b>只读模式</b><span>可查看计划与训练记录；生成方案、打卡和修改资料请使用 owner 或 developer 账号</span></div>';
      return;
    }
    const t = S.task;
    if (t && t.currentStep) {
      const st = t.currentStep;
      el.innerHTML = '<div class="nc-txt"><b>下一步 · ' + esc(st.day) + ' ' + esc(st.title) + '</b>' +
        '<span>完成后打卡，连续天数与依从率会同步更新</span></div>' +
        '<button class="btn sm lime" id="sideGo">去打卡</button>';
      const b = $('sideGo');
      if (b) b.onclick = () => openTask(t.id);
    } else if (t && t.totalCount && t.doneCount === t.totalCount) {
      el.innerHTML = '<div class="nc-txt"><b>这套计划已完成</b><span>去个人空间看看指标与评估</span></div>' +
        '<button class="btn sm" id="sideGo">看复盘</button>';
      const b = $('sideGo');
      if (b) b.onclick = openMe;
    } else if (S.run) {
      el.innerHTML = '<div class="nc-txt"><b>方案已生成</b><span>训练任务生成后，这里会出现下一步</span></div>';
    } else {
      el.innerHTML = '<div class="nc-txt"><b>从一句话开始</b><span>说清目标、频率与限制，团队拆成可执行计划</span></div>' +
        '<button class="btn sm" id="sideGo">去提问</button>';
      const b = $('sideGo');
      if (b) b.onclick = () => {
        $('heroCard').scrollIntoView({ behavior: smoothScroll(), block: 'center' });
        setTimeout(() => $('question').focus(), 300);
      };
    }
  }

  async function loadAutomationCard() {
    const box = $('autoReports'), sum = $('autoSummary');
    if (!box || !sum) return;
    const d = await api('/api/marvis/automation').catch(() => null);
    if (!d || d.error || !d.installed) {
      sum.textContent = '未连接';
      box.innerHTML = '<div class="auto-empty">自动化中台暂不可用</div>';
      return;
    }
    S.automation = d;
    const today = (d.spending && d.spending.today) || {};
    const rules = (d.rules || []).filter(r => r.id !== '试一下');
    const reports = (d.reports || []).slice(0, 2);
    sum.textContent = rules.length + ' 条 · 今日 ' + Number(today.rounds || 0) + ' 轮';
    box.innerHTML = (reports.length
      ? reports.map(r => '<button class="auto-report-mini" data-auto-report="' + esc(r.name) + '">' +
          '<span class="ar-dot"></span><span class="ar-t">' + esc(r.title || r.name) + '</span>' +
          '<span class="ar-m">' + autoWhen(r.mtime) + '</span></button>').join('')
      : '<div class="auto-empty">今天还没有自动化报告</div>') +
      '<a class="auto-more" href="/marvis.html#/automation">全部规则与报告 →</a>';
  }

  function autoWhen(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const now = new Date();
    const same = d.toDateString() === now.toDateString();
    return same ? d.toTimeString().slice(0, 5) : (d.getMonth() + 1) + '/' + d.getDate();
  }

  async function openAutoReport(name) {
    const d = await api('/api/marvis/automation/reports/' + encodeURIComponent(name));
    if (d.error) return toast(d.error, 'warn');
    openModal('自动化报告',
      '<div class="auto-report-meta">' + esc(d.name) + ' · ' + autoWhen(d.mtime) + '</div>' +
      '<pre class="auto-report-body">' + esc(d.content || '') + '</pre>',
      '<button class="btn" data-close>关闭</button>');
  }

  function taskMiniCard(t) {
    return '<div class="task-mini fresh">' +
      '<span class="px">' + window.PixelAvatar.of({ species: 'dog', scarf: 'blue', kind: 'agent' }, 38) + '</span>' +
      '<div class="tm-body"><span class="tm-kicker">可追踪训练任务</span><b>' + esc(t.displayTitle || t.title) + '</b>' +
      '<p>' + t.weeks + ' 周 · ' + t.totalCount + ' 步 · 已完成 ' + t.doneCount + ' 步</p>' +
      '<div class="bar"><i style="width:' + t.progress + '%"></i></div></div>' +
      '<button class="btn sm lime" data-open-task="' + t.id + '">开始打卡 →</button></div>';
  }

  async function ensureTrainingTask(run) {
    const hook = $('taskHook');
    if (S.readOnly) { if (hook) hook.innerHTML = '<div class="notice warn">只读账号不能新建训练任务。</div>'; return null; }
    if (!hook) return null;
    if (!run.output || !run.output.program) { hook.innerHTML = ''; return null; }
    const out = await api('/api/marvis/training/tasks', 'POST', {
      sourceRunId: run.id, program: run.output.program,
      title: run.output.program.title + ' · ' + run.output.program.weeks + ' 周'
    });
    if (out.error) { hook.innerHTML = '<div class="notice warn">任务卡生成失败：' + esc(out.error) + '</div>'; return null; }
    S.task = out.task;
    hook.innerHTML = taskMiniCard(out.task);
    renderSideNext();
    return out.task;
  }

  async function openTask(id) {
    showView('task');
    setMobileTab('log');
    $('taskView').innerHTML = '<div class="empty-result">加载任务…</div>';
    const out = await api('/api/marvis/training/tasks/' + id);
    if (out.error) { $('taskView').innerHTML = '<div class="empty-result">' + esc(out.error) + '</div>'; return; }
    S.task = out.task;
    const prof = await api('/api/marvis/training/profile');
    if (!prof.error) S.taskStats = prof.stats;
    S.week = out.task.currentStep ? out.task.currentStep.week : 1;
    S.ringShown = false;
    setFlow('log');
    renderSideNext();
    renderTask();
    if (location.hash !== '#/task/' + id) history.pushState({ v: 'task', id }, '', '#/task/' + id);
  }

  function guideLine(t) {
    const s = t.currentStep;
    if (!s) return '已完成。可回看反馈，或再要一份计划。';
    if (t.goal === 'running') return '下一步：' + s.day + ' ' + s.title + '。按阶段查看时长，记录实际用时与感受。';
    return '下一步：' + s.day + ' ' + s.title + '。热身，按 RPE 执行，完成打卡。';
  }

  function animateRing(root) {
    if (!root) return;
    root.querySelectorAll('.ring .rf').forEach(c => {
      const total = parseFloat(c.getAttribute('stroke-dasharray')) || 0;
      const off = parseFloat(c.getAttribute('stroke-dashoffset')) || 0;
      if (!total) return;
      c.style.strokeDashoffset = total;
      requestAnimationFrame(() => requestAnimationFrame(() => { c.style.strokeDashoffset = off; }));
    });
  }


  function renderTask() {
    const t = S.task;
    if (!t) return;
    const stats = S.taskStats || {};
    const weeks = t.weekStats || [];
    const wk = weeks.find(w => w.week === S.week) || weeks[0] || { week: 1, done: 0, total: 0 };
    const steps = (t.steps || []).filter(s => s.week === wk.week);
    const weekPct = wk.total ? Math.round(wk.done / wk.total * 100) : 0;
    const nextStep = t.currentStep;
    const streak = stats.streak || 0;
    const weekChanged = S.lastWeek !== wk.week;
    S.lastWeek = wk.week;
    const strip = stats.week || [];

    const stepHTML = steps.map(s => {
      const idx = t.steps.indexOf(s) + 1;
      const ex = (s.exercises || []).slice(0, 4).map(e => e.name + ' ' + e.sets + '×' + e.reps).join(' · ');
      const isNext = nextStep && nextStep.id === s.id;
      const done = s.status === 'done';
      const doing = s.status === 'doing';
      const skipped = s.status === 'skipped';
      const chips = [
        '<span class="schip">' + (s.minutes || 60) + ' min</span>',
        s.rpe ? '<span class="schip">RPE ' + s.rpe + '</span>' : '',
        done ? '<span class="schip ok">' + (s.actualMinutes || s.minutes) + ' min 实际</span>' : '',
        (s.feedback || []).length ? '<span class="schip fb">反馈 ' + s.feedback.length + '</span>' : ''
      ].filter(Boolean).join('');

      return '<div class="step-row ' + s.status + (isNext ? ' next' : '') + (S.justDone === s.id ? ' just-done' : '') + '" data-step-row="' + s.id + '">' +
        '<span class="step-rail"></span>' +
        '<span class="step-no">' + (done ? '✓' : skipped ? '—' : idx) + '</span>' +
        '<div class="step-info">' +
          '<div class="step-title"><b>' + esc(s.day) + ' · ' + esc(s.title) + '</b>' +
            (done ? '<span class="step-badge done">已完成</span>' : skipped ? '<span class="step-badge skip">已跳过</span>' : doing ? '<span class="step-badge doing">进行中</span>' : isNext ? '<span class="step-badge next">下一步</span>' : '') +
          '</div>' +
          '<p class="step-ex">' + esc(ex) + '</p>' +
          '<div class="step-chips">' + chips + '</div>' +
          (doing && s.progress ? '<div class="step-prog"><i style="width:' + s.progress + '%"></i></div>' : '') +
        '</div>' +
        '<div class="step-acts">' +
          (S.readOnly ? '<span class="tiny muted">只读</span>' :
            (s.status === 'pending' ? '<button class="btn sm ' + (isNext ? 'lime' : '') + '" data-sact="start" data-step="' + s.id + '">开始</button>' : '') +
            (done ? '<button class="btn sm" data-sact="feedback" data-step="' + s.id + '">写反馈</button>' :
              skipped ? '<button class="btn sm" data-sact="postpone" data-step="' + s.id + '">恢复</button>' :
              doing ? '<button class="btn sm" data-sact="progress" data-step="' + s.id + '">记录</button>' +
                '<button class="btn sm primary" data-sact="complete" data-step="' + s.id + '">打卡</button>' : '') +
            (!done && !skipped ? '<button class="btn sm ghost" data-sact="skip" data-step="' + s.id + '" title="跳过这一次">跳过</button>' : '')) +
        '</div></div>';
    }).join('');


    const stripHTML = strip.map(d =>
      '<span class="sd ' + (d.done ? 'on' : '') + (d.today ? ' today' : '') + '"><i></i><em>' + d.date.slice(3) + '</em></span>').join('');

    $('taskView').innerHTML =
      '<button class="back" id="taskBack">← 返回训练台</button>' +
      '<div class="task-hero">' +
        '<div class="guide"><span class="px">' + window.PixelAvatar.of({ species: 'dog', scarf: 'blue', kind: 'agent' }, 64) + '</span>' +
          '<div class="gb"><b>Orion · 训练科学</b><br>' + esc(guideLine(t)) + '</div></div>' +
        '<div class="task-main">' +
          '<div class="task-kicker">训练任务 · ' + (t.status === 'completed' ? '已完成' : '进行中') + ' · W' + wk.week + '</div>' +
          '<h2>' + esc(t.displayTitle || t.title) + '</h2>' +
          '<div class="meta">' +
            '<span class="chip lime">' + esc(t.weeks) + ' 周计划</span>' +
            '<span class="chip">' + t.doneCount + '/' + t.totalCount + ' 步</span>' +
            '<span class="chip">本周 ' + wk.done + '/' + wk.total + '</span>' +
            '<span class="streak-chip ' + (streak ? 'on' : '') + '">🔥 连续 ' + streak + ' 天</span>' +
            '<button class="ver-chip" data-versions="' + t.id + '">v' + (t.version || 1) + '</button>' +
            (t.adherence != null ? '<span class="chip adh">依从 ' + t.adherence + '%</span>' : '') +
            (nextStep ? '<span class="chip next-up">下一练 · ' + esc(nextStep.day) + ' ' + esc(nextStep.title) + ' · ' + (nextStep.minutes || 60) + 'min</span>' +
              (nextStep.status === 'doing'
                ? '<button class="btn sm primary" data-sact="complete" data-step="' + nextStep.id + '">去打卡</button>'
                : '<button class="btn sm lime" data-sact="start" data-step="' + nextStep.id + '">开始训练</button>') : '') +
          '</div>' +
          '<div class="week-strip">' + stripHTML + '</div>' +
        '</div>' +
        ringSVG(t.progress, '总进度') +
      '</div>' +

      '<div class="week-tabs">' + weeks.map(w => {
        const full = w.total && w.done === w.total;
        const cur = w.week === wk.week;
        const locked = !w.done && !cur && w.week > (t.currentStep ? t.currentStep.week : 1);
        return '<button class="' + (cur ? 'on' : '') + (full ? ' full' : '') + (locked ? ' locked' : '') + '" data-week="' + w.week + '">' +
          '<b>W' + w.week + '</b><i><em style="width:' + Math.round(w.done / Math.max(1, w.total) * 100) + '%"></em></i><span>' + w.done + '/' + w.total + '</span></button>';
      }).join('') + '</div>' +

      '<div class="week-head"><b>第 ' + wk.week + ' 周</b><span>' + (weekPct === 100 ? '本周已完成 🎉' : '本周完成 ' + weekPct + '%') + '</span>' +
        '<span class="sp"></span><span class="week-bar"><i style="width:' + weekPct + '%"></i></span></div>' +

      '<div class="step-list' + (weekChanged ? ' enter' : '') + '">' + (stepHTML || '<div class="note-box">这一周还没有安排。切到其他周看看。</div>') + '</div>' +
      '<div class="task-foot"><span>打卡会记录时长、RPE 与反馈，并累计连续天数。</span>' +
        '<button class="btn sm" data-open-me>查看我的空间</button></div>';

    if (!S.ringShown || S.justDone) { animateRing($('taskView')); S.ringShown = true; }
    $('taskBack').onclick = () => {
      if (history.state && history.state.v === 'task') history.back();
      else { showView('gym'); setFlow(S.task && S.task.totalCount ? 'log' : 'plan'); }
    };
    $('taskView').querySelectorAll('[data-week]').forEach(b => b.onclick = () => { S.week = Number(b.dataset.week); renderTask(); });
    $('taskView').querySelectorAll('[data-sact]').forEach(b => b.onclick = () => stepAction(b.dataset.step, b.dataset.sact));
    const meBtn = $('taskView').querySelector('[data-open-me]');
    if (meBtn) meBtn.onclick = openMe;
    const verBtn = $('taskView').querySelector('[data-versions]');
    if (verBtn) verBtn.onclick = () => openVersions(t);
    const next = $('taskView').querySelector('.step-row.next');
    if (next) setTimeout(() => next.classList.add('pulse'), 260);
    if (S.justDone) setTimeout(() => { S.justDone = null; }, 1400);
  }

  function openVersions(t) {
    const vs = (t.versions || []).slice().reverse();
    openModal('计划版本 · ' + (t.displayTitle || t.title),
      '<div class="ver-list">' + vs.map(v =>
        '<div class="ver-row' + (v.version === t.version ? ' now' : '') + '"><span class="ver-no">v' + v.version + '</span>' +
        (v.version === t.version ? '' : '<button class="ver-back" data-rollback="' + v.version + '">恢复</button>') +
        '<div><b>' + esc(v.reason || '调整') + (v.version === t.version ? '<em class="cur">当前</em>' : '') + '</b><span>' + (v.at ? fmtDateTime(v.at) : '') + '</span></div>' +
        (v.changes ? '<em>' + (v.changes.minutesPct ? '单次训练量 ' + (v.changes.minutesPct > 0 ? '+' : '') + v.changes.minutesPct + '%' : '') +
          (v.changes.pendingSteps ? ' · 影响 ' + v.changes.pendingSteps + ' 步' : '') + '</em>' : '') + '</div>').join('') +
      '</div><div class="note-box" style="margin-top:10px">「恢复」会把当前未完成步骤的训练量按该版本的比例调整，已完成的打卡不会被改写；回滚本身也会记为新版本。</div>',
      '<button class="btn primary" data-close>关闭</button>');
    $('modalRoot').querySelectorAll('[data-rollback]').forEach(btn => {
      btn.onclick = async () => {
        const out = await api('/api/marvis/training/tasks/' + t.id + '/rollback', 'POST', { version: Number(btn.dataset.rollback) });
        if (out.error) return toast(out.error, 'warn');
        closeModal();
        toast('已回滚到 v' + btn.dataset.rollback);
        await refreshTaskData();
        if (S.view === 'task' && S.task) openTask(S.task.id);
      };
    });
  }

  async function stepAction(stepId, act) {
    const t = S.task;
    if (!t) return;
    const step = t.steps.find(s => s.id === stepId);
    if (!step) return;
    if (act === 'start') return postStep(step, 'start', {});
    if (act === 'progress') {
      openModal('记录进度 · ' + step.day,
        '<div class="field" style="margin-top:0"><label>完成度 <b id="pv">' + (step.progress || 0) + '%</b></label><input type="range" min="0" max="100" step="5" value="' + (step.progress || 0) + '" id="pRange" style="width:100%;accent-color:var(--lime)"></div>' +
        '<div class="grid g2" style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div class="field"><label>实际时长（分钟）</label><input class="input" id="pMin" type="number" value="' + (step.actualMinutes || step.minutes) + '" style="width:100%;height:34px;border:1px solid var(--line);border-radius:8px;padding:0 9px"></div>' +
        '<div class="field"><label>RPE 1–10</label><input class="input" id="pRpe" type="number" min="1" max="10" value="' + (step.rpe || 7) + '" style="width:100%;height:34px;border:1px solid var(--line);border-radius:8px;padding:0 9px"></div></div>' +
        '<div class="field"><label>备注</label><textarea id="pNote" rows="2" style="width:100%;border:1px solid var(--line);border-radius:8px;padding:8px;font:inherit"></textarea></div>',
        '<button class="btn" data-close>取消</button><button class="btn primary" id="pSave">保存</button>');
      $('pRange').oninput = e => $('pv').textContent = e.target.value + '%';
      $('pSave').onclick = () => {
        const payload = {
          progress: Number($('pRange').value),
          minutes: Number($('pMin').value),
          rpe: Number($('pRpe').value),
          note: $('pNote').value
        };
        closeModal();
        postStep(step, 'progress', payload);
      };
      return;
    }
    if (act === 'complete') {
      const nEx = (step.exercises || []).length;
      openModal('完成打卡 · ' + step.day,
        '<div class="ci-sum"><span class="ci-badge">' + esc(step.day) + '</span>' +
          '<div><b>' + esc(step.title) + '</b><span>' + nEx + ' 个动作 · 计划 ' + (step.minutes || 60) + ' min' +
          (step.rpe ? ' · 目标 RPE ' + step.rpe : '') + '</span></div></div>' +
        '<div class="ci-grid">' +
          '<div class="ci-field"><label>实际时长</label>' +
            '<div class="ci-input"><input id="cMin" type="number" min="1" max="300" value="' + (step.actualMinutes || step.minutes) + '"><em>min</em></div>' +
            '<div class="ci-quick">' + [45, 60, 75, 90].map(v => '<button type="button" data-min="' + v + '">' + v + '</button>').join('') + '</div></div>' +
          '<div class="ci-field"><label>强度 RPE</label>' +
            '<div class="ci-input"><input id="cRpe" type="number" min="1" max="10" value="' + (step.rpe || 7) + '"><em>/ 10</em></div>' +
            '<div class="ci-quick">' + [6, 7, 8, 9].map(v => '<button type="button" data-rpe="' + v + '">' + v + '</button>').join('') + '</div></div>' +
        '</div>' +
        '<div class="ci-field"><label>今天感觉如何</label>' +
          '<textarea id="cNote" rows="3" placeholder="动作质量、疼痛、状态…"></textarea>' +
          '<div class="ci-quick wide">' + ['状态很好', '有点累', '某处不适'].map(v => '<button type="button" data-note="' + v + '">' + v + '</button>').join('') + '</div></div>' +
        '<div class="ci-hint">打卡会计入 XP、连续天数与依从率，可在个人空间回看。</div>',
        '<button class="btn" data-close>再想想</button><button class="btn primary" id="cSave">完成打卡</button>');
      const syncQuick = () => {
        $('modalRoot').querySelectorAll('[data-min]').forEach(b => b.classList.toggle('on', Number(b.dataset.min) === Number($('cMin').value)));
        $('modalRoot').querySelectorAll('[data-rpe]').forEach(b => b.classList.toggle('on', Number(b.dataset.rpe) === Number($('cRpe').value)));
        $('modalRoot').querySelectorAll('[data-note]').forEach(b => b.classList.toggle('on', b.dataset.note === $('cNote').value));
      };
      $('modalRoot').querySelectorAll('[data-min]').forEach(b => b.onclick = () => { $('cMin').value = b.dataset.min; syncQuick(); });
      $('modalRoot').querySelectorAll('[data-rpe]').forEach(b => b.onclick = () => { $('cRpe').value = b.dataset.rpe; syncQuick(); });
      $('modalRoot').querySelectorAll('[data-note]').forEach(b => b.onclick = () => { $('cNote').value = b.dataset.note; syncQuick(); });
      $('cMin').oninput = syncQuick; $('cRpe').oninput = syncQuick; $('cNote').oninput = syncQuick;
      syncQuick();
      $('cMin').focus();
      $('cSave').onclick = () => {
        const minutes = Number($('cMin').value);
        const rpe = Number($('cRpe').value);
        if (!minutes || minutes < 1) return toast('填一下实际时长', 'warn');
        if (!rpe || rpe < 1 || rpe > 10) return toast('RPE 在 1–10 之间', 'warn');
        const payload = { minutes, rpe, note: $('cNote').value };
        closeModal();
        postStep(step, 'complete', payload);
      };
      return;
    }
    if (act === 'skip') {
      openModal('跳过 · ' + step.day,
        '<div class="field" style="margin-top:0"><label>原因（可选）</label>' +
        '<div class="chip-set" style="margin-bottom:8px">' + ['没时间', '身体不适', '器械占用', '临时改计划'].map(r =>
          '<button type="button" class="tchip" data-reason="' + r + '">' + r + '</button>').join('') + '</div>' +
        '<input id="skReason" placeholder="写一句原因，之后可以回看" style="width:100%;height:36px;border:1px solid var(--line);border-radius:8px;padding:0 9px"></div>' +
        '<div class="note-box" style="margin-top:10px">跳过的步骤不计入完成率，会影响依从性统计，但不会阻塞整套计划。</div>',
        '<button class="btn" data-close>取消</button><button class="btn primary" id="skSave">确认跳过</button>');
      $('taskView').querySelectorAll('[data-reason]').forEach(b => b.onclick = () => { $('skReason').value = b.dataset.reason; });
      $('skSave').onclick = () => {
        const reason = $('skReason').value.trim();
        closeModal();
        postStep(step, 'skip', { reason });
      };
      return;
    }
    if (act === 'feedback') {
      openModal('训练反馈 · ' + step.day,
        '<div class="field" style="margin-top:0"><label>写点什么</label><textarea id="fText" rows="4" style="width:100%;border:1px solid var(--line);border-radius:8px;padding:8px;font:inherit" placeholder="哪里顺、哪里卡、下次想调什么…"></textarea></div>',
        '<button class="btn" data-close>取消</button><button class="btn primary" id="fSave">提交反馈</button>');
      $('fSave').onclick = () => {
        const text = $('fText').value.trim();
        if (!text) return toast('反馈不能为空');
        closeModal();
        postStep(step, 'feedback', { text });
      };
    }
  }

  async function postStep(step, action, payload) {
    if (S.readOnly) return toast('只读账号不能打卡或修改任务', 'warn');
    const t = S.task;
    const out = await api('/api/marvis/training/tasks/' + t.id + '/steps/' + step.id, 'POST', Object.assign({ action }, payload));
    if (out.error) return toast(out.error);
    const before = { progress: t.progress, done: t.doneCount };
    if (action === 'complete') S.justDone = step.id;
    S.task = out.task;
    if (out.stats) S.taskStats = out.stats;
    if (action === 'complete') {
      api('/api/marvis/training/tasks').then(r => { S.tasks = r.tasks || []; renderSideRecent(); }).catch(() => {});
    }
    S.metrics = null; S.evalData = null;
    renderTask();
    renderSideNext();
    renderSideStats();

    const aw = out.award || {};
    if (action === 'complete' || (action === 'progress' && step.progress >= 100)) {
      setTimeout(() => celebrate({
        step,
        streak: aw.streak || 0,
        xp: aw.xp || 10,
        levelUp: aw.levelUp,
        taskCompleted: aw.taskCompleted,
        weekDone: aw.weekDone
      }), 220);
    } else if (action === 'start') {
      toast('开始训练 · ' + step.day);
    } else if (action === 'skip') {
      toast('已跳过 · 记录在案');
    } else if (action === 'postpone') {
      toast('已恢复到待办');
    } else if (action === 'feedback') {
      toast('反馈已记录');
    } else {
      toast('进度已记录' + (payload && payload.progress ? ' · ' + payload.progress + '%' : ''));
    }
  }

  /* 打卡庆祝 */
  function celebrate(opts) {
    const old = $('celebrate');
    if (old) old.remove();
    const colors = ['#B7D450', '#8FAE2B', '#F2C14E', '#E8734A', '#6FA8DC'];
    const bits = Array.from({ length: opts.taskCompleted ? 64 : 44 }, (_, i) => {
      const c = colors[i % colors.length];
      const x = 8 + Math.random() * 84;
      const d = (Math.random() * 0.5).toFixed(2);
      const dur = (1.1 + Math.random() * 0.8).toFixed(2);
      const sz = 5 + Math.round(Math.random() * 6);
      const y = 16 + Math.random() * 38;
      return '<i class="cf" style="left:' + x + '%;top:' + y.toFixed(1) + '%;--c:' + c + ';--d:' + d + 's;--t:' + dur + 's;width:' + sz + 'px;height:' + sz + 'px"></i>';
    }).join('');
    const title = opts.taskCompleted ? '整套计划完成' : (opts.weekDone && opts.weekDone.done === opts.weekDone.total ? '本周完成' : '打卡完成');
    const el = document.createElement('div');
    el.id = 'celebrate';
    el.className = 'celebrate';
    el.innerHTML =
      '<div class="cele-burst"></div>' + bits +
      '<div class="cele-card">' +
        '<div class="cele-avatar">' + window.PixelAvatar.pose(opts.step && opts.step.species || 'dog', 'cheer', 96, { scarf: 'green' }) + '</div>' +
        '<div class="cele-title">' + title + '</div>' +
        '<div class="cele-meta">' + esc((opts.step && opts.step.day) || '') + ' · ' + esc((opts.step && opts.step.title) || '') + '</div>' +
        '<div class="cele-row">' +
          '<span class="cele-xp">+' + opts.xp + ' XP</span>' +
          (opts.streak ? '<span class="cele-streak">🔥 连续 ' + opts.streak + ' 天</span>' : '') +
          (opts.levelUp ? '<span class="cele-level">升到 Lv.' + (Math.floor(((S.taskStats && S.taskStats.xp) || 0) / 100) + 1) + '</span>' : '') +
        '</div>' +
        (opts.taskCompleted ? '<div class="cele-sub">可以去个人空间看看这轮训练留下的记录。</div>' : '<div class="cele-tip">点击任意处继续</div>') +
      '</div>';
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('on'));
    const close = () => { el.classList.remove('on'); setTimeout(() => el.remove(), 260); };
    el.addEventListener('click', close);
    setTimeout(close, opts.taskCompleted ? 3600 : 2600);
  }

  /* ============================ 个人空间 ============================ */
  const ACH_ICON = { first_task: '01', first_checkin: '02', three_steps: '03', week_one: '04', three_days: '05', task_complete: '06', feedback_three: '07', level_three: '08' };

  async function openMe() {
    showView('me');
    setMobileTab('me');
    $('meView').innerHTML = '<div class="empty-result">加载个人空间…</div>';
    const [p, t] = await Promise.all([
      api('/api/marvis/training/profile'),
      api('/api/marvis/training/tasks')
    ]);
    if (p.error) { $('meView').innerHTML = '<div class="empty-result">' + esc(p.error) + '</div>'; return; }
    S.meData = p;
    S.meRingShown = false;
    S.tasks = t.tasks || [];
    if (!S.metrics) {
      const m = await api('/api/marvis/training/metrics/' + (S.metricRange || 'week'));
      if (!m.error) S.metrics = m.metrics;
    }
    if (!S.athlete) {
      const a = await api('/api/marvis/training/athlete');
      if (!a.error) { S.athlete = a.athlete; S.baseline = a.baseline; }
    }
    if (!S.evalData) {
      const e = await api('/api/marvis/training/evaluate');
      if (!e.error) S.evalData = e.evaluation;
    }
    renderMe();
    if (location.hash !== '#/me') history.pushState({ v: 'me' }, '', '#/me');
  }

  /* ---------------- 任务列表：搜索 / 筛选 / 排序 ---------------- */
  const TASK_SORTS = [['recent', '最近创建'], ['progress', '进度高'], ['duration', '总时长'], ['steps', '步骤多']];
  const TASK_FILTERS = [['all', '全部'], ['active', '进行中'], ['done', '已完成']];

  function taskListData() {
    const groups = new Map();
    S.tasks.forEach(t => {
      const k = t.displayTitle || (t.title + '|' + t.weeks);
      const cur = groups.get(k);
      if (!cur || t.progress > cur.progress || (t.progress === cur.progress && String(t.createdAt || '') > String(cur.createdAt || ''))) groups.set(k, t);
    });
    let list = [...groups.values()];
    const q = (S.taskQuery || '').trim().toLowerCase();
    if (q) {
      list = list.filter(t => {
        const hay = [(t.displayTitle || t.title), (t.currentStep && t.currentStep.title) || ''].join(' ').toLowerCase();
        return hay.includes(q);
      });
    }
    if (S.taskFilter === 'active') list = list.filter(t => t.status !== 'completed');
    else if (S.taskFilter === 'done') list = list.filter(t => t.status === 'completed');

    const sort = S.taskSort || 'recent';
    list.sort((a, b) => {
      if (sort === 'progress') return b.progress - a.progress || String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      if (sort === 'duration') return (b.totalMinutes || 0) - (a.totalMinutes || 0);
      if (sort === 'steps') return (b.totalCount || 0) - (a.totalCount || 0);
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
    return { list, total: S.tasks.length, merged: S.tasks.length - groups.size };
  }

  function taskToolsHTML() {
    const segs = TASK_FILTERS.map(([k, label]) =>
      '<button type="button" data-tfilter="' + k + '" class="' + (S.taskFilter === k ? 'on' : '') +
      '" aria-pressed="' + (S.taskFilter === k) + '">' + label + '</button>').join('');
    const opts = TASK_SORTS.map(([k, label]) =>
      '<option value="' + k + '"' + (S.taskSort === k ? ' selected' : '') + '>' + label + '</option>').join('');
    return '<div class="task-tools">' +
      '<input id="taskSearch" class="tt-search" type="search" placeholder="搜索计划或下一练…" value="' +
        esc(S.taskQuery || '') + '" aria-label="搜索训练计划">' +
      '<div class="tt-seg" role="group" aria-label="按状态筛选">' + segs + '</div>' +
      '<select id="taskSort" class="tt-sort" aria-label="排序方式">' + opts + '</select>' +
      '</div>';
  }

  function taskListHTML() {
    const { list, total, merged } = taskListData();
    if (!list.length) {
      const why = (S.taskQuery || S.taskFilter !== 'all')
        ? '没有符合条件的计划，换个关键词或切回「全部」。'
        : '还没有训练任务。回训练台提一个问题，团队会生成一份可打卡的任务。';
      return '<div class="note-box">' + esc(why) + '</div>';
    }
    const note = merged > 0 ? '<div class="me-note">共 ' + total + ' 份任务，同内容的计划已合并为一张卡</div>' : '';
    return note + '<div class="me-grid plans">' + list.map(t => {
      const nx = t.currentStep;
      return '<div class="me-plan" data-open-task="' + t.id + '" tabindex="0" role="button">' +
        '<button class="mp-more" data-arch="' + t.id + '" title="归档这份计划" aria-label="归档这份计划">⋯</button>' +
        '<div class="mp-top"><b>' + esc(t.displayTitle || t.title) + '</b>' +
          '<span class="chip ' + (t.status === 'completed' ? 'lime' : '') + '">' + (t.status === 'completed' ? '已完成' : '进行中') + '</span></div>' +
        '<p class="mp-meta">' + t.weeks + ' 周 · ' + t.doneCount + '/' + t.totalCount + ' 步 · v' + (t.version || 1) + '</p>' +
        '<div class="mp-bar"><i style="width:' + t.progress + '%"></i></div>' +
        '<div class="mp-foot">' +
          '<span class="mp-next">' + (nx ? '下一练 · ' + esc(nx.day) + ' ' + esc(nx.title) : (t.status === 'completed' ? '这套计划已完成' : '暂无待办')) + '</span>' +
          '<span class="mp-pct">' + t.progress + '%</span>' +
        '</div>' +
      '</div>';
    }).join('') + '</div>';
  }

  function refreshTaskList() {
    const box = $('taskListBox');
    if (box) box.innerHTML = taskListHTML();
  }

  function bindTaskTools() {
    const sb = $('taskSearch');
    if (sb) sb.oninput = () => { S.taskQuery = sb.value; refreshTaskList(); };
    const segs = $('meView') ? $('meView').querySelectorAll('[data-tfilter]') : [];
    segs.forEach(b => b.onclick = () => {
      S.taskFilter = b.dataset.tfilter;
      segs.forEach(x => {
        const on = x.dataset.tfilter === S.taskFilter;
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      refreshTaskList();
    });
    const ts = $('taskSort');
    if (ts) ts.onchange = () => { S.taskSort = ts.value; refreshTaskList(); };
  }

  /* tab 栏在窄屏会横向溢出：给出可滑动的视觉提示，并把当前项滚进视野 */
  function syncMeTabs() {
    const wrap = document.querySelector('.me-tabs-wrap');
    if (!wrap) return;
    const box = wrap.querySelector('.me-tabs');
    if (!box) return;
    const upd = () => {
      const over = box.scrollWidth - box.clientWidth;
      wrap.classList.toggle('is-scroll', over > 2 && box.scrollLeft < over - 2);
      wrap.classList.toggle('is-scroll-l', over > 2 && box.scrollLeft > 2);
    };
    box.addEventListener('scroll', upd, { passive: true });
    const cur = box.querySelector('button.on');
    if (cur) cur.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'center' });
    upd();
  }

  function renderMe() {
    const d = S.meData;
    if (!d) return;
    const p = d.profile;
    const st = d.stats;
    const achs = d.achievements || [];
    const av = window.PixelAvatar.of({ species: p.avatar.species, scarf: p.avatar.scarf, kind: 'agent' }, 88);

    let body = '';
    if (S.meTab === 'tasks') {
      body = taskToolsHTML() + '<div id="taskListBox">' + taskListHTML() + '</div>';
    } else if (S.meTab === 'metrics') {
      body = metricsBody(S.metrics, S.metricRange);
    } else if (S.meTab === 'body') {
      body = athleteBody(S.athlete, S.baseline);
    } else if (S.meTab === 'eval') {
      body = evalBody(S.evalData);
    } else if (S.meTab === 'ach') {
      body = '<div class="me-grid">' + achs.map(a =>
        '<div class="ach ' + (a.unlocked ? '' : 'locked') + '"><span class="ic">' + (a.unlocked ? '✓' : ACH_ICON[a.code] || '·') + '</span><div><b>' + esc(a.name) + '</b><p>' + esc(a.desc) + '</p></div></div>').join('') + '</div>';
    } else if (S.meTab === 'stats') {
      const max = Math.max.apply(null, (st.weekly || []).map(x => x.count).concat([1]));
      body = '<div class="me-quick" style="margin-top:0">' +
        '<div class="q"><b>' + st.doneSteps + '</b><span>完成步骤</span></div>' +
        '<div class="q"><b>' + st.minutes + '</b><span>累计分钟</span></div>' +
        '<div class="q"><b>' + st.checkinDays + '</b><span>打卡天数</span></div>' +
        '<div class="q"><b>' + (st.avgRpe || '—') + '</b><span>平均 RPE</span></div></div>' +
        '<div class="notice" style="margin-top:10px">近 7 天完成节奏</div>' +
        '<div style="display:flex;align-items:flex-end;gap:7px;height:100px;padding:10px 4px">' +
        (st.weekly || []).map(x => '<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%;gap:3px"><i style="display:block;height:' + Math.max(3, Math.round(x.count / max * 70)) + 'px;background:' + (x.count ? 'var(--lime)' : '#E5E0D2') + ';border-radius:3px 3px 0 0"></i><span style="font-size:8px;color:var(--ink4);text-align:center">' + x.date.slice(5).replace('-', '/') + '</span></div>').join('') + '</div>';
    } else {
      body = '<div style="max-width:520px">' +
        prefRow('训练提醒', '在训练日提醒你开始与打卡', 'reminders', p.prefs.reminders) +
        prefRow('像素引导', '在任务页显示 Orion 的动作提示', 'guide', p.prefs.guide) +
        '<div class="pref"><div>重量单位<span>方案里的负荷显示单位</span></div><select class="select-sm" data-pref-select="units"><option value="kg"' + (p.prefs.units === 'kg' ? ' selected' : '') + '>kg</option><option value="lb"' + (p.prefs.units === 'lb' ? ' selected' : '') + '>lb</option></select></div>' +
        '<div class="pref"><div>每周起始<span>统计与周计划的起点</span></div><select class="select-sm" data-pref-select="weekStart"><option value="mon"' + (p.prefs.weekStart === 'mon' ? ' selected' : '') + '>周一</option><option value="sun"' + (p.prefs.weekStart === 'sun' ? ' selected' : '') + '>周日</option></select></div>' +
        '<div style="display:flex;justify-content:flex-end;margin-top:10px"><button class="btn primary" id="prefSave">保存偏好</button></div></div>';
    }

    $('meView').innerHTML =
      '<button class="back" id="meBack">← 返回训练台</button>' +
      '<div class="me-hero"><span class="me-avatar">' + av + '<button class="edit" id="avatarEdit">✎</button></span>' +
      '<div class="me-name"><h2>' + esc(p.displayName) + '</h2><p>' + esc(S.me.role) + ' · Lv.' + st.level + ' · 历史记录 ' + (st.totalTasks || st.tasks) + ' 份</p>' +
      '<div class="me-xp"><span>Lv.' + st.level + '</span><div class="bar"><i style="width:' + (st.xp % 100) + '%"></i></div><span>' + st.xp + ' XP</span></div>' +
      '<div class="tag" style="margin-top:7px;display:inline-block">' + esc(SPECIES_CN[p.avatar.species] || p.avatar.species) + ' · 围巾' + esc(SCARF_CN[p.avatar.scarf] || p.avatar.scarf) + '</div></div>' +
      ringSVG(Math.min(100, Math.round((st.activeDoneSteps != null ? st.activeDoneSteps : st.doneSteps) / Math.max(1, st.steps) * 100)), '在练完成度') + '</div>' +
      (function () {
        const planSet = new Set((S.tasks || []).map(t => t.displayTitle || (t.title + '|' + t.weeks)));
        const planCount = planSet.size || (S.tasks || []).length;
        const hours = st.minutes ? (st.minutes / 60).toFixed(st.minutes >= 600 ? 0 : 1) : 0;
        return '<div class="me-quick">' +
          '<div class="q"><b>' + planCount + '</b><span>训练计划</span></div>' +
          '<div class="q"><b>' + st.doneSteps + '</b><span>已完成步骤</span></div>' +
          '<div class="q"><b>' + st.minutes + '</b><span>分钟 · 约 ' + hours + ' 小时</span></div>' +
          '<div class="q"><b>' + st.checkinDays + '</b><span>打卡天数</span></div>' +
        '</div>';
      })() +
      '<div class="me-tabs-wrap"><div class="me-tabs">' + [['tasks', '我的任务'], ['metrics', '指标趋势'], ['body', '训练画像'], ['eval', '训练评估'], ['ach', '足迹与成就'], ['prefs', '偏好设置']].map(([k, v]) => '<button class="' + (S.meTab === k ? 'on' : '') + '" data-metab="' + k + '">' + v + '</button>').join('') + '</div></div>' +
      '<div id="meBody">' + body + '</div>';

    if (!S.meRingShown) { animateRing($('meView')); S.meRingShown = true; }
    $('meBack').onclick = () => { if (history.state && history.state.v === 'me') history.back(); else showView('gym'); };
    $('avatarEdit').onclick = openAvatarModal;
    $('meView').querySelectorAll('[data-metab]').forEach(b => b.onclick = () => { S.meTab = b.dataset.metab; renderMe(); });
    if (S.meTab === 'tasks') bindTaskTools();
    syncMeTabs();
    $('meView').querySelectorAll('[data-equip],[data-injury]').forEach(b => b.onclick = () => {
      b.classList.toggle('on');
      if (!S.athlete) return;
      if (b.dataset.equip) {
        const set = new Set(S.athlete.equipment || []);
        set.has(b.dataset.equip) ? set.delete(b.dataset.equip) : set.add(b.dataset.equip);
        S.athlete.equipment = [...set];
      } else {
        const set = new Set(S.athlete.injuries || []);
        set.has(b.dataset.injury) ? set.delete(b.dataset.injury) : set.add(b.dataset.injury);
        S.athlete.injuries = [...set];
      }
    });
    const saveAthlete = $('athleteSave');
    if (saveAthlete) saveAthlete.onclick = async () => {
      const patch = {
        goal: $('aGoal').value, level: $('aLevel').value,
        daysPerWeek: Number($('aDays').value), minutesPerSession: Number($('aMin').value),
        equipment: S.athlete.equipment, injuries: S.athlete.injuries
      };
      const out = await api('/api/marvis/training/athlete', 'PATCH', patch);
      if (out.error) return toast(out.error);
      S.athlete = out.athlete; S.baseline = out.baseline;
      toast('画像已保存 · 计划会按新约束生成');
      renderMe();
    };
    const applyEval = $('evalApply');
    if (applyEval) applyEval.onclick = async () => {
      const e = S.evalData;
      if (!e || !e.taskId) return toast('先完成一份训练任务');
      const out = await api('/api/marvis/training/tasks/' + e.taskId + '/revise', 'POST', {
        reason: '评估建议：' + (e.suggestion && e.suggestion.code),
        minutesPct: (e.suggestion && e.suggestion.minutesPct) || 0
      });
      if (out.error) return toast(out.error);
      S.evalData = null;
      const fresh = await api('/api/marvis/training/evaluate');
      if (!fresh.error) S.evalData = fresh.evaluation;
      toast('已生成计划 v' + out.version + ' · 只影响未完成步骤');
      renderMe();
    };

    $('meView').querySelectorAll('[data-range]').forEach(b => b.onclick = async () => {
      S.metricRange = b.dataset.range;
      const m = await api('/api/marvis/training/metrics/' + S.metricRange);
      if (!m.error) S.metrics = m.metrics;
      renderMe();
    });
    $('meView').querySelectorAll('[data-toggle-pref]').forEach(b => b.onclick = () => {
      const k = b.dataset.togglePref;
      b.classList.toggle('on');
      savePrefs({ [k]: b.classList.contains('on') });
    });
    $('meView').querySelectorAll('[data-pref-select]').forEach(sel => sel.onchange = () => savePrefs({ [sel.dataset.prefSelect]: sel.value }));
    const ps = $('prefSave');
    if (ps) ps.onclick = () => toast('偏好已保存');
  }


  const SPECIES_CN = { fox: '狐狸', owl: '猫头鹰', dog: '柴犬', panda: '熊猫', cat: '猫', frog: '青蛙', rabbit: '兔', bird: '蜂鸟', octopus: '章鱼' };
  const SCARF_CN = { red: '红', green: '绿', blue: '蓝', none: '无' };




  function prefRow(title, desc, key, on) {
    return '<div class="pref"><div>' + esc(title) + '<span>' + esc(desc) + '</span></div><button class="toggle ' + (on ? 'on' : '') + '" data-toggle-pref="' + key + '"></button></div>';
  }

  async function savePrefs(patch) {
    const out = await api('/api/marvis/training/profile', 'PATCH', { prefs: patch });
    if (out.error) return toast(out.error);
    S.meData.profile = out.profile;
    toast('偏好已保存');
  }

  function openAvatarModal() {
    const p = S.meData.profile;
    const species = [['fox', '狐狸'], ['owl', '猫头鹰'], ['dog', '柴犬'], ['panda', '熊猫'], ['cat', '猫'], ['frog', '青蛙'], ['rabbit', '兔'], ['bird', '蜂鸟'], ['octopus', '章鱼']];
    const scarfs = [['red', '红'], ['green', '绿'], ['blue', '蓝'], ['none', '无']];
    openModal('角色与资料',
      '<div class="field" style="margin-top:0"><label>昵称</label><input id="mName" value="' + esc(p.displayName) + '" style="width:100%;height:34px;border:1px solid var(--line);border-radius:8px;padding:0 9px"></div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div class="field"><label>像素物种</label><select id="mSpecies" class="select-sm" style="width:100%;height:34px">' + species.map(x => '<option value="' + x[0] + '"' + (p.avatar.species === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select></div>' +
      '<div class="field"><label>围巾</label><select id="mScarf" class="select-sm" style="width:100%;height:34px">' + scarfs.map(x => '<option value="' + x[0] + '"' + (p.avatar.scarf === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select></div></div>' +
      '<div class="notice" style="margin-top:10px">形象会出现在任务页、个人空间与引导气泡中。</div>',
      '<button class="btn" data-close>取消</button><button class="btn primary" id="mSave">保存</button>');
    $('mSave').onclick = async () => {
      const out = await api('/api/marvis/training/profile', 'PATCH', {
        displayName: $('mName').value, avatar: { species: $('mSpecies').value, scarf: $('mScarf').value }
      });
      if (out.error) return toast(out.error);
      S.meData.profile = out.profile;
      closeModal(); renderMe(); toast('角色已更新');
    };
  }


  /* ============================ 台位交互 ============================ */
  const agentByName = n => S.agents.find(a => a.name === n);
  const stLabel = { idle: '待命', working: '训练中', rest: '休息', offline: '下班' };

  async function patchStation(name, patch) {
    const a = agentByName(name);
    if (!a) return;
    Object.assign(a, patch);
    renderPlates();
    renderSelCard();
    renderAgentList('', new Set());
    if (a.id) api('/api/marvis/agents/' + a.id, 'PATCH', patch).catch(() => {});
  }

  function selectAgent(name) {
    S.sel = name;
    renderPlates();
    renderSelCard();
    document.querySelectorAll('#rosterGrid .slot').forEach(r => r.classList.toggle('sel', r.dataset.pick === name));
    document.querySelectorAll('#teamStrip .ts').forEach(r => r.classList.toggle('sel', r.dataset.pick === name));
    if (name) setTimeout(() => stationPulse(name), 30);
  }

  function renderSelCard() {
    const card = $('selCard');
    if (!card) return;
    const a = S.sel ? agentByName(S.sel) : null;
    const rail = document.querySelector('.side-b');
    if (!a) {
      card.hidden = true;
      if (rail) rail.classList.remove('has-sel');
      return;
    }
    card.hidden = false;
    if (rail) rail.classList.add('has-sel');
    const st = a.stationStatus || 'idle';
    card.querySelector('.sel-av').innerHTML = teamPortrait(a, 34);
    card.querySelector('.sel-name').textContent = a.name;
    card.querySelector('.sel-role').textContent = (ROLE[a.name] || a.role || '') + ' · ' + (stationOf[a.name] || '');
    card.querySelector('.sel-st').textContent = stLabel[st] || '待命';
    card.querySelector('.sel-st').className = 'sel-st ' + st;
  }

  function setStatus(name, st) {
    const a0 = agentByName(name);
    const prevSt = a0 ? (a0.stationStatus || 'idle') : 'idle';
    patchStation(name, { stationStatus: st });
    const a = agentByName(name);
    const feet = feetOf(name);
    if (st === 'offline') {
      const door = doorPoint();
      moveTo(name, door);
      if (a) a.stationNote = '已下班';
    } else {
      moveTo(name, feet);
      if (a) a.stationNote = '';
    }
    const el = agentEl(name);
    if (el) el.classList.toggle('offline', st === 'offline');
    if (prevSt !== st) {
      const label = st === 'offline' ? '已下班' : st === 'rest' ? '去休息' : st === 'working' ? '开始训练' : '回到待命';
      toast(name + ' ' + label, '', { label: '撤销', fn: () => setStatus(name, prevSt) });
    }
  }

  function doorPoint() { return { x: 320, y: 1010 }; }

  async function renameAgent(name) {
    const a = agentByName(name);
    if (!a) return;
    openModal('改名字',
      '<div class="field" style="margin-top:0"><label>显示名</label><input id="rnInput" value="' + esc(name) + '" maxlength="12" style="width:100%;height:36px;border:1px solid var(--line);border-radius:8px;padding:0 9px"></div>',
      '<button class="btn" data-close>取消</button><button class="btn primary" id="rnSave">保存</button>');
    const input = $('rnInput');
    input.focus(); input.select();
    $('rnSave').onclick = () => {
      const nu = input.value.trim();
      if (!nu || nu === name) return closeModal();
      const code = stationOf[name];
      delete stationOf[name];
      stationOf[nu] = code;
      agentOfStation[code] = nu;
      a.name = nu;
      const el = agentEl(name);
      if (el) el.dataset.agent = nu;
      if (S.sel === name) S.sel = nu;
      closeModal();
      renderPlates(); renderSelCard(); renderAgentList('', new Set());
      if (a.id) api('/api/marvis/agents/' + a.id, 'PATCH', { name: nu }).catch(() => {});
      toast('已改名为 ' + nu);
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') $('rnSave').click(); });
  }

  function assignStation(name, code) {
    const from = stationOf[name];
    if (!code || from === code) return;
    const other = agentOfStation[code];
    stationOf[name] = code;
    agentOfStation[code] = name;
    patchStation(name, { stationId: code });
    if (other) {
      stationOf[other] = from;
      agentOfStation[from] = other;
      patchStation(other, { stationId: from });
      moveTo(other, feetOf(other));
      toast(other + ' 换到 ' + from);
    } else {
      delete agentOfStation[from];
    }
    moveTo(name, feetOf(name));
    renderPlates();
  }

  function dispatchTo(name) {
    S.dispatchTo = name;
    selectAgent(name);
    syncAssignChip();
    const box = $('question');
    box.focus();
    box.placeholder = '给 ' + name + ' 的任务，例如：帮我排下周的训练';
    box.scrollIntoView({ block: 'center', behavior: smoothScroll() });
    toast('已选中 ' + name + '，写下任务后开始');
  }

  /* 右键菜单 */
  function closeMenu() { const m = $('ctxMenu'); if (m) m.remove(); }
  function openMenu(x, y, name) {
    closeMenu();
    const m = document.createElement('div');
    m.className = 'ctx-menu';
    m.id = 'ctxMenu';
    m.style.left = x + 'px';
    m.style.top = y + 'px';
    m.innerHTML =
      '<div class="ctx-h">' + esc(name) + ' · ' + esc(stationOf[name] || '') + '</div>' +
      (S.readOnly
        ? '<button data-act="sel">只看 TA</button>'
        : '<button data-act="assign">派活给 TA</button>' +
          '<button data-act="work">设为训练中</button>' +
          '<button data-act="rest">去休息</button>' +
          '<div class="ctx-sep"></div>' +
          '<button data-act="rename">改名字…</button>' +
          '<button data-act="off">下班</button>' +
          '<div class="ctx-sep"></div>' +
          '<button data-act="sel">只看 TA</button>');
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    if (r.right > innerWidth - 8) m.style.left = (innerWidth - r.width - 8) + 'px';
    if (r.bottom > innerHeight - 8) m.style.top = (innerHeight - r.height - 8) + 'px';
    m.addEventListener('click', e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      closeMenu();
      if (act === 'assign') dispatchTo(name);
      else if (act === 'work') setStatus(name, 'working');
      else if (act === 'rest') setStatus(name, 'rest');
      else if (act === 'off') setStatus(name, 'offline');
      else if (act === 'rename') renameAgent(name);
      else if (act === 'sel') selectAgent(name);
    });
    setTimeout(() => document.addEventListener('pointerdown', closeMenu, { once: true }), 0);
  }

  /* 拖拽：换台位 / 拖到门口下班 */
  let drag = null;
  function stagePoint(e) {
    const rect = $('gymStage').getBoundingClientRect();
    const k = rect.width / STAGE_W;
    return { x: (e.clientX - rect.left) / k, y: (e.clientY - rect.top) / k };
  }
  function nearestStation(p) {
    let best = null, bestD = 999;
    STATION_DEFS.forEach((d, i) => {
      const pos = stationPos(i);
      const dist = Math.hypot(pos.x - p.x, (pos.y - 40) - p.y);
      if (dist < bestD) { bestD = dist; best = d.code; }
    });
    return bestD < 190 ? best : null;
  }
  function overDoor(p) { return p.x > 265 && p.x < 375 && p.y > 950; }

  function bindStage() {
    const stage = $('gymStage');
    stage.addEventListener('pointerdown', e => {
      const ag = e.target.closest('.gym-agent');
      const plate = e.target.closest('.plt-plate');
      const plt = e.target.closest('.plt');
      if (S.readOnly) {
        const name = ag ? ag.dataset.agent : plate ? agentOfStation[plate.dataset.plate] : plt ? agentOfStation[plt.dataset.code] : null;
        if (name) return selectAgent(name);
        S.sel = null; renderPlates(); renderSelCard();
        return;
      }
      if (ag || plate) {
        const name = ag ? ag.dataset.agent : agentOfStation[plate.dataset.plate];
        if (!name) {
          toast((plate.dataset.plate || '该台位') + ' 空闲 · 把 Agent 拖过来', 'warn');
          return;
        }
        if (!ag && e.button === 0) return selectAgent(name);
        drag = { name, el: ag, moved: false, sx: e.clientX, sy: e.clientY, id: e.pointerId };
        try { ag.setPointerCapture && ag.setPointerCapture(e.pointerId); } catch (err) {}
        return;
      }
      if (plt) {
        const name = agentOfStation[plt.dataset.code];
        if (name) return selectAgent(name);
        toast(plt.dataset.code + ' 空闲 · 把 Agent 拖过来', 'warn');
        return;
      }
      if (e.button === 0) { S.sel = null; renderPlates(); renderSelCard(); }
    });

    stage.addEventListener('pointermove', e => {
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
      drag.moved = true;
      const p = stagePoint(e);
      drag.el.style.transition = 'none';
      drag.el.style.left = p.x + 'px';
      drag.el.style.top = p.y + 'px';
      drag.el.classList.add('dragging');
      const code = nearestStation(p);
      const door = overDoor(p);
      stage.querySelectorAll('.plt').forEach(el => el.classList.toggle('drop', el.dataset.code === code));
      $('gymDoor').classList.toggle('drop', door);

      let ghost = $('dragGhost');
      if (!ghost) {
        ghost = document.createElement('div');
        ghost.id = 'dragGhost';
        ghost.className = 'drag-ghost';
        document.body.appendChild(ghost);
      }
      ghost.textContent = door ? '松手 → 下班'
        : code ? (code === stationOf[drag.name] ? '松手 → 回到 ' + code : '松手 → 换到 ' + code)
        : '拖到台位或出口';
      ghost.style.left = e.clientX + 'px';
      ghost.style.top = e.clientY + 'px';
    });

    const end = e => {
      if (!drag) return;
      const d = drag; drag = null;
      d.el.style.transition = '';
      d.el.classList.remove('dragging');
      const ghost = $('dragGhost');
      if (ghost) ghost.remove();
      stage.querySelectorAll('.plt').forEach(el => el.classList.remove('drop'));
      $('gymDoor').classList.remove('drop');
      if (!d.moved) { selectAgent(d.name); return; }
      const p = stagePoint(e);
      if (overDoor(p)) { setStatus(d.name, 'offline'); return; }
      const code = nearestStation(p);
      if (code) assignStation(d.name, code);
      else moveTo(d.name, feetOf(d.name));
      renderPlates();
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);

    stage.addEventListener('contextmenu', e => {
      const ag = e.target.closest('.gym-agent');
      const plate = e.target.closest('.plt-plate');
      const name = ag ? ag.dataset.agent : plate ? agentOfStation[plate.dataset.plate] : null;
      if (!name) return;
      e.preventDefault();
      selectAgent(name);
      openMenu(e.clientX, e.clientY, name);
    });

    stage.addEventListener('dblclick', e => {
      const plate = e.target.closest('.plt-plate');
      if (!plate) return;
      const name = agentOfStation[plate.dataset.plate];
      if (name) renameAgent(name);
    });
  }

  /* 流程条 / 台位快捷条 */
  function bindFlow() {
    const flow = $('flow');
    if (flow) flow.addEventListener('click', e => {
      const li = e.target.closest('[data-flow]');
      if (!li) return;
      const k = li.dataset.flow;
      if (k === 'ask') {
        $('heroCard').scrollIntoView({ behavior: smoothScroll(), block: 'center' });
        setTimeout(() => $('question').focus(), 260);
      } else if (k === 'run') {
        document.querySelector('.stage-card').scrollIntoView({ behavior: smoothScroll(), block: 'start' });
        if (S.flow === 'ask') toast('先写清目标，团队会在这里协作', 'warn');
      } else if (k === 'plan') {
        if ($('result').children.length) $('result').scrollIntoView({ behavior: smoothScroll(), block: 'start' });
        else toast('团队完成后这里会出现方案', 'warn');
      } else if (k === 'log') {
        if (S.task && S.task.id) openTask(S.task.id);
        else toast('方案生成后会附带训练任务', 'warn');
      }
    });

    const flowEl = $('flow');
    if (flowEl) flowEl.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const li = e.target.closest('[data-flow]');
      if (!li) return;
      e.preventDefault();
      li.click();
    });

    const sh = $('btnStageHelp');
    if (sh) sh.onclick = openHelp;
  }

  function setMobileTab(k) {
    S.mobileTab = k;
    const bar = $('mobileBar');
    if (bar) bar.querySelectorAll('[data-mb]').forEach(x => x.classList.toggle('on', x.dataset.mb === k));
    const onGym = S.view === 'gym';
    document.body.classList.toggle('mt-ask', onGym && k === 'ask');
    document.body.classList.toggle('mt-stage', onGym && k === 'stage');
  }

  function bindMobileBar() {
    const bar = $('mobileBar');
    if (!bar) return;
    bar.addEventListener('click', e => {
      const b = e.target.closest('[data-mb]');
      if (!b) return;
      const k = b.dataset.mb;
      if (k === 'ask' || k === 'stage') {
        if (S.view !== 'gym') showView('gym');
        setMobileTab(k);
        window.scrollTo({ top: 0, behavior: smoothScroll() });
        if (k === 'ask') setTimeout(() => $('question').focus(), 260);
      } else if (k === 'log') {
        if (S.task && S.task.id) { setMobileTab('log'); openTask(S.task.id); }
        else { setMobileTab('ask'); toast('方案生成后会附带训练任务', 'warn'); }
      } else if (k === 'me') {
        setMobileTab('me');
        openMe();
      }
    });
    if (window.innerWidth <= 700) setMobileTab('ask');
    window.addEventListener('resize', () => {
      if (window.innerWidth <= 700) setMobileTab(S.view === 'gym' ? (S.mobileTab === 'stage' ? 'stage' : 'ask') : S.mobileTab);
      else document.body.classList.remove('mt-ask', 'mt-stage');
    }, { passive: true });
  }

  function bindStageCollapse() {
    const btn = $('btnStageCollapse');
    const card = document.querySelector('.stage-card');
    if (!btn || !card) return;
    const apply = (collapsed) => {
      card.classList.toggle('stage-compact', collapsed);
      btn.textContent = collapsed ? '展开' : '收起';
      btn.setAttribute('aria-expanded', String(!collapsed));
      fit();
    };
    if (window.matchMedia('(max-width:700px)').matches) apply(true);
    btn.onclick = () => apply(!card.classList.contains('stage-compact'));
    window.addEventListener('resize', () => {
      if (window.innerWidth > 700) card.classList.remove('stage-compact');
    }, { passive: true });
  }

  function bindLongPress() {
    const stage = $('gymStage');
    if (!stage) return;
    let timer = 0, sx = 0, sy = 0, name = '';
    const clear = () => { if (timer) { clearTimeout(timer); timer = 0; } };
    stage.addEventListener('pointerdown', e => {
      const ag = e.target.closest('.gym-agent');
      if (!ag || e.pointerType === 'mouse') return;
      name = ag.dataset.agent;
      sx = e.clientX; sy = e.clientY;
      clear();
      timer = setTimeout(() => {
        timer = 0;
        if (drag) { drag = null; }
        openMenu(sx, sy, name);
        if (navigator.vibrate) navigator.vibrate(12);
      }, 460);
    }, { passive: true });
    stage.addEventListener('pointermove', e => {
      if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 8) clear();
    }, { passive: true });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => stage.addEventListener(t, clear, { passive: true }));

    const grid = $('rosterGrid');
    if (grid) {
      let gt = 0, gn = '';
      grid.addEventListener('pointerdown', e => {
        const s = e.target.closest('[data-station]');
        if (!s || !s.dataset.pick || e.pointerType === 'mouse') return;
        gn = s.dataset.pick;
        gt = setTimeout(() => {
          gt = 0;
          const r = s.getBoundingClientRect();
          openMenu(r.left + 12, r.bottom + 6, gn);
        }, 460);
      }, { passive: true });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => grid.addEventListener(t, () => { if (gt) { clearTimeout(gt); gt = 0; } }, { passive: true }));
    }
  }

  function bindScroll() {
    const top = document.querySelector('.gym-top');
    if (!top) return;
    const on = () => top.classList.toggle('scrolled', window.scrollY > 8);
    window.addEventListener('scroll', on, { passive: true });
    on();
  }

  /* 快捷键：1–6 选台位，Esc 取消，Space 派活，? 帮助 */
  function bindKeys() {
    document.addEventListener('keydown', e => {
      if (e.target.closest('.pixel-viewer')) return;
      if (e.key === 'Escape') {
        if ($('modalRoot') && $('modalRoot').innerHTML) { closeModal(); return; }
        S.sel = null; S.dispatchTo = null; syncAssignChip();
        renderPlates(); renderSelCard(); closeMenu(); return;
      }
      if ($('modalRoot') && $('modalRoot').innerHTML) return;
      if (S.view !== 'gym') return;
      if (e.target.matches('input,textarea,select')) return;
      if (e.key === '?') { e.preventDefault(); openHelp(); return; }
      if ((e.key === 't' || e.key === 'T') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        if (S.toggleTheme) S.toggleTheme();
        return;
      }
      if (e.key === ' ') {
        if (e.target.closest('button,a')) return;
        e.preventDefault();
        if (S.sel) dispatchTo(S.sel); else $('question').focus();
        return;
      }
      const n = Number(e.key);
      if (n >= 1 && n <= 6) {
        const a = S.agents[n - 1];
        if (a) selectAgent(a.name);
      }
    });
  }

  /* 深浅色切换：初始状态由 <head> 里的内联脚本决定，这里只负责交互与记忆 */
  function bindTheme() {
    const btn = $('btnTheme');
    const sync = () => {
      const dark = document.documentElement.classList.contains('dark');
      if (!btn) return;
      btn.textContent = dark ? '☀' : '☾';
      btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
      btn.title = dark ? '切换到浅色（T）' : '切换到深色（T）';
      btn.setAttribute('aria-label', btn.title);
    };
    const toggle = () => {
      const html = document.documentElement;
      const dark = !html.classList.contains('dark');
      html.classList.toggle('dark', dark);
      delete html.dataset.theme;
      try { localStorage.setItem('mv_theme', dark ? 'dark' : 'light'); } catch (e) {}
      sync();
      toast(dark ? '已切换到深色' : '已切换到浅色');
    };
    if (btn && !btn.dataset.bound) { btn.dataset.bound = '1'; btn.onclick = toggle; }
    sync();
    S.toggleTheme = toggle;
  }

  /* 卡片类元素（div）没有原生键盘激活，这里统一补 Enter / Space */
  function bindCardKeys() {
    if (document.body.dataset.cardKeys) return;
    document.body.dataset.cardKeys = '1';
    document.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const act = e.target.closest && e.target.closest('.plt[data-code][tabindex],[data-open-task][tabindex]');
      if (!act) return;
      e.preventDefault();
      /* 台位监听的是 pointerdown，卡片监听的是 click，分别派发对应事件 */
      if (act.classList.contains('plt')) {
        act.dispatchEvent(new PointerEvent('pointerdown', {
          bubbles: true, cancelable: true, button: 0, pointerId: 1, isPrimary: true
        }));
      } else {
        act.click();
      }
    });
  }

  function bindList() {
    const list = $('rosterGrid');
    if (!list || list.dataset.bound) return;
    list.dataset.bound = '1';
    list.addEventListener('click', e => {
      const b = e.target.closest('[data-station]');
      if (!b) return;
      if (b.dataset.pick) selectAgent(b.dataset.pick);
      else toast(b.dataset.station + ' 空闲 · 把 Agent 拖过来', 'warn');
    });
  }

  function bindSelCard() {
    const card = $('selCard');
    if (!card) return;
    card.addEventListener('click', e => {
      const b = e.target.closest('[data-sact]');
      if (!b || !S.sel) return;
      if (S.readOnly) return toast('只读账号不能分配、改名或改状态', 'warn');
      const act = b.dataset.sact;
      if (act === 'assign') dispatchTo(S.sel);
      else if (act === 'work') setStatus(S.sel, 'working');
      else if (act === 'rest') setStatus(S.sel, 'rest');
      else if (act === 'off') setStatus(S.sel, 'offline');
      else if (act === 'rename') renameAgent(S.sel);
      else if (act === 'clear') { S.sel = null; renderPlates(); renderSelCard(); }
    });
  }

  /* ============================ 启动 ============================ */
  function applyReadOnly() {
    if (!S.readOnly) return;
    document.body.classList.add('readonly');
    const q = $('question');
    if (q) {
      q.disabled = true;
      q.placeholder = '只读账号 · 仅查看训练方案与记录';
    }
    const ask = $('btnAsk');
    if (ask) { ask.disabled = true; ask.title = '只读账号不能生成方案'; }
    document.querySelectorAll('[data-q]').forEach(b => { b.disabled = true; });
    if (!document.querySelector('.readonly-note')) {
      const subbar = document.querySelector('.subbar');
      if (subbar) {
        const note = document.createElement('div');
        note.className = 'notice warn readonly-note';
        note.setAttribute('role', 'status');
        note.innerHTML = '<b>只读账号</b> · 可以查看训练方案、任务与数据，不能生成方案、打卡或修改资料。';
        subbar.insertAdjacentElement('afterend', note);
      }
    }
  }

  async function boot() {
    const me = await api('/api/marvis/auth/me');
    if (me.error || !me.user) { endBoot(); location.replace('/marvis.html'); return; }
    S.me = me.user; S.ws = me.workspace;
    S.readOnly = me.user.role === 'viewer';
    $('userName').textContent = me.user.name;
    $('userRole').textContent = me.user.role + (S.readOnly ? ' · 只读' : '');
    $('userAv').textContent = String(me.user.name || 'M').slice(0, 1);
    if (S.readOnly) applyReadOnly();

    const pP = api('/api/marvis/training/profile').catch(() => null);
    const tP = api('/api/marvis/training/tasks').catch(() => null);
    const d = await api('/api/marvis/bootstrap');
    if (d.error) { endBoot(); toast(d.error); return; }
    S.agents = d.agents || [];
    resetIdleAgents();
    buildScene();
    bindPixelStage();
    bindParallax();
    if (window.ResizeObserver) new ResizeObserver(() => fit()).observe($('stageViewport'));
    bindScroll();
    bindMobileBar();
    bindStageCollapse();
    bindLongPress();
    bindStage();
    bindKeys();
    bindTheme();
    bindCardKeys();
    bindFlow();
    bindSelCard();
    bindList();
    renderSelCard();
    renderAgentList('', new Set());
    renderStageTags();
    renderTeamStrip();
    routeHash();
    setFlow(S.view === 'task' ? 'log' : 'ask');
    setProgress(null);
    setStepCount(null, null);
    if ($('runTokens')) $('runTokens').textContent = '—';
    setRunState('', '待命', '输入问题开始');
    setPhase(-1);
    if (!S.log.length) {
      if (restoreFeed()) renderFeed();
    }
    if (!S.log.length) feed('系统', '6 位 Agent 已就位 · 说一句训练目标即可开始协作', 'sys');
    renderSideNext();
    renderSideStats();
    loadAutomationCard();
    pP.then(p => {
      if (p && !p.error) { S.taskStats = p.stats; renderSideStats(); maybeRemind(p); }
    }).catch(() => {});
    tP.then(t => {
      if (!t || t.error) return;
      S.tasks = t.tasks || [];
      const active = S.tasks.find(x => x.status !== 'completed') || S.tasks[0] || null;
      if (active && !S.task) S.task = active;
      renderSideNext();
      renderSideRecent();
      renderSideStats();
    }).catch(() => {});
    const last = (() => { try { return JSON.parse(localStorage.getItem('marvis.last.program') || 'null'); } catch { return null; } })();
    if (last && last.run) $('btnHistory').classList.add('has');
    endBoot();
  }

  $('btnAsk').onclick = ask;
  const stopBtn = $('btnStopWait');
  if (stopBtn) stopBtn.onclick = () => {
    if (!S.busy) return;
    S.cancelWait = true;
    stopBtn.disabled = true;
    stopBtn.textContent = '正在停止…';
  };
  const skipBtn = $('btnSkipAnim');
  if (skipBtn) skipBtn.onclick = () => {
    if (!S.busy) return;
    S.skipAnim = true;
    stopWaitBeats();
    skipBtn.disabled = true;
    skipBtn.textContent = '已跳过演示';
    setRunState('run', '协作中', '跳过演示，等待结果');
  };
  const cancelRunBtn = $('btnCancelRun');
  if (cancelRunBtn) cancelRunBtn.onclick = () => {
    if (!S.busy || !S.lastRunId) return;
    openModal('取消这次运行？',
      '<div class="note-box warn">取消后未完成的步骤不会再执行；已完成的步骤和 Token 记录会保留。前端会等当前步骤收口。</div>',
      '<button class="btn" data-close>继续运行</button><button class="btn primary" id="cancelRunOk">确认取消</button>');
    const ok = $('cancelRunOk');
    if (!ok) return;
    ok.onclick = async () => {
      ok.disabled = true;
      ok.textContent = '取消中…';
      const out = await api('/api/marvis/runs/' + encodeURIComponent(S.lastRunId) + '/cancel', 'POST', {});
      if (out.error) {
        ok.disabled = false;
        ok.textContent = '确认取消';
        return toast(out.error, 'warn');
      }
      closeModal();
      const b = $('btnCancelRun');
      if (b) { b.disabled = true; b.textContent = '正在取消…'; }
      toast('已请求取消，等待当前步骤结束');
    };
  };

  const qBox = $('question');
  function syncAskEnabled() {
    const btn = $('btnAsk');
    if (!btn) return;
    if (S.readOnly) { btn.disabled = true; return; }
    if (btn.dataset.mode === 'again') { btn.disabled = false; return; }
    btn.disabled = !qBox.value.trim() || S.busy;
  }
  const countUp = () => {
    const el = $('askCount');
    if (el) el.textContent = qBox.value.trim().length + ' 字';
    syncAskEnabled();
    if (qBox.value.trim() && $('btnAsk').dataset.mode === 'again') {
      $('btnAsk').dataset.mode = '';
      $('btnAsk').querySelector('span').textContent = '让团队开始';
    }
    qBox.style.height = 'auto';
    qBox.style.height = Math.min(150, Math.max(58, qBox.scrollHeight)) + 'px';
  };
  qBox.addEventListener('input', countUp);
  syncAskEnabled();
  qBox.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); }
  });
  $('assignClear').onclick = () => { S.dispatchTo = null; syncAssignChip(); qBox.placeholder = '例如：我想 8 周提升深蹲和卧推，每周 4 练，右膝偶尔不舒服'; };
  function syncAssignChip() {
    const chip = $('assignChip');
    if (!chip) return;
    chip.hidden = !S.dispatchTo;
    if (S.dispatchTo) {
      $('assignName').textContent = S.dispatchTo;
    } else {
      $('question').placeholder = '例如：我想 8 周提升深蹲和卧推，每周 4 练，右膝偶尔不舒服';
    }
  }
  $('btnHelp').onclick = openHelp;

  function openHelp() {
    openModal('操作说明',
      '<div class="help-list">' +
      '<div class="hl"><kbd>流程条</kbd><span>点击回到提问、协作、方案或打卡</span></div>' +
      '<div class="hl"><kbd>1–6</kbd><span>选中在岗 Agent</span></div>' +
      '<div class="hl"><kbd>Space</kbd><span>给选中的 Agent 派活</span></div>' +
      '<div class="hl"><kbd>⏎</kbd><span>在输入框里直接开始</span></div>' +
      '<div class="hl"><kbd>Esc</kbd><span>取消选中 / 关闭菜单</span></div>' +
      '<div class="hl"><kbd>T</kbd><span>切换深浅色，选择会被记住</span></div>' +
      '<div class="hl"><kbd>Tab</kbd><span>用键盘走遍页面，Enter 激活台位与卡片</span></div>' +
      '<div class="hl"><kbd>右键</kbd><span>派活、状态、改名、下班</span></div>' +
      '<div class="hl"><kbd>拖拽</kbd><span>拖到别的台位换位，拖到出口下班</span></div>' +
      '<div class="hl"><kbd>双击</kbd><span>双击名牌改名</span></div>' +
      '<div class="hl"><kbd>动效</kbd><span><button class="linkbtn" id="motionToggle">' + (rm() ? '当前已减弱 · 点击恢复动效' : '跟随系统 · 点击减弱动效') + '</button></span></div>' +
      '</div>', '<button class="btn primary" data-close>知道了</button>');
    const mt = $('motionToggle');
    if (mt) mt.onclick = () => {
      const next = rm() ? 'on' : 'off';
      setMotionPref(next);
      mt.textContent = rm() ? '当前已减弱 · 点击恢复动效' : '跟随系统 · 点击减弱动效';
      toast(next === 'off' ? '动效已减弱' : '动效已恢复');
    };
  }
  $('btnMe').onclick = openMe;
  $('question').addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); ask(); }
  });
  $('suggest').addEventListener('click', e => {
    const b = e.target.closest('[data-q]');
    if (!b) return;
    $('question').value = b.dataset.q;
    $('question').dispatchEvent(new Event('input'));
    $('question').focus();
  });
  $('btnHistory').onclick = () => {
    let last = null;
    try { last = JSON.parse(localStorage.getItem('marvis.last.program') || 'null'); } catch {}
    if (!last || !last.run) { toast('还没有上次方案'); return; }
    showResult(last.run, { history: true });
    toast('已载入上次方案');
  };
  document.addEventListener('keydown', e => {
    const ex = e.target.closest && e.target.closest('[data-ex-day]');
    if (ex && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      e.stopPropagation();
      openExerciseModal(ex.dataset.exDay, ex.dataset.exIdx);
    }
  });

  document.addEventListener('visibilitychange', () => {
    document.body.classList.toggle('tab-hidden', document.hidden);
  });

  document.addEventListener('click', e => {
    const ar = e.target.closest('[data-auto-report]');
    if (ar) { e.preventDefault(); openAutoReport(ar.dataset.autoReport); return; }
    const ex = e.target.closest('[data-ex-day]');
    if (ex) {
      openExerciseModal(ex.dataset.exDay, ex.dataset.exIdx);
      return;
    }
    const arch = e.target.closest('[data-arch]');
    if (arch) {
      e.stopPropagation();
      const id = arch.dataset.arch;
      const task = (S.tasks || []).find(x => x.id === id);
      openModal('归档这份计划？',
        '<div class="note-box">归档后不会删除任何打卡记录，只是从列表里隐藏；指标与评估仍会统计这段时间的训练。</div>' +
        (task ? '<div class="arch-plan"><b>' + esc(task.displayTitle || task.title) + '</b><span>' + task.doneCount + '/' + task.totalCount + ' 步 · v' + (task.version || 1) + '</span></div>' : ''),
        '<button class="btn" data-close>取消</button><button class="btn primary" id="archOk">归档</button>');
      const ok = $('archOk');
      if (ok) ok.onclick = async () => {
        const out = await api('/api/marvis/training/tasks/' + id + '/archive', 'POST', {});
        closeModal();
        if (out.error) return toast(out.error, 'warn');
        toast('已归档');
        await refreshTaskData();
      };
      return;
    }
    const t = e.target.closest('[data-open-task]');
    if (t) openTask(t.dataset.openTask);
  });

  function maybeRemind(prof) {
    const bar = $('remindBar');
    if (!bar || !prof) return;
    const prefs = (prof.profile && prof.profile.prefs) || {};
    if (prefs.reminders === false) return;
    const today = (prof.stats && prof.stats.week || []).find(x => x.today);
    if (!today || today.done) return;
    const now = new Date();
    if (now.getHours() < 18) return;
    const key = 'marvis.remind.' + fmtDayKey(now.toISOString());
    try { if (localStorage.getItem(key)) return; } catch (e) {}
    bar.hidden = false;
    const close = $('rbClose');
    if (close) close.onclick = () => {
      bar.hidden = true;
      try { localStorage.setItem(key, '1'); } catch (e) {}
    };
    const go = $('rbGo');
    if (go) go.onclick = () => {
      if (S.task && S.task.id) openTask(S.task.id);
      else { $('heroCard').scrollIntoView({ behavior: smoothScroll(), block: 'center' }); $('question').focus(); }
    };
  }

  async function refreshTaskData() {
    const [t, p] = await Promise.all([
      api('/api/marvis/training/tasks'),
      api('/api/marvis/training/profile')
    ]);
    if (!t.error) S.tasks = t.tasks || [];
    if (!p.error) { S.taskStats = p.stats; S.meData = p; }
    if (S.view === 'me') { S.meRingShown = false; renderMe(); }
    renderSideStats();
    renderSideNext();
    if (!S.tasks.some(x => x.id === (S.task && S.task.id))) {
      const active = S.tasks.find(x => x.status !== 'completed') || S.tasks[0] || null;
      S.task = active;
      renderSideNext();
    }
  }
  window.addEventListener('hashchange', routeHash);
  window.addEventListener('popstate', routeHash);

  function routeHash() {
    const h = location.hash || '';
    if (h === '#/me') { openMe(); return; }
    const m = /^#\/task\/([\w-]+)$/.exec(h);
    if (m) { openTask(m[1]); return; }
    if (S.view !== 'gym') showView('gym');
    setFlow(S.task && S.task.totalCount ? 'log' : 'plan');
  }

  $('btnLogout').onclick = async () => {
    await api('/api/marvis/auth/logout', 'POST', {});
    location.replace('/marvis.html');
  };
  window.addEventListener('resize', () => { fit(); syncSideScroll(); });

  boot().catch(e => { console.error('marvis gym boot failed', (e && (e.stack || e.message)) || String(e)); location.replace('/marvis.html'); });
})();
