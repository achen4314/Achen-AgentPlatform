/* ============================================================
   Paw Office · 工位场景（前端）
   数据全部走 /api/*，服务端是唯一事实来源。
   动画编排遵循 ANIMATION-SPEC.md 的六段式 T0..T6。
   ============================================================ */
'use strict';

/* ---------------- 可调参数（对齐参考录屏时只改这里） ---------------- */
const TUNING = {
  wakeMs: 760,           // T0 主管被唤醒（放慢，让「坐直 + 眼睛一亮」看得清）
  summonSpeed: 150,      // px/s，原来 280 → 慢近一倍
  summonMinMs: 1100,     // T1 最短行走时长
  huddleMs: 2800,        // T2 交头接耳总时长
  huddleBubbleMs: 860,   // 气泡交替间隔
  approachPauseMs: 260,  // 到位后停顿，再坐下
  sitMs: 520,            // T3 落座过渡
  reportMs: 2100,        // T5 汇报
  idleTickMs: 6200,
  idleActionMs: 7800,
  pollMs: 800
};
const EASE = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const wait = ms => new Promise(r => setTimeout(r, ms));

/* ---------------- 房间几何 ---------------- */
const ROOM = { w: 1200, h: 1000 };
const AISLES = [415, 785];   // 两列工位之间的通道中心线
const DESK_POS = {
  A1: { x: 230, y: 244, row: 0 }, A2: { x: 600, y: 244, row: 0 }, A3: { x: 970, y: 244, row: 0 },
  B1: { x: 230, y: 444, row: 1 }, B2: { x: 600, y: 444, row: 1 }, B3: { x: 970, y: 444, row: 1 },
  C1: { x: 230, y: 644, row: 2 }, C2: { x: 600, y: 644, row: 2 }, C3: { x: 970, y: 644, row: 2 },
  D1: { x: 230, y: 844, row: 3 }, D2: { x: 600, y: 844, row: 3 }, D3: { x: 970, y: 844, row: 3 }
};
const LOUNGE = [
  { x: 300, y: 158 }, { x: 470, y: 156 }, { x: 640, y: 158 }, { x: 810, y: 156 },
  { x: 380, y: 176 }, { x: 550, y: 178 }, { x: 720, y: 176 }, { x: 890, y: 178 },
  { x: 600, y: 196 }, { x: 240, y: 176 }, { x: 960, y: 176 }, { x: 660, y: 196 }
];

/* ---------------- 调色板 ---------------- */
const PAL = {
  dog:     { fur: '#e9a75f', dark: '#c8813c', light: '#fff4e6', ear: '#b06c2c', accent: '#ff8a3d' },
  cat:     { fur: '#d3cbc2', dark: '#a2958a', light: '#fffcfa', ear: '#f0b3bd', accent: '#f472b6' },
  panda:   { fur: '#f7f7f7', dark: '#2b2b31', light: '#ffffff', ear: '#2b2b31', accent: '#6366f1' },
  fox:     { fur: '#f08a4b', dark: '#cb662a', light: '#fff5ea', ear: '#3a2b26', accent: '#f97316' },
  rabbit:  { fur: '#f9f4f8', dark: '#e0d3dc', light: '#ffffff', ear: '#f8c3ce', accent: '#ec4899' },
  frog:    { fur: '#8bcf7e', dark: '#66ab5a', light: '#ecf9e6', ear: '#66ab5a', accent: '#22c55e' },
  owl:     { fur: '#a396ce', dark: '#6f6199', light: '#f1edfd', ear: '#5b4f82', accent: '#8b5cf6' },
  octopus: { fur: '#7db9d8', dark: '#4d90b1', light: '#e8f6fd', ear: '#4d90b1', accent: '#06b6d4' },
  bird:    { fur: '#63c8a8', dark: '#3ea687', light: '#e8fbf5', ear: '#f4b942', accent: '#14b8a6' }
};
const SCARF = { red: '#e8523f', green: '#2fa36b', blue: '#3f7fe8', none: null };

/* ============================================================
   角色绘制（原创）
   ============================================================ */
function creatureSVG(a, uid) {
  const p = PAL[a.species] || PAL.dog;
  const id = (a.id + (uid || '')).replace(/[^a-z0-9_]/gi, '');
  const scarf = SCARF[a.scarf] || null;

  const legs = a.species === 'octopus'
    ? `<g class="legs">
         <path class="leg-l" d="M46 122 q-10 16 -2 26 q6 7 10 -2" stroke="${p.dark}" stroke-width="9" fill="none" stroke-linecap="round"/>
         <path class="leg-r" d="M74 122 q10 16 2 26 q-6 7 -10 -2" stroke="${p.dark}" stroke-width="9" fill="none" stroke-linecap="round"/>
       </g>`
    : `<g class="legs">
         <rect class="leg-l" x="44" y="116" width="12" height="28" rx="6" fill="${p.dark}"/>
         <rect class="leg-r" x="64" y="116" width="12" height="28" rx="6" fill="${p.dark}"/>
         <ellipse cx="49" cy="145" rx="8.5" ry="4.4" fill="${p.light}"/>
         <ellipse cx="71" cy="145" rx="8.5" ry="4.4" fill="${p.light}"/>
       </g>`;

  let behind = '', front = '';
  switch (a.species) {
    case 'dog':
      behind = `<ellipse cx="27" cy="46" rx="12" ry="19" fill="${p.ear}" transform="rotate(16 27 46)"/>
                <ellipse cx="93" cy="46" rx="12" ry="19" fill="${p.ear}" transform="rotate(-16 93 46)"/>`;
      break;
    case 'cat':
      behind = `<path d="M28 46 L32 10 L52 30 Z" fill="${p.fur}"/><path d="M92 46 L88 10 L68 30 Z" fill="${p.fur}"/>
                <path d="M33 40 L35 19 L47 31 Z" fill="${p.ear}"/><path d="M87 40 L85 19 L73 31 Z" fill="${p.ear}"/>`;
      break;
    case 'panda':
      behind = `<circle cx="28" cy="30" r="13" fill="${p.dark}"/><circle cx="92" cy="30" r="13" fill="${p.dark}"/>`;
      front = `<ellipse cx="46" cy="54" rx="10" ry="12" fill="${p.dark}" opacity=".92"/>
               <ellipse cx="74" cy="54" rx="10" ry="12" fill="${p.dark}" opacity=".92"/>`;
      break;
    case 'fox':
      behind = `<path d="M26 44 L30 4 L50 28 Z" fill="${p.fur}"/><path d="M94 44 L90 4 L70 28 Z" fill="${p.fur}"/>
                <path d="M31 36 L33 13 L45 28 Z" fill="${p.ear}"/><path d="M89 36 L87 13 L75 28 Z" fill="${p.ear}"/>`;
      break;
    case 'rabbit':
      behind = `<ellipse cx="45" cy="16" rx="9.5" ry="24" fill="${p.fur}" transform="rotate(-7 45 16)"/>
                <ellipse cx="75" cy="16" rx="9.5" ry="24" fill="${p.fur}" transform="rotate(7 75 16)"/>
                <ellipse cx="45" cy="18" rx="4.6" ry="17" fill="${p.ear}" transform="rotate(-7 45 18)"/>
                <ellipse cx="75" cy="18" rx="4.6" ry="17" fill="${p.ear}" transform="rotate(7 75 18)"/>`;
      break;
    case 'frog':
      front = `<circle cx="38" cy="28" r="13" fill="${p.fur}"/><circle cx="82" cy="28" r="13" fill="${p.fur}"/>
               <circle cx="38" cy="27" r="7" fill="#fff"/><circle cx="82" cy="27" r="7" fill="#fff"/>
               <circle cx="38" cy="27" r="4" fill="#1e2128"/><circle cx="82" cy="27" r="4" fill="#1e2128"/>`;
      break;
    case 'owl':
      behind = `<path d="M34 26 L30 8 L46 20 Z" fill="${p.ear}"/><path d="M86 26 L90 8 L74 20 Z" fill="${p.ear}"/>`;
      break;
    case 'bird':
      behind = `<path d="M96 52 q14 -12 8 -24 q-8 10 -16 12 Z" fill="${p.ear}"/>
                <path d="M24 52 q-12 -10 -6 -20 q7 9 13 10 Z" fill="${p.ear}"/>`;
      break;
  }

  const glasses = a.species === 'owl' ? `
    <g opacity=".9">
      <circle cx="46" cy="54" r="13" fill="none" stroke="#2b2b31" stroke-width="2.2" opacity=".55"/>
      <circle cx="74" cy="54" r="13" fill="none" stroke="#2b2b31" stroke-width="2.2" opacity=".55"/>
      <path d="M59 54 h2" stroke="#2b2b31" stroke-width="2.2" opacity=".55"/>
    </g>` : '';

  const scarfEl = scarf ? `
    <path d="M42 88 q18 8 36 0 q-2 8 -18 8 q-16 0 -18 -8 Z" fill="${scarf}"/>
    <path d="M70 94 q6 10 2 20 l-8 -3 q4 -9 1 -16 Z" fill="${scarf}"/>` : '';

  return `
  <svg class="body" viewBox="0 0 120 156" fill="none" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bd${id}" x1="30%" y1="0%" x2="70%" y2="100%">
        <stop offset="0%" stop-color="${p.fur}"/><stop offset="100%" stop-color="${p.dark}"/>
      </linearGradient>
      <linearGradient id="lt${id}" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="${p.light}"/><stop offset="100%" stop-color="#ffffff"/>
      </linearGradient>
    </defs>
    <ellipse cx="60" cy="148" rx="27" ry="6" fill="#1a222b" opacity=".13"/>
    ${legs}
    <g>
      ${behind}
      ${a.species === 'fox' ? `<path d="M92 108 q22 12 16 30 q-4 10 -14 2 q8 -14 -8 -22 Z" fill="${p.fur}"/>` : ''}
      ${a.species === 'cat' ? `<path d="M90 116 q20 8 12 26" stroke="${p.dark}" stroke-width="7" fill="none" stroke-linecap="round"/>` : ''}

      <path d="M32 100 q0 -20 28 -20 q28 0 28 20 v20 q0 12 -28 12 q-28 0 -28 -12 Z" fill="url(#bd${id})"/>
      <ellipse cx="60" cy="106" rx="17" ry="13" fill="${p.light}" opacity=".9"/>

      <rect class="arm arm-l" x="20" y="94" width="13" height="27" rx="6.5" fill="${p.dark}" transform="rotate(9 26 96)"/>
      <rect class="arm arm-r" x="87" y="94" width="13" height="27" rx="6.5" fill="${p.dark}" transform="rotate(-9 94 96)"/>

      <ellipse cx="60" cy="54" rx="35" ry="32" fill="url(#bd${id})"/>
      <ellipse cx="60" cy="60" rx="24" ry="18" fill="${p.light}" opacity=".5"/>
      ${front}

      <g class="face">
        ${a.species === 'panda' ? `
          <ellipse cx="47" cy="52" rx="4.6" ry="5" fill="#fff"/><ellipse cx="73" cy="52" rx="4.6" ry="5" fill="#fff"/>
          <ellipse class="eye" cx="47" cy="52" rx="2.6" ry="3.1" fill="#221f26"/>
          <ellipse class="eye" cx="73" cy="52" rx="2.6" ry="3.1" fill="#221f26"/>` : `
          <ellipse class="eye" cx="47" cy="52" rx="4.4" ry="5.1" fill="#221f26"/>
          <ellipse class="eye" cx="73" cy="52" rx="4.4" ry="5.1" fill="#221f26"/>
          <circle class="eye-hi" cx="48.6" cy="50.2" r="2.2" fill="#fff"/>
          <circle class="eye-hi" cx="74.6" cy="50.2" r="2.2" fill="#fff"/>`}
        ${glasses}
        ${a.species === 'bird'
          ? `<path d="M60 56 L76 62 L60 66 Z" fill="${p.ear}"/>`
          : a.species === 'owl'
            ? `<path d="M60 58 L68 64 L60 68 L52 64 Z" fill="${p.ear}"/>`
            : `<ellipse cx="60" cy="60" rx="4.2" ry="3.1" fill="${p.dark}"/>
               <path d="M56 66 q4 4 8 0" stroke="${p.dark}" stroke-width="1.8" stroke-linecap="round"/>`}
        <ellipse cx="33" cy="62" rx="5" ry="3" fill="${p.accent}" opacity=".26"/>
        <ellipse cx="87" cy="62" rx="5" ry="3" fill="${p.accent}" opacity=".26"/>
      </g>

      ${scarfEl}
      ${a.kind === 'emp' ? `
        <rect x="50" y="106" width="20" height="14" rx="3.5" fill="#fff" stroke="${p.dark}" stroke-opacity=".3"/>
        <rect x="53" y="110" width="14" height="2" rx="1" fill="${p.dark}" opacity=".45"/>` : ''}

      <g class="mug" opacity="0" transform="translate(88,96)">
        <rect x="0" y="0" width="13" height="13" rx="3" fill="#fff" stroke="${p.dark}" stroke-opacity=".32"/>
        <path d="M13 3 q6 3 0 7" stroke="${p.dark}" stroke-opacity=".4" stroke-width="2" fill="none"/>
        <g class="steam" stroke="${p.dark}" stroke-opacity=".38" stroke-width="1.6" stroke-linecap="round">
          <path d="M4 0 q-2 -4 1 -7"/><path d="M9 0 q-2 -4 1 -7" style="animation-delay:.6s"/>
        </g>
      </g>
    </g>
  </svg>`;
}


