// The room owns each member's settings. Changes here are a local preview until Apply.
(() => {
  'use strict';
  const names = window.StudioLife.stationNames;
  const icons = [
    '<path d="M1 11h12V9h-1V5h-2V1h6v4h-2v5h1v4H1z"/><path fill="#63ddc0" d="M2 12h12v1H2zM11 2h4v2h-4z"/>',
    '<path d="M2 1h12v12h2v2h-6v-2h2V3H4v10h2v2H0v-2h2zM0 5h5v1h6V5h5v4h-5V8H5v1H0z"/><path fill="#b596fd" d="M1 6h3v2H1zm11 0h3v2h-3z"/>',
    '<path d="M2 3h3v2h1v2h4V5h1V3h3v2h2v6h-2v2h-3v-2h-1V9H6v2H5v2H2v-2H0V5h2z"/><path fill="#ff9474" d="M3 4h1v8H3zm9 0h1v8h-1z"/>',
    '<path d="M1 4h2v2h1v3h7V8h1V7h3v1h1v5h-2v1h-2v-2H4v2H2v-2H0V9h2V7H1zm9-3h4v2h-1v4h-2V3h-1zM5 6h4v2H5z"/><path fill="#7ecbff" d="M2 10h9v1H2zm11-1h2v2h-2z"/>'
  ];
  const css = `
    dialog.achen-gear {
      --gear-accent:#5d4bae; --gear-ink:#31284f;
      position:fixed;inset:0;margin:auto;padding:0;box-sizing:border-box;
      width:404px;max-width:calc(100vw - 24px);max-height:94vh;max-height:94dvh;
      overflow:auto;overscroll-behavior:contain;border:2px solid var(--gear-ink);
      border-radius:20px;background:#fff;color:var(--gear-ink);color-scheme:light;
      box-shadow:0 4px var(--gear-ink),0 14px 64px #281d5154;
      font:500 14px/1.45 system-ui,"PingFang SC",sans-serif;text-align:left
    }
    dialog.achen-gear::backdrop{background:#21194175;backdrop-filter:blur(3px)}
    .achen-gear *{box-sizing:border-box}
    .achen-gear .ag-body{padding:16px 18px 18px}
    .achen-gear .ag-head,.achen-gear .ag-row,.achen-gear .ag-actions{display:flex;align-items:center;justify-content:space-between;gap:10px}
    .achen-gear .ag-head{margin:0 0 10px;font-size:17px;font-weight:750}
    .achen-gear .ag-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .achen-gear .ag-name b{color:var(--gear-accent)}
    .achen-gear .ag-preview {
      display:grid;place-items:center;overflow:hidden;
      border:1px solid #d6ceed;border-radius:12px;
      background:repeating-conic-gradient(#ffffff48 0 25%,transparent 0 50%) 0 0/22px 22px,#eee9ff
    }
    .achen-gear canvas{display:block;width:224px;max-width:100%;height:auto;image-rendering:pixelated}
    .achen-gear fieldset{margin:15px 0 0;padding:0;border:0;min-width:0}
    .achen-gear legend{display:block;padding:0;margin-bottom:7px;font:inherit;font-weight:700;color:inherit}
    .achen-gear .ag-options{display:grid;gap:8px;grid-auto-columns:minmax(0,1fr);grid-auto-flow:column}
    .achen-gear label{position:relative;display:block;cursor:pointer;margin:0;padding:0;font:inherit}
    .achen-gear input[type=radio]{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer}
    .achen-gear button,.achen-gear .ag-option {
      display:flex;align-items:center;justify-content:center;padding:6px 2px;min-height:42px;
      border:1px solid #d6d1e7;border-radius:10px;box-shadow:0 2px #e7e4f3;
      background:#fff;color:var(--gear-ink);font:inherit;font-weight:650;cursor:pointer;
      touch-action:manipulation;white-space:nowrap
    }
    .achen-gear .ag-option{flex-direction:column;gap:5px;font-size:13px}
    .achen-gear .ag-option svg{width:24px;height:24px}
    .achen-gear label:hover .ag-option,.achen-gear button:hover{background:#f7f5ff;border-color:#9784dd}
    .achen-gear input:checked+.ag-option {
      background:#eeeaff;color:#473592;border-color:var(--gear-accent);
      box-shadow:inset 0 0 0 1px var(--gear-accent),0 2px var(--gear-accent)
    }
    .achen-gear input:focus-visible+.ag-option,.achen-gear button:focus-visible{outline:3px solid #9786e1;outline-offset:2px}
    .achen-gear button:active,.achen-gear label:active .ag-option{transform:translateY(1px)}
    .achen-gear button.ag-close{flex:none;width:40px;min-height:40px;border:none;background:#f4f2fb;box-shadow:none;font-size:21px}
    .achen-gear .ag-row{margin-top:11px;font-weight:700}
    .achen-gear button.ag-switch{gap:8px;border:0;box-shadow:none;font-size:13px;padding:6px 0 6px 6px}
    .achen-gear .ag-switch::after {
      content:"";border-radius:12px;width:38px;height:22px;
      background:radial-gradient(circle at 11px 50%,#fff 7px,transparent 8px),#837f97
    }
    .achen-gear .ag-switch[aria-checked=true]::after{background:radial-gradient(circle at 27px 50%,#fff 7px,transparent 8px),var(--gear-accent)}
    .achen-gear .ag-note{font-size:12px;line-height:1.6;color:#625d77;margin:0}
    .achen-gear .ag-note strong{display:block;color:#5b468b}
    .achen-gear .ag-actions{margin-top:16px}
    .achen-gear .ag-actions button{flex:1}
    .achen-gear button.ag-apply{flex:2;color:#fff;background:var(--gear-accent);border-color:#423382;box-shadow:0 3px #392b77,inset 0 2px #ffffff33}
    .achen-gear button.ag-apply:hover{background:#51419b}
    @media(max-height:640px),(max-width:350px){
      .achen-gear .ag-body{padding:10px 12px 14px}
      .achen-gear .ag-options{gap:6px}
      .achen-gear .ag-option{font-size:12px;gap:2px}
      .achen-gear fieldset,.achen-gear .ag-actions{margin-top:10px}
      .achen-gear .ag-row{margin-top:6px}
      .achen-gear canvas{width:168px}
    }
  `;
  function choices(key, title, labels, selected) {
    return `<fieldset><legend>${title}</legend><div class="ag-options">${labels.map((text, index) => {
      const station = key === 'station';
      const value = station ? index : index + 1;
      const icon = station ? `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true">${icons[index]}</svg>` : '';
      return `<label><input type="radio" name="ag-${key}" value="${value}" ${value === selected ? 'checked' : ''}>
        <span class="ag-option">${icon}${text}</span></label>`;
    }).join('')}</div></fieldset>`;
  }

  let active;
  function open({ host, member = {}, station = 0, state, paused = false, onChange }) {
    active?.();
    const index = state?.station ?? station;
    const draft = {
      station: Number.isInteger(index) && names[index] ? index : 0,
      level: [1, 2, 3].includes(state?.level) ? state.level : 1,
      running: state?.running !== false
    };
    const parent = host.closest('dialog');
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const panel = document.createElement('dialog');
    panel.className = 'achen-gear';
    panel.setAttribute('aria-labelledby', 'ag-title');
    panel.setAttribute('aria-describedby', 'ag-note');
    panel.innerHTML = `<style>${css}</style><div class="ag-body">
      <div class="ag-head">
        <div class="ag-name" id="ag-title"><b></b> 的健身工位</div>
        <button class="ag-close" type="button" aria-label="关闭器械设置">×</button>
      </div>
      <div class="ag-preview"><canvas width="112" height="84" aria-hidden="true"></canvas></div>
      ${choices('station', '选择器械', names, draft.station)}
      ${choices('level', '动画节奏', ['1 档 · 舒缓', '2 档 · 适中', '3 档 · 轻快'], draft.level)}
      <div class="ag-row"><span id="ag-running">动作演示</span>
        <button type="button" class="ag-switch" role="switch" aria-labelledby="ag-running"></button>
      </div>
      <p class="ag-note" id="ag-note"><strong role="status"></strong>仅用于场景演示，不影响训练计划和打卡记录。</p>
      <div class="ag-actions">
        <button type="button" class="ag-cancel">取消</button>
        <button type="button" class="ag-apply">应用</button>
      </div>
    </div>`;
    const find = selector => panel.querySelector(selector);
    find('.ag-name b').textContent = member.name || '成员';
    const canvas = find('canvas');
    const toggle = find('.ag-switch');
    const hint = find('[role="status"]');
    let frame = 0, timer, closed = false;

    function draw() {
      window.StudioArt.equipment(canvas, member, { ...draft }, frame);
    }
    function preview() {
      clearInterval(timer);
      const reason = motion?.matches ? '系统已开启减少动态效果，预览保持静止。'
        : paused ? '场景已暂停，恢复播放后才会显示动作。' : '';
      hint.textContent = reason;
      toggle.setAttribute('aria-checked', String(draft.running));
      toggle.textContent = draft.running ? '已开启' : '已关闭';
      if (document.hidden || closed) return;
      draw();
      if (!reason && draft.running) {
        timer = setInterval(() => {
          frame++;
          draw();
        }, 85);
      }
    }

    // A scene can be replaced during navigation, including inside the zoom viewer.
    const observer = new MutationObserver(() => {
      if (!host.isConnected || !panel.isConnected || (parent && !parent.open)) destroy();
    });
    function destroy() {
      if (closed) return;
      closed = true;
      active = undefined;
      clearInterval(timer);
      observer.disconnect();
      parent?.removeEventListener('close', destroy);
      motion?.removeEventListener('change', preview);
      document.removeEventListener('visibilitychange', preview);
      if (panel.open) panel.close();
      panel.remove();
    }

    panel.addEventListener('change', event => {
      const input = event.target;
      if (input.name === 'ag-station') {
        draft.station = Number(input.value);
        frame = 0;
      } else if (input.name === 'ag-level') {
        draft.level = Number(input.value);
      } else return;
      preview();
    });
    toggle.addEventListener('click', () => {
      draft.running = !draft.running;
      preview();
    });
    find('.ag-close').addEventListener('click', destroy);
    find('.ag-cancel').addEventListener('click', destroy);
    find('.ag-apply').addEventListener('click', () => {
      if (closed) return;
      destroy();
      onChange?.({ ...draft });
    });
    panel.addEventListener('keydown', event => event.stopPropagation());
    panel.addEventListener('click', event => {
      event.stopPropagation();
      if (event.target === panel) destroy();
    });
    panel.addEventListener('cancel', event => { event.preventDefault(); destroy(); });
    panel.addEventListener('close', destroy);
    parent?.addEventListener('close', destroy);
    motion?.addEventListener('change', preview);
    document.addEventListener('visibilitychange', preview);
    document.body.append(panel);
    observer.observe(document.body, { childList: true, subtree: true });
    active = destroy;
    try {
      panel.showModal();
      preview();
    } catch (error) {
      destroy();
      throw error;
    }
    return destroy;
  }
  window.StudioEquipment = { open };
})();
