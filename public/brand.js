/* Achen 原创图标。旧工位保留既有的 mark 接口。 */
(function () {
  'use strict';
  const logo = (size, cls, reverse) => {
    const side = Number(size) || 28;
    const name = String(cls || '').replace(/[^a-zA-Z0-9 _-]/g, '');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${side}" height="${side}" class="${name}" aria-label="Achen" role="img"><rect x="1" y="1" width="30" height="30" rx="9" fill="${reverse?'#fff':'#554a9e'}"/><path fill="${reverse?'#554a9e':'#fff'}" d="M5 24 14 7h5l8 17h-5l-2-4h-7l2-4h3l-2-4-6 12Z"/><path fill="#b8afea" d="M13 24h5l-2.5-4Z"/></svg>`;
  };
  const mark = (size,cls) => logo(size,cls,false);
  const markReverse = (size,cls) => logo(size,cls,true);

  function paint() {
    document.querySelectorAll('[data-logo]').forEach(el => {
      if (el.dataset.painted === '1') return;
      const size = Number(el.dataset.logo) || 26;
      el.innerHTML =
        `<span class="mk mk-light">${mark(size)}</span>` +
        `<span class="mk mk-dark">${markReverse(size)}</span>`;
      el.dataset.painted = '1';
    });
  }

  window.SSP = { mark, markReverse, paint };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paint);
  else paint();
})();