/* ---------------- 像素角色（16×16，马里奥式） ---------------- */
const PALETTES = {
  red:    {a:'#d1362b', b:'#9d2419', c:'#f3c69a', d:'#d9a476', e:'#5a3520', f:'#23201d', g:'#2f6fd0', h:'#1f4f9e', i:'#5a3520', j:'#f2c14e'},
  green:  {a:'#2f8f5b', b:'#1e6b41', c:'#f3c69a', d:'#d9a476', e:'#4a3020', f:'#23201d', g:'#c94b3c', h:'#9d3226', i:'#4a3020', j:'#f7d774'},
  blue:   {a:'#2f5fbf', b:'#1e4494', c:'#f7d3ac', d:'#ddb489', e:'#2e2620', f:'#23201d', g:'#f0f2f5', h:'#c8ced6', i:'#2e2620', j:'#f2c14e'},
  purple: {a:'#7a4fbf', b:'#5b3694', c:'#f7d3ac', d:'#ddb489', e:'#3a2a3f', f:'#23201d', g:'#3f2f6b', h:'#2b1f4d', i:'#3a2a3f', j:'#f2c14e'}
};

function buildSprite(variant) {
  const g = Array.from({ length: 16 }, () => Array(16).fill('.'));
  const S = (x, y, c) => { if (y >= 0 && y < 16 && x >= 0 && x < 16) g[y][x] = c; };
  const R = (x, y, w, h, c) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) S(i, j, c); };

  if (variant === 'C') {
    R(7, 0, 2, 2, 'b'); R(6, 1, 4, 1, 'j');
    R(3, 3, 10, 6, 'a'); R(4, 4, 8, 4, 'c');
    R(4, 5, 8, 2, 'f'); R(5, 6, 2, 1, 'j'); R(9, 6, 2, 1, 'j');
    R(3, 9, 10, 4, 'g'); R(6, 10, 4, 2, 'j');
    R(2, 9, 1, 4, 'h'); R(13, 9, 1, 4, 'h');
    R(4, 13, 3, 2, 'h'); R(9, 13, 3, 2, 'h');
    R(3, 15, 4, 1, 'i'); R(9, 15, 4, 1, 'i');
    return g.map(r => r.join(''));
  }

  R(4, 0, 8, 1, 'a'); R(3, 1, 10, 3, 'a'); R(2, 3, 12, 1, 'a'); R(3, 4, 10, 2, 'b');
  R(4, 5, 8, 5, 'c'); R(4, 5, 1, 5, 'd'); R(11, 5, 1, 5, 'd');
  R(5, 6, 1, 2, 'f'); R(10, 6, 1, 2, 'f');
  if (variant === 'B') {
    R(5, 7, 2, 1, 'd'); R(9, 7, 2, 1, 'd');
    R(7, 8, 2, 1, 'e');
    R(2, 5, 2, 6, 'e'); R(12, 5, 2, 6, 'e');
  } else {
    R(5, 8, 6, 1, 'e'); R(4, 9, 2, 1, 'e'); R(10, 9, 2, 1, 'e');
  }
  R(4, 10, 8, 3, 'g'); R(3, 10, 1, 4, 'c'); R(12, 10, 1, 4, 'c');
  R(6, 10, 1, 1, 'j'); R(9, 10, 1, 1, 'j'); R(5, 12, 6, 1, 'h');
  R(4, 13, 3, 2, 'h'); R(9, 13, 3, 2, 'h');
  R(3, 15, 4, 1, 'i'); R(9, 15, 4, 1, 'i');
  return g.map(r => r.join(''));
}

function spriteSVG(sprite, size, transform) {
  const p = PALETTES[(sprite && sprite.palette) || 'red'] || PALETTES.red;
  const map = buildSprite((sprite && sprite.variant) || 'A');
  const px = 100 / 16;
  let rects = '';
  map.forEach((row, y) => {
    for (let x = 0; x < 16; x++) {
      const col = p[row[x]];
      if (!col) continue;
      rects += `<rect x="${(x * px).toFixed(2)}" y="${(y * px).toFixed(2)}" width="${px.toFixed(2)}" height="${px.toFixed(2)}" fill="${col}"/>`;
    }
  });
  const t = transform || {};
  return `<svg class="px" viewBox="0 0 100 100" width="${size}" height="${size}" shape-rendering="crispEdges" style="transform:translate(${t.x || 0}%,${t.y || 0}%) scale(${t.scale || 1})">${rects}</svg>`;
}

const pixelSVG = spriteSVG;
function characterOf(agentId){ return (S.characters || []).find(c => c.agentId === agentId); }
function bodyMarkup(a, uid){
  const ch = characterOf(a.id);
  if(ch && ch.avatar) return '<div class="pxbody"><img src="' + ch.avatar + '" alt="' + ch.name + '"></div>';
  if(window.PixelAvatar) return '<div class="pxbody">' + PixelAvatar.of(a, 96) + '</div>';
  return creatureSVG(a, uid);
}
function avatarHTML(a, uid, size){
  const ch = characterOf(a.id);
  if(ch && ch.avatar) return '<img src="' + ch.avatar + '" alt="' + ch.name + '" style="width:100%;height:100%;object-fit:contain;image-rendering:pixelated;transform:translate(' + ch.transform.x + '%,' + ch.transform.y + '%) scale(' + ch.transform.scale + ')">';
  if(window.PixelAvatar) return PixelAvatar.of(a, size || 40);
  return creatureSVG(a, uid);
}

/* ============================================================
   场景绘制
   ============================================================ */
function deskBackSVG() {
  return `
  <svg viewBox="0 0 240 180" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <radialGradient id="sg" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#6fd8c4" stop-opacity=".45"/><stop offset="100%" stop-color="#6fd8c4" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <ellipse cx="120" cy="44" rx="92" ry="52" fill="url(#sg)" opacity=".7"/>
    <rect x="52" y="8" width="136" height="66" rx="7" fill="#232b34"/>
    <rect x="57" y="13" width="126" height="56" rx="4" fill="#0d151d"/>
    <rect x="57" y="13" width="126" height="56" rx="4" fill="none" stroke="#39434e"/>
    <g class="sc sc-code">
      <rect class="ln" x="64" y="21" width="52" height="3.4" rx="1.7" fill="#5eead4" opacity=".9"/>
      <rect class="ln" x="72" y="29" width="80" height="3.4" rx="1.7" fill="#94a3b8" opacity=".5"/>
      <rect class="ln" x="72" y="37" width="44" height="3.4" rx="1.7" fill="#ffb27a" opacity=".9"/>
      <rect class="ln" x="64" y="45" width="66" height="3.4" rx="1.7" fill="#94a3b8" opacity=".42"/>
      <rect x="64" y="55" width="8" height="7" rx="1.6" fill="#5eead4" opacity=".85"/>
    </g>
    <g class="sc sc-chart">
      <rect class="bar" x="68" y="42" width="11" height="20" rx="2" fill="#5eead4" opacity=".85"/>
      <rect class="bar" x="86" y="32" width="11" height="30" rx="2" fill="#7dd3fc" opacity=".85"/>
      <rect class="bar" x="104" y="46" width="11" height="16" rx="2" fill="#5eead4" opacity=".6"/>
      <rect class="bar" x="122" y="26" width="11" height="36" rx="2" fill="#fbbf24" opacity=".85"/>
      <path d="M66 62 h76" stroke="#39434e"/>
    </g>
    <g class="sc sc-chat">
      <rect x="64" y="20" width="56" height="12" rx="6" fill="#5eead4" opacity=".22"/>
      <rect x="68" y="24" width="34" height="3" rx="1.5" fill="#5eead4" opacity=".7"/>
      <rect x="86" y="37" width="60" height="12" rx="6" fill="#94a3b8" opacity=".2"/>
      <rect x="90" y="41" width="34" height="3" rx="1.5" fill="#cbd5e1" opacity=".6"/>
      <rect x="64" y="54" width="42" height="10" rx="5" fill="#ffb27a" opacity=".24"/>
    </g>
    <g class="sc sc-off">
      <rect x="100" y="34" width="24" height="3" rx="1.5" fill="#334155" opacity=".8"/>
      <rect x="100" y="41" width="14" height="3" rx="1.5" fill="#334155" opacity=".5"/>
    </g>
    <rect x="114" y="74" width="12" height="7" fill="#2c3540"/>
    <rect x="98" y="81" width="44" height="5" rx="2.5" fill="#2c3540"/>
    <path d="M16 92 L224 92 L212 106 L28 106 Z" fill="#f2e5cf"/>
    <path d="M16 92 L224 92 L224 96 L16 96 Z" fill="#fff6e8"/>
    <rect x="88" y="97" width="64" height="6" rx="3" fill="#e7eef4"/>
    <rect x="90" y="98.5" width="60" height="2" rx="1" fill="#cfdae3" opacity=".8"/>
    <rect x="176" y="94" width="22" height="9" rx="2" fill="#fff" stroke="#e3dccd" transform="rotate(-6 187 98)"/>
    <g transform="translate(38,88)">
      <rect x="0" y="0" width="9" height="10" rx="2.4" fill="#fff" stroke="#dcd6c9"/>
      <path d="M9 2.5 q4 2.5 0 5" stroke="#dcd6c9" stroke-width="1.6" fill="none"/>
    </g>
    <g transform="translate(206,80)">
      <path d="M-6 6 h12 l-2 10 h-8 Z" fill="#d8c8ae"/>
      <path d="M0 6 q-8 -4 -6 -13 q7 1 6 13 Z" fill="#93c08f"/>
      <path d="M0 6 q8 -3 6 -12 q-7 0 -6 12 Z" fill="#aad0a6"/>
    </g>
  </svg>`;
}

/* ============================================================
   状态与 DOM
   ============================================================ */
const S = {
  agents: [], characters: [], tasks: [], events: [], desks: [], me: null,
  sel: null, tab: 'all',
  els: {},          // agentId -> element
  busy: {},         // agentId -> 正在播放编排
  taskSeen: new Set(),
  reported: new Set(),
  ownerSeen: {},
  handoffPlayed: {},
  idleAt: {},       // agentId -> 摸鱼结束时间戳
  quiet: {}         // agentId -> 摸鱼状态名
};

const $ = id => document.getElementById(id);
const stage = $('stage'), rosterEl = $('roster'), inspEl = $('insp'), toastsEl = $('toasts');
const stageWrap = $('stageWrap'), stageScale = $('stageScale');

function agentById(id) { return S.agents.find(a => a.id === id); }
function pmAgent() { return S.agents.find(a => a.capability === '调度') || S.agents[0]; }
function nearestAisle(x) {
  let best = AISLES[0], bd = 1e9;
  AISLES.forEach(a => { const d = Math.abs(a - x); if (d < bd) { bd = d; best = a; } });
  return best;
}
function seatPoint(code) {
  const p = DESK_POS[code];
  return p ? { x: p.x, y: p.y + 42 } : null;
}
function loungePoint(i) { return LOUNGE[i % LOUNGE.length]; }
function rowZ(code) {
  const p = DESK_POS[code];
  return p ? 11 + p.row * 4 : 32;
}

