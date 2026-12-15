/* ============================================================
   PixelAvatar · 24×24 像素形象生成器（全站唯一来源）
   规则：统一 24 网格 / 统一头身比 1:0.7 / 统一 1px 描边 / 统一三色阶
   每位员工按 species + scarf + kind 生成，保留原有物种特征与配色
   ============================================================ */
(function (global) {
  'use strict';

  const PAL = {
    dog:     { fur: '#e9a75f', dark: '#c8813c', light: '#fff4e6', ear: '#b06c2c', accent: '#ff8a3d' },
    cat:     { fur: '#d3cbc2', dark: '#a2958a', light: '#fffdfa', ear: '#f0b3bd', accent: '#f472b6' },
    panda:   { fur: '#f7f7f7', dark: '#2b2b31', light: '#ffffff', ear: '#2b2b31', accent: '#6366f1' },
    fox:     { fur: '#f08a4b', dark: '#cb662a', light: '#fff5ea', ear: '#3a2b26', accent: '#f97316' },
    rabbit:  { fur: '#f9f4f8', dark: '#e0d3dc', light: '#ffffff', ear: '#f8c3ce', accent: '#ec4899' },
    frog:    { fur: '#8bcf7e', dark: '#66ab5a', light: '#ecf9e6', ear: '#66ab5a', accent: '#22c55e' },
    owl:     { fur: '#a396ce', dark: '#6f6199', light: '#f1edfd', ear: '#5b4f82', accent: '#8b5cf6' },
    octopus: { fur: '#7db9d8', dark: '#4d90b1', light: '#e8f6fd', ear: '#4d90b1', accent: '#06b6d4' },
    bird:    { fur: '#63c8a8', dark: '#3ea687', light: '#e8fbf5', ear: '#f4b942', accent: '#14b8a6' }
  };
  const SCARF = { red: '#e8523f', green: '#2fa36b', blue: '#3f7fe8', none: null };
  const N = 24;
  const OUTLINE = '#2b3138';

  function grid() {
    return Array.from({ length: N }, () => Array(N).fill(null));
  }
  function px(g, x, y, c) {
    if (x >= 0 && x < N && y >= 0 && y < N && c) g[y][x] = c;
  }
  function rect(g, x, y, w, h, c) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) px(g, i, j, c);
  }
  function ell(g, cx, cy, rx, ry, c) {
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const dx = (i - cx) / rx, dy = (j - cy) / ry;
      if (dx * dx + dy * dy <= 1) px(g, i, j, c);
    }
  }
  function tri(g, x, y, w, h, c) { // 朝上三角
    for (let j = 0; j < h; j++) {
      const half = Math.round((w / 2) * (j / (h - 1 || 1)));
      rect(g, x + Math.round(w / 2) - half, y + j, half * 2 + 1, 1, c);
    }
  }
  function outline(g) {
    const add = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (g[y][x]) continue;
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const nx = x + dx, ny = y + dy;
        return ny >= 0 && ny < N && nx >= 0 && nx < N && g[ny][nx];
      });
      if (near) add.push([x, y]);
    }
    add.forEach(([x, y]) => { g[y][x] = OUTLINE; });
  }

  /* ---------------- 主体 ---------------- */
