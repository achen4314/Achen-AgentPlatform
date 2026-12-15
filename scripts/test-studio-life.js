#!/usr/bin/env node
/* node scripts/test-studio-life.js · 只推进画布时钟，不访问 DOM、存储或模型。 */
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { create, stationNames } = require('../public/studio-life');

// 与办公室和健身房的脚底坐标一致，单位为画布像素。
function room({ narrow = false, count = 6, statuses = [], gym = false, ambient = false } = {}) {
  const width = narrow ? 264 : 360;
  const columns = narrow || count === 4 ? 2 : 3;
  const seats = Array.from({ length: count }, (_, k) => {
    const r = Math.floor(k / columns), j = k % columns;
    const n = Math.min(columns, count - r * columns);
    const xs = n === 1 ? [width / 2] : narrow ? [76, 188] : n === 2 ? [118, 241] : [82, 180, 278];
    return { id: 'a' + k, x: xs[j], y: (narrow ? 102 : 98) + 78 * r,
      flip: j === n - 1 && n > 1, status: statuses[k] || 'idle' };
  });
  const height = (seats.at(-1)?.y ?? 98) + 72;
  return { life: create({ seats, width, height, gym, ambient }), seats, width, height };
}

const handoff = { kind: 'handoff', fromId: 'a0', toId: 'a2', roomId: 'room',
  first: '请核对清单。', second: '已收到。' };
const point = ({ x, y }) => ({ x, y });
const atHome = a => !a.away && a.x === a.home.x && a.y === a.home.y;
const hitsDesk = (a, seats) => seats.some(s =>
  Math.abs(a.x - s.x) < 43 && a.y >= s.y - 24 && a.y < s.y + 7);
function advance(life, n) {
  for (let k = 0; k < n; k++) life.step();
}
function until(life, ready, description) {
  for (let k = 0; k < 500; k++) {
    if (ready()) return;
    life.step();
  }
  assert.fail(description + '超时，画布时钟 ' + life.tick);
}

test('离线、休息和未知成员不能主动移动或发起闲聊，历史回放不改在岗状态', () => {
  const { life } = room({ statuses: ['offline', 'break', 'working'] });
  for (const id of ['a0', 'a1', 'missing']) {
    assert.equal(life.move(id, 150, 120), false);
    assert.equal(life.play({ ...handoff, ambient: true, fromId: id }), false);
  }
  for (const v of [NaN, Infinity, '120', null]) {
    assert.equal(life.move('a2', v, 120), false);
    assert.equal(life.move('a2', 120, v), false);
  }
  assert.equal(life.play({ ...handoff, toId: 'a0' }), false);
  assert.equal(life.play({ ...handoff, toId: 'missing' }), false);
  assert.equal(life.home('missing'), false);
  assert.ok(life.members.every(atHome));
  assert.equal(life.play({ ...handoff, toId: 'a1' }), true);
  until(life, () => life.speech?.text === handoff.second, '回放交接');
  until(life, () => life.members.every(atHome), '回放后归位');
  assert.deepEqual(life.members.slice(0, 2).map(a => a.status), ['offline', 'break']);
});

test('桌面与手机画布的落点避开家具，跨排往返沿过道，头部和脚底都不出界', () => {
  for (const narrow of [false, true]) for (let count = 1; count <= 8; count++) {
    const { life, seats, width, height } = room({ narrow, count });
    const a = life.byId('a0'), last = seats.at(-1);
    const safe = () => {
      assert.ok(a.y >= 50 && a.y < height && a.x >= 20 && a.x <= width - 20);
      assert.ok(!hitsDesk(a, seats),
        '穿过工位 ' + JSON.stringify({ width, height, count, ...point(a) }));
    };
    assert.deepEqual(life.target(-10, -10), { x: 34, y: 60 });
    assert.deepEqual(life.target(-10, height + 100), { x: 67, y: height - 24 });
    assert.deepEqual(life.target(width + 100, height), { x: width - 84, y: height - 24 });
    assert.ok(life.move(a.id, last.x + 0.3, last.y));
    until(life, () => { safe(); return a.pose === 'wave'; }, '走到末排');
    assert.deepEqual(point(a), { x: last.x, y: last.y + 9 });
    assert.deepEqual(point(life.effect), point(a));
    assert.ok(a.step > 0 && a.away);
    advance(life, 40);
    assert.equal(life.effect, null);
    assert.equal(a.pose, 'idle');
    assert.ok(life.home(a.id));
    until(life, () => { safe(); return atHome(a); }, '返回工位');
  }
});