/* ---------------- 建场景 ---------------- */
function buildScene() {
  stage.innerHTML = floorSVG();
  S.desks.forEach(code => {
    const p = DESK_POS[code];
    if (!p) return;
    const back = document.createElement('div');
    back.className = 'desk desk-back';
    back.dataset.mode = 'off';
    back.dataset.desk = code;
    back.style.cssText = `left:${p.x - 120}px;top:${p.y - 92}px;z-index:${10 + p.row * 4}`;
    back.innerHTML = deskBackSVG();
    stage.appendChild(back);

    const front = document.createElement('div');
    front.className = 'desk desk-front';
    front.dataset.desk = code;
    front.style.cssText = `left:${p.x - 120}px;top:${p.y - 92}px;z-index:${12 + p.row * 4}`;
    front.innerHTML = deskFrontSVG() + `<div class="hit" data-desk="${code}"></div><div class="plate empty"></div>`;
    stage.appendChild(front);

    front.querySelector('.hit').addEventListener('click', e => {
      e.stopPropagation();
      assignSelected(code);
    });
    front.querySelector('.hit').addEventListener('mouseenter', () => { if (S.sel) front.classList.add('target'); });
    front.querySelector('.hit').addEventListener('mouseleave', () => front.classList.remove('target'));

    S.els['desk_' + code] = { back, front };
  });
}

function ensureChar(agent, index) {
  if (S.els[agent.id]) return S.els[agent.id];
  const el = document.createElement('div');
  el.className = 'char';
  el.dataset.id = agent.id;
  el.innerHTML = `
    <div class="bodywrap">${bodyMarkup(agent, 's')}</div>
    <div class="ring"></div>
    <div class="spark">!</div>
    <div class="bubble"><span class="bt"></span></div>
    <div class="cname">${agent.name}</div>
    <div class="taskchip"><span></span><div class="bar"><i style="width:0%"></i></div></div>`;
  el.addEventListener('click', e => { e.stopPropagation(); select(agent.id); });
  stage.appendChild(el);
  S.els[agent.id] = el;

  const seat = agent.deskId ? seatPoint(agent.deskId) : loungePoint(index);
  place(agent.id, seat.x, seat.y, false);
  return el;
}

function place(agentId, x, y, walking) {
  const el = S.els[agentId];
  if (!el) return;
  el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
  const a = agentById(agentId);
  let z = 32;
  if (!walking && a && a.deskId) z = rowZ(a.deskId);
  if (walking) z = 18;
  el.style.zIndex = z;
  el.dataset.x = x;
  el.dataset.y = y;
}

/* ---------------- 交接：走过去、递一张纸、换人接着做 ---------------- */
function flyCard(fromId, toId) {
  const a = S.els[fromId], b = S.els[toId];
  if (!a || !b) return;
  const from = { x: Number(a.dataset.x), y: Number(a.dataset.y) - 58 };
  const to = { x: Number(b.dataset.x), y: Number(b.dataset.y) - 52 };
  const el = document.createElement('div');
  el.className = 'paperfly card';
  el.style.left = from.x + 'px';
  el.style.top = from.y + 'px';
  stage.appendChild(el);
  requestAnimationFrame(() => {
    el.style.transform = 'translate(' + (to.x - from.x) + 'px,' + (to.y - from.y) + 'px) rotate(12deg) scale(.9)';
  });
  setTimeout(() => el.remove(), 760);
}

let _handoffBusy = false;
async function playHandoff(fromId, toId, task) {
  const from = agentById(fromId), to = agentById(toId);
  if (!from || !to || from.id === to.id) return;
  if (_handoffBusy) return;
  const seat = to.deskId ? seatPoint(to.deskId) : null;
  if (!seat) return;
  _handoffBusy = true;
  try {
    await walk(fromId, { x: seat.x - 78, y: seat.y + 8 }, 190);
    await wait(160);
    say(from, to.name + '，这段交给你。');
    flyCard(fromId, toId);
    await wait(820);
    say(to, '收到，我接着做。');
    const toEl = S.els[toId];
    if (toEl) {
      toEl.classList.add('listen');
      setTimeout(() => toEl.classList.remove('listen'), 1300);
    }
    await wait(700);
    const home = from.deskId ? seatPoint(from.deskId) : null;
    if (home) await walk(fromId, home, 190);
  } catch (e) {
    console.warn('[handoff]', e);
  } finally {
    _handoffBusy = false;
  }
}

/* ---------------- 行走 ---------------- */
function walk(agentId, target, speed) {
  return new Promise(resolve => {
    const el = S.els[agentId];
    if (!el) return resolve();
    const from = { x: Number(el.dataset.x || 0), y: Number(el.dataset.y || 0) };
    const path = [from];
    if (Math.hypot(target.x - from.x, target.y - from.y) > 4) {
      const a1 = nearestAisle(from.x), a2 = nearestAisle(target.x);
      path.push({ x: a1, y: from.y });
      path.push({ x: a1, y: target.y });
      if (a2 !== a1) { path.push({ x: a2, y: target.y }); path.push(target); }
      else path.push(target);
    } else {
      path.push(target);
    }
    let total = 0;
    for (let i = 1; i < path.length; i++) total += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
    const dur = Math.max(TUNING.summonMinMs, total / (speed || TUNING.summonSpeed) * 1000);
    const t0 = performance.now();
    el.classList.add('is-walking');
    el.classList.remove('dozing');

    // 后台标签页 rAF 会被节流 → 动画永不结束，这里直接落位
    if (document.hidden) {
      place(agentId, target.x, target.y, false);
      el.classList.remove('is-walking');
      resolve();
      return;
    }

    function frame(t) {
      const p = Math.min(1, (t - t0) / dur);
      const d = total * EASE(p);
      let acc = 0, pos = path[path.length - 1];
      for (let i = 1; i < path.length; i++) {
        const len = Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
        if (acc + len >= d) {
          const k = len === 0 ? 1 : (d - acc) / len;
          pos = { x: path[i - 1].x + (path[i].x - path[i - 1].x) * k, y: path[i - 1].y + (path[i].y - path[i - 1].y) * k };
          break;
        }
        acc += len;
      }
      const prevX = Number(el.dataset.x || 0);
      place(agentId, pos.x, pos.y, true);
      if (Math.abs(pos.x - prevX) > 0.5) {
        const left = pos.x < prevX;
        if (el.classList.contains('face-left') !== left) {
          el.classList.add('turning');
          setTimeout(() => el.classList.remove('turning'), 170);
        }
        el.classList.toggle('face-left', left);
      }
      if (p < 1) requestAnimationFrame(frame);
      else {
        el.classList.remove('is-walking', 'face-left');
        place(agentId, target.x, target.y, false);
        el.classList.add('arrive');
        setTimeout(() => el.classList.remove('arrive'), 280);
        resolve();
      }
    }
    requestAnimationFrame(frame);
  });
}

/* ---------------- 近场（距离语义） ---------------- */
const NEAR_R = 170;              // 可听半径（房间坐标 px）

function posOf(id) {
  const el = S.els[id];
  if (!el) return null;
  const x = Number(el.dataset.x), y = Number(el.dataset.y);
  if (!isFinite(x) || !isFinite(y) || x < -500) return null;
  return { x, y };
}

function nearbyOf(id, r) {
  const me = posOf(id);
  if (!me) return [];
  return S.agents
    .filter(a => a.id !== id && posOf(a.id))
    .map(a => { const p = posOf(a.id); return { a, d: Math.hypot(p.x - me.x, p.y - me.y) }; })
    .filter(o => o.d <= (r || NEAR_R))
    .sort((p, q) => p.d - q.d)
    .map(o => o.a);
}

/* 在场的人会转向说话者，并轻轻点头 */
function listenTo(list, fromId) {
  const src = posOf(fromId);
  list.forEach(a => {
    const el = S.els[a.id];
    if (!el || el.classList.contains('is-walking')) return;
    const p = posOf(a.id);
    if (src && p) el.classList.toggle('face-left', p.x < src.x);
    el.classList.add('listen');
    setTimeout(() => el.classList.remove('listen'), 1300);
  });
}

/* ---------------- 视觉状态 ---------------- */
function setVisual(agent, status) {
  const el = S.els[agent.id];
  if (!el) return;
  el.dataset.status = status;
  const mode = status === 'working' ? 'code'
    : status === 'thinking' ? 'chart'
      : status === 'meeting' ? 'chat'
        : 'off';
  const d = agent.deskId && S.els['desk_' + agent.deskId];
  if (d) d.back.dataset.mode = mode;
}

function showBubble(agent, text) {
  const el = S.els[agent.id];
  if (!el) return;
  const b = el.querySelector('.bt');
  if (text) { b.textContent = text; el.classList.add('show-bubble'); }
  else { el.classList.remove('show-bubble'); el.classList.remove('far'); }
}

function wake(agent) {
  const el = S.els[agent.id];
  if (!el) return;
  el.classList.add('wake');
  setTimeout(() => el.classList.remove('wake'), 1400);
}

/* ============================================================
   六段式编排
   ============================================================ */
/* ============================================================
   摸鱼循环
   ============================================================ */
function idleTick() {
  const pool = S.agents.filter(a => a.status === 'idle' && a.deskId && !S.busy[a.id] && !S.quiet[a.id]);
  if (!pool.length) return;
  const a = pool[Math.floor(Math.random() * pool.length)];
  const roll = Math.random();

  if (roll < 0.42) {
    // 支头打盹
    const el = S.els[a.id];
    if (!el) return;
    el.classList.add('dozing');
    showBubble(a, 'Zzz');
    S.quiet[a.id] = 'doze';
    setTimeout(() => {
      el.classList.remove('dozing');
      showBubble(a, null);
      delete S.quiet[a.id];
    }, TUNING.idleActionMs);
    return;
  }

  if (roll < 0.66) {
    // 去喝咖啡
    const el = S.els[a.id];
    if (!el) return;
    S.busy[a.id] = true;
    S.quiet[a.id] = 'coffee';
    (async () => {
      await walk(a.id, COFFEE_SPOTS[a.name.length % COFFEE_SPOTS.length]);
      setVisual(a, 'break');
      showBubble(a, '喝口咖啡');
      await wait(TUNING.idleActionMs);
      showBubble(a, null);
      setVisual(a, 'idle');
      await walk(a.id, spotFor(a, 0));
      delete S.quiet[a.id];
      S.busy[a.id] = false;
    })();
    return;
  }

  if (roll < 0.84) {
    // 瞎逛
    S.busy[a.id] = true;
    S.quiet[a.id] = 'wander';
    (async () => {
      const ax = AISLES[Math.floor(Math.random() * AISLES.length)];
      const spot = { x: ax, y: 240 + Math.random() * 700 };
      await walk(a.id, spot, 200);
      await wait(1600);
      await walk(a.id, spotFor(a, 0));
      delete S.quiet[a.id];
      S.busy[a.id] = false;
    })();
    return;
  }

  // 交头接耳：找一个邻居
  const other = pool.find(x => x.id !== a.id);
  if (!other) return;
  showBubble(a, '这需求又改了');
  showBubble(other, '习惯了');
  S.quiet[a.id] = 'chat'; S.quiet[other.id] = 'chat';
  setTimeout(() => {
    showBubble(a, null); showBubble(other, null);
    delete S.quiet[a.id]; delete S.quiet[other.id];
  }, TUNING.idleActionMs);
}

/* ============================================================
   数据同步
   ============================================================ */
