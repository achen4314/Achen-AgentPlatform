/* 房间里的活动仅表现界面状态。任务和会话只由服务端保存，回放不触发写入。 */
(function (root, make) {
  const life = make();
  if (typeof module === 'object' && module.exports) module.exports = life;
  else root.StudioLife = life;
})(typeof window === 'undefined' ? null : window, () => {
  'use strict';
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const near = (a, b) => Math.hypot(a.x-b.x, a.y-b.y);
  const eligible = a => a && a.status!=='offline' && a.status!=='break';
  const stationNames = ['跑步机','深蹲架','哑铃推举','坐姿划船'];

  function create({ seats, width, height, gym=false, ambient=true }) {
    // 脚底坐标与碰撞区域都使用画布像素。桌面与器械的上半部可被走在前面的角色遮挡。
    const rows = [...new Set(seats.map(s=>s.y))].sort((a,b)=>a-b).map(y=>{
      const desks = seats.filter(a=>a.y===y).map(s=>s.x).sort((a,b)=>a-b);
      const gates = [31, ...desks.slice(1).map((x,i)=>Math.round((x+desks[i])/2)),width-31];
      return {y,desks,gates};
    });
    const members = seats.map(s=>{
      const home = {x:s.x+(gym?0:s.flip?20:-20),y:s.y+9};
      return {id:s.id,status:s.status,home,...home,away:false,left:s.flip,pose:'idle',path:[],step:0,wait:0};
    });
    const byId = id=>members.find(a=>a.id===id);
    const lanes = rows.map(r=>r.y+11);
    const front = height-24;
    const center = Math.round(width/2);
    const events = [];
    let meeting=null, speech=null, tick=0, nextStroll=65, cursor=0, effect=null;
    function target(x,y) {
      x=clamp(Math.round(x),24,width-24); y=clamp(Math.round(y),60,front);
      // 盆栽、猫垫和沙发之间留出面谈区。
      if(y>front-18)x=clamp(x,67,width-84);
      if(y<122)x=Math.max(34,x);
      for(const row of rows) {
        if(y>=row.y-24 && y<row.y+7 && row.desks.some(d=>Math.abs(d-x)<43))y=row.y+9;
      }
      return {x,y};
    }
    function route(a,b) {
      const result=[], down=b.y>=a.y;
      let at={x:a.x,y:a.y};
      const add=(x,y)=>{if(at.x!==x||at.y!==y)result.push(at={x,y});};
      for(const r of down?rows:[...rows].reverse()){
        // target 允许停在桌子上、下方紧邻的像素。折返时也从这两条线绕行。
        const lo=r.y-25,hi=r.y+7;
        if(down ? at.y>=hi||b.y<=lo : at.y<=lo||b.y>=hi) continue;
        const entry=down?lo:hi,exit=down?hi:lo;
        const fromGap=at.y>lo&&at.y<hi, toGap=b.y>lo&&b.y<hi;
        if(fromGap&&toGap){
          // 同排的两个间隙之间若隔着工位，先绕到总路程较短的一侧。
          const left=Math.min(at.x,b.x),right=Math.max(at.x,b.x);
          if(r.desks.some(d=>left<d+43&&right>d-43)){
            const side=at.y+b.y<=lo+hi?lo:hi;
            add(at.x,side);add(b.x,side);
          }
          break;
        }
        // 间隙内保持横坐标不变，避免从最近的过道横穿桌面。
        if(fromGap){add(at.x,exit);continue;}
        if(toGap){add(b.x,entry);break;}
        // 从走廊穿过下一排，避免直线穿过其他人的桌子。
        const score=x=>Math.abs(at.x-x)*1.2+Math.abs(b.x-x)+(x===31||x===width-31?16:0);
        const x=r.gates.reduce((best,p)=>score(p)<score(best)?p:best);
        add(x,entry);add(x,exit);
      }
      add(b.x,b.y);
      return result;
    }
    const busy=a=>meeting && (a===meeting.one||a===meeting.two);
    function pathTo(a,end,kind) {
      a.away=true;
      a.path=route(a,end);
      a.kind=kind;a.pose='walk';a.wait=0;
      if(!a.path.length)arrive(a);
    }
    function arrive(a) {
      a.pose='idle';
      if(a.kind==='home'){
        Object.assign(a,a.home);a.away=false;a.kind='';
      }else if(a.kind==='roam'){
        a.wait=48;a.pose='wave';
        if(!meeting)say(a.id,['伸个懒腰～','去窗边透透气。','动一动，换换脑子！','今天也要记得喝水。'][cursor%4],45,'ambient');
      }else if(a.kind==='visit'){
        a.wait=36;a.pose='wave';effect={x:a.x,y:a.y,at:tick};
      }else if(a.kind==='win'){
        a.wait=54;a.pose='cheer';effect={x:a.x,y:a.y,at:tick};
        say(a.id,'完成啦！'+a.title,a.wait,'success');
      }
    }
    function celebrate(id,title){
      const a=byId(id);
      if(!eligible(a)||meeting&&!meeting.event.ambient)return false;
      if(meeting)finish();
      a.title=title;
      nextStroll=tick+240;
      pathTo(a,{x:center,y:front},'win');
      return true;
    }
    function move(id,x,y) {
      const a=byId(id);
      if(!eligible(a)||busy(a)||!Number.isFinite(x)||!Number.isFinite(y))return false;
      const point=target(x,y);
      if(meeting && point.y>=front-22 && Math.abs(point.x-center)<50)return false;
      pathTo(a,point,'visit');nextStroll=tick+165;
      if(speech?.style==='ambient')speech=null;
      return true;
    }
    function home(id) {
      const a=byId(id);
      if(!a||busy(a))return false;
      if(a.away)pathTo(a,a.home,'home');
      return true;
    }
    function say(id,text,ttl=80,style='message',roomId='') {
      if(byId(id)&&text)speech={id,text,style,roomId,until:tick+ttl};
    }
    function start(event) {
      if(event.delivery)return celebrate(event.toId,event.delivery);
      if(event.single){say(event.toId,event.second,42,'note',event.roomId);return true;}
      const one=byId(event.fromId),two=byId(event.toId);
      if(!one||!two||one===two)return false;
      if(event.ambient&&(!eligible(one)||!eligible(two)))return false;
      speech=null;
      for(const a of members)if(a!==one&&a!==two&&a.away&&(a.kind==='win'||a.y>front-26))home(a.id);
      const left=one.x<=two.x;
      meeting={one,two,event,left,phase:-1};
      pathTo(one,{x:center+(left?-17:17),y:front},'meet');
      pathTo(two,{x:center+(left?17:-17),y:front},'meet');
      nextStroll=tick+375;
      return true;
    }
    function play(event) {
      if(!event||!byId(event.toId)||(!event.single&&(!byId(event.fromId)||event.fromId===event.toId)))return false;
      if(meeting?.event.ambient)finish();
      if(!meeting&&!events.length&&speech?.style!=='note')return start(event);
      if(events.length>=5)events.shift();
      events.push(event);return true;
    }
    function deliver(toId,title){
      if(meeting?.event.ambient)finish();
      if(meeting||events.length||speech?.style==='note')events.push({toId,delivery:title});
      else celebrate(toId,title);
    }
    function finish(){
      const {one,two}=meeting;
      meeting=null;speech=null;
      home(one.id);home(two.id);
      nextStroll=tick+152;
    }
    function interact() {
      const m=meeting,{one,two,left,event}=m;
      if(one.path.length||two.path.length)return;
      const hand=event.kind==='handoff';
      const n=++m.phase;
      one.left=!left;two.left=left;
      const beat=event.ambient?38:event.missionId?34:63;
      const variant=event.ambient?'ambient':event.kind;
      if(n===0){
        one.pose=hand?'give':'wave';two.pose=hand?'receive':'idle';
        say(one.id,event.first,beat,variant,event.roomId);
      }
      if(n===beat){
        one.pose=hand?'wave':'idle';two.pose=hand?'give':'wave';
        if(hand)effect={x:center,y:front,at:tick};
        say(two.id,event.second,beat,variant,event.roomId);
      }
      if(n===2*beat){one.pose='wave';two.pose=hand?'cheer':'wave';}
      if(n>2*beat+12)finish();
    }
    function advance(a) {
      if(!a.away)return;
      if(!a.path.length){
        if(a.wait>0 && !--a.wait){
          if(a.kind==='roam'||a.kind==='win')home(a.id);else a.pose='idle';
        }
        return;
      }
      const p=a.path[0], dist=near(a,p), speed=busy(a)?(meeting.event.missionId?7.4:4.4):2.7;
      if(Math.abs(p.x-a.x)>.1)a.left=p.x<a.x;
      a.step+=Math.min(dist,speed)/2.2;
      if(dist<=speed){
        Object.assign(a,p);a.path.shift();if(!a.path.length)arrive(a);
      }else{
        a.x+=(p.x-a.x)*speed/dist;a.y+=(p.y-a.y)*speed/dist;
      }
    }
    function stroll() {
      nextStroll=tick+210;
      const free=members.filter(a=>a.status==='idle'&&!a.away);
      if(!free.length)return;
      const a=free[cursor%free.length];cursor++;
      if(free.length>1 && cursor%2===0){
        const b=free[(cursor)%free.length];
        start({fromId:a.id,toId:b.id,kind:'exchange',ambient:true,
          first:'嗨，休息一下？',second:'好呀，一起走走！'});
      }else{
        const y=cursor%3===1?front:lanes[cursor%lanes.length];
        pathTo(a,{x:center+(a.x<center?18:-18),y},'roam');
      }
    }
    function step() {
      tick++;
      if(speech&&tick>=speech.until)speech=null;
      if(effect&&tick-effect.at>18)effect=null;
      for(const a of members)advance(a);
      if(meeting)interact();
      else if(events.length&&speech?.style!=='note')start(events.shift());
      else if(ambient&&!gym&&!speech&&tick>=nextStroll)stroll();
    }
    function reset() {
      events.length=0;
      if(meeting)finish();
      speech=null;
      for(const a of members)home(a.id);
      nextStroll=tick+200;
    }
    return {members,byId,step,move,home,play,celebrate,deliver,say,reset,target,route,
      setAmbient(value){ambient=value;if(!value&&speech?.style==='ambient')speech=null;
        if(!value&&meeting?.event.ambient)finish();
        if(!value)for(const a of members)if(a.kind==='roam')home(a.id);},
      get tick(){return tick;},get meeting(){return meeting;},get effect(){return effect;},get speech(){return speech;}};
  }
  return {create,stationNames};
});