test('点选工位间隙时，横移、斜向跨排和沿桌边折返都不会穿桌', () => {
  const { life, seats } = room();
  const a = life.byId('a0');
  for (const [x, y] of [[229, 85], [131, 85], [229, 160], [34, 85], [82, 73], [82, 105]]) {
    assert.ok(life.move(a.id, x, y));
    until(life, () => {
      assert.ok(!hitsDesk(a, seats), '前往 ' + x + ',' + y + ' 途中穿过工位 ' + JSON.stringify(point(a)));
      return a.pose === 'wave';
    }, '抵达过道');
    assert.deepEqual(point(a), { x, y });
  }
});

test('双向交接先会合，再递件和签收，最后庆祝并返回原位', () => {
  for (const reverse of [false, true]) {
    const { life, width, height } = room({ count: 7 });
    const event = reverse ? { ...handoff, fromId: 'a2', toId: 'a0' } : handoff;
    const from = life.byId(event.fromId), to = life.byId(event.toId);
    const poses = () => [from.pose, to.pose];
    assert.ok(life.play(event));
    assert.deepEqual(poses(), ['walk', 'walk']);
    assert.equal(life.speech, null);
    assert.equal(life.move(from.id, 10, 70), false);
    assert.equal(life.home(to.id), false);
    assert.equal(life.move('a1', width / 2, height), false);
    until(life, () => life.speech, '交接会合');
    assert.equal(from.y, height - 24);
    assert.equal(from.y, to.y);
    assert.equal(from.x + to.x, width);
    assert.equal(Math.abs(from.x - to.x), 34);
    assert.deepEqual([from.left, to.left], [reverse, !reverse]);
    assert.deepEqual(poses(), ['give', 'receive']);
    assert.equal(life.speech.id, from.id);
    assert.equal(life.speech.style, 'handoff');
    assert.equal(life.speech.text, event.first);
    assert.equal(life.speech.roomId, event.roomId);
    until(life, () => life.speech?.id === to.id, '接收方答复');
    assert.deepEqual(poses(), ['wave', 'give']);
    assert.equal(life.speech.text, event.second);
    assert.deepEqual(point(life.effect), { x: width / 2, y: from.y });
    until(life, () => to.pose === 'cheer', '收到任务后庆祝');
    assert.deepEqual(poses(), ['wave', 'cheer']);
    assert.equal(life.speech, null);
    until(life, () => life.members.every(atHome), '交接后归位');
    assert.equal(life.meeting, null);
  }
});

test('普通消息气泡按画布时钟过期，空内容和未知成员不能覆盖它', () => {
  const { life } = room();
  life.say('a1', '请查看资料', 4, 'message', 'group');
  life.say('a2', '');
  life.say('missing', '无效消息');
  advance(life, 3);
  assert.deepEqual(life.speech, { id: 'a1', text: '请查看资料', style: 'message', roomId: 'group', until: 4 });
  life.step();
  assert.equal(life.speech, null);
});

test('保留当前动画及最新五条待播交流，依次播完双方的话，交流不出现文件', () => {
  const { life } = room(), seen = [];
  for (let k = 0; k < 7; k++) {
    assert.ok(life.play({ ...handoff, kind: 'exchange', first: '问' + k, second: '答' + k }));
  }
  for (let n = 0; n < 2400; n++) {
    life.step();
    const s = life.speech;
    if (s && seen.at(-1) !== s.text) {
      seen.push(s.text);
      assert.equal(s.style, 'exchange');
      assert.equal(life.byId(s.id).pose, 'wave');
    }
    assert.ok(life.members.every(a => !['give', 'receive', 'cheer'].includes(a.pose)));
  }
  assert.deepEqual(seen, [0, 2, 3, 4, 5, 6].flatMap(k => ['问' + k, '答' + k]));
  assert.ok(life.members.every(atHome));
});