async function api(path, method, body) {
  const res = await fetch(path, {
    method: method || 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  return res.json();
}

async function refresh() {
  try {
    const st = await api('/api/state');
    applyState(st);
  } catch (e) {
    $('statLine').textContent = '连接失败';
  }
}

function isViewer() { return !!(S.me && S.me.role === 'viewer'); }

function applyReadOnlyState() {
  if (!isViewer()) return;
  document.body.classList.add('readonly');
  if (document.getElementById('readonlyBar')) return;
  const bar = document.createElement('span');
  bar.id = 'readonlyBar';
  bar.className = 'readonly-chip';
  bar.textContent = '只读账号 · 仅查看';
  bar.title = '只读账号：可以查看工位与记录，不能派活、分配、改名或修改状态';
  bar.setAttribute('role', 'status');
  const header = document.querySelector('.top');
  const actions = header && header.querySelector('.top-actions');
  if (header) header.insertBefore(bar, actions || null);
  ['ask', 'btnSend', 'btnAll', 'btnIdle'].forEach(id => { const el = $(id); if (el) el.disabled = true; });
}

function applyState(st) {
  S.agents = st.agents || [];
  S.characters = st.characters || [];
  S.metrics = st.metrics || null;
  S.tasks = st.tasks || [];
  S.events = st.events || [];
  S.desks = (st.office && st.office.desks) || Object.keys(DESK_POS);
  S.me = st.me || S.me;
  applyReadOnlyState();

  if (!S.els['__built']) { buildScene(); S.els['__built'] = true; }

  S.agents.forEach((a, i) => ensureChar(a, i));

  // 移除已删除的
  Object.keys(S.els).forEach(id => {
    if (id.startsWith('desk_') || id === '__built') return;
    if (!S.agents.some(a => a.id === id)) {
      S.els[id].remove();
      delete S.els[id];
    }
  });

  // 位置校正（不是 busy 的才瞬移/校正）
  S.agents.forEach((a, i) => {
    if (S.busy[a.id]) return;
    const el = S.els[a.id];
    if (!el) return;
    const seat = spotFor(a, i);
    const curX = Number(el.dataset.x || 0), curY = Number(el.dataset.y || 0);
    const dist = Math.hypot(seat.x - curX, seat.y - curY);
    if (dist > 46 && !S.busy[a.id] && !el.classList.contains('is-walking')) walk(a.id, seat);
    else if (dist > 3) place(a.id, seat.x, seat.y, false);
    setVisual(a, a.status);
    const ver = (characterOf(a.id) || {}).updatedAt || 'none';
    if(el.dataset.ver !== ver){
      el.dataset.ver = ver;
      const bw = el.querySelector('.bodywrap');
      if(bw) bw.innerHTML = bodyMarkup(a, 's');
    }
    el.classList.toggle('dozing', false);
    const running = S.tasks.find(t => t.agentId === a.id && t.status === 'running');
    el.classList.toggle('has-task', !!running);
    if (running) {
      el.querySelector('.taskchip span').textContent = running.title;
      el.querySelector('.taskchip .bar i').style.width = running.pct.toFixed(0) + '%';
    }
  });

  // 新任务 → 播上工位
  S.tasks.forEach(t => {
    if (t.status === 'running' && !S.taskSeen.has(t.id)) {
      S.taskSeen.add(t.id);
      playOnboard(t);
    }
    if (t.status === 'running') {
      const cur = (t.steps || []).find(x => x.status === 'running');
      const now = cur && cur.assignee;
      const prev = S.ownerSeen[t.id];
      if (now && prev && now !== prev && !S.handoffPlayed[t.id + ':' + cur.seg]) {
        S.handoffPlayed[t.id + ':' + cur.seg] = 1;
        playHandoff(prev, now, t);
      }
      if (now) S.ownerSeen[t.id] = now;
    } else if (t.handoffs > 0 && !S.handoffPlayed[t.id + ':fb']) {
      // 兜底：任务跑得太快，轮询没赶上交接那一刻，补播一次（只针对刚创建的任务）
      const age = Date.now() - new Date(t.createdAt).getTime();
      const owners = [];
      (t.steps || []).forEach(x => { if (x.assignee && owners.indexOf(x.assignee) < 0) owners.push(x.assignee); });
      if (age < 30000 && owners.length > 1) {
        S.handoffPlayed[t.id + ':fb'] = 1;
        playHandoff(owners[0], owners[1], t);
      }
    }
    if (t.status === 'done' && !S.reported.has(t.id)) {
      S.reported.add(t.id);
      printJob(t);
      playReport(t);
    }
  });

  renderRoster();
  renderInspector();
  renderStatusLine();
  document.querySelectorAll('.char').forEach(el => el.classList.toggle('sel', el.dataset.id === S.sel));
}

/* ---------------- 列表 / 控制台 ---------------- */
const STATUS_LABEL = { idle: '待命', working: '专注', thinking: '思考', meeting: '会议', break: '休息', offline: '离线' };

function renderInspector() {
  const a = agentById(S.sel);
  if (!a) {
    inspEl.innerHTML = `
      <div class="empty-insp">
        <span class="paw">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
            <ellipse cx="12" cy="15" rx="5" ry="4.2" fill="currentColor" opacity=".5"/>
            <ellipse cx="6" cy="9.6" rx="2.2" ry="2.6" fill="currentColor" opacity=".4"/>
            <ellipse cx="18" cy="9.6" rx="2.2" ry="2.6" fill="currentColor" opacity=".4"/>
            <ellipse cx="9.6" cy="6.4" rx="2" ry="2.4" fill="currentColor" opacity=".3"/>
            <ellipse cx="14.4" cy="6.4" rx="2" ry="2.4" fill="currentColor" opacity=".3"/>
          </svg>
        </span>
        <div><b>还没有选中谁</b><span class="empty-copy">从左侧点一位 Agent<br/>它会跑到你指定的工位开始干活</span></div>
      </div>`;
    return;
  }

  const running = S.tasks.find(t => t.agentId === a.id && t.status === 'running');
  const tasks = TASK_SUGGEST[a.capability] || TASK_SUGGEST['通用'];

  inspEl.innerHTML = `
    <div class="sel-card">
      <span class="sel-av">${avatarHTML(a, 'i', 42)}</span>
      <div style="min-width:0">
        <div class="sel-name">${a.name}</div>
        <div class="sel-role">${a.role}</div>
        <div class="tagline">
          <span class="tag ${a.kind === 'agent' ? 'agent' : 'emp'}">${a.kind === 'agent' ? '智能体' : '员工'}</span>
          <span class="tag">${a.capability}</span>
          <span class="tag">${a.tone || '冷静'}</span>
          <span class="tag">${a.deskId ? a.deskId + ' 工位' : '未分配'}</span>
        </div>
        <div style="margin-top:7px">
          <button class="btn sm" data-act="settings" data-id="${a.id}" title="快捷键 E">档案与设置</button>
        </div>
      </div>
    </div>

    <div class="sect">
      <div class="sect-h">工作状态<span class="sp"></span><span style="text-transform:none;letter-spacing:0;color:var(--ink3)">${STATUS_LABEL[a.status] || a.status}</span></div>
      <div class="st-grid">
        ${['working', 'thinking', 'meeting', 'break', 'offline'].map(k => `
          <button class="st-btn ${a.status === k ? 'on' : ''}" data-act="status" data-s="${k}" data-id="${a.id}">
            <span style="width:5px;height:5px;border-radius:99px;background:${a.status === k ? '#fff' : 'var(--st-' + k + ')'}"></span>${STATUS_LABEL[k]}
          </button>`).join('')}
        <button class="st-btn" data-act="idle" data-id="${a.id}">待命</button>
      </div>
    </div>

    <div class="sect">
      <div class="sect-h">分配到工位<span class="sp"></span><span style="text-transform:none;letter-spacing:0;color:var(--ink3)">${S.desks.length} 个</span></div>
      <div class="desk-grid">
        ${S.desks.map(code => {
          const occ = S.agents.find(x => x.deskId === code);
          return `<button class="ds ${occ ? 'taken' : ''} ${a.deskId === code ? 'here' : ''}" data-act="desk" data-desk="${code}">
            <span class="c">${code}</span><span class="o">${occ ? occ.name : '空'}</span>
          </button>`;
        }).join('')}
      </div>
    </div>

    <div class="sect">
      <div class="sect-h">派个活给它<span class="sp"></span><span style="text-transform:none;letter-spacing:0;color:var(--ink3)">点击即开工</span></div>
      <div class="task-list">
        ${tasks.map(t => `
          <button class="tk" data-act="task" data-id="${a.id}" data-title="${t}">
            <span style="width:15px;height:15px;border-radius:5px;background:#fff1e4;display:grid;place-items:center;flex:none">
              <svg width="8" height="8" viewBox="0 0 12 12"><path d="M2 6.5 4.6 9 10 3" stroke="#e06f26" stroke-width="2" fill="none" stroke-linecap="round"/></svg>
            </span>${t}
          </button>`).join('')}
      </div>
    </div>

    ${running ? `
    <div class="sect">
      <div class="sect-h">进行中<span class="sp"></span><button class="btn sm" data-act="cancel" data-task="${running.id}">取消</button></div>
      <div class="running">
        <div class="t"><span class="dot" data-s="working"></span>${running.title}</div>
        <div class="bar"><i style="width:${running.pct.toFixed(0)}%"></i></div>
        <div class="meta"><span>${running.pct.toFixed(0)}%</span><span style="margin-left:auto">${Math.max(1, Math.round((100 - running.pct) / 100 * running.durationMs / 1000))}s</span></div>
      </div>
    </div>` : ''}

    <div class="sect">
      <div class="sect-h">办公室动态</div>
      <div class="feed">
        ${S.events.slice(0, 7).map(e => `<div class="fi"><time>${fmtTime(e.at)}</time><div>${e.text}</div></div>`).join('') || '<div class="fi"><time>—</time><div>暂无动态</div></div>'}
      </div>
    </div>`;

  inspEl.querySelectorAll('[data-act]').forEach(el => {
    el.addEventListener('click', async () => {
      const act = el.dataset.act;
      if (act === 'settings') { if (window.paw && window.paw.openAgentSettings) window.paw.openAgentSettings(el.dataset.id); return; }
      if (act === 'status') await api('/api/status', 'POST', { agentId: el.dataset.id, status: el.dataset.s }).then(refresh);
      if (act === 'idle') await api('/api/status', 'POST', { agentId: el.dataset.id, status: 'idle' }).then(refresh);
      if (act === 'desk') await api('/api/assign', 'POST', { agentId: S.sel, deskId: el.dataset.desk }).then(refresh);
      if (act === 'task') {
        await api('/api/tasks', 'POST', { agentId: el.dataset.id, title: el.dataset.title });
        toast(`${a.name} 接到「${el.dataset.title}」`);
        await refresh();
      }
      if (act === 'cancel') { await api('/api/tasks/' + el.dataset.task, 'DELETE'); await refresh(); }
    });
  });
}

const TASK_SUGGEST = {
  调度: ['拆解今天的需求', '统筹一次协作', '排一下本周优先级'],
  文件: ['整理桌面文件', '把截图合成 PDF', '找出上周的标书'],
  系统: ['清理 C 盘垃圾', '关掉后台偷跑进程', '检查开机启动项'],
  应用: ['打开微信并签到', '批量重命名相册'],
  网页: ['抓个网页截图', '比价三件商品'],
  检索: ['找上周那份标书', '汇总五条新闻'],
  设计: ['改一版首页稿', '导出全套切图'],
  数据: ['跑一遍留存漏斗', '监控接口延迟'],
  通用: ['处理一个临时任务']
};

/* ---------------- 交互 ---------------- */
function select(id) {
  S.sel = id;
  document.querySelectorAll('.char').forEach(el => el.classList.toggle('sel', el.dataset.id === id));
  renderRoster();
  renderInspector();
}

async function assignSelected(code) {
  if (!S.sel) { toast('先在左侧选一位 Agent'); return; }
  const a = agentById(S.sel);
  const out = await api('/api/assign', 'POST', { agentId: S.sel, deskId: code });
  if (out.error) { toast(out.error); return; }
  const seat = seatPoint(code);
  await walk(S.sel, seat);
  toast(`${a.name} 已入驻 ${code}`);
  refresh();
}

function fmtTime(iso) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/* 排队已等待多久：用于「长期无人领取」的可见性。返回 12s / 3m / 2h 这类短文本 */
function waitAge(iso) {
  const t = iso ? new Date(iso).getTime() : NaN;
  if (!isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
}
/* 超过 3 分钟还没被领取，标为「滞留」，免得用户以为系统没反应 */
const WAIT_STUCK_MS = 180000;
function isStuck(task) {
  const t = task && task.createdAt ? new Date(task.createdAt).getTime() : NaN;
  return isFinite(t) && (Date.now() - t) > WAIT_STUCK_MS;
}

function toast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  toastsEl.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 320); }, 2200);
}

/* ---------------- 顶栏 ---------------- */
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('on'));
    tab.classList.add('on');
    S.tab = tab.dataset.tab;
    renderRoster();
  });
});

$('btnAll').addEventListener('click', async () => {
  if (isViewer()) return toast('只读账号不能修改状态');
  await Promise.all(S.agents.map(a => api('/api/status', 'POST', { agentId: a.id, status: 'working' })));
  toast('全员进入工作状态');
  refresh();
});

$('btnIdle').addEventListener('click', async () => {
  if (isViewer()) return toast('只读账号不能修改状态');
  await Promise.all(S.agents.map(a => api('/api/status', 'POST', { agentId: a.id, status: 'idle' })));
  toast('全员开始摸鱼');
  refresh();
});