function paint(species, opt) {
  opt = opt || {};
  const p = PAL[species] || PAL.dog;
  const g = grid();
  const scarf = SCARF[opt.scarf] || null;
  const cloth = opt.cloth || scarf || p.accent;
  const clothD = shade(cloth, -22);

  /* 腿 / 鞋（y21-24） */
  if (species === 'octopus') {
    rect(g, 6, 21, 2, 4, p.dark); rect(g, 10, 22, 2, 3, p.dark);
    rect(g, 13, 22, 2, 3, p.dark); rect(g, 16, 21, 2, 4, p.dark);
  } else {
    rect(g, 8, 21, 3, 3, p.dark); rect(g, 13, 21, 3, 3, p.dark);
    rect(g, 7, 23, 4, 1, p.ear); rect(g, 13, 23, 4, 1, p.ear);
  }

  /* 身体（y16-22） */
  rect(g, 7, 16, 10, 6, cloth);
  rect(g, 7, 16, 10, 1, shade(cloth, 18));
  rect(g, 7, 21, 10, 1, clothD);
  ell(g, 12, 18, 4, 2, opt.kind === 'emp' ? p.light : shade(cloth, 12));

  /* 手臂 */
  const armW = species === 'bird' ? 3 : 2;
  rect(g, 5, 17, armW, 4, p.dark); rect(g, 19 - armW, 17, armW, 4, p.dark);

  /* 耳朵 / 头顶特征（画在头之前，向上探出头外） */
  switch (species) {
    case 'dog':
      ell(g, 3, 10, 3, 4, p.ear); ell(g, 21, 10, 3, 4, p.ear);
      break;
    case 'cat':
      tri(g, 3, 0, 6, 7, p.fur); tri(g, 15, 0, 6, 7, p.fur);
      tri(g, 5, 2, 3, 3, p.ear); tri(g, 16, 2, 3, 3, p.ear);
      break;
    case 'panda':
      ell(g, 4, 4, 3, 3, p.dark); ell(g, 20, 4, 3, 3, p.dark);
      break;
    case 'fox':
      tri(g, 3, 0, 6, 8, p.fur); tri(g, 15, 0, 6, 8, p.fur);
      rect(g, 4, 0, 2, 2, p.ear); rect(g, 18, 0, 2, 2, p.ear);
      break;
    case 'rabbit':
      rect(g, 7, 0, 3, 6, p.fur); rect(g, 14, 0, 3, 6, p.fur);
      rect(g, 8, 1, 1, 4, p.ear); rect(g, 15, 1, 1, 4, p.ear);
      break;
    case 'frog':
      ell(g, 6, 4, 3, 3, p.fur); ell(g, 18, 4, 3, 3, p.fur);
      break;
    case 'owl':
      tri(g, 5, 1, 4, 5, p.ear); tri(g, 15, 1, 4, 5, p.ear);
      break;
    case 'bird':
      tri(g, 18, 2, 3, 4, p.ear);
      break;
    case 'octopus':
      ell(g, 12, 3, 5, 3, p.fur);
      break;
  }

  /* 头（y4-16） */
  ell(g, 12, 10, 7.5, 6, p.fur);
  ell(g, 12, 12, 5, 3, p.light);

  /* 五官 */
  switch (species) {
    case 'panda':
      ell(g, 9, 10, 3, 3, p.dark); ell(g, 15, 10, 3, 3, p.dark);
      px(g, 9, 10, '#fff'); px(g, 15, 10, '#fff');
      px(g, 9, 11, '#1d1b22'); px(g, 15, 11, '#1d1b22');
      break;
    case 'frog':
      px(g, 6, 3, '#fff'); px(g, 18, 3, '#fff');
      px(g, 6, 4, '#1d1b22'); px(g, 18, 4, '#1d1b22');
      rect(g, 9, 13, 6, 1, p.dark);
      break;
    case 'owl':
      ell(g, 9, 10, 3, 3, '#fff'); ell(g, 15, 10, 3, 3, '#fff');
      rect(g, 9, 9, 2, 2, '#1d1b22'); rect(g, 14, 9, 2, 2, '#1d1b22');
      rect(g, 11, 12, 2, 2, p.ear);
      break;
    case 'bird':
      tri(g, 11, 11, 3, 3, p.ear);
      break;
    default:
      rect(g, 8, 9, 2, 2, '#1d1b22');
      rect(g, 14, 9, 2, 2, '#1d1b22');
      px(g, 8, 9, '#fff'); px(g, 14, 9, '#fff');
      rect(g, 11, 12, 2, 1, p.dark);
  }

  /* 眼镜 */
  if (opt.glasses) {
    const ring = '#2b2b31';
    [[9, 10], [15, 10]].forEach(function (c2) {
      for (let a = 0; a < 8; a++) {
        const dx = [1, 1, 0, -1, -1, -1, 0, 1][a], dy = [0, 1, 1, 1, 0, -1, -1, -1][a];
        px(g, c2[0] + dx * 3, c2[1] + dy * 2, ring);
      }
    });
    px(g, 12, 10, ring);
  }

  /* 围脖 / 工牌 */
  if (scarf) {
    rect(g, 6, 15, 12, 2, scarf);
    rect(g, 9, 17, 3, 3, shade(scarf, -14));
  }
  if (opt.kind === 'emp') {
    rect(g, 13, 18, 3, 3, '#ffffff');
    px(g, 14, 19, p.accent);
  }

  outline(g);
  return g;
}

  function shade(hex, amt) {
    const h = (hex || '#888888').replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    let r = (n >> 16) + amt, gg = ((n >> 8) & 255) + amt, b = (n & 255) + amt;
    r = Math.max(0, Math.min(255, r)); gg = Math.max(0, Math.min(255, gg)); b = Math.max(0, Math.min(255, b));
    return '#' + ((r << 16) | (gg << 8) | b).toString(16).padStart(6, '0');
  }

  /* ---------------- 输出 ---------------- */
  function svg(species, size, opt) {
    opt = opt || {};
    const g = paint(species, opt);
    const s = 100 / N;
    let body = '';
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const c = g[y][x];
        if (!c) continue;
        body += '<rect x="' + (x * s).toFixed(2) + '" y="' + (y * s).toFixed(2) +
          '" width="' + s.toFixed(2) + '" height="' + s.toFixed(2) + '" fill="' + c + '"/>';
      }
    }
    const t = opt.transform || {};
    return '<svg class="px" viewBox="0 0 100 100" width="' + size + '" height="' + size +
      '" shape-rendering="crispEdges" style="transform:translate(' + (t.x || 0) + '%,' + (t.y || 0) + '%) scale(' + (t.scale || 1) + ')">' +
      body + '</svg>';
  }

  function dataURL(species, scale, opt) {
    const g = paint(species, opt);
    const k = Math.max(1, scale || 8);
    const cv = document.createElement('canvas');
    cv.width = N * k; cv.height = N * k;
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const c = g[y][x];
      if (!c) continue;
      ctx.fillStyle = c;
      ctx.fillRect(x * k, y * k, k, k);
    }
    return cv.toDataURL('image/png');
  }

  /* ---------------- 动作姿势（同网格、同描边、同配色） ---------------- */
  function stamp(g, x, y, w, h, c) { rect(g, x, y, w, h, c); }

  function poseGrid(species, pose, opt) {
    opt = opt || {};
    const p = PAL[species] || PAL.dog;
    const g = grid();
    const cloth = opt.cloth || SCARF[opt.scarf] || p.accent;
    const clothL = shade(cloth, 18);
    const fur = p.fur, furD = p.dark, shoe = p.ear, light = p.light;
    const R = (x, y, w, h, c) => stamp(g, x, y, w, h, c);
    const H = (cx, cy, r) => ell(g, cx, cy, r, r, fur);
    let eyes = [];

    switch (pose) {
      case 'squat': // 侧面深蹲：髋后坐、膝前顶、手臂前平举
        H(13, 5, 3.0);
        R(15, 4, 2, 2, light);
        R(10, 9, 6, 5, cloth); R(10, 9, 6, 1, clothL);
        R(6, 14, 7, 3, furD);
        R(6, 17, 3, 4, furD);
        R(5, 21, 8, 3, shoe);
        R(16, 11, 6, 2, furD);
        eyes = [[14, 4, 1, 2], [16, 4, 1, 2]];
        break;

      case 'pushup': // 俯卧撑：身体离地、双臂支撑
        H(19, 11, 2.8);
        R(6, 10, 12, 4, cloth); R(6, 10, 12, 1, clothL);
        R(2, 11, 5, 3, furD);
        R(0, 11, 3, 3, shoe);
        R(16, 14, 3, 7, furD); R(11, 14, 3, 7, furD);
        R(3, 14, 2, 4, furD);
        eyes = [[20, 10, 1, 2]];
        break;

      case 'swing': // 壶铃摆动：屈髋前倾，双臂前伸
        H(17, 8, 2.9);
        R(14, 5, 2, 2, light);
        R(14, 11, 4, 3, cloth); R(12, 13, 4, 3, cloth); R(11, 15, 4, 2, cloth); R(14, 11, 4, 1, clothL);
        R(9, 17, 3, 5, furD); R(13, 17, 3, 5, furD);
        R(8, 22, 4, 2, shoe); R(13, 22, 4, 2, shoe);
        R(16, 12, 3, 2, fur); R(18, 13, 2, 3, fur);
        ell(g, 20, 16, 2, 2, '#3A4640');
        R(19, 14, 3, 1, '#3A4640');
        eyes = [[18, 7, 1, 2]];
        break;

      case 'sit': // 坐姿：大腿水平、小腿垂直
        H(13, 6, 3);
        R(10, 9, 5, 6, cloth); R(10, 9, 5, 1, clothL);
        R(11, 14, 6, 3, furD);
        R(15, 16, 3, 7, furD);
        R(15, 22, 5, 2, shoe);
        R(14, 11, 4, 2, fur);
        eyes = [[13, 5, 1, 2], [15, 5, 1, 2]];
        break;

      case 'stretch': // 拉伸：双臂斜上举成 V
        H(12, 7, 2.8);
        R(10, 10, 5, 6, cloth); R(10, 10, 5, 1, clothL);
        [[9, 9], [8, 7], [7, 5], [6, 3]].forEach(([x, y]) => { R(x - 2, y, 3, 2, furD); R(23 - x, y, 3, 2, furD); });
        R(9, 16, 3, 6, furD); R(13, 16, 3, 6, furD);
        R(8, 22, 4, 2, shoe); R(13, 22, 4, 2, shoe);
        eyes = [[11, 6, 1, 2], [13, 6, 1, 2]];
        break;

      case 'run': // 跑动：身体前倾、前后分腿
        H(16, 6, 2.8);
        R(12, 9, 5, 5, cloth); R(12, 9, 5, 1, clothL);
        R(15, 13, 3, 4, furD); R(17, 16, 3, 4, furD); R(16, 20, 5, 2, shoe);
        R(9, 13, 3, 4, furD); R(6, 16, 3, 4, furD); R(4, 20, 5, 2, shoe);
        R(16, 9, 4, 2, furD); R(8, 10, 4, 2, furD);
        eyes = [[16, 5, 1, 2], [18, 5, 1, 2]];
        break;

      case 'cheer': // 击掌：一臂斜上、一臂侧伸
        H(12, 6, 2.8);
        R(9, 10, 6, 5, cloth); R(9, 10, 6, 1, clothL);
        R(14, 6, 2, 4, furD); R(15, 3, 2, 3, furD);
        R(4, 9, 3, 2, furD); R(2, 7, 2, 2, furD);
        R(9, 15, 3, 6, furD); R(13, 15, 3, 6, furD);
        R(8, 21, 4, 2, shoe); R(13, 21, 4, 2, shoe);
        eyes = [[12, 5, 1, 2], [14, 5, 1, 2]];
        break;

      default:
        return { g: paint(species, opt), eyes: [] };
    }

    outline(g);
    return { g, eyes };
  }

  function poseSVG(species, pose, size, opt) {
    opt = opt || {};
    const { g, eyes } = poseGrid(species, pose, opt);
    const s = 100 / N;
    let body = '';
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const c = g[y][x];
      if (!c) continue;
      body += '<rect x="' + (x * s).toFixed(2) + '" y="' + (y * s).toFixed(2) +
        '" width="' + s.toFixed(2) + '" height="' + s.toFixed(2) + '" fill="' + c + '"/>';
    }
    const eyeRects = (eyes || []).map(e => '<rect x="' + (e[0] * s).toFixed(2) + '" y="' + (e[1] * s).toFixed(2) +
      '" width="' + (e[2] * s).toFixed(2) + '" height="' + (e[3] * s).toFixed(2) + '" fill="' + OUTLINE + '"/>').join('');
    return '<svg class="px" viewBox="0 0 100 100" width="' + size + '" height="' + size +
      '" shape-rendering="crispEdges">' +
      body + '<g class="px-eyes">' + eyeRects + '</g></svg>';
  }

  global.PixelAvatar = {
    PAL, N,
    grid: paint,
    svg,
    pose: poseSVG,
    dataURL,
    of: (function () {
      const cache = new Map();
      return function (agent, size, transform) {
        if (!agent) return svg('dog', size || 40, {});
        const sz = size || 40;
        const key = [agent.species || 'dog', agent.scarf || 'none', agent.kind || 'agent', sz, transform || ''].join('|');
        const hit = cache.get(key);
        if (hit) return hit;
        const out = svg(agent.species || 'dog', sz, {
          scarf: agent.scarf || 'none',
          kind: agent.kind || 'agent',
          glasses: agent.species === 'owl',
          transform: transform
        });
        cache.set(key, out);
        return out;
      };
    })()
  };
})(window);