test('重置同时中止交接、清空后续回放和气泡，并让手动外出的成员归位', () => {
  const { life } = room();
  assert.ok(life.move('a1', 160, 75));
  assert.ok(life.play(handoff));
  assert.ok(life.play({ ...handoff, fromId: 'a3' }));
  until(life, () => life.speech, '交接开始');
  life.reset();
  for (let n = 0; n < 500; n++) {
    life.step();
    assert.equal(life.meeting, null);
    assert.equal(life.speech, null);
  }
  assert.ok(life.members.every(atHome));
});

test('空闲成员自动走动及两人闲聊均可关闭，其他状态保持原位', () => {
  const { life } = room({ ambient: true, statuses: ['working', 'review', 'offline', 'break', 'idle', 'idle'] });
  until(life, () => life.speech?.style === 'ambient', '自动散步');
  assert.equal(life.meeting, null);
  assert.equal(life.members.filter(a => a.away).length, 1);
  assert.equal(life.byId(life.speech.id).status, 'idle');
  life.setAmbient(false);
  assert.equal(life.speech, null);
  until(life, () => life.members.every(atHome), '关闭走动后归位');
  advance(life, 400);
  assert.ok(life.members.every(atHome));
  life.setAmbient(true);
  until(life, () => life.meeting?.event.ambient && life.speech, '两人闲聊');
  assert.ok(life.members.slice(0, 4).every(atHome));
  assert.ok(life.members.slice(4).every(a => a.away));
  life.setAmbient(false);
  assert.equal(life.meeting, null);
  assert.equal(life.speech, null);
  until(life, () => life.members.every(atHome), '关闭闲聊后归位');
});

test('手动交接可以打断闲聊，关闭自动走动不能中止手动交接', () => {
  const { life } = room({ ambient: true });
  until(life, () => life.meeting?.event.ambient, '开始闲聊');
  assert.ok(life.play(handoff));
  life.setAmbient(false);
  until(life, () => life.speech?.text === handoff.second, '手动交接答复');
  assert.equal(life.speech.style, 'handoff');
});

test('健身房使用器械中心作为归位点，不发起自动闲聊，空房间可安全推进', () => {
  assert.deepEqual(stationNames, ['跑步机', '深蹲架', '哑铃推举', '坐姿划船']);
  for (const count of [0, 8]) {
    const { life, seats } = room({ gym: true, narrow: true, ambient: true, count });
    advance(life, 600);
    assert.equal(life.speech, null);
    assert.equal(life.meeting, null);
    assert.ok(life.members.every(atHome));
    for (const seat of seats) assert.deepEqual(life.byId(seat.id).home, { x: seat.x, y: seat.y + 9 });
  }
});

test('完成任务后本人到前排庆祝、显示任务标题并归位，不能中断真实交接', () => {
  for (const narrow of [false,true]) {
    const { life, width, height } = room({ narrow, count:8, statuses:['idle','offline','working'] });
    assert.equal(life.celebrate('a1','不在岗'), false);
    assert.equal(life.celebrate('missing','不存在'), false);
    assert.equal(life.celebrate('a2','确认集合点'), true);
    until(life, () => life.speech?.style==='success', '完成气泡');
    const a=life.byId('a2');
    assert.equal(a.pose, 'cheer');
    assert.equal(life.speech.text, '完成啦！确认集合点');
    assert.deepEqual(point(a), {x:width/2,y:height-24});
    assert.ok(life.effect);
    until(life, () => life.members.every(atHome), '庆祝后归位');
    assert.equal(a.status,'working');
    assert.equal(life.speech,null);
    assert.ok(life.play(handoff));
    assert.equal(life.celebrate('a2','不能打断交接'), false);
    until(life, () => life.speech?.text===handoff.second, '收到交接');
  }
});

test('连续任务的真实交接先后播放，再由主智能体庆祝最终交付',()=>{
  const {life}=room();
  life.play({...handoff,missionId:'m1'});
  life.play({single:true,toId:'a2',second:'继续负责下一项',roomId:'room'});
  life.play({...handoff,missionId:'m1',fromId:'a2',toId:'a3',first:'接续稿件',second:'收到结果'});
  life.deliver('a0','周末跑团');
  const seen=[];
  for(let frame=0;frame<800;frame++){
    life.step();
    const s=life.speech;
    if(s&&seen.at(-1)!==s.text)seen.push(s.text);
  }
  assert.deepEqual(seen,[handoff.first,handoff.second,'继续负责下一项','接续稿件','收到结果','完成啦！周末跑团']);
  assert.ok(life.members.every(atHome));
});