/* ---------------- 缩放 / 时钟 ---------------- */
function fitStage() {
  const w = stageWrap.clientWidth, h = stageWrap.clientHeight;
  if (!w || !h) return;

  // 只用一个缩放源：transform。容器保持逻辑尺寸，绝不能再乘一次 s（曾导致双重缩放 → 画面被裁一半）
  const s = Math.max(0.26, Math.min((w - 12) / ROOM.w, (h - 22) / ROOM.h));

  stage.style.width = ROOM.w + 'px';
  stage.style.height = ROOM.h + 'px';
  stageScale.style.width = ROOM.w + 'px';
  stageScale.style.height = ROOM.h + 'px';
  stageScale.style.transform = 'scale(' + s + ')';
  stageScale.style.left = Math.max(0, Math.round((w - ROOM.w * s) / 2)) + 'px';
  const gapY = h - ROOM.h * s;
  stageScale.style.top = Math.max(6, Math.round(gapY / 2)) + 'px';
  stageScale.dataset.scale = s.toFixed(4);
}

window.addEventListener('resize', fitStage);
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => fitStage()).observe(stageWrap);
}

setInterval(() => {
  const d = new Date();
  $('clock').textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}, 20000);
$('clock').textContent = new Date().toTimeString().slice(0, 5);

/* ---------------- 启动 ---------------- */
(async function boot() {
  await refresh();
  fitStage();
  requestAnimationFrame(fitStage);
  setTimeout(fitStage, 180);
  setTimeout(fitStage, 700);
  setInterval(refresh, TUNING.pollMs);
  setInterval(idleTick, TUNING.idleTickMs);
  setTimeout(() => toast('点左侧「咕呱」，再点任意空工位'), 1400);
  for (let i = 0; i < 24; i++) setTimeout(fitStage, i * 90);
  applyDaylight();
  setInterval(applyDaylight, 60000);
  document.addEventListener('paw:theme', applyDaylight);
})();
/* ============================================================
   二期：团队对话主线 + 完整状态呈现
   （同名声明的函数会覆盖上文定义，属于有意的覆写）
   ============================================================ */

const CHAT = [];
let chatEl = null, boardEl = null;

/* ---------------- 台词库 ---------------- */
const LINES = {
  调度: {
    take: ['收到，我来拆。', '这个我安排一下。', '明白，我看下谁合适。'],
    assign: ['这块归你，先出初判。', '你来接，重点看核心问题。', '这个交给你，别急着动手。'],
    summary: ['好，结论我收一下。', '收到，我汇总成一版。', '可以，我记下了。']
  },
  文件: {
    ack: ['明白，先把文件理一遍。', '好，我先看目录结构。'],
    start: ['先按项目归类，重复的合并。', '先建目录再搬，避免漏文件。'],
    done: ['整理完了，重复文件已合并。', '清完了，桌面只剩 3 个分类夹。']
  },
  系统: {
    ack: ['好，我先扫一遍进程。', '明白，先看后台占用。'],
    start: ['列一下后台偷跑的，再清缓存。', '先做只读排查，不动系统设置。'],
    done: ['清完了，后台进程已收敛。', '处理完了，占用从 92% 降到 41%。']
  },
  网页: {
    ack: ['好，我开个页面试试。', '明白，先抓一遍页面。'],
    start: ['按步骤点，每步留截图。', '先抓 DOM，再看渲染结果。'],
    done: ['抓完了，截图已存到桌面。', '页面走通了，关键节点都有截图。']
  },
  检索: {
    ack: ['好，我先过一遍索引。', '明白，先粗筛再精读。'],
    start: ['先给你三条候选，再逐个核。', '按内容匹配，不只是文件名。'],
    done: ['找到了，三条候选里第二条最像。', '检索完了，命中的是上周那份。']
  },
  应用: {
    ack: ['好，我按流程点。', '明白，先走一遍界面。'],
    start: ['不改设置，只做你要的动作。', '每步确认界面反馈再继续。'],
    done: ['走完了，界面反馈正常。', '操作完成，没有触发额外弹窗。']
  },
  数据: {
    ack: ['好，我跑一遍指标。', '明白，先出数再解释。'],
    start: ['先跑留存漏斗，异常的我标出来。', '按天拉，先看趋势再看分布。'],
    done: ['跑完了，第 3 天有个异常下跌。', '数出来了，整体环比 +4.2%。']
  },
  设计: {
    ack: ['好，我先出一版粗稿。', '明白，先定结构再收细节。'],
    start: ['先把信息层级排清楚。', '先做灰度稿，避免纠结颜色。'],
    done: ['粗稿好了，两个方向可选。', '改完了，切图也导出了。']
  },
  通用: {
    ack: ['好，我接。', '明白，我看看。'],
    start: ['先按最小步骤试一遍。', '先做能验证的部分。'],
    done: ['处理完了。', '搞定了，结果已记录。']
  }
};

const pick = (arr, seed) => arr[(seed || 0) % arr.length];
const hash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };
const lines = (cap) => LINES[cap] || LINES['通用'];

/* ---------------- 聊天渲染 ---------------- */
function pushMsg(m) {
  CHAT.push({
    id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    at: Date.now(),
    ...m
  });
  if (CHAT.length > 60) CHAT.shift();
  renderChat();
}

/* 按 Agent 档案里的语气 / 话量 / 表情，微调气泡与对话 */
function styledLine(agent, text) {
  if (!agent || !text) return text;
  let t = String(text);
  if (agent.verbosity === '简短') {
    const i = t.search(/[。！？!?]/);
    if (i > 0) t = t.slice(0, i + 1);
  }
  if (agent.tone === '机械') t = '【执行】' + t;
  else if (agent.tone === '元气') t = t.replace(/。$/, '！');
  else if (agent.tone === '毒舌') t = t + '（啧）';
  else if (agent.tone === '严谨') t = t.replace(/。$/, '。已记录。');
  if (agent.emoji && agent.tone !== '机械' && !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(t)) t += ' 🙂';
  return t;
}

function say(agent, text, extra) {
  if (!agent || !text) return;
  text = styledLine(agent, text);
  const near = nearbyOf(agent.id);
  const far = near.length === 0;
  const el = S.els[agent.id];
  if (el) el.classList.toggle('far', far);
  // 附近没人时，气泡只给一个「……」，其余人听不清
  showBubble(agent, far ? '……' : (text.length > 14 ? text.slice(0, 13) + '…' : text));
  if (!far) listenTo(near, agent.id);
  pushMsg({
    role: 'agent', agentId: agent.id, name: agent.name, text,
    near: near.length, far, ...(extra || {})
  });
}

function renderChat() {
  chatEl = chatEl || $('chat');
  if (!chatEl) return;
  chatEl.innerHTML = CHAT.map(m => {
    if (m.role === 'sys') return `<div class="m sys"><div class="txt">${m.text}</div></div>`;
    if (m.role === 'me') return `<div class="m me"><div><div class="who"><b>你</b></div><div class="txt">${m.text}</div></div></div>`;
    const a = agentById(m.agentId);
    const av = a ? avatarHTML(a, 'c', 24) : '';
    const cap = a ? a.capability : '系统';
    const card = m.task
      ? `<div class="taskcard">任务 · <b>${m.task.title}</b><br>负责人：${m.task.ownerName || ''} · 状态：${m.task.status === 'running' ? '进行中' : '已完成'}</div>`
      : '';
    return `<div class="m"><span class="av">${av}</span><div>
      <div class="who"><b>${m.name}</b><span>${cap}</span>${m.near !== undefined ? (m.far ? '<span class="nf far">远场</span>' : '<span class="nf">近场 ' + m.near + '</span>') : ''}</div>
      <div class="txt">${m.text}${card}</div>
    </div></div>`;
  }).join('');
  chatEl.scrollTop = chatEl.scrollHeight;
}

