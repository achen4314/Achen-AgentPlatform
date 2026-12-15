/* 交付正文只支持排版。输入只能进入转义后的文本节点，不能创建链接、图片或自定义属性。 */
(function (root, make) {
  const report = make();
  if (typeof module === 'object' && module.exports) module.exports = report;
  else root.StudioReport = report;
})(typeof window === 'undefined' ? null : window, () => {
  'use strict';

  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const escape = s => s.replace(/[&<>"']/g, c => entities[c]);
  const inline = s => escape(s).replace(/`([^`]+)`|\*\*([^*]+)\*\*/g, (_, code, bold) =>
    code ? '<code>' + code + '</code>' : '<strong>' + bold + '</strong>');

  function listItem(line) {
    const bullet = /^[-*+•]\s+/.exec(line);
    const body = bullet ? line.slice(bullet[0].length) : line;
    const box = /^(□|☐|☑|✓|√|\[ \]|\[[xX]\])\s*(.+)$/.exec(body);
    if (box) return ['checks', (/[☑✓√xX]/.test(box[1]) ? '☑ ' : '□ ') + box[2]];
    if (bullet) return ['ul', body];
    const order = /^\d{1,9}(?:[.)．]\s+|、\s*)(.+)$/.exec(line);
    return order && ['ol', order[1]];
  }

  function cells(line) {
    if (!line || !line.includes('|')) return null;
    const row = line.trim().split(/(?<!\\)\|/);
    if (row.length < 2) return null;
    if (!row[0]) row.shift();
    if (!row.at(-1)) row.pop();
    return row.map(s => s.trim().replace(/\\\|/g, '|'));
  }

  function table(lines, start) {
    const dividers = cells(lines[start + 1]);
    if (!dividers?.length || !dividers.every(s => /^:?-+:?$/.test(s))) return null;
    const headings = cells(lines[start]);
    if (headings?.length !== dividers.length) return null;
    const attrs = dividers.map(s => !s.endsWith(':') ? '' :
      s.startsWith(':') ? ' class="alignCenter"' : ' class="alignRight"');
    const tr = (row, tag) => '<tr>' + row.map((v, i) =>
      '<' + tag + attrs[i] + '>' + inline(v) + '</' + tag + '>').join('') + '</tr>';
    const rows = [];
    let end = start + 2;
    for (let row; (row = cells(lines[end]))?.length === headings.length; end++) {
      rows.push(tr(row, 'td'));
    }
    return { end, html: '<div class="reportTable"><table><thead>' + tr(headings, 'th') +
      '</thead><tbody>' + rows.join('') + '</tbody></table></div>' };
  }

  function render(text) {
    if (typeof text !== 'string') return '';
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const html = [], paragraph = [];
    function flush() {
      if (paragraph.length) html.push('<p>' + paragraph.join('<br>') + '</p>');
      paragraph.length = 0;
    }
    let i = 0;
    while (i < lines.length) {
      const line = lines[i].trim();
      const fence = /^(```|~~~)/.exec(line);
      const heading = /^(#{1,3})\s+(.+)$/.exec(line);
      const grid = line.includes('|') && table(lines, i);
      const item = listItem(line);
      if (line && !fence && !heading && !grid && !item) {
        paragraph.push(inline(line));
        i++;
        continue;
      }
      flush();
      if (fence) {
        const begin = ++i;
        while (i < lines.length && lines[i].trim() !== fence[1]) i++;
        html.push('<pre><code>' + escape(lines.slice(begin, i).join('\n')) + '</code></pre>');
        i++;
      } else if (heading) {
        const tag = 'h' + (heading[1].length + 2);
        html.push('<' + tag + '>' + inline(heading[2]) + '</' + tag + '>');
        i++;
      } else if (grid) {
        html.push(grid.html);
        i = grid.end;
      } else if (item) {
        const tag = item[0] === 'ol' ? 'ol' : 'ul';
        html.push(item[0] === 'checks' ? '<ul class="reportChecks">' : '<' + tag + '>');
        let next = item;
        do {
          html.push('<li>' + inline(next[1]) + '</li>');
          next = listItem(lines[++i]?.trim() || '');
        } while (next && next[0] === item[0]);
        html.push('</' + tag + '>');
      } else i++;
    }
    flush();
    return html.join('');
  }

  return { render };
});
