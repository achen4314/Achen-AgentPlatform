/* ============================================================
   marvis · 场景美术层
   纯函数：输入坐标/数值，输出 SVG 字符串，不读写任何应用状态。
   主界面与分享页共用这一份，改美术只需要动这里。
   ============================================================ */
(function () {
  'use strict';

  function bgSVG() {
    return `<svg width="1200" height="760" viewBox="0 0 1200 760" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges">
      <rect width="1200" height="760" fill="#E9DFC9"/>
      <rect width="1200" height="500" fill="#EFE6D2"/>
      <rect y="500" width="1200" height="260" fill="#D9CEB6"/>
      <g opacity=".55">
        ${Array.from({ length: 25 }, (_, i) => `<rect x="${i * 48}" y="500" width="2" height="260" fill="#C9BEA6"/>`).join('')}
        ${Array.from({ length: 6 }, (_, i) => `<rect x="0" y="${500 + i * 52}" width="1200" height="2" fill="#C9BEA6"/>`).join('')}
      </g>
      <rect x="40" y="40" width="330" height="205" fill="#2B3B31"/>
      <rect x="46" y="46" width="318" height="193" fill="#DCE8D1"/>
      <rect x="46" y="46" width="318" height="26" fill="#1C3025"/>
      <text x="60" y="64" font-family="monospace" font-size="13" fill="#B7D450">MARVIS / GYM PROTOCOL</text>
      <g fill="#243B2C" font-family="monospace" font-size="10">
        <text x="62" y="96">SQUAT</text><text x="62" y="120">BENCH</text><text x="62" y="144">DEADLIFT</text>
        <text x="62" y="168">ACCESSORY</text><text x="62" y="192">REVIEW</text>
      </g>
      <g fill="#748C18">
        <rect x="140" y="88" width="180" height="8"/><rect x="140" y="112" width="140" height="8"/>
        <rect x="140" y="136" width="200" height="8"/><rect x="140" y="160" width="110" height="8"/>
        <rect x="140" y="184" width="160" height="8"/>
      </g>
      <g>
        <rect x="870" y="42" width="280" height="170" fill="#2B3B31"/>
        <rect x="876" y="48" width="268" height="158" fill="#F5EBD6"/>
        <text x="896" y="76" font-family="monospace" font-size="12" fill="#1C3025">TRAIN SMART</text>
        <text x="896" y="96" font-family="monospace" font-size="9" fill="#6E6553">LOAD · RECOVER · REPEAT</text>
        <g fill="#C9534A"><rect x="896" y="116" width="52" height="52"/></g>
        <g fill="#4C7EA8"><rect x="954" y="116" width="52" height="52"/></g>
        <g fill="#748C18"><rect x="1012" y="116" width="52" height="52"/></g>
        <g fill="#35342F"><rect x="1070" y="116" width="52" height="52"/></g>
        <text x="896" y="190" font-family="monospace" font-size="9" fill="#35342F">SQUAT / BENCH / DEADLIFT</text>
      </g>
      <rect x="0" y="470" width="1200" height="30" fill="#CBBFA4"/>
      <rect x="0" y="470" width="1200" height="6" fill="#B7AA8C"/>
      <g fill="#8E8168"><rect x="0" y="736" width="1200" height="24"/></g>
      <g opacity=".8">
        <rect x="470" y="700" width="340" height="6" fill="#B7AA8C"/>
        <rect x="470" y="712" width="340" height="4" fill="#A99B7F"/>
      </g>
    </svg>`;
  }

  function boardSVG() {
    return `<svg width="140" height="180" viewBox="0 0 140 180" shape-rendering="crispEdges">
      <rect x="14" y="10" width="112" height="92" fill="#2B3B31"/><rect x="20" y="16" width="100" height="80" fill="#F5EBD6"/>
      <rect x="28" y="28" width="58" height="6" fill="#748C18"/><rect x="28" y="42" width="82" height="4" fill="#B9AE97"/>
      <rect x="28" y="52" width="70" height="4" fill="#B9AE97"/><rect x="28" y="62" width="42" height="4" fill="#B9AE97"/>
      <rect x="28" y="76" width="24" height="10" fill="#C9534A"/><rect x="56" y="76" width="24" height="10" fill="#4C7EA8"/>
      <rect x="28" y="112" width="8" height="58" fill="#6B5B42"/><rect x="104" y="112" width="8" height="58" fill="#6B5B42"/>
    </svg>`;
  }

  function rackSVG() {
    return `<svg width="210" height="270" viewBox="0 0 210 270" shape-rendering="crispEdges">
      <rect x="24" y="20" width="18" height="226" fill="#3F4A42"/><rect x="168" y="20" width="18" height="226" fill="#3F4A42"/>
      <rect x="24" y="20" width="162" height="14" fill="#4B564D"/>
      <rect x="12" y="238" width="54" height="16" fill="#2E352F"/><rect x="144" y="238" width="54" height="16" fill="#2E352F"/>
      <rect x="46" y="86" width="118" height="8" fill="#9AA3A0"/>
      <rect x="46" y="78" width="8" height="24" fill="#8A938F"/><rect x="156" y="78" width="8" height="24" fill="#8A938F"/>
      <g>
        <rect x="12" y="70" width="14" height="52" fill="#C9534A"/><rect x="4" y="76" width="8" height="40" fill="#A9453D"/>
        <rect x="184" y="70" width="14" height="52" fill="#C9534A"/><rect x="198" y="76" width="8" height="40" fill="#A9453D"/>
      </g>
      <rect x="112" y="100" width="50" height="8" fill="#C7CEC8"/>
      <rect x="24" y="214" width="162" height="10" fill="#59655C"/>
    </svg>`;
  }

  function benchSVG() {
    return `<svg width="230" height="160" viewBox="0 0 230 160" shape-rendering="crispEdges">
      <rect x="40" y="72" width="150" height="20" fill="#35342F"/><rect x="42" y="68" width="146" height="6" fill="#4B4A43"/>
      <rect x="54" y="92" width="10" height="42" fill="#59655C"/><rect x="166" y="92" width="10" height="42" fill="#59655C"/>
      <rect x="34" y="134" width="162" height="10" fill="#3F4A42"/>
      <rect x="8" y="52" width="10" height="38" fill="#59655C"/><rect x="212" y="52" width="10" height="38" fill="#59655C"/>
      <rect x="8" y="46" width="214" height="7" fill="#9AA3A0"/>
      <rect x="18" y="40" width="12" height="18" fill="#4C7EA8"/><rect x="200" y="40" width="12" height="18" fill="#4C7EA8"/>
      <rect x="112" y="98" width="16" height="36" fill="#2E352F"/>
    </svg>`;
  }

  function deadliftSVG() {
    return `<svg width="250" height="200" viewBox="0 0 250 200" shape-rendering="crispEdges">
      <ellipse cx="125" cy="162" rx="104" ry="28" fill="#35342F"/>
      <ellipse cx="125" cy="158" rx="94" ry="22" fill="#44433C"/>
      <rect x="35" y="120" width="180" height="8" fill="#9AA3A0"/>
      <g><rect x="20" y="96" width="26" height="56" fill="#C9534A"/><rect x="12" y="104" width="8" height="40" fill="#A9453D"/></g>
      <g><rect x="204" y="96" width="26" height="56" fill="#C9534A"/><rect x="230" y="104" width="8" height="40" fill="#A9453D"/></g>
      <g><rect x="48" y="102" width="18" height="44" fill="#748C18"/><rect x="184" y="102" width="18" height="44" fill="#748C18"/></g>
      <rect x="62" y="122" width="126" height="4" fill="#7D8A84"/>
    </svg>`;
  }

  function cableSVG() {
    return `<svg width="150" height="260" viewBox="0 0 150 260" shape-rendering="crispEdges">
      <rect x="28" y="10" width="92" height="220" fill="#3F4A42"/><rect x="36" y="18" width="76" height="200" fill="#2E352F"/>
      <rect x="44" y="30" width="60" height="8" fill="#59655C"/>
      ${Array.from({ length: 7 }, (_, i) => `<rect x="48" y="${46 + i * 15}" width="52" height="9" fill="${i < 4 ? '#748C18' : '#4B564D'}"/>`).join('')}
      <rect x="44" y="158" width="60" height="40" fill="#59655C"/>
      <rect x="70" y="198" width="8" height="26" fill="#9AA3A0"/>
      <rect x="48" y="196" width="36" height="6" fill="#7D8A84"/>
      <rect x="22" y="230" width="104" height="10" fill="#2E352F"/>
    </svg>`;
  }

  function shelfSVG() {
    return `<svg width="120" height="190" viewBox="0 0 120 190" shape-rendering="crispEdges">
      <rect x="8" y="10" width="104" height="170" fill="#6B5B42"/><rect x="16" y="18" width="88" height="154" fill="#8B7756"/>
      <rect x="22" y="30" width="10" height="34" fill="#C9534A"/><rect x="36" y="26" width="10" height="38" fill="#4C7EA8"/>
      <rect x="50" y="32" width="10" height="32" fill="#748C18"/><rect x="64" y="24" width="10" height="40" fill="#D9CEB6"/>
      <rect x="22" y="82" width="10" height="34" fill="#D9CEB6"/><rect x="36" y="78" width="10" height="38" fill="#C9534A"/>
      <rect x="50" y="84" width="10" height="32" fill="#4C7EA8"/><rect x="64" y="80" width="10" height="36" fill="#748C18"/>
      <rect x="22" y="134" width="10" height="32" fill="#748C18"/><rect x="36" y="130" width="10" height="36" fill="#D9CEB6"/>
      <rect x="50" y="136" width="10" height="30" fill="#C9534A"/><rect x="64" y="132" width="10" height="34" fill="#4C7EA8"/>
      <rect x="8" y="66" width="104" height="5" fill="#5A4B36"/><rect x="8" y="118" width="104" height="5" fill="#5A4B36"/>
    </svg>`;
  }

  function reviewSVG() {
    return `<svg width="170" height="150" viewBox="0 0 170 150" shape-rendering="crispEdges">
      <rect x="24" y="76" width="122" height="10" fill="#6B5B42"/><rect x="34" y="86" width="8" height="42" fill="#5A4B36"/><rect x="128" y="86" width="8" height="42" fill="#5A4B36"/>
      <rect x="48" y="48" width="58" height="30" fill="#35342F"/><rect x="52" y="52" width="50" height="22" fill="#9FD3B4"/>
      <rect x="58" y="60" width="20" height="3" fill="#1C3025"/><rect x="58" y="66" width="32" height="3" fill="#1C3025"/>
      <rect x="114" y="58" width="26" height="20" fill="#F5EBD6"/><rect x="118" y="63" width="18" height="2" fill="#B9AE97"/><rect x="118" y="68" width="14" height="2" fill="#B9AE97"/>
    </svg>`;
  }

  function floorSVG() {
    const rows = [240, 266, 300, 344, 396, 456, 524, 600, 684, 776, 876, 984, 1032].map(y => '<path d="M0 ' + y + 'h960"/>').join('');
    const cols = [];
    for (let i = -7; i <= 7; i++) cols.push('<path d="M480 230L' + (480 + i * 96) + ' 1050"/>');
    return `<svg class="gym-floor" viewBox="0 0 960 1050" preserveAspectRatio="none" shape-rendering="crispEdges">
      <rect x="0" y="0" width="960" height="230" class="fl-wall"/>
      <rect x="0" y="0" width="960" height="230" fill="url(#wallFade)"/>
      <defs>
        <linearGradient id="wallFade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" class="fl-wa"/><stop offset="1" class="fl-wb"/>
        </linearGradient>
        <linearGradient id="flr" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" class="fl-fa"/><stop offset="1" class="fl-fb"/>
        </linearGradient>
      </defs>
      <rect x="0" y="230" width="960" height="820" fill="url(#flr)"/>
      <g class="fl-gr" stroke-width="2" opacity=".85">${rows}</g>
      <g class="fl-gc" stroke-width="2" opacity=".58">${cols.join('')}</g>
      <rect x="0" y="230" width="960" height="5" class="fl-base"/>
      <rect x="0" y="218" width="960" height="12" class="fl-skirt"/>
      <rect x="0" y="218" width="960" height="3" class="fl-skirt-d"/>
      <g class="fl-wains" opacity=".66">
        <rect x="0" y="188" width="960" height="24"/>
        <rect x="0" y="184" width="960" height="3" class="fl-wains-d"/>
      </g>
      <g class="fl-shadow" opacity=".42">
        <rect x="40" y="360" width="90" height="52"/><rect x="820" y="470" width="110" height="66"/>
      </g>
    </svg>`;
  }

  function rackMini() {
    return `<svg class="plt-svg" viewBox="0 0 210 270" width="150" height="193" shape-rendering="crispEdges">
      <rect x="24" y="20" width="18" height="226" fill="#3F4A42"/><rect x="168" y="20" width="18" height="226" fill="#3F4A42"/>
      <rect x="24" y="20" width="162" height="14" fill="#4B564D"/>
      <rect x="12" y="238" width="54" height="16" fill="#2E352F"/><rect x="144" y="238" width="54" height="16" fill="#2E352F"/>
      <rect x="46" y="86" width="118" height="8" fill="#9AA3A0"/>
      <rect x="46" y="78" width="8" height="24" fill="#8A938F"/><rect x="156" y="78" width="8" height="24" fill="#8A938F"/>
      <rect x="12" y="70" width="14" height="52" fill="#C9534A"/><rect x="4" y="76" width="8" height="40" fill="#A9453D"/>
      <rect x="184" y="70" width="14" height="52" fill="#C9534A"/><rect x="198" y="76" width="8" height="40" fill="#A9453D"/>
      <rect x="112" y="100" width="50" height="8" fill="#C7CEC8"/>
    </svg>`;
  }

  function deadliftMini() {
    return `<svg class="plt-svg" viewBox="0 0 250 200" width="176" height="141" shape-rendering="crispEdges">
      <ellipse cx="125" cy="168" rx="106" ry="28" fill="#3C4A40"/>
      <ellipse cx="125" cy="164" rx="96" ry="22" fill="#54635A"/>
      <rect x="35" y="126" width="180" height="8" fill="#9AA3A0"/>
      <g><rect x="20" y="100" width="26" height="58" fill="#C9534A"/><rect x="12" y="108" width="8" height="42" fill="#A9453D"/></g>
      <g><rect x="204" y="100" width="26" height="58" fill="#C9534A"/><rect x="230" y="108" width="8" height="42" fill="#A9453D"/></g>
      <g><rect x="48" y="106" width="18" height="46" fill="#748C18"/><rect x="184" y="106" width="18" height="46" fill="#748C18"/></g>
      <rect x="62" y="128" width="126" height="4" fill="#7D8A84"/>
    </svg>`;
  }

  function benchMini() {
    return `<svg class="plt-svg" viewBox="0 0 230 160" width="168" height="117" shape-rendering="crispEdges">
      <rect x="40" y="72" width="150" height="20" fill="#35342F"/><rect x="42" y="68" width="146" height="6" fill="#4B4A43"/>
      <rect x="54" y="92" width="10" height="42" fill="#59655C"/><rect x="166" y="92" width="10" height="42" fill="#59655C"/>
      <rect x="34" y="134" width="162" height="10" fill="#3F4A42"/>
      <rect x="8" y="52" width="10" height="38" fill="#59655C"/><rect x="212" y="52" width="10" height="38" fill="#59655C"/>
      <rect x="8" y="46" width="214" height="7" fill="#9AA3A0"/>
      <rect x="18" y="40" width="12" height="18" fill="#4C7EA8"/><rect x="200" y="40" width="12" height="18" fill="#4C7EA8"/>
      <rect x="112" y="98" width="16" height="36" fill="#2E352F"/>
    </svg>`;
  }

  function plateTreeMini() {
    return `<svg class="plt-tree" viewBox="0 0 70 110" width="52" height="82" shape-rendering="crispEdges">
      <rect x="6" y="96" width="58" height="8" fill="#3F4A42"/>
      <rect x="12" y="76" width="20" height="20" fill="#3E4A44"/><rect x="12" y="82" width="20" height="4" fill="#B7D450"/>
      <rect x="38" y="60" width="20" height="36" fill="#3E4A44"/><rect x="38" y="70" width="20" height="4" fill="#B7D450"/>
      <rect x="16" y="10" width="6" height="86" fill="#59655C"/>
    </svg>`;
  }

  function wallProps() {
    const lamp = (x) => `<div class="g-lamp" style="left:${x}px"><i class="g-cord"></i><i class="g-shade"></i><i class="g-cone"></i></div>`;
    const win = (x) => `<div class="g-window" style="left:${x}px"><i></i><i></i></div>`;
    return lamp(150) + lamp(480) + lamp(810) + win(246) + win(596) +
      `<div class="g-banner" style="left:22px;top:104px"><b>TRAIN HARD</b><span>MARVIS / GYM PROTOCOL</span></div>` +
      `<svg class="g-clock" viewBox="0 0 72 72" width="58" height="58" shape-rendering="crispEdges">
        <rect x="2" y="2" width="68" height="68" fill="#FBFDF1" stroke="#D8E1C2" stroke-width="4"/>
        <rect x="12" y="10" width="4" height="6" fill="#8C978F"/><rect x="34" y="10" width="4" height="6" fill="#8C978F"/><rect x="56" y="10" width="4" height="6" fill="#8C978F"/>
        <rect x="12" y="56" width="4" height="6" fill="#8C978F"/><rect x="34" y="56" width="4" height="6" fill="#8C978F"/><rect x="56" y="56" width="4" height="6" fill="#8C978F"/>
        <rect x="10" y="12" width="6" height="4" fill="#8C978F"/><rect x="10" y="34" width="6" height="4" fill="#8C978F"/><rect x="10" y="56" width="6" height="4" fill="#8C978F"/>
        <rect x="56" y="12" width="6" height="4" fill="#8C978F"/><rect x="56" y="34" width="6" height="4" fill="#8C978F"/><rect x="56" y="56" width="6" height="4" fill="#8C978F"/>
        <rect x="34" y="24" width="4" height="16" fill="#3B4741"/><rect x="36" y="36" width="16" height="4" fill="#3B4741"/>
        <rect x="34" y="34" width="6" height="6" fill="#B7D450"/>
      </svg>`;
  }

  function floorProps() {
    return `<div class="g-rack" style="left:378px;bottom:160px">
        <svg viewBox="0 0 120 86" width="104" height="74" shape-rendering="crispEdges">
          <rect x="4" y="66" width="112" height="8" fill="#3F4A42"/>
          <rect x="12" y="54" width="96" height="12" fill="#4B564D"/>
          <g fill="#35342F"><rect x="16" y="30" width="14" height="24"/><rect x="34" y="36" width="12" height="18"/></g>
          <g fill="#4C7EA8"><rect x="52" y="26" width="14" height="28"/><rect x="70" y="34" width="12" height="20"/></g>
          <g fill="#C9534A"><rect x="86" y="22" width="14" height="32"/></g>
          <rect x="10" y="18" width="100" height="5" fill="#59655C"/>
        </svg></div>
      <div class="g-water" style="left:704px;bottom:34px">
        <svg viewBox="0 0 54 92" width="46" height="78" shape-rendering="crispEdges">
          <rect x="4" y="6" width="46" height="84" rx="4" fill="#E8EEDC"/>
          <rect x="8" y="10" width="38" height="34" fill="#CFE0EA"/>
          <rect x="10" y="14" width="34" height="4" fill="#EAF4FA"/>
          <rect x="18" y="52" width="8" height="10" fill="#4C7EA8"/><rect x="30" y="52" width="8" height="10" fill="#C9534A"/>
          <rect x="12" y="76" width="30" height="6" fill="#C9D3B8"/>
        </svg></div>`;
  }

  window.MVArt = {
    bgSVG,
    boardSVG,
    rackSVG,
    benchSVG,
    deadliftSVG,
    cableSVG,
    shelfSVG,
    reviewSVG,
    floorSVG,
    rackMini,
    deadliftMini,
    benchMini,
    plateTreeMini,
    wallProps,
    floorProps
  };
})();