/* ---------------- 任务看板 ---------------- */
function renderBoard() {
  boardEl = boardEl || $('board');
  if (!boardEl) return;
  const running = S.tasks.filter(t => t.status === 'running');
  const queued = S.tasks.filter(t => t.status === 'queued');
  const waiting = queued.filter(t => t.waitOffline);
  /* 排序：进行中 → 排队（越老越靠前，好暴露滞留）→ 其它。
     原来直接 slice(0,3)，长期排队的任务可能永远挤不进前三格，用户看不到。 */
  const rank = t => (t.status === 'running' ? 0 : t.status === 'queued' ? 1 : 2);
  const list = S.tasks.filter(t => t.status !== 'cancelled')
    .slice()
    .sort((a, b) => rank(a) - rank(b) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
    .slice(0, 3);
  let head = `<div class="bt">任务看板 · ${running.length} 进行中`;
  if (queued.length) head += ` · ${queued.length} 排队`;
  head += `</div>`;
  const subHead = waiting.length
    ? `<div class="bt2">${waiting.length} 个在等人上班，任务的进度会停住</div>`
    : '';
  if (!list.length) {
    boardEl.innerHTML = head + `<div class="bcard"><div class="r1"><span>暂无任务</span></div>
      <div class="r2"><span>在左侧对话里下个指令</span><span>—</span></div></div>`;
    return;
  }
  const openId = boardEl.dataset.open || '';
  boardEl.innerHTML = head + subHead + list.map(t => {
    const a = agentById(t.agentId);
    const done = t.status === 'done';
    const isQ = t.status === 'queued';
    const stuck = isQ && isStuck(t);
    const pct = done ? 100 : Math.round(t.pct || 0);
    const steps = (t.steps || []).map(st => {
      const ic = st.status === 'done' ? '✓' : st.status === 'failed' ? '✕' : st.status === 'running' ? '▸' : '·';
      return '<div class="stp ' + st.status + '"><i>' + ic + '</i>' + st.label + '</div>';
    }).join('');
    /* 排队任务要说明「在等谁、等多久」，而不是伪装成「进行中」 */
    const who = (t.participants && t.participants.length > 1)
      ? (t.teamName || '')
      : (a ? a.name : '');
    const stateText = done ? '已完成 · 点开看步骤'
      : isQ ? ('排队中 · 已等 ' + (waitAge(t.createdAt) || '—') + (t.waitOffline ? ' · 等待 ' + (a ? a.name : 'TA') + ' 上班' : ''))
        : '进行中 · 点开看步骤';
    const waitLine = (isQ && t.waitOffline)
      ? `<div class="stp wait">等待 <b>${a ? a.name : '负责人'}</b> 上班后执行，任务不会丢</div>`
      : '';
    const mark = done ? '✓' : isQ ? '◷' : '●';
    return `<div class="bcard ${done ? 'done' : ''} ${isQ ? 'queued' : ''} ${stuck ? 'long' : ''} ${openId === t.id ? 'open' : ''}" data-task="${t.id}">
      <div class="r1"><span>${mark} ${t.title}</span><span class="who">${who}</span><button class="bc-more" data-detail="${t.id}" title="查看执行详情">详情</button></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="r2"><span>${stateText}</span><span>${isQ ? '排队' : pct + '%'}</span></div>
      <div class="steps">${waitLine}${steps || '<div class="stp">暂无步骤</div>'}</div>
    </div>`;
  }).join('');
  if (!boardEl.dataset.bound) {
    boardEl.dataset.bound = '1';
    boardEl.addEventListener('click', e => {
      const card = e.target.closest('[data-task]');
      if (!card) return;
      const id = card.dataset.task;
      boardEl.dataset.open = boardEl.dataset.open === id ? '' : id;
      document.querySelectorAll('#board .bcard').forEach(c => {
        c.classList.toggle('open', c.dataset.task === boardEl.dataset.open);
      });
    });
  }
}

/* ---------------- 花名册 chips ---------------- */
function renderRoster() {
  const el = $('roster');
  if (!el) return;
  el.innerHTML = S.agents.map(a => `
    <button class="chip ${S.sel === a.id ? 'sel' : ''}" data-id="${a.id}" title="${a.role}">
      <span class="a">${avatarHTML(a, 'r', 25)}</span>
      <b>${a.name}</b>
      <i class="dot s" data-s="${a.status}"></i>
    </button>`).join('');
  el.querySelectorAll('.chip').forEach(b => {
    b.onclick = () => select(b.dataset.id);
  });
  const cnt = $('rosterCount');
  if (cnt) cnt.textContent = `${S.agents.filter(a => a.deskId).length}/${S.agents.length}`;
}

/* ---------------- 状态行 + 逐帧同步 ---------------- */
function renderStatusLine() {
  const onDuty = S.agents.filter(a => a.status === 'working').length;
  const seated = S.agents.filter(a => a.deskId).length;
  const st = $('statLine');
  if (st) st.textContent = `${onDuty} 人正在忙`;
  const bt = $('badgeText');
  if (bt) bt.textContent = `${S.agents.length} 个 Agent · ${seated}/${S.desks.length} 工位 · ${S.tasks.filter(t => t.status === 'running').length} 个任务`;
  const bd = $('badgeDot');
  if (bd) bd.dataset.s = S.tasks.some(t => t.status === 'running') ? 'working' : 'offline';
  const sub = $('chatSub');
  if (sub) sub.textContent = `${S.agents.filter(a => a.status !== 'offline').length} 位在线 · ${S.tasks.filter(t => t.status === 'running').length} 个任务进行中`;
  const live = $('liveDot');
  if (live) live.classList.toggle('on', S.tasks.some(t => t.status === 'running'));
  renderDeskLabels();
  renderBoard();
  renderLog();
  renderNearChip();
  fitStage();
}

/* ---------------- 落座（更慢、更清晰） ---------------- */
function sitDown(agent) {
  const el = S.els[agent.id];
  if (!el) return;
  el.classList.remove('is-walking');
  el.classList.add('settle');
  setTimeout(() => el.classList.remove('settle'), TUNING.sitMs + 80);
}

/* ---------------- 站立位：主管工位旁 ---------------- */
function sideOf(pmSeat, who) {
  const px = Number(who && who.deskId && DESK_POS[who.deskId] ? DESK_POS[who.deskId].x : pmSeat.x);
  const dir = px >= pmSeat.x ? 1 : -1;
  return { x: pmSeat.x + dir * 100, y: pmSeat.y + 10 };
}

/* ---------------- 协作同伴 ---------------- */
function collaboratorFor(task, primary, pm) {
  const pool = S.agents.filter(x => x.id !== primary.id && (!pm || x.id !== pm.id) && x.deskId);
  if (!pool.length) return null;
  const keys = ['文件', '系统', '网页', '检索', '应用', '数据', '设计'];
  for (const k of keys) {
    if (task.title.includes(k)) {
      const hit = pool.find(x => x.capability === k);
      if (hit) return hit;
    }
  }
  return pool[hash(task.id) % pool.length];
}

/* ---------------- 上工位：六段式 + 对话 ---------------- */
async function playOnboard(task) {
  const a = agentById(task.agentId);
  if (!a || S.busy[a.id]) return;
  const pm = pmAgent();
  const hasPm = pm && pm.id !== a.id;
  const seed = hash(task.id);
  S.busy[a.id] = true;

  try {
    // T0 唤醒主管
    if (hasPm) {
      wake(pm);
      say(pm, pick(lines('调度').take, seed));
      await wait(TUNING.wakeMs);
    }

    // T1 召唤（慢速走位）
    if (hasPm) {
      const pmSeat = pm.deskId ? seatPoint(pm.deskId) : loungePoint(0);
      const spot = sideOf(pmSeat, a);
      await walk(a.id, spot);
      await wait(TUNING.approachPauseMs);

      // T2 交头接耳
      say(pm, pick(lines('调度').assign, seed + 1));
      await wait(TUNING.huddleBubbleMs);
      say(a, pick(lines(a.capability).ack, seed + 2));
      await wait(Math.max(0, TUNING.huddleMs - TUNING.huddleBubbleMs));
      showBubble(pm, null);
    }

    // T3 各就位（慢速 + 落座过渡）
    const seat = a.deskId ? seatPoint(a.deskId) : loungePoint(0);
    await walk(a.id, seat);
    await wait(TUNING.approachPauseMs);
    sitDown(a);
    await wait(TUNING.sitMs);
    setVisual(a, 'working');

    // T4 执行
    if (a.greeting) {
      say(a, a.greeting);
      await wait(560);
    }
    say(a, pick(lines(a.capability).start, seed + 3), { task: { title: task.title, ownerName: a.name, status: 'running' } });

    // 多角色协作：同伴补一条
    const helper = collaboratorFor(task, a, pm);
    if (helper) assistRun(helper, a, task);
  } finally {
    S.busy[a.id] = false;
  }
}

/* 同伴走到主责工位旁协助，说完再回位 */
async function assistRun(helper, primary, task) {
  if (!helper || helper.id === primary.id) return;
  if (S.busy[helper.id]) return;
  const seat = primary.deskId ? seatPoint(primary.deskId) : null;
  if (!seat) return;
  S.busy[helper.id] = true;
  const el = S.els[helper.id];
  try {
    if (el) el.classList.add('assisting');
    say(primary, '来搭把手，这块你熟。');
    await walk(helper.id, { x: seat.x + 84, y: seat.y + 8 }, 170);
    await wait(240);
    say(helper, primary.name + '，我这边补一条：' + helperCapabilityLine(helper.capability));
    await wait(2000);
    showBubble(helper, null);
  } catch (e) {
    console.warn('[assist]', e);
  } finally {
    const home = helper.deskId ? seatPoint(helper.deskId) : null;
    if (home) { await walk(helper.id, home, 170); sitDown(helper); }
    if (el) el.classList.remove('assisting');
    S.busy[helper.id] = false;
  }
}

function helperCapabilityLine(cap) {
  const map = {
    文件: '相关文件在同级目录下，可以直接复用。',
    系统: '后台有个进程在吃 CPU，要不要一起停掉？',
    网页: '目标页面要登录，我这边有现成会话。',
    检索: '索引里能命中三条，我把候选放上来。',
    应用: '这个应用昨天刚更新，流程可能变了。',
    数据: '这批数据的口径上周改过，注意对上。',
    设计: '视觉规范我按最新那版给你。',
    调度: '资源我协调好了。',
    通用: '需要我接手随时说。'
  };
  return map[cap] || map['通用'];
}

/* ---------------- 汇报：完成后向主管汇报 ---------------- */
async function playReport(task) {
  const a = agentById(task.agentId);
  if (!a) return;
  if (S.busy[a.id]) {
    // 上一段编排还没走完就先排队，别把"完成"这一幕丢掉
    task._reportTries = (task._reportTries || 0) + 1;
    if (task._reportTries < 12) setTimeout(() => playReport(task), 900);
    return;
  }
  const pm = pmAgent();
  S.busy[a.id] = true;
  try {
    say(a, pick(lines(a.capability).done, hash(task.id) + 5), { task: { title: task.title, ownerName: a.name, status: 'done' } });
    celebrate(a);
    await wait(260);

    if (pm && pm.id !== a.id) {
      const pmSeat = pm.deskId ? seatPoint(pm.deskId) : loungePoint(0);
      await walk(a.id, sideOf(pmSeat, a));
      await wait(TUNING.approachPauseMs);
      await wait(620);
      say(pm, pick(lines('调度').summary, hash(task.id) + 6));
      const elP = S.els[pm.id];
      if (elP) { elP.classList.add('nod'); setTimeout(() => elP.classList.remove('nod'), 900); }
      await wait(Math.max(0, TUNING.reportMs - 620));
      showBubble(pm, null);
    }

    const seat = a.deskId ? seatPoint(a.deskId) : loungePoint(0);
    await walk(a.id, seat);
    sitDown(a);
    setTimeout(() => setVisual(a, 'idle'), TUNING.sitMs);
  } finally {
    S.busy[a.id] = false;
  }
}

/* ---------------- 指令输入 ---------------- */
function pickAgentForTask(text) {
  const keys = ['文件', '系统', '网页', '检索', '应用', '数据', '设计'];
  for (const k of keys) {
    if (text.includes(k)) {
      const hit = S.agents.find(a => a.capability === k);
      if (hit) return hit;
    }
  }
  if (/清理|垃圾|缓存|进程/.test(text)) { const h = S.agents.find(a => a.capability === '系统'); if (h) return h; }
  if (/找|搜|查/.test(text)) { const h = S.agents.find(a => a.capability === '检索'); if (h) return h; }
  if (/桌面|归档|整理/.test(text)) { const h = S.agents.find(a => a.capability === '文件'); if (h) return h; }
  const sel = S.agents.find(a => a.id === S.sel);
  if (sel) return sel;
  return S.agents.find(a => a.kind === 'agent' && a.capability !== '调度') || S.agents[0];
}

const QUICK = ['帮我整理桌面上的文件', '清理一下后台偷跑的进程', '找上周那份标书', '把官网首页截图存档'];

function renderQuick() {
  const el = $('quick');
  if (!el) return;
  el.innerHTML = QUICK.map(q => `<button data-q="${q}">${q}</button>`).join('');
  el.querySelectorAll('button').forEach(b => {
    b.onclick = () => {
      const ta = $('ask');
      ta.value = b.dataset.q;
      ta.focus();
    };
  });
}

function bindComposer() {
  const ta = $('ask'), btn = $('btnSend');
  if (!ta || !btn) return;
  const submit = async () => {
    if (isViewer()) return toast('只读账号不能派活');
    const text = ta.value.trim();
    if (!text) return;
    ta.value = '';
    pushMsg({ role: 'me', name: '你', text });

    const target = pickAgentForTask(text);
    if (!target) { pushMsg({ role: 'sys', text: '还没有可用的 Agent' }); return; }

    const pm = pmAgent();
    if (pm && pm.id !== target.id) {
      // 主管先接话，制造「团队」感
      setTimeout(() => {
        const p = agentById(pm.id);
        if (p) say(p, `${target.name}，这个你来：${text}`);
      }, 260);
    }

    // 乐观反馈：不等轮询，先把「已派给谁」显示出来
    pushMsg({ role: 'sys', text: '已派给 ' + target.name + '（' + (target.capability || '通用') + '），正在安排工位…' });

    const out = await api('/api/tasks', 'POST', { agentId: target.id, title: text });
    if (out.error) { pushMsg({ role: 'sys', text: '没派出去：' + out.error }); toast(out.error); return; }
    await refresh();
  };
  btn.onclick = submit;
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  });
}

/* ---------------- 初始化 ---------------- */
(function initTeamChat() {
  renderQuick();
  bindComposer();
  pushMsg({ role: 'sys', text: '办公室已就绪 · ' + (S.desks.length || 12) + ' 个工位 · 全体待命' });
  const greet = () => {
    const pm = pmAgent();
    if (!pm) { setTimeout(greet, 500); return; }
    if (CHAT.some(m => m.role === 'agent')) return;
    pushMsg({
      role: 'agent', agentId: pm.id, name: pm.name,
      text: '我是' + pm.name + '，负责拆解和派活。你把要解决的事说清楚，我分给对应的人，搞不定会回来问你。'
    });
  };
  setTimeout(greet, 900);
})();

/* ---------------- 工位名牌（补齐：工位号 / 姓名 / 能力 / 进度） ---------------- */
/* ---------------- 操作流水条 ---------------- */
/* 近场指示：选中的人周围站着几个 */
function renderNearChip() {
  const el = $('nearChip');
  if (!el) return;
  const a = agentById(S.sel);
  if (!a) { el.classList.remove('on'); return; }
  const near = nearbyOf(a.id);
  el.classList.add('on');
  el.innerHTML = '<i></i>' + a.name + ' 近场 <b>' + near.length + '</b> 人'
    + (near.length ? ' · ' + near.slice(0, 3).map(x => x.name).join('、') : ' · 独处');
}

/* ---------------- 操作流水条 ---------------- */
function renderLog(){
  const el = $('stageLog');
  if(!el) return;
  const items = (S.events || []).slice(0, 6).map(e => {
    const t = new Date(e.at);
    const hm = String(t.getHours()).padStart(2,'0') + ':' + String(t.getMinutes()).padStart(2,'0');
    return '<span class="lg-item"><time>' + hm + '</time>' + e.text + '</span>';
  }).join('');
  el.innerHTML = items || '<span class="lg-item">还没有操作记录</span>';
}

/* ============================================================
   二期：管理视图（工位占用 / 任务流转 / 负载均衡）+ 工位状态栏
   ============================================================ */

const STATUS_CN = { idle: '待命', working: '专注', thinking: '思考', meeting: '会议', break: '休息', offline: '离线', empty: '空位' };

