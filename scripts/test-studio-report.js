#!/usr/bin/env node
/* node scripts/test-studio-report.js · 离线验证模型正文渲染与浏览器导出。 */
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { render } = require('../public/studio-report');

test('按交付页层级显示三级标题、段落、加粗与换行，浏览器导出一致', () => {
  const source = '# 招募\r\n## 安排\r\n### 现场\r\n**签到**台\r第二行\n\n下一段';
  const expected = '<h3>招募</h3><h4>安排</h4><h5>现场</h5><p><strong>签到</strong>台<br>第二行</p><p>下一段</p>';
  assert.equal(render(source), expected);
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/studio-report'), 'utf8'), { window });
  assert.equal(window.StudioReport.render(source), expected);
});

test('有序、无序与清单分开成组，保留选中状态和小数', () => {
  assert.equal(render('1. 领号\n2、报到\n- 路线\n* 补给\n- □ 核对\n□ 分组\n- [x] 物料\n- [ ] 人数\n1.5 公里'),
    '<ol><li>领号</li><li>报到</li></ol><ul><li>路线</li><li>补给</li></ul>' +
    '<ul class="reportChecks"><li>□ 核对</li><li>□ 分组</li><li>☑ 物料</li><li>□ 人数</li></ul><p>1.5 公里</p>');
});

test('表格支持对齐、空格、空单元格和转义管道，表后文字不丢失', () => {
  const value = render('项目 | 责任组 | 数量\n:---|:---:|---:\n| **A**\\|B | | 0 |\n备注待填');
  assert.equal(value, '<div class="reportTable"><table><thead><tr><th>项目</th>' +
    '<th class="alignCenter">责任组</th><th class="alignRight">数量</th></tr></thead>' +
    '<tbody><tr><td><strong>A</strong>|B</td><td class="alignCenter"></td>' +
    '<td class="alignRight">0</td></tr></tbody></table></div><p>备注待填</p>');
  assert.equal(render('|A|B|\n|---|\n|ok|'), '<p>|A|B|<br>|---|<br>|ok|</p>');
});

test('代码块不解析格式，丢弃围栏属性，保留缩进与未闭合代码', () => {
  assert.equal(render('```js" onclick="x\n  # 标题\n**正文**\n</code>\n```\n`a < b`'),
    '<pre><code>  # 标题\n**正文**\n&lt;/code&gt;</code></pre><p><code>a &lt; b</code></p>');
  assert.equal(render('~~~\n<img src=x>'), '<pre><code>&lt;img src=x&gt;</code></pre>');
});

test('正文、标题、清单、表格和代码都不能生成外部资源、脚本或事件属性', () => {
  const attack = '"><img src=x onerror=alert(1)><svg/onload=alert(2)></p><script>alert(3)</script>';
  const md = ['# ' + attack, '**' + attack + '**', '- ' + attack, '- □ ' + attack,
    '|' + attack + '|B|', '|---|---|', '|' + attack + '|B|', '```', attack, '```',
    '[链接](javascript:alert(0)) ![图](https://example.invalid/) &lt;iframe&gt;'].join('\n');
  const output = render(md);
  assert.equal(output.match(/&lt;img /g).length, 7);
  assert.match(output, /&amp;lt;iframe&amp;gt;/);
  assert.match(output, /\[链接\]\(javascript:/);
  assert.doesNotMatch(output, /<(?:a|img|script|svg|iframe)\b|<[^>]*\son\w+=/i);
});

test('不支持的语法和异常输入安全回退', () => {
  assert.equal(render('普通 & 文本\n**未闭合\n#### 保留原文'), '<p>普通 &amp; 文本<br>**未闭合<br>#### 保留原文</p>');
  assert.equal(render('   \n\n'), '');
  for (const source of [null, undefined, {}, 42]) assert.equal(render(source), '');
});
