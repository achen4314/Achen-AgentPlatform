/* 训练方案只读页：数据全在 URL 里，不需要登录，可直接发给别人 */
(function () {
  'use strict';

  function b64ToObj(str) {
    let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* 兼容两种编码：v2 紧凑数组，以及早期的对象格式 */
  function normalize(raw) {
    if (Array.isArray(raw) && raw[0] === 2) {
      return {
        t: raw[1], weeks: raw[2], goal: raw[3],
        days: (raw[4] || []).map(a => ({
          day: a[0], title: a[1], minutes: a[2],
          exercises: (a[3] || []).map(x => ({
            name: x[0], sets: x[1], reps: x[2], load: x[3], rest: x[4], note: x[5]
          }))
        }))
      };
    }
    return raw;
  }

  const hash = location.hash || '';
  const m = hash.match(/[#&]p=([^&]+)/);
  let plan = null;
  if (m) {
    try { plan = normalize(b64ToObj(decodeURIComponent(m[1]))); } catch (e) { plan = null; }
  }

  const root = document.getElementById('plan');

  if (!plan || !Array.isArray(plan.days) || !plan.days.length) {
    root.innerHTML = '<div class="empty"><b>这个链接里没有可读的方案</b>' +
      '链接可能被截断，或者已经过期。回训练台重新生成一份即可。<br><br>' +
      '<a class="btn primary" href="/" style="display:inline-flex;align-items:center;text-decoration:none;height:34px;padding:0 15px">回训练台</a></div>';
    document.getElementById('btnPrint').disabled = true;
    document.getElementById('btnPng').disabled = true;
    document.getElementById('btnApp').style.display = 'none';
    return;
  }

  const GOAL_CN = { strength:'力量', fatloss:'减脂', endurance:'耐力', hypertrophy:'增肌',
    mobility:'灵活', recovery:'恢复', general:'体能', running:'跑步', performance:'运动表现' };
  const totalMinutes = plan.days.reduce((n, d) => n + (Number(d.minutes) || 0), 0);

  root.innerHTML = '<div class="card" id="planCard">' +
    '<div class="ch"><h1>' + esc(plan.t || '训练方案') + '</h1>' +
      '<p>' + esc(plan.weeks || 0) + ' 周 · 每周 ' + plan.days.length + ' 练 · 单次约 ' +
        Math.round(totalMinutes / plan.days.length) + ' 分钟</p>' +
      '<div class="meta">' +
        '<span class="chip">' + esc(plan.weeks || 0) + ' 周计划</span>' +
        '<span class="chip">' + plan.days.length + ' 个训练日</span>' +
        '<span class="chip">合计 ' + totalMinutes + ' 分钟</span>' +
        (plan.goal ? '<span class="chip">' + esc(GOAL_CN[plan.goal] || plan.goal) + '</span>' : '') +
      '</div></div>' +
    '<div class="cb">' + plan.days.map(d =>
      '<div class="day"><div class="dh"><b>' + esc(d.day) + ' · ' + esc(d.title) + '</b>' +
        '<span>' + esc(d.minutes || 0) + ' min</span></div>' +
      (d.exercises || []).map(e =>
        '<div class="ex"><b>' + esc(e.name) + '</b>' +
          '<div class="dos">' + esc(e.sets) + ' × ' + esc(e.reps) + '</div>' +
          '<div class="ld">' + esc(e.load || '') + (e.rest ? ' · 休息 ' + esc(e.rest) : '') + '</div>' +
          (e.note ? '<div class="nt">' + esc(e.note) + '</div>' : '') +
        '</div>').join('') +
      '</div>').join('') +
    '</div></div>';

  document.getElementById('btnPrint').onclick = () => window.print();

  /* ---------- 导出图片：直接用 canvas 画，避免样式/字体抓取的不确定性 ---------- */
  document.getElementById('btnPng').onclick = () => {
    try { drawPng(plan); } catch (e) { alert('图片生成失败：' + e.message); }
  };

  function drawPng(p, dryRun) {
    const W = 1000, PAD = 40, SCALE = 2;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    const F = (w, s) => w + ' ' + s + 'px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    const MONO = s => s + 'px ui-monospace,Menlo,monospace';

    /* 先量高度 */
    let h = PAD + 30 + 34 + 26 + 30;
    p.days.forEach(d => {
      h += 16 + 24 + 8;
      (d.exercises || []).forEach(e => {
        h += 30;
        if (e.note) h += 18;
      });
      h += 10;
    });
    h += 50;

    c.width = W * SCALE;
    c.height = h * SCALE;
    ctx.scale(SCALE, SCALE);
    ctx.textBaseline = 'top';

    ctx.fillStyle = '#F3EEE1';
    ctx.fillRect(0, 0, W, h);

    /* 标题卡 */
    roundRect(ctx, PAD, PAD, W - PAD * 2, 128, 16, '#FFFDF7', '#E5DECB');
    ctx.fillStyle = '#B7D450';
    roundRect(ctx, PAD + 22, PAD + 22, 26, 26, 7, '#B7D450', null);

    ctx.fillStyle = '#1D231A';
    ctx.font = F(800, 27);
    ctx.fillText(p.t || '训练方案', PAD + 60, PAD + 20);

    ctx.font = F(400, 13);
    ctx.fillStyle = '#77816C';
    const tm = p.days.reduce((n, d) => n + (Number(d.minutes) || 0), 0);
    ctx.fillText((p.weeks || 0) + ' 周 · 每周 ' + p.days.length + ' 练 · 单次约 ' +
      Math.round(tm / p.days.length) + ' 分钟', PAD + 60, PAD + 56);

    const chips = [(p.weeks || 0) + ' 周计划', p.days.length + ' 个训练日', '合计 ' + tm + ' 分钟'];
    let cx = PAD + 22;
    ctx.font = F(600, 12);
    chips.forEach(t => {
      const w = ctx.measureText(t).width + 20;
      roundRect(ctx, cx, PAD + 88, w, 24, 12, '#F1F8DA', '#DDE8BF');
      ctx.fillStyle = '#4E6A10';
      ctx.fillText(t, cx + 10, PAD + 94);
      cx += w + 7;
    });

    /* 训练日 */
    let y = PAD + 128 + 26;
    p.days.forEach(d => {
      ctx.fillStyle = '#1D231A';
      ctx.font = F(700, 16);
      ctx.fillText(d.day + ' · ' + d.title, PAD + 8, y);
      const dw = ctx.measureText(d.day + ' · ' + d.title).width;
      ctx.font = MONO(12);
      ctx.fillStyle = '#77816C';
      ctx.fillText((d.minutes || 0) + ' min', PAD + 8 + dw + 12, y + 3);
      y += 26;

      (d.exercises || []).forEach(e => {
        roundRect(ctx, PAD + 8, y, W - PAD * 2 - 16, e.note ? 46 : 28, 8, '#FBFCF6', '#EDF1E2');
        ctx.fillStyle = '#1D231A';
        ctx.font = F(600, 13);
        ctx.fillText(e.name, PAD + 18, y + 7);

        const dos = e.sets + ' × ' + e.reps;
        ctx.font = F(600, 12);
        ctx.fillStyle = '#6F8A18';
        ctx.fillText(dos, W - PAD - 18 - ctx.measureText(dos).width, y + 8);

        if (e.note) {
          ctx.font = F(400, 11);
          ctx.fillStyle = '#8A6412';
          ctx.fillText(String(e.note).slice(0, 60), PAD + 18, y + 26);
        }
        y += e.note ? 50 : 32;
      });
      y += 8;
    });

    ctx.font = F(400, 11);
    ctx.fillStyle = '#A5AD99';
    ctx.fillText('由 marvis 体育 Agent 协作生成 · 训练请结合自身状态调整', PAD, h - 34);

    if (dryRun) return c;
    const a = document.createElement('a');
    a.download = (p.t || '训练方案').replace(/[\\/:*?"<>|]/g, '_') + '.png';
    a.href = c.toDataURL('image/png');
    a.click();
  }

  /* 供自动化验证与后续扩展使用 */
  window.__planPng = function () { return drawPng(plan, true); };

  function roundRect(ctx, x, y, w, h, r, fill, stroke) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }

  document.getElementById('btnApp').onclick = () => { location.href = '/'; };
})();