function renderMgmt() {
  const el = $('mgmt');
  if (!el) return;
  const m = S.metrics;
  if (!m) { el.innerHTML = '<div class="mg-h">管理视图</div><div class="mg-occ">加载中…</div>'; return; }

  const flow = m.flow;
  const occ = m.occupancy;
  const loads = (m.load || []).slice().sort((a, b) => b.loadPct - a.loadPct);
  const hot = loads.filter(l => l.loadPct > 0 || l.running > 0).slice(0, 4);

  el.innerHTML =
    '<div class="mg-h">任务流转<span class="sp"></span>' + (m.balance.uneven ? '<span style="color:#c4373c">负载不均</span>' : '均衡') + '</div>' +
    '<div class="mg-flow">' +
      '<div class="mg-cell run"><b>' + flow.running + '</b><span>进行中</span></div>' +
      '<div class="mg-cell done"><b>' + flow.done + '</b><span>已完成</span></div>' +
      '<div class="mg-cell fail"><b>' + flow.failed + '</b><span>失败</span></div>' +
      '<div class="mg-cell"><b>' + flow.queued + '</b><span>排队</span></div>' +
    '</div>' +
    '<div class="mg-occ"><span>工位</span><span class="bar"><i style="width:' + Math.round(occ.used / occ.total * 100) + '%"></i></span><b>' + occ.used + '/' + occ.total + '</b></div>' +
    '<div class="mg-h" style="margin-top:2px">负载均衡<span class="sp"></span>均值 ' + m.balance.avg + '%</div>' +
    '<div class="loadbar">' +
      (hot.length ? hot.map(l =>
        '<div class="lb ' + (l.loadPct >= 100 ? 'hot' : '') + '">' +
          '<span class="nm" title="' + (l.currentTask || '') + '">' + l.name + '</span>' +
          '<span class="t"><i style="width:' + Math.min(100, l.loadPct) + '%"></i></span>' +
          '<span class="pct">' + l.loadPct + '%</span>' +
        '</div>').join('') : '<div class="mg-occ">当前无人负载</div>') +
    '</div>' +
    (m.alerts && m.alerts.length ? '<div class="mg-warn">' + m.alerts.join(' · ') + '</div>' : '');
}

/* 工位状态栏：姓名 / 状态 / 当前任务 / 步骤进度 / 负载 */
function renderDeskLabels() {
  const metrics = S.metrics && S.metrics.load ? S.metrics.load : [];
  S.desks.forEach(code => {
    const holder = S.els['desk_' + code];
    if (!holder) return;
    const plate = holder.front.querySelector('.plate');
    if (!plate) return;
    const occ = S.agents.find(x => x.deskId === code);
    if (!occ) {
      plate.className = 'plate empty';
      plate.innerHTML = '<div class="l1"><span class="code">' + code + '</span><span class="nm">空位 · 可分配</span></div>';
      return;
    }
    const task = S.tasks.find(t => t.agentId === occ.id && t.status === 'running');
    const failed = S.tasks.find(t => t.agentId === occ.id && t.status === 'failed');
    const pct = task ? Math.round(task.pct) : 0;
    const step = task ? (task.steps || []).find(s => s.status === 'running') : null;
    const doneN = task ? task.doneCount : 0;
    const total = task ? (task.steps || []).length : 0;
    const qTasks = S.tasks.filter(t => t.agentId === occ.id && t.status === 'queued');
    const queued = qTasks.length;
    const mrow = metrics.find(l => l.id === occ.id);
    const loadPct = mrow ? mrow.loadPct : 0;
    const st = occ.status || 'idle';
    /* 排队徽章要能区分两种「等」：
       - 有活没人干（等在岗的人手空出来）→ 黄色 +N
       - 人不在岗（下班）→ 红色 ⏳N，配合名牌 tooltip 说明「等人上班」 */
    const qBlocked = queued > 0 && st === 'offline';
    const qStuck = qTasks.some(isStuck);
    const qCls = 'q show' + (qBlocked ? ' wait' : '') + (qStuck ? ' long' : '');
    const qTip = queued
      ? (queued + ' 个任务排队' + (qBlocked ? '，等待该成员上班' : '') + (qStuck ? '（已超过 3 分钟未领取）' : ''))
      : '';

    plate.className = 'plate' + (task ? '' : ' idle');
    if (qTip) plate.title = qTip; else plate.removeAttribute('title');
    plate.innerHTML =
      '<div class="l1"><span class="code">' + code + '</span>' +
        '<span class="nm">' + occ.name + '</span>' +
        (queued ? '<span class="' + qCls + '" title="' + qTip + '">' + (qBlocked ? '⏳' : '+') + queued + '</span>' : '') +
        '<span class="stt" data-s="' + st + '">' + (STATUS_CN[st] || st) + '</span></div>' +
      '<div class="l2"><span class="cap">' + occ.capability + '</span>' +
        '<span class="tsk">' + (task ? (step ? step.label : task.title) : (failed ? '上次失败' : '空闲')) + '</span></div>' +
      '<div class="pg"><i style="width:' + pct + '%"></i></div>' +
      '<div class="l3"><span>' + (task ? doneN + '/' + total : '—') + '</span>' +
        '<span class="ld ' + (loadPct >= 100 ? 'hot' : '') + '">负载 ' + loadPct + '%</span></div>';
  });
}

/* 原状态行基础上补管理视图 */
const __origStatusLine = renderStatusLine;
renderStatusLine = function () {
  try { __origStatusLine(); } catch (e) { console.warn('[status]', e); }
  try { renderMgmt(); } catch (e) { console.warn('[mgmt]', e); }
  try { renderDeskLabels(); } catch (e) { console.warn('[plate]', e); }
  try { syncSceneState(); } catch (e) { console.warn('[scene]', e); }
};

/* ============================================================
   场景 v3：道具即状态（咖啡角 · 打印机 · 会议角 · 动线 · 环境光）
   ============================================================ */
const COFFEE_SPOTS = [{ x: 1120, y: 480 }, { x: 1152, y: 506 }];
const MEETING_SPOTS = [{ x: 470, y: 168 }, { x: 600, y: 172 }, { x: 730, y: 168 }, { x: 600, y: 144 }];

function floorSVG() {
  const carpet = x => `
    <rect x="${x}" y="196" width="268" height="752" rx="26" fill="#e9eeea" opacity=".92"/>
    <rect x="${x}" y="196" width="268" height="752" rx="26" fill="none" stroke="#dbe3dd" stroke-dasharray="10 8"/>`;

  const aisle = x => `
    <path d="M${x} 196 V946" stroke="#dcd5c4" stroke-width="2" stroke-dasharray="14 14" opacity=".55"/>
    <g fill="#cfc7b4" opacity=".55">
      <path d="M${x - 4} 330 l4 -7 l4 7 z"/><path d="M${x - 4} 610 l4 -7 l4 7 z"/><path d="M${x - 4} 890 l4 -7 l4 7 z"/>
    </g>`;

  return `
  <svg class="floor" viewBox="0 0 1200 1000" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="fl" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f8f4ed"/><stop offset="45%" stop-color="#f2f1eb"/><stop offset="100%" stop-color="#e8eae5"/>
      </linearGradient>
      <pattern id="grid" width="54" height="54" patternUnits="userSpaceOnUse">
        <path d="M54 0 H0 V54" fill="none" stroke="#dfe3dd" stroke-width="1" opacity=".5"/>
      </pattern>
      <linearGradient id="wall" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f3ecdf"/><stop offset="100%" stop-color="#ece5d7"/>
      </linearGradient>
      <linearGradient id="counter" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f0e4cc"/><stop offset="100%" stop-color="#dcc9a8"/>
      </linearGradient>
      <radialGradient id="vig" cx="50%" cy="45%" r="72%">
        <stop offset="58%" stop-color="#000" stop-opacity="0"/><stop offset="100%" stop-color="#3a3323" stop-opacity=".09"/>
      </radialGradient>
    </defs>

    <rect width="1200" height="1000" fill="url(#fl)"/>
    <rect width="1200" height="960" fill="url(#grid)"/>

    <!-- 后墙 -->
    <rect x="0" y="0" width="1200" height="56" fill="url(#wall)"/>
    <rect x="0" y="54" width="1200" height="4" fill="#ddd6c6"/>

    <!-- 数据白板：当日数字 -->
    <g transform="translate(30,6)">
      <rect x="0" y="0" width="272" height="44" rx="6" fill="#fff" stroke="#e0dacb"/>
      <rect x="0" y="0" width="6" height="44" rx="3" fill="#B7D450" opacity=".85"/>
      <text x="16" y="13" font-size="6.5" font-weight="700" fill="#aab3ab" letter-spacing="1.4">TODAY · 当日数据</text>
      <text id="wbDone" x="16" y="34" font-size="16" font-weight="700" fill="#0f7a55">0</text>
      <text x="16" y="41" font-size="6" fill="#aab3ab">完成</text>
      <text id="wbFail" x="112" y="34" font-size="16" font-weight="700" fill="#c4373c">0</text>
      <text x="112" y="41" font-size="6" fill="#aab3ab">失败</text>
      <text id="wbOn" x="208" y="34" font-size="16" font-weight="700" fill="#151a20">0</text>
      <text x="208" y="41" font-size="6" fill="#aab3ab">在岗</text>
    </g>

    <!-- 挂钟 -->
    <g transform="translate(470,9)">
      <circle cx="18" cy="18" r="16" fill="#fff" stroke="#e0dacb" stroke-width="2"/>
      <path d="M18 18 V9" stroke="#8b9298" stroke-width="2" stroke-linecap="round"/>
      <path d="M18 18 H25" stroke="#8b9298" stroke-width="2" stroke-linecap="round"/>
    </g>

    <!-- 窗 -->
    <g transform="translate(560,7)">
      <rect x="0" y="0" width="200" height="42" rx="6" fill="#dceaf4" stroke="#cdd8de"/>
      <path d="M66 0 V42 M133 0 V42" stroke="#cdd8de" stroke-width="2"/>
      <path d="M0 21 H200" stroke="#cdd8de" stroke-width="1.6" opacity=".7"/>
      <circle cx="158" cy="11" r="6" fill="#fff" opacity=".8"/>
    </g>

    <!-- 墙面公告板（右） -->
    <g transform="translate(860,6)">
      <rect x="0" y="0" width="292" height="44" rx="6" fill="#fff" stroke="#e0dacb"/>
      <rect x="14" y="10" width="58" height="24" rx="3" fill="#ffe1c2"/>
      <rect x="82" y="10" width="58" height="24" rx="3" fill="#d7f0e6"/>
      <rect x="150" y="10" width="58" height="24" rx="3" fill="#e2e9f8"/>
      <rect x="218" y="10" width="58" height="24" rx="3" fill="#f6e3e3"/>
    </g>

    <!-- 会议 / 待命区 -->
    <rect x="170" y="62" width="860" height="120" rx="24" fill="#eef3ef" opacity=".95"/>
    <rect x="170" y="62" width="860" height="120" rx="24" fill="none" stroke="#dde5df" stroke-dasharray="12 9"/>
    <text x="188" y="84" font-size="10.5" font-weight="700" fill="#a9b3ab" letter-spacing="1.6">会议区 · 待命中在此等待</text>
    <g transform="translate(600,126)">
      <ellipse cx="0" cy="0" rx="40" ry="19" fill="#dfe8e0"/>
      <ellipse cx="0" cy="-2" rx="40" ry="19" fill="#eef4ef" stroke="#dbe3dd"/>
      <circle cx="-18" cy="-4" r="3" fill="#c9d5cc"/><circle cx="16" cy="2" r="2.4" fill="#c9d5cc"/>
    </g>

    <!-- 三列工位地毯 -->
    ${carpet(96)}
    ${carpet(466)}
    ${carpet(836)}

    <!-- 两条中央动线 -->
    ${aisle(415)}
    ${aisle(785)}

    <!-- 打印机（左下） -->
    <g transform="translate(10,600)">
      <ellipse cx="46" cy="92" rx="46" ry="7" fill="#1a222b" opacity=".08"/>
      <rect x="0" y="26" width="94" height="58" rx="8" fill="#ccd4dc"/>
      <rect x="0" y="26" width="94" height="12" rx="6" fill="#e2e8ee"/>
      <rect x="10" y="44" width="74" height="9" rx="4" fill="#eef3f7"/>
      <rect x="26" y="60" width="42" height="5" rx="2.5" fill="#9aa5b1"/>
      <circle cx="82" cy="47" r="2.6" fill="#10b981"/>
      <g transform="translate(84,14)">
        <rect x="-1.5" y="6" width="3" height="7" fill="#9aa5b1"/>
        <circle id="alarm" cx="0" cy="0" r="5" fill="#e5484d"/>
      </g>
      <g id="printer">
        <rect class="paper" x="28" y="8" width="38" height="26" rx="2" fill="#fff" stroke="#e3e7ec"/>
        <path class="paper" d="M35 17 h24 M35 22 h18 M35 27 h21" stroke="#dbe1e7" stroke-width="1.4" stroke-linecap="round"/>
      </g>
      <text x="47" y="102" text-anchor="middle" font-size="9" font-weight="700" fill="#aab3ab" letter-spacing="1">打印机</text>
    </g>

    <!-- 咖啡角（右中） -->
    <g transform="translate(1088,300)">
      <ellipse cx="52" cy="196" rx="52" ry="8" fill="#1a222b" opacity=".08"/>
      <rect x="0" y="152" width="104" height="12" rx="4" fill="url(#counter)"/>
      <rect x="4" y="164" width="96" height="34" rx="4" fill="#e6d6b8"/>
      <rect x="10" y="170" width="84" height="2" rx="1" fill="#d5c3a2" opacity=".8"/>
      <rect x="10" y="176" width="84" height="2" rx="1" fill="#d5c3a2" opacity=".8"/>
      <rect x="18" y="78" width="56" height="74" rx="7" fill="#4b5560"/>
      <rect x="24" y="86" width="44" height="24" rx="4" fill="#161d25"/>
      <circle cx="47" cy="98" r="5" fill="#ff8a3d" opacity=".9"/>
      <rect x="30" y="116" width="32" height="6" rx="3" fill="#2f3841"/>
      <rect x="40" y="122" width="12" height="10" rx="2" fill="#0f151b"/>
      <g class="cf-cup">
        <rect x="40" y="134" width="12" height="14" rx="2.5" fill="#fff" stroke="#dcd6c9"/>
        <path d="M52 137 q5 3 0 7" stroke="#dcd6c9" stroke-width="1.6" fill="none"/>
      </g>
      <g class="cf-steam" stroke="#c9d2d6" stroke-width="2" stroke-linecap="round" fill="none" opacity=".8">
        <path d="M44 74 q-3 -7 1 -12"/>
        <path d="M50 74 q-3 -7 1 -12"/>
      </g>
      <g transform="translate(80,138)">
        <rect x="0" y="0" width="10" height="12" rx="2" fill="#fff" stroke="#e0dbd0"/>
        <rect x="0" y="-9" width="10" height="10" rx="2" fill="#fff" stroke="#e0dbd0"/>
        <rect x="0" y="-17" width="10" height="9" rx="2" fill="#fff" stroke="#e0dbd0"/>
      </g>
      <text x="52" y="212" text-anchor="middle" font-size="9" font-weight="700" fill="#aab3ab" letter-spacing="1">咖啡角</text>
    </g>

    <!-- 入口 + 打卡机 -->
    <g id="doorFrame" transform="translate(600,970)">
      <rect x="-66" y="0" width="132" height="10" rx="5" fill="#e4d7bd"/>
      <rect x="-66" y="-4" width="132" height="5" rx="2.5" fill="#f2e7d2"/>
      <rect x="-60" y="-92" width="5" height="92" rx="2.5" fill="#dccdb2"/>
      <rect x="55" y="-92" width="5" height="92" rx="2.5" fill="#dccdb2"/>
      <rect x="-60" y="-96" width="120" height="6" rx="3" fill="#e4d7bd"/>
      <text x="0" y="24" text-anchor="middle" font-size="8" font-weight="700" fill="#b3bab2" letter-spacing="1.6">入口</text>
      <g transform="translate(72,-58)">
        <rect x="0" y="0" width="14" height="22" rx="3" fill="#4b5560"/>
        <circle cx="7" cy="7" r="2.6" fill="#10b981"/>
        <rect x="4" y="12" width="6" height="2" rx="1" fill="#9aa5b1"/>
      </g>
    </g>

    <!-- 饮水机 + 零食架（左） -->
    <g transform="translate(6,300)">
      <ellipse cx="34" cy="120" rx="34" ry="6" fill="#1a222b" opacity=".07"/>
      <rect x="14" y="34" width="42" height="86" rx="6" fill="#eef2f6" stroke="#dde4ea"/>
      <rect x="22" y="0" width="26" height="34" rx="6" fill="#cfe6f5" stroke="#bcd9ec"/>
      <rect x="22" y="30" width="26" height="6" rx="3" fill="#bcd9ec"/>
      <rect x="26" y="58" width="18" height="4" rx="2" fill="#cfdae3"/>
      <rect x="26" y="70" width="18" height="4" rx="2" fill="#cfdae3"/>
      <text x="35" y="112" text-anchor="middle" font-size="7" fill="#aab3ab">饮水机</text>
      <g transform="translate(56,64)">
        <rect x="0" y="0" width="28" height="56" rx="4" fill="#e7d9bd"/>
        <rect x="4" y="6" width="20" height="12" rx="2" fill="#fff" stroke="#e0d6c2"/>
        <rect x="4" y="22" width="20" height="12" rx="2" fill="#fff" stroke="#e0d6c2"/>
        <rect x="4" y="38" width="20" height="12" rx="2" fill="#fff" stroke="#e0d6c2"/>
      </g>
    </g>

    <!-- 植物 -->
    <g transform="translate(50,920)">
      <ellipse cx="0" cy="34" rx="20" ry="6" fill="#1a222b" opacity=".08"/>
      <path d="M-13 8 h26 l-4 26 h-18 Z" fill="#d8c8ae"/>
      <path d="M0 8 q-16 -8 -12 -25 q14 2 12 25 Z" fill="#8fbd8b"/>
      <path d="M0 8 q16 -6 13 -23 q-16 0 -13 23 Z" fill="#a8cfa4"/>
    </g>

    <rect width="1200" height="960" fill="url(#vig)"/>
  </svg>`;
}

const DOOR_SPOT = { x: 600, y: 978 };

function spotFor(a, i) {
  if (a.status === 'offline') return DOOR_SPOT;
  if (a.status === 'break') return COFFEE_SPOTS[i % COFFEE_SPOTS.length];
  if (a.status === 'meeting') return MEETING_SPOTS[i % MEETING_SPOTS.length];
  if (a.deskId) return seatPoint(a.deskId);
  return loungePoint(i);
}

/* 打印机：任务完成时吐一张纸 */
const PRINTER_POS = { x: 57, y: 620 };

/* 完成：举手 + 成果纸飞进打印机 */
function celebrate(a) {
  const el = S.els[a.id];
  if (el) {
    el.classList.remove('cheer');
    void el.offsetWidth;
    el.classList.add('cheer');
    setTimeout(() => el.classList.remove('cheer'), 950);
  }
  const from = el
    ? { x: Number(el.dataset.x || 0), y: Number(el.dataset.y || 0) - 62 }
    : { x: 600, y: 500 };
  flyPaper(from);
}

function flyPaper(from) {
  const p = document.createElement('div');
  p.className = 'paperfly';
  p.style.left = from.x + 'px';
  p.style.top = from.y + 'px';
  stage.appendChild(p);
  requestAnimationFrame(() => {
    const dx = PRINTER_POS.x - from.x, dy = PRINTER_POS.y - from.y;
    p.style.transform = 'translate(' + dx + 'px,' + dy + 'px) rotate(18deg) scale(.8)';
  });
  setTimeout(() => { p.remove(); printJob(); }, 700);
}

function printJob(task) {
  const p = stage.querySelector('#printer');
  if (!p) return;
  p.classList.remove('printing');
  void p.getBoundingClientRect();
  p.classList.add('printing');
  setTimeout(() => p.classList.remove('printing'), 2600);
}

/* 环境光：按当前时间给场景上色 */
function applyDaylight() {
  // 环境光只是「一点氛围」，不能压过场景本身。
  // 暗色主题已经表达了夜间，再叠一层就会发黑 —— 所以暗色下直接关掉。
  if (document.documentElement.dataset.theme === 'dark') {
    stageWrap.style.setProperty('--sky', 'transparent');
    stageWrap.style.setProperty('--sky-a', '0');
    return;
  }
  const hr = new Date().getHours();
  let c = 'transparent', a = 0;
  if (hr >= 6 && hr < 9) { c = '#ffd9b0'; a = 0.07; }        // 晨光
  else if (hr >= 9 && hr < 17) { c = '#ffffff'; a = 0; }      // 白天
  else if (hr >= 17 && hr < 20) { c = '#ffb87a'; a = 0.10; }  // 傍晚
  else { c = '#9fb0cc'; a = 0.12; }                            // 夜间：淡蓝，只降一点饱和
  stageWrap.style.setProperty('--sky', c);
  stageWrap.style.setProperty('--sky-a', String(a));
}


/* 工位椅（空位时推进桌下，占用时被角色挡住） */
function deskFrontSVG() {
  return `
  <svg viewBox="0 0 240 180" xmlns="http://www.w3.org/2000/svg">
    <ellipse cx="120" cy="172" rx="98" ry="9" fill="#1a222b" opacity=".1"/>
    <g class="chair">
      <rect x="98" y="150" width="44" height="9" rx="4.5" fill="#b9c2cc"/>
      <rect x="104" y="120" width="32" height="32" rx="7" fill="#cbd4dd"/>
      <rect x="104" y="120" width="32" height="6" rx="3" fill="#dde4ea"/>
      <rect x="112" y="158" width="4" height="8" rx="2" fill="#9aa5b1"/>
      <rect x="124" y="158" width="4" height="8" rx="2" fill="#9aa5b1"/>
    </g>
    <rect x="34" y="120" width="9" height="50" rx="4" fill="#c9b596"/>
    <rect x="197" y="120" width="9" height="50" rx="4" fill="#c9b596"/>
    <rect class="panel-body" x="22" y="100" width="196" height="56" rx="9" fill="#e0cbab" stroke="#e0cbab"/>
    <rect x="22" y="100" width="196" height="8" rx="4" fill="#eeddc2" opacity=".9"/>
    <rect x="100" y="128" width="40" height="4" rx="2" fill="#c9b08c"/>
    <rect x="112" y="136" width="16" height="9" rx="3" fill="#c9b08c" opacity=".55"/>
  </svg>`;
}

/* ---------------- 场景状态同步：白板 / 告警灯 / 离场 ---------------- */
function syncSceneState() {
  const f = (S.metrics && S.metrics.flow) || { done: 0, failed: 0 };
  const onDuty = S.agents.filter(a => a.status && a.status !== 'offline').length;
  const setT = (id, v) => { const el = stage.querySelector('#' + id); if (el) el.textContent = String(v); };
  setT('wbDone', f.done); setT('wbFail', f.failed); setT('wbOn', onDuty);

  const al = stage.querySelector('#alarm');
  if (al) al.classList.toggle('on', (f.failed || 0) > 0);

  S.agents.forEach(a => {
    const el = S.els[a.id];
    if (!el) return;
    const off = a.status === 'offline';
    const nearDoor = Math.abs(Number(el.dataset.y || 0) - DOOR_SPOT.y) < 30;
    el.classList.toggle('gone', off && nearDoor);
  });
}

/* 供 ux.js 访问（const 不会自动挂到 window） */
window.S = S;
window.TASK_SUGGEST = TASK_SUGGEST;

/* ============================================================
   渲染节流：数据没变就不重绘（12 工位 0.9ms/次，但 50 个会线性恶化）
   ============================================================ */
(function () {
  const sigDesk = () => JSON.stringify((S.desks || []).map(code => {
    const a = S.agents.find(x => x.deskId === code);
    if (!a) return [code, 0];
    const t = S.tasks.find(x => x.agentId === a.id && x.status === 'running');
    const q = S.tasks.filter(x => x.agentId === a.id && x.status === 'queued').length;
    const f = S.tasks.some(x => x.agentId === a.id && x.status === 'failed');
    const m = ((S.metrics && S.metrics.load) || []).find(l => l.id === a.id);
    const st = t ? (t.steps || []).find(s => s.status === 'running') : null;
    return [code, a.id, a.name, a.status, t ? Math.round(t.pct) : -1,
      t ? t.doneCount : -1, st ? st.label : '', q, f ? 1 : 0, m ? m.loadPct : 0];
  }));

  const sigBoard = () => JSON.stringify((S.tasks || []).slice(0, 3)
    .map(t => [t.id, t.status, Math.round(t.pct), t.doneCount]));

  const sigMgmt = () => JSON.stringify([S.metrics, (S.tasks || []).length,
    (S.agents || []).map(a => a.status).join('')]);

  const sigChat = () => CHAT.length + '|' + (CHAT.length ? CHAT[CHAT.length - 1].id : '');

  const guard = (name, fn) => {
    if (typeof window[name] !== 'function') return;
    const orig = window[name];
    let last = null;
    window[name] = function () {
      let sig = null;
      try { sig = fn(); } catch (e) { /* 兜底：签名算不出来就照常重绘 */ }
      if (sig !== null && sig === last) return;
      const out = orig.apply(this, arguments);
      last = sig;
      return out;
    };
  };

  guard('renderDeskLabels', sigDesk);
  guard('renderBoard', sigBoard);
  guard('renderMgmt', sigMgmt);
  guard('renderChat', sigChat);
})();
