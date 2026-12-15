/* Achen Studio · original pixel room. Positions are integer pixels in a 360-unit
   scene. The badge, member list and room all use the same portrait renderer. */
(() => {
  'use strict';

  const W = 360, ink = '#30293f', walnut = '#794b46';
  // hair shadow, base, shine | jacket shadow, base, shine | avatar paper | skin, blush
  const looks = [
    ['#30234c','#493965','#8460a0','#634da4','#a994f6','#d8cfff','#eae4ff','#ffdcad','#f29979'],
    ['#472031','#733d36','#bf785b','#16716e','#36bb9d','#93e3bb','#d4f5ea','#e8a46e','#ce7054'],
    ['#1c2a45','#283c5a','#516a89','#365988','#6ba8df','#b4d8fc','#dfedfc','#ffd7a3','#eb956e'],
    ['#562537','#873c4c','#cd6d63','#b64543','#ed8066','#ffb89a','#ffe7dd','#ffdaae','#f28573'],
    ['#493239','#654536','#b77c50','#ae7630','#eaaf42','#ffdf78','#fff1cc','#f7bf85','#df7d60'],
    ['#24203d','#443e68','#7175a0','#247aa0','#4bbad2','#a8f1f1','#dbf4fd','#ffdaae','#f18d6f'],
    ['#522737','#894131','#cf7049','#99396f','#e579a7','#ffb7d3','#ffe0e9','#f3ba87','#dd7860'],
    ['#2c253d','#443248','#76566b','#497443','#84b953','#bce57d','#e7f3d3','#ffdb9e','#e89462']
  ];
  const states = {
    idle: ['空闲','#94959f'], working: ['工作中','#26956b'], review: ['待审批','#d98b2d'],
    offline: ['离线','#767789'], break: ['休息中','#8577ce']
  };
  function indexOfLook(n, fallback = 0) {
    return Number.isInteger(Number(n)) && Number(n) >= 0 && Number(n) < looks.length ? Number(n) : fallback;
  }
  function surface(w,h) {
    const el = document.createElement('canvas');
    el.width = w;
    el.height = h;
    const ctx = el.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    return ctx;
  }
  function rect(c,x,y,w,h,color) {
    c.fillStyle = color;
    c.fillRect(x,y,w,h);
  }
  function box(c,x,y,w,h,outline,fill,shine) {
    rect(c,x,y,w,h,outline);
    rect(c,x+1,y+1,w-2,h-2,fill);
    if (shine) rect(c,x+1,y+1,w-2,1,shine);
  }
  function around(c,x,y,flip,render) {
    c.save();
    c.translate(x,y);
    if (flip) c.scale(-1,1);
    render();
    c.restore();
  }
  // Rectangular scan lines keep silhouettes crisp even at half-pixel slopes.
  function band(c,y,h,left,right,endLeft,endRight,color) {
    c.fillStyle = color;
    for (let row=0; row<h; row++) {
      const f = row / Math.max(1,h-1);
      const x = Math.round(left+(endLeft-left)*f);
      c.fillRect(x,y+row,Math.round(right+(endRight-right)*f)-x,1);
    }
  }
  function line(c,x,y,u,v,w,color) {
    const n = Math.max(Math.abs(u-x),Math.abs(v-y),1);
    c.fillStyle = color;
    for (let i=0;i<=n;i++) c.fillRect(Math.round(x+(u-x)*i/n),Math.round(y+(v-y)*i/n),w,w);
  }
  function sprite(c,x,y,rows,colors) {
    rows.forEach((row,i)=>{
      for(let j=0;j<row.length;j++) {
        const v = colors[row[j]];
        if(v) rect(c,x+j,y+i,1,1,v);
      }
    });
  }
  // The same 28-pixel portrait is used on a badge and on the moving character.
  // Six stepped edges replace arcs, so no anti-aliased pixels enter the palette.
  function lozenge(c,x,y,w,h,r,color) {
    const inset = [[0],[1],[2,1],[3,1,1],[4,2,1,1],[5,3,2,1,1],
      [6,4,2,1,1,1],[7,4,3,2,1,1,1],[8,5,3,2,1,1,1,1]][r];
    for(let k=0;k<h;k++){
      const d=inset[Math.min(k,h-k-1)]||0;
      rect(c,x+d,y+k,w-d*2,1,color);
    }
  }
  const fringes=[
    [16,17,17,16,13,12,11,11,10,9,10,11,12,12,10,11,12,11,10,9,10,11,13,16],
    [17,17,16,15,12,11,10,9,9,9,10,11,10,9,8,9,9,9,9,9,8,10,13,16],
    [17,18,18,16,14,12,11,10,9,9,10,10,11,11,11,10,9,10,10,11,11,11,13,16],
    [17,18,17,15,13,12,12,11,11,10,9,9,8,8,7,8,9,10,11,11,11,12,14,17],
    [18,18,17,16,14,11,11,10,10,11,11,12,11,10,11,11,11,11,10,10,11,11,15,17],
    [17,18,16,15,13,10,11,12,12,11,9,9,10,11,10,9,9,10,11,11,11,13,15,16],
    [18,18,17,16,15,11,10,10,10,10,11,11,11,11,10,9,9,9,10,10,11,12,14,17],
    [17,17,16,14,11,10,10,9,8,8,9,10,10,10,9,8,8,9,9,10,10,11,12,16]
  ];
  function sparkle(c,x,y,color) {
    rect(c,x-1,y,3,1,color);rect(c,x,y-1,1,3,color);
  }
  function head(ctx,i,blink,happy=false) {
    const [dark,hair,gloss,,shirt,shine,,skin,blush]=looks[i];
    const light=['#efaaff','#ffd090','#9ed9fe','#ffc59b','#fbc774','#c9c9ff','#ffde9b','#f4ae9f'][i];
    const shade=['#6d4a9a','#aa5451','#395a8d','#ba4964','#9b5345','#565492','#b9594d','#624670'][i];
    const iris=['#8b59c2','#a5503a','#497dc1','#a94b73','#985335','#467899','#a34750','#508365'][i];
    const inkFace='#472b49';
    around(ctx,-5,-9,false,()=>{
      const c=ctx;
      const oval=(x,y,w,h,r,fill)=>lozenge(c,x,y,w,h,r,fill);
      const dot=(x,y,w,h,fill)=>rect(c,x,y,w,h,fill);
      // Ponytail, twin buns and a loose back curl have distinct silhouettes.
      if(i===3){
        oval(-3,-1,14,14,5,dark);oval(-2,0,12,11,5,hair);oval(-2,2,8,6,3,shade);
        dot(0,2,5,1,gloss);dot(-1,4,2,2,gloss);dot(1,2,2,1,light);
        oval(-5,6,13,19,6,dark);oval(-4,7,10,15,4,hair);oval(-3,9,6,9,3,shade);
        dot(-3,11,2,4,gloss);dot(-2,10,3,1,light);dot(-4,20,2,2,shade);
      }
      if(i===6)for(const x of [-1,17]){
        oval(x,-1,11,12,5,dark);oval(x+1,0,9,9,4,hair);oval(x+2,1,7,5,2,shade);
        dot(x+3,1,4,2,gloss);dot(x+3,2,2,1,light);
        dot(x+2,6,6,2,'#ef5a84');dot(x+3,6,3,1,'#ffdda4');
      }
      oval(1,1,26,23,8,dark);oval(2,2,24,20,7,hair);
      oval(2,5,20,14,6,shade);
      if(i===2||i===3||i===6) {
        oval(1,13,10,13,4,dark);dot(2,14,5,8,hair);dot(3,18,2,5,shade);
        dot(5,21,1,3,gloss);
      }
      // Round cheeks, ear, chin, one-pixel reflected light.
      oval(5,6,22,20,7,inkFace);oval(6,7,20,18,6,blush);
      oval(7,8,19,16,5,skin);dot(12,24,9,1,skin);
      dot(13,23,8,1,'#fff4cb80');dot(24,13,1,5,'#fff2cf99');
      oval(2,15,7,7,3,inkFace);oval(3,16,6,5,2,skin);dot(5,17,2,2,blush);
      if(i===3||i===6)dot(4,20,2,2,'#fff4a5');
      const edge=fringes[i];
      for(let col=0;col<24;col++){
        const x=col+2,top=2+[5,3,2,1,1,0][Math.min(5,col,23-col)],bottom=edge[col];
        dot(x,top,1,bottom-top,dark);
        dot(x,top,1,bottom-top-1,hair);
        if(col>1&&col<23&&bottom-top>4)dot(x,top,1,Math.min(5,bottom-top-3),shade);
        if(col>4&&col<22)dot(x,bottom,1,1,blush);
      }
      if(i===0||i===1||i===5){
        sprite(c,6,-2,[
          '  dd     dd',' dshdd ddhd',' dglshdhhhd','  dhhshhhd','  dshssshhh','   shhshh'
        ],{d:dark,h:hair,s:shade,g:gloss,l:light});
      }
      if(i===1||i===5) {
        sprite(c,19,0,['    ddd','  ddglhd',' dsgshd','  hssd','   shh'],{d:dark,g:gloss,s:shade,h:hair,l:light});
      }
      // Broken bands of highlights follow the sweep of the fringe.
      for(const [x,y,w] of [[4,7,3],[6,6,3],[8,5,4],[13,5,2],[17,5,3],[20,6,2],[23,7,2]]){
        dot(x,y,w,1,gloss);if(x<13||x===20)dot(x,y+1,w-1,1,gloss);
      }
      dot(6,7,2,1,light);dot(9,5,2,1,light);dot(19,5,1,1,light);
      dot(3,11,1,4,gloss);dot(4,13,1,2,shade);
      if(i===4){
        oval(0,0,26,12,5,'#24384c');oval(1,1,24,10,4,'#158070');
        oval(4,1,20,8,4,'#25b78e');dot(6,2,8,1,'#79e6ad');dot(4,4,4,1,'#8de7b5');
        dot(11,-1,5,2,'#22525a');dot(12,-1,3,1,'#77e7ad');
        oval(8,7,23,5,2,'#24384c');dot(10,8,19,2,'#1f8468');dot(11,8,17,1,'#82f2ae');
        sparkle(c,19,4,'#fff9ab');dot(5,9,2,1,'#c3ffec');
      }
      // The eyes include a pupil, colored iris, and independent catchlight.
      for(const x of [11,21]){
        if(blink||happy){
          dot(x-1,16,4,1,inkFace);
          if(happy){dot(x,15,2,1,inkFace);dot(x-1,16,1,2,inkFace);dot(x+2,16,1,2,inkFace);}
        }else{
          dot(x-1,14,4,1,inkFace);dot(x,15,3,4,'#32223c');
          dot(x,18,2,1,iris);dot(x,15,1,2,'#fffefa');dot(x+2,17,1,1,'#ffe1ab');
        }
        dot(x-2,19,4,1,'#ef887c');dot(x-1,20,2,1,'#ffac8a');
        dot(x-1,19,1,1,'#ffc3a5');
      }
      if(i===2||i===7){
        const rim=i===2?'#242c51':'#522b45';
        for(const x of [7,18]){
          oval(x,12,10,9,3,rim);
          oval(x+1,13,8,7,2,'#fff2d2');
          dot(x+2,14,6,4,'#bae6fa');dot(x+1,15,1,3,'#97bddc');
          dot(x+2,13,3,1,'#fff');dot(x+2,14,1,1,'#fff');
          if(blink||happy)dot(x+3,16,4,1,inkFace);
          else {dot(x+4,14,3,5,'#22233f');dot(x+4,14,1,2,'#fff');dot(x+5,18,2,1,iris);}
          dot(x+3,20,4,1,'#685277');
        }
        dot(4,14,4,2,rim);dot(17,14,2,2,rim);
      }
      if(happy||i===0||i===3||i===6){
        dot(15,20,5,2,'#853953');dot(16,22,3,1,'#9a4157');dot(16,21,3,1,'#ff9a96');
      }else{
        dot(15,20,1,1,'#974c48');dot(16,21,3,1,'#974c48');dot(19,20,1,1,'#974c48');
      }
      if(i===0||i===5){
        const accent=i===0?'#9171f0':'#199cc9';
        sprite(c,-1,-1,[
          '       ddddddddddd','     ddwwwwwwwwwwwdd','    dwwaaaaaaaaaaawwd',
          '   dwadddddddddddddad','  dwad              d','  dad',' dwad',' dad',' dad',' dad',' dad',' dad',' dad',' dad'
        ],{d:dark,w:'#fffcff',a:accent});
        oval(-2,11,9,10,4,dark);oval(-1,12,7,8,3,accent);
        dot(0,12,4,1,'#fffbff');dot(0,13,1,5,shine);dot(4,14,1,4,shade);
        sparkle(c,2,16,'#ffffeb');
        if(i===0){dot(4,20,2,2,dark);dot(5,21,5,1,dark);dot(9,20,3,2,dark);}
      }
      if(i===3){
        for(const [x,y] of [[1,6],[4,4],[6,7],[3,9]])oval(x,y,4,4,1,'#fff7cc');
        dot(4,7,3,3,'#ffa659');dot(5,7,1,1,'#ffc856');
      }
      if(i===7){
        sprite(c,8,-4,['         dd',' dd    ddggd','dggdd dglgd',' dlgdgddd','  ddgdg','    ddg','      d'],{d:'#294649',g:'#70be56',l:'#c6f475'});
      }
      if(i===1) {dot(3,13,3,1,'#ffd064');dot(4,11,3,1,'#ffefaf');}
    });
  }
  function torso(c,i) {
    const [,,,shadow,shirt,shine] = looks[i];
    lozenge(c,0,14,18,15,5,ink);
    lozenge(c,1,15,16,13,4,shadow);
    lozenge(c,4,15,13,11,3,shirt);
    rect(c,3,21,1,4,shirt);rect(c,5,26,11,1,shadow);
    rect(c,12,19,1,7,shine);rect(c,6,18,3,1,shine);
    rect(c,7,17,5,1,shadow);rect(c,9,18,5,1,shadow);
    rect(c,8,19,1,3,'#fff8da');rect(c,14,19,1,2,'#fff8da');
    rect(c,14,22,2,2,'#fff4a4');rect(c,15,22,1,1,'#fa936b');
  }
  const portraits=[];
  function avatar(look) {
    const i=indexOfLook(look);
    if(portraits[i])return portraits[i];
    const c=surface(160,160);
    c.scale(4,4);
    rect(c,0,0,40,40,looks[i][6]);
    band(c,0,40,0,25,0,5,'#ffffff4a');
    band(c,0,40,32,37,12,17,'#ffffff40');
    sparkle(c,34,8,'#fff');sparkle(c,4,25,'#fff');sparkle(c,32,30,'#fff');
    around(c,10,15,false,()=>{
      torso(c,i);
      const [,,,shade,shirt,shine]=looks[i];
      for(const x of [-2,14]){
        lozenge(c,x,18,8,13,3,ink);lozenge(c,x+1,19,6,11,2,shade);
        rect(c,x+2,19,4,6,shirt);rect(c,x+2,19,3,1,shine);
      }
      head(c,i,false);
    });
    portraits[i]=c.canvas.toDataURL('image/png');
    return portraits[i];
  }

  // Pixel-radius silhouettes: no antialiasing on a fractional CSS zoom.
  function puff(c,x,y,w,h,r,color) {
    for (let j=0;j<h;j++) {
      const k=Math.max(0,r-Math.min(j,h-j-1)-.5);
      const dx=Math.round(r-Math.sqrt(r*r-k*k));
      rect(c,x+dx,y+j,w-2*dx,1,color);
    }
  }
  function plant(c,x,y,pink=false) {
    around(c,x,y,false,()=>{
      puff(c,-12,-3,29,6,3,'#a4555740');
      puff(c,-8,-3,20,5,2,'#944f4b69');
      const edge='#80465a';
      puff(c,-10,-15,21,15,5,edge);
      puff(c,-9,-14,19,13,5,pink?'#ed8167':'#f6a354');
      puff(c,-8,-14,14,12,4,pink?'#ffac89':'#ffd284');
      rect(c,-6,-10,2,5,'#ffedc3');
      rect(c,-4,-4,2,1,'#fff7db');
      puff(c,-12,-17,25,6,2,edge);
      puff(c,-11,-16,23,4,2,'#ffcb81');
      rect(c,-9,-16,18,2,'#fff1b0');rect(c,6,-14,5,2,'#da775a');
      // Three layers of broad, folded individual leaves.
      const leaf=(u,v,flip,shade)=>{
        around(c,u,v,flip,()=>sprite(c,0,0,[
          '    dddd','  ddggggdd',' dgyyyygggd','dgyylgghhggd','dgyyylgggghgd',
          'dgyggylggghhd','dgggggyllgghd',' dshhgggyllgd','  dsshsggghld',
          '   dddssshhhl','      dddsssld','         ddddl'
        ],shade?{d:'#245d5b',s:'#27826c',h:'#3d9b71',g:'#5dc15b',y:'#8fdb65',l:'#c5eb76'}
          :{d:'#2d6e58',s:'#49985b',h:'#60b84d',g:'#88d555',y:'#b7eb65',l:'#ecff9b'}));
      };
      line(c,0,-18,-1,-40,2,'#35685c');
      leaf(-11,-43,false,false);leaf(13,-39,true,true);
      leaf(-17,-34,false,true);leaf(17,-29,true,false);
      leaf(-11,-28,false,false);
      sprite(c,-4,-27,[
        '   ddd','  dlggd',' dlygghd','dlyyghhd','dyygghhd','dyggghhd','dgggshhd',' dghhhd',' dghhd','  dhd','   d'
      ],{d:'#216451',h:'#319872',s:'#51a351',g:'#8ad754',y:'#bfec68',l:'#ecff9d'});
    });
  }

  function littleBloom(c,x,y) {
    sprite(c,x,y,[
      '       p   p','    p pyp pyp','   pyp p   p','    p  g gg','  h  ghgghg h',
      ' ghgghhlghgghg','  gshsggghhsg','   gsssgsssg','    ddddddd','   dwwwwwwwd',
      '   dyyyyoood','    dywyyod','    dyyyoood','     ddddd'
    ],{p:'#ff8093',y:'#ffc95c',o:'#e99065',w:'#fff9c8',g:'#43a76c',s:'#29725e',h:'#b9dd58',l:'#e9ee5b',d:'#9a5a53'});
  }

  function windowView(c,gym) {
    // Sunrise behind the skyline, three layers of hills and a few apartment roofs.
    rect(c,41,0,173,44,'#f9b37b');
    rect(c,43,0,169,42,'#fffde3');
    rect(c,46,0,163,39,'#66c5fa');
    for(const [y,h,col] of [[5,5,'#79d5ff'],[10,6,'#91e2ff'],[16,5,'#a8eafa'],[21,10,'#d3f6fa']]){
      rect(c,46,y,163,h,col);
    }
    puff(c,163,2,21,21,10,'#ffffcc6e');puff(c,166,5,15,15,7,'#fffbac');
    puff(c,167,5,13,12,6,'#fffed6');
    for (const [x,y] of [[49,13],[112,7],[180,16],[84,19]]) {
      puff(c,x,y+3,28,5,2,'#d4effa');
      puff(c,x,y+2,28,4,2,'#fffded');
      puff(c,x+4,y-1,10,6,3,'#fffded');puff(c,x+9,y-5,11,10,5,'#fffded');
      puff(c,x+18,y,7,5,2,'#fffded');
      rect(c,x+1,y+5,21,1,'#ecf8ff');
    }
    for (let x=46;x<209;x++) {
      const ridge = Math.floor(18+Math.sin(x/18)*6+Math.sin(x/7)*2);
      const near = Math.floor(24+Math.cos(x/13)*5+Math.cos(x/6)*2);
      rect(c,x,ridge,1,38-ridge,'#99c7ed');
      rect(c,x,ridge,1,1,'#d3f2ff');
      rect(c,x,near,1,38-near,'#5faed0');
      rect(c,x,near,1,2,'#82ced7');
    }
    for(const [x,w,h] of [[48,10,12],[59,8,19],[69,12,9],[82,7,13],[96,11,16],[109,7,11],[118,15,7],[135,8,9],[151,7,12],[160,11,18],[173,10,10],[185,8,16],[196,12,20]]){
      const y=38-h;
      rect(c,x,y,w,h,'#76a8ce');
      rect(c,x,y,w-3,h,'#acddea');rect(c,x,y,w,1,'#fff7d5');
      if(h>13) {rect(c,x+2,y-2,3,2,'#99c9de');rect(c,x+3,y-4,1,2,'#6cb4d3');}
      for(let j=2;j<h-1;j+=3)for(let k=1;k<w-3;k+=3)rect(c,x+k,y+j,2,2,(j+x)%4?'#7bb6d5':'#fffbe3');
    }
    for(let x=46;x<204;x+=5){
      const y=31+Math.round(Math.sin(x/9)*2);
      puff(c,x,y,6,38-y,2,'#64c7a0');puff(c,x,y,5,3,1,'#ace787');
      rect(c,x,y+3,5,38-y-3,'#4cb394');
    }
    for(const [x,w] of [[74,6],[82,2],[142,10],[155,2],[194,5]])band(c,0,38,x,x+w,x-24,x+w-24,'#ffffff37');
    rect(c,46,37,163,2,'#d3dee7');
    for(const x of [99,153]){
      rect(c,x-1,0,5,39,'#eaaf7d');
      rect(c,x,0,3,39,'#fffce6');rect(c,x+3,0,1,39,'#ffe7a5');
    }
    rect(c,46,10,163,1,'#fffde3');rect(c,46,11,163,1,'#f2d599');
    // Tied curtains and a varnished sill.
    for(const x of [38,217])around(c,x,0,x===217,()=>{
      const fold=gym?'#5b86c9':'#de746b', cloth=gym?'#92caec':'#ffb17e';
      band(c,0,27,0,17,0,7,fold);band(c,0,27,1,16,1,6,cloth);
      band(c,0,25,9,13,4,5,'#ffefbdbb');
      band(c,0,25,5,7,2,3,fold);
      band(c,27,12,0,7,-2,11,fold);band(c,27,11,1,6,0,10,cloth);
      box(c,0,25,8,4,'#ab6855','#ffbe59','#ffed9a');
    });
    rect(c,37,42,180,4,'#be67483f');
    box(c,35,39,184,5,'#b36b57','#f6ae68','#fff4bd');
    rect(c,39,39,176,2,'#fff7c3');
    littleBloom(c,186,25);
  }

  function shelf(c,gym) {
    around(c,320,15,false,()=>{
      puff(c,-3,52,47,6,3,'#9a526144');
      rect(c,0,0,38,54,'#89504f');rect(c,1,0,36,52,'#c87a54');
      rect(c,2,0,34,51,'#f9b16b');
      rect(c,4,2,30,49,'#bf7355');
      for(let j=0;j<3;j++){
        const y=16+j*16;
        rect(c,4,y-13,30,2,'#9d5853');
        rect(c,2,y,34,2,'#ffca7c');rect(c,3,y+2,32,1,'#a95d50');
        if(gym) {
          for(let k=0;k<3;k++) {
            const x=5+k*10;
            puff(c,x+1,y-10,7,7,3,'#393464');
            rect(c,x+3,y-8,3,4,'#c77a60');
            puff(c,x,y-7,9,7,3,'#42385d');
            puff(c,x+1,y-6,7,5,2,['#65d0a9','#f58284','#a599ee'][j]);
            rect(c,x+2,y-5,2,2,'#ffffffaf');
          }
        }else{
          for(let k=0;k<6;k++){
            if(j===1 && k<3 || j===0 && k>3 || j===2 && k<2)continue;
            const x=5+k*5,h=7+(k*3+j)%5;
            rect(c,x,y-h,4,h,['#ffc458','#70d6c3','#aeb3ff','#ff9077','#ffdda0','#7cb2dd'][(j+k)%6]);
            rect(c,x+1,y-h+1,2,1,'#fffbe3');rect(c,x,y-2,4,1,'#ffffff8a');
          }
          if(j===0) {
            box(c,25,7,8,9,'#864956','#ffe0ae','#fff5ca');
            rect(c,27,10,4,2,'#b37459');
          }
          if(j===1) {
            box(c,6,22,11,10,'#ffcd85','#a5e6f7','#fffcda');
            rect(c,7,28,9,3,'#91bf74');rect(c,12,24,2,2,'#fff9c1');
          }
          if(j===2) box(c,5,40,9,8,'#7b5255','#ffe1b3','#ffecce');
        }
      }
      box(c,-1,0,40,4,'#a35d47','#ec9952','#ffdf90');
      littleBloom(c,19,-14);
    });
  }
  function sofa(c,h) {
    around(c,5,h-6,false,()=>{
      puff(c,-3,-3,60,6,3,'#8f535447');
      for(const x of [4,45])box(c,x,-8,5,9,'#864656','#bd7351');
      const outline='#366068',shade='#359990';
      puff(c,2,-26,48,20,5,outline);puff(c,3,-25,46,18,4,shade);
      for (const x of [4,26]){
        puff(c,x,-25,22,16,4,'#96edd3');puff(c,x,-23,22,14,3,'#5ed2be');
        rect(c,x+2,-22,3,7,'#88e2c7');
        rect(c,x+10,-18,2,2,shade);rect(c,x+10,-16,2,1,'#a9f2d8');
      }
      puff(c,2,-12,49,10,3,outline);puff(c,3,-11,47,8,2,shade);
      for(const x of [5,26]){
        puff(c,x,-13,21,8,3,'#39998e');puff(c,x,-13,20,7,3,'#b1f2cd');
        puff(c,x,-11,20,5,2,'#78dbc0');rect(c,x+4,-11,11,1,'#aef5cf');
      }
      for(const x of [0,43]){
        puff(c,x,-17,10,15,4,outline);puff(c,x+1,-16,8,13,3,'#94f7d5');
        puff(c,x+1,-14,8,11,3,'#4fc0ad');rect(c,x+2,-12,2,5,'#7de4c8');
      }
      sprite(c,9,-22,[
        ' oo       oo','oyyoooooooyyo','oyywwwwwyyyo',' oyyyyyyyyyo',
        ' oyyywwyyyo',' oyywwwwyyo',' oyyywwyyyo','oyyyyyyyyyyo','oyoooooooooyo',' o        o'
      ],{o:'#e78342',y:'#ffca51',w:'#fff1ad'});
    });
  }

  function floorboards(c,h,gym) {
    const wood = gym ? ['#f5cdac','#f6cfb4','#f4c6a4','#f5ccaa'] : ['#ffd199','#ffdbab','#fecd93','#ffd7a3'];
    let y=51,j=0;
    while(y<h) {
      const dy=10+Math.floor((y-48)/23);
      rect(c,0,y,W,dy,wood[j%4]);rect(c,0,y,W,1,'#c6815e88');
      rect(c,0,y+1,W,1,'#fff4ba90');
      rect(c,0,y+dy-1,W,1,'#f1a36d55');
      for(let x=5+(j*41)%82;x<W;x+=93+Math.floor(y/7)) {
        const x2=x+Math.round((x-180)/24);
        band(c,y+1,dy-1,x,x+1,x2,x2+1,'#d5815366');
        rect(c,x-14,y+3,10,1,'#fff3be8a');
        rect(c,x+9,y+dy-4,18,1,'#e7965a30');
        rect(c,x+6,y+dy-3,5,1,'#e7965a42');
      }
      y+=dy;j++;
    }
    rect(c,0,51,W,7,'#b75e5526');
    // Project the window onto the floor. Crisp panes soften toward the foreground.
    for(let j=0;j<3;j++){
      const x=52+j*54;
      for(let row=0;row<h-52;row++){
        const f=row/(h-52);
        const left=Math.round(x-f*(57-j*10));
        const width=Math.round(49+f*8);
        rect(c,left,52+row,width,1,row>=33 && row<38?'#fff7cb18':f<.48?'#fff7c765':f<.76?'#fff7b951':'#fff9c635');
        rect(c,left+1,52+row,3,1,'#ffffd42b');
      }
    }
    for(const [x,y] of [[61,111],[148,63],[124,120],[18,144],[170,149],[209,87],[95,192],[49,201]]){
      rect(c,x,y,1,5,'#ffffd9bb');rect(c,x-2,y+2,5,1,'#ffffd9bb');
    }
  }
  function noticeBoard(c,gym) {
    const frame='#a46250';
    if(gym) {
      // Medal rail with a tiny victory cup.
      box(c,225,7,50,4,frame,'#ff9963','#ffe5a3');
      for(const x of [229,246,263]){
        const cloth=x===246?'#ff8279':x===229?'#6acac4':'#9792e9';
        band(c,9,11,x,x+4,x+4,x+8,cloth);band(c,9,11,x+8,x+12,x+4,x+8,cloth);
        puff(c,x,18,12,12,6,'#ac6942');puff(c,x+1,19,10,10,5,'#ffe88d');
        puff(c,x+2,20,8,8,4,x===246?'#ffb42e':x===229?'#a6bcdd':'#ec9164');
        rect(c,x+5,21,2,6,'#ffffd2');rect(c,x+3,23,6,2,'#ffffd2');
      }
    } else {
      puff(c,226,6,50,30,3,'#ab595c38');
      puff(c,225,4,50,30,3,frame);puff(c,226,5,48,28,2,'#ffc078');
      rect(c,227,6,46,26,'#fff2c6');rect(c,228,7,44,24,'#e8a568');
      const note=(x,y,w,h,paper,pin)=>{
        rect(c,x+1,y+1,w,h,'#b5665459');
        rect(c,x,y,w,h,paper);rect(c,x,y,w,1,'#ffffff9e');
        rect(c,x+Math.floor(w/2),y-1,2,2,pin);
        rect(c,x+2,y+3,w-4,1,'#7f416747');
        if (h>7)rect(c,x+2,y+5,w-5,1,'#7f416747');
      };
      note(230,10,13,10,'#fff1a3','#ba5a4f');
      note(245,11,9,7,'#b6f3ea','#47a7b9');
      note(232,22,10,7,'#b9defe','#6f75be');
      note(244,20,13,10,'#ffdbd5','#d8696c');
      rect(c,258,10,12,15,'#fff7e2');rect(c,259,11,10,10,'#86d2fc');
      puff(c,260,12,4,4,2,'#fff397');
      band(c,15,6,267,268,259,269,'#41b28b');
      rect(c,262,8,5,3,'#fff0ab');
      sprite(c,260,25,['  y','  y','yyyyy','  y','  y'],{y:'#ffed6b'});
    }
    // Bear clock with ears and a little amber pendulum.
    around(c,286,4,false,()=>{
      rect(c,9,18,2,7,'#aa6842');
      puff(c,7,22,6,6,3,'#ac6643');puff(c,8,23,4,4,2,'#ffb74c');
      for(const x of [0,13]){
        puff(c,x,0,7,7,3,'#804153');puff(c,x+1,1,5,5,2,'#f9ae58');
        puff(c,x+2,2,3,3,1,'#ffcc96');
      }
      puff(c,1,2,18,19,9,'#89495b');puff(c,2,3,16,17,8,'#ffc366');
      puff(c,3,4,14,15,7,'#fff8dd');
      rect(c,9,5,1,2,'#d39668');rect(c,4,11,1,1,'#d39668');
      rect(c,15,11,1,1,'#d39668');rect(c,9,16,1,1,'#d39668');
      rect(c,9,7,2,6,'#734055');line(c,10,11,13,9,1,'#734055');
      rect(c,9,11,2,2,'#ed635e');
    });
    // Pinned pennants in the quiet gap between the fixtures and the first row.
    const ribbon = ['#ea8178','#ffba46','#65c7b7','#918be4','#ed777e'];
    for(let j=0;j<5;j++){
      const x=226+10*j,y=37+Math.min(j,4-j);
      rect(c,x-1,y,11,1,'#bd754c');
      band(c,y+1,5,x,x+8,x+3,x+5,ribbon[j]);
    }
  }

  function sideWall(c,gym) {
    const wall=gym?'#bed3ec':'#ffcca9';
    rect(c,0,0,33,51,wall);
    band(c,51,37,0,33,0,0,wall);
    band(c,0,27,0,33,0,1,gym?'#acbfe0':'#edaf94');
    rect(c,31,0,2,51,gym?'#84a6ca':'#dc9777');
    // Frame projected onto the receding wall.
    for(let x=4;x<27;x++) {
      const t=35-Math.round((x-4)*.84);
      rect(c,x,t,1,24,'#955258');rect(c,x,t,1,1,'#ffc485');
      if(x===4||x===26)continue;
      rect(c,x,t+2,1,20,'#fff4d3');
      if(x<7||x>23)continue;
      rect(c,x,t+4,1,16,'#ffb674');
      rect(c,x,t+4,1,4,'#f78684');
      if(x>=10 && x<16){
        const n=x===10||x===15?1:0;
        rect(c,x,t+7+n,1,6-2*n,'#fff086');
      }
      const cap=Math.min(6,Math.abs(x-18));
      rect(c,x,t+10+cap,1,10-cap,'#a27da3');
      rect(c,x,t+16-Math.round(Math.sin(x/3)*2),1,4+Math.round(Math.sin(x/3)*2),'#626696');
      rect(c,x,t+20,1,1,'#ffe4b2');
    }
    for(let x=0;x<=32;x++){
      const t=45+Math.round((32-x)*1.17);
      rect(c,x,t,1,7,'#a95f53');rect(c,x,t+1,1,4,'#dd8b62');rect(c,x,t+1,1,1,'#ffca85');
    }
  }

  function gymCorner(c,h) {
    around(c,4,h-6,false,()=>{
      puff(c,0,-3,49,6,3,'#9f494b49');
      // A large fitness ball and rolled mats.
      puff(c,0,-31,31,31,15,'#46678f');puff(c,1,-30,29,29,14,'#4399cb');
      puff(c,2,-30,26,25,12,'#61c9e7');puff(c,5,-28,19,18,9,'#88e5ef');
      puff(c,7,-26,8,5,2,'#d6fafa');rect(c,6,-20,2,2,'#c4fdff');
      for (const y of [-18,-14,-10]) {
        rect(c,3,y,18,1,'#5aaadd');rect(c,7,y+1,17,1,'#b4f4fe');
      }
      for(let k=0;k<2;k++){
        const x=22+k*12,y=-25+k*6;
        puff(c,x,y,13,-y,3,'#615173');
        puff(c,x+1,y+1,11,-y-2,2,k?'#b293f3':'#fe987c');
        rect(c,x+3,y+3,3,-y-6,k?'#d1bafa':'#ffbb96');
        puff(c,x+1,y,11,5,2,k?'#e4cffc':'#ffd0ae');
        rect(c,x+4,y+2,5,1,'#865d87');
        rect(c,x+1,y+10,11,3,'#6f5d8c');rect(c,x+6,y+10,2,3,'#ffebaf');
      }
    });
  }
  function room(c,h,gym) {
    rect(c,0,0,W,51,gym?'#e1f6ff':'#ffedca');
    rect(c,0,0,W,2,gym?'#c7e8f3':'#ffdcad');
    rect(c,0,44,W,8,'#a66251');rect(c,0,45,W,5,'#ed9b6b');rect(c,0,45,W,1,'#ffdb9c');
    floorboards(c,h,gym);
    sideWall(c,gym);
    windowView(c,gym);
    noticeBoard(c,gym);
    shelf(c,gym);
    plant(c,18,110);
    plant(c,341,h-12,true);
    if(gym)gymCorner(c,h);
    else sofa(c,h);
    // Soft round mat, behind the cat and away from the bottom row's names.
    puff(c,283,h-13,47,12,6,'#d7826059');
    puff(c,284,h-15,44,12,6,'#c46968');puff(c,285,h-15,42,11,5,'#fff0bc');
    puff(c,287,h-14,38,9,4,gym?'#98cee7':'#ffa38a');
    puff(c,295,h-10,25,5,2,'#bb605774');
  }

  function dozingCat(c,h,frame,petAge) {
    around(c,290,h-7,false,()=>{
      const ctn={d:'#7c4146',a:'#f59746',h:'#ffbf59',p:'#f88686',s:'#d86535',w:'#fff9dc',m:'#ffdfb0',b:'#513444'};
      const breathe=Math.floor(frame/18)%2;
      const curl=Math.round(1.5*Math.sin(frame*.13));
      line(c,25,-4,31,-4,4,ctn.d);line(c,31,-4,33,-8+curl,4,ctn.d);
      line(c,25,-3,31,-3,2,ctn.a);line(c,32,-3,34,-7+curl,2,ctn.a);
      rect(c,34,-7+curl,2,2,ctn.w);
      sprite(c,10,-12-breathe,[
        '      ddddddddd','    ddhhassahhadd','  ddhhahhssahhhassd',
        ' dahhhahhaahhhhassad','dahhhaahhahhahahsaad','dahhhaahahhaahhhhaad',
        'dahhaahhhhhhhhhhhaad','dwwwwwwwwhhhhhhaaad','dmwwwwwwwwwaaaaaaad',
        ' dmwwwwwwwwmwwmwwmd','  dmmmmmmmddwwwwmd','   ddddddddddddddd'
      ],ctn);
      const happy=petAge<50;
      const bob=happy?2+Math.round(Math.sin(petAge/3)):0;
      sprite(c,0,-15-bob,[
        '   d          d','  dhd        dhd','  dhhddddddddhhd',
        '  dhpahhsshhapad','  dahhhhsshhhhad',' dhhhaahwwhaahhad',' dhhhawwwwwwaahad',
        ' dhbbbhwwwwhbbbhd',' dppwwwwwpwwwwppd',' dwwwwwwbwbwwwwwd',
        '  dwwwwwwwwwwwwd','   dmmwwwwwwmmd','  dwwwwddddwwwwd',
        '  dwwwmd  dmwwwd','   dddd    dddd'
      ],ctn);
      if(happy){
        for(const x of [3,12]){
          rect(c,x,-9-bob,3,2,ctn.a);
          rect(c,x,-8-bob,3,1,ctn.b);
          rect(c,x+1,-9-bob,1,1,ctn.b);
          rect(c,x,-7-bob,3,1,ctn.p);
        }
        for(const [x,start] of [[4,0],[16,7],[10,16]]){
          const t=petAge-start;
          if(t<0||t>33)continue;
          sprite(c,x+Math.round(Math.sin(t/5)*2),-21-Math.floor(t*.58),
            [' rr rr ','rwhhhhh','rhhhhrh',' rhhhr ','  rhr  ','   r   '],{r:'#a14758',w:'#fff5d8',h:start===7?'#ffbc4e':'#ff7b8e'});
        }
      }else if(frame%44<29) {
        const lift=Math.floor(frame%44/8);
        sprite(c,18,-18-lift,['wwww','  w',' w','wwww'],{w:'#fff9e0'});
      }
    });
  }
  function seat(c,i=0) {
    const [,,,shade,fabric,light] = looks[indexOfLook(i)];
    rect(c,11,-14,5,11,ink);
    rect(c,12,-12,2,8,'#8584a1');rect(c,13,-9,1,5,'#cbc7d7');
    rect(c,9,-8,9,3,ink);rect(c,10,-7,6,1,'#595371');
    rect(c,7,-5,13,2,ink);rect(c,5,-4,17,2,ink);
    rect(c,6,-4,14,1,'#69627b');
    for(const x of [4,18]) {
      rect(c,x,-3,5,2,ink);rect(c,x+1,-2,3,2,ink);
      rect(c,x+1,-2,2,1,'#9989a0');
    }
    rect(c,3,-17,21,5,ink);rect(c,5,-18,18,7,ink);
    rect(c,4,-16,19,3,shade);rect(c,6,-13,15,1,shade);
    rect(c,7,-16,16,2,fabric);rect(c,16,-16,6,1,light);
    sprite(c,-1,-30,[
      '  oooooooo  ',
      ' owwwwwwwoo ',
      'owlllllllfoo',
      'owlffflfffso',
      'olfwwlffffso',
      'olfflfffffso',
      'olfffffffsso',
      'olfllfflfsso',
      'olfffffffso ',
      ' olffffsfso ',
      ' olffffsfso ',
      ' olffffsfso ',
      ' olffssssoo ',
      '  osssssoo  ',
      '   oooooo   '
    ],{o:ink,s:shade,f:fabric,l:light,w:'#fffae9'});
    rect(c,1,-16,4,3,ink);rect(c,2,-16,1,2,'#817495');
    rect(c,5,-18,2,4,ink);rect(c,4,-20,9,3,ink);
    rect(c,5,-19,7,1,light);
  }

  function workstationDisplay(c,frame,status,i) {
    const off=status==='offline', awake=status==='working';
    const [,,,,,glow]=looks[i];
    const tick=awake ? Math.floor(frame/5) : 0;
    const mint='#8eefd0', cream='#ffe4b1', sky='#86caff', coral='#fc96a0';
    // Monitor shoe, stem, curved bezel, power light.
    rect(c,43,-23,16,2,'#93564161');rect(c,45,-24,12,2,ink);
    rect(c,46,-24,10,1,'#aba6c0');
    box(c,48,-28,6,5,ink,'#767490');rect(c,49,-26,1,3,'#aeaabe');
    rect(c,40,-42,22,19,ink);rect(c,38,-40,26,15,ink);
    rect(c,39,-41,24,17,ink);rect(c,39,-40,24,15,'#504f6b');
    rect(c,40,-41,22,1,'#ada8bd');rect(c,41,-41,8,1,'#eae4ef');
    rect(c,39,-39,1,7,'#8d8ba9');rect(c,41,-25,20,1,'#656079');
    rect(c,60,-25,1,1,off?'#dba28d':mint);
    rect(c,40,-40,22,14,'#242640');
    rect(c,41,-39,20,12,off?'#3d3e59':'#263756');
    if(off) {
      band(c,-39,12,51,58,42,49,'#484d68');
      return;
    }
    rect(c,41,-39,20,2,'#486390');
    rect(c,42,-39,1,1,coral);rect(c,44,-39,1,1,cream);rect(c,46,-39,1,1,mint);
    if(i===0 || i===6) {
      // Code editor.
      const widths=i===0 ? [13,8,10,6] : [7,11,9,13];
      widths.forEach((n,r)=>{
        const x=42+(r%3)*2,y=-36+r*2;
        rect(c,x,y,3,1,r%2 ? sky : glow);rect(c,x+4,y,n-3,1,r%2 ? mint : cream);
      });
      if(frame%20<13)rect(c,43,-28,3,1,'#fffbe4');
    } else if(i===1 || i===5) {
      // Training load and audio meters.
      const data=i===1?[3,5,4,7,5,8]:[2,4,7,4,6,3];
      data.forEach((h,j)=>{
        const bar=Math.min(8,h+(tick+j)%2), y=i===1?-28-bar:-32-Math.floor(bar/2);
        rect(c,42+3*j,y,2,bar,j===3?cream:j%2?mint:sky);
      });
    } else if(i===2 || i===7) {
      // A real pixel sparkline, with no generated data labels.
      const data=i===2?[6,6,5,5,7,2,8,0,6,5,5,3,5,5,6,6,5,5]:[8,8,7,7,6,6,7,5,4,4,5,4,3,3,1,2,1,0];
      for(const y of [-35,-32,-29])rect(c,42,y,18,1,'#375072');
      for(let j=1;j<data.length;j++)line(c,41+j,-36+data[j-1],42+j,-36+data[j],1,i===2?mint:glow);
      const x=awake ? tick%data.length : 14;
      rect(c,42+x,-36+data[x],2,2,cream);
    } else if(i===3) {
      rect(c,41,-37,20,10,'#89cdf6');rect(c,54,-36,3,3,'#fff5aa');
      rect(c,42,-35,5,1,'#fffbec');rect(c,44,-36,2,1,'#fffbec');
      band(c,-33,6,48,50,41,57,'#526ca4');band(c,-32,5,56,57,49,61,'#529a98');
      rect(c,41,-28,20,1,'#a9df9a');
    } else {
      for(let y=0;y<3;y++)for(let x=0;x<6;x++) {
        rect(c,42+3*x,-36+3*y,2,2,(x+y)%5===0?cream:(x+y)%3===0?mint:'#788eb0');
      }
    }
  }

  function desktopCharm(c,i,frame,status) {
    const [,,,shade,base,light]=looks[i];
    const paint={o:'#714053',s:shade,b:base,l:light,w:'#fffae3',c:'#f39762',d:'#915142',g:'#347263',m:'#70c675',y:'#ffdb62'};
    rect(c,62,-21,9,2,'#ab5c4155');
    if(i===1 || i===4 || i===7) {
      sprite(c,62,-30,[
        '   gg    ',' g gmg gg','gmgmg gmg',' gmmggmg ','  gmgmg  ',
        ' ddddddd ',' dwcccld ','  dcccd  ','  dcbcd  ','   ddd   '
      ],paint);
      if(i===4) sprite(c,64,-32,[' yy ','yccy','yccy',' yy '],paint);
    } else if(i===3 || i===6) {
      sprite(c,62,-28,[
        ' oo  oo ','oloooofo','owllllbo','olololbo','olldllbo',' obbbbo ',' owywbo ','  oooo  '
      ],{...paint,f:light});
    } else {
      sprite(c,62,-27,[
        ' ooooo   ','owdddw oo','olwwwlo o','olbyblo o','olbbbloo ',' obbbo   ','  ooo    '
      ],paint);
      if(status!=='offline' && frame%40<26) {
        const y=-29-Math.floor(frame%40/8);
        rect(c,65,y,1,2,'#fffdf6db');rect(c,66,y-1,1,1,'#fffdf6c2');
      }
    }
  }

  function desk(c,frame,status,variant) {
    const i=indexOfLook(variant);
    const edge='#724345',honey='#ea995d',wood='#ffcd85',cream='#fff1bc';
    for (const [x,y] of [[34,-5],[68,-5],[28,0],[62,0]]) {
      box(c,x,-17,4,17+y,'#543848','#ad6151');
      rect(c,x+1,-13,1,11+y,honey);rect(c,x+1,-2+y,2,1,'#6c4951');
    }
    // Rounded maple top, bevel and narrow front lip. The wrist lands on the near keys.
    rect(c,30,-14,32,5,'#96514a');rect(c,32,-12,28,2,'#c2734b');
    band(c,-25,14,38,77,26,65,edge);band(c,-24,12,37,78,27,66,edge);
    band(c,-23,11,70,77,60,66,honey);
    band(c,-24,9,38,76,27,65,wood);
    band(c,-24,9,42,58,31,47,cream);
    band(c,-24,9,61,69,50,58,'#ffdf9f');
    rect(c,39,-24,36,1,'#fff1bd');
    rect(c,25,-16,41,4,edge);rect(c,26,-17,39,6,edge);
    rect(c,26,-16,39,3,honey);rect(c,27,-17,37,1,'#ffe4a1');
    rect(c,27,-16,37,1,'#fff2b8');rect(c,27,-15,34,1,'#ffb568');
    rect(c,28,-14,8,1,'#ffc079');rect(c,50,-14,5,1,'#ffc079');
    rect(c,63,-15,2,2,'#cc764c');rect(c,28,-12,35,1,'#b56045');
    workstationDisplay(c,frame,status,i);
    // Porcelain key caps and a matching mouse.
    band(c,-21,5,36,51,32,47,'#965c55');band(c,-21,4,36,50,33,47,'#fffaf0');
    for(let j=0;j<6;j++)rect(c,36+2*j,-20,1,1,'#b6a7ba');
    rect(c,36,-18,6,1,'#cac0d1');rect(c,44,-18,2,1,looks[i][4]);
    rect(c,53,-19,6,2,'#b67856');rect(c,54,-20,4,3,'#8e6261');
    rect(c,54,-20,4,2,'#fffdf1');rect(c,55,-20,1,1,'#ada4be');
    desktopCharm(c,i,frame,status);
  }
  function limbs(c,x,y,u,v,sx,sy,base,shine,w=4) {
    const k=Math.floor(w/2);
    for(const [pad,color] of [[1,ink],[0,base]]) {
      line(c,x-k-pad,y-k-pad,u-k-pad,v-k-pad,w+pad*2,color);
      line(c,u-k-pad,v-k-pad,sx-k-pad,sy-k-pad,w+pad*2,color);
    }
    line(c,x-1,y-1,u-1,v-1,1,shine);
  }
  function office(c,i,frame,status,blink,photo,away=false) {
    const [,,,shade,shirt,shine,,skin] = looks[i];
    const key = status==='working' ? (frame%4<2?1:0) : (frame%32<2?1:0);
    rect(c,3,-3,62,3,'#77403844');
    rect(c,11,-5,61,3,'#77403826');
    rect(c,0,-1,28,2,'#85493a22');
    rect(c,26,-1,48,2,'#85493a22');
    seat(c,i);
    if(away) {
      desk(c,frame,status,i);
      return;
    }
    limbs(c,17,-17,24,-15,24,-5,'#454061','#78718c');
    rect(c,22,-4,7,3,ink);rect(c,23,-5,4,2,shade);
    rect(c,23,-2,6,1,'#ede2cc');
    rect(c,12,-16,10,2,'#49476b');
    around(c,9,-42,false,()=>torso(c,i));
    desk(c,frame,status,i);
    rect(c,21,-23,5,4,shade);
    limbs(c,15,-21,17,-17,28,-18+key,shirt,shine);
    rect(c,26,-20+key,4,4,shade);
    box(c,28,-20+key,7,4,ink,skin);
    rect(c,28,-19+key,1,2,skin);
    const bob = status==='working' ? key : (frame%35>29?1:0);
    around(c,9,-42+bob,false,()=>personHead(c,i,blink,photo,frame%97>=91&&status!=='offline'));
  }
  function personHead(c,i,blink,photo,happy=false) {
    if(photo && photo.naturalWidth && photo.complete) {
      const n=Math.min(photo.naturalWidth,photo.naturalHeight);
      box(c,0,-1,19,19,ink,looks[i][6]);
      c.drawImage(photo,(photo.naturalWidth-n)/2,(photo.naturalHeight-n)/2,n,n,1,0,17,17);
    } else head(c,i,blink,happy);
  }

  // Right-facing poses. Coordinates are relative to the midpoint of the soles.
  // Contact, compression, passing and lift: opposite feet are half a cycle apart.
  const footCycle=[
    [7,0,5,-8], [5,0,4,-8], [2,0,3,-8], [0,0,2,-8], [-2,0,1,-8], [-5,0,-1,-8],
    [-7,0,-2,-8], [-8,-2,-1,-9], [-6,-4,0,-10], [-2,-4,3,-10], [2,-3,5,-10], [6,-2,6,-9]
  ];
  function sneaker(c,x,y,color,light) {
    sprite(c,x-4,y-6,[
      '  oooo   ',' owwwoo  ',' occcloo ',' ocwcccwo','owwwwwwwo',' ooooooo '
    ],{o:ink,c:color,l:light,w:'#fffee8'});
  }
  function mitten(c,x,y,skin,blush,raised=false) {
    const palette={d:ink,h:'#fff0c4',s:skin,p:blush};
    if(raised) sprite(c,x-3,y-4,[
      '  d dd ',' dhdhsd','dshsssd','dsssssd','dsssspd',' dssppd','  ddd '
    ],palette);
    else sprite(c,x-2,y-2,[' ddd ','dhssd','dsssd','dsppd',' ddd '],palette);
  }
  function taskFolder(c) {
    // A page, a golden tab and a wax seal, all visible at the exchange point.
    sprite(c,10,-26,[
      '   oooooo   ','   owwwowo  ','   owwwoooo ',' ooowwwwwwo ',
      'oyyowggggwo ','oyyowwwwwwo ','oyoooooooooo','ooyyyyyyyyyo',
      'ooyhhrryyyyo',' oyyrrrryyo ',' oyyyrryyyo ',' oaaaaaaaao ','  oooooooo  '
    ],{o:'#814553',y:'#ffcc57',a:'#f98c50',w:'#fffef1',g:'#67c6b9',h:'#fffaaf',r:'#e5555c'});
  }
  function walker(c,i,frame,blink,photo,pose='walk') {
    const [,,,shade,shirt,shine,,skin,blush]=looks[i];
    const walk=pose==='walk', cheer=pose==='cheer', wave=pose==='wave';
    const exchange=pose==='give'||pose==='receive';
    const t=Math.floor(frame), step=(t%12+12)%12;
    const lift=cheer?Math.max(0,Math.round(Math.sin(step*Math.PI/6)*3)):0;
    const bounce=walk?[0,1,0,-1,-1,0][step%6]:exchange?0:Math.round(Math.sin(t*.24)*.6);
    const y=-37+bounce-lift;
    const lean=walk||exchange?1:0;
    const grin=cheer || wave&&step<7 || pose==='receive'&&step>8;
    puff(c,-12,-2,25,4,2,'#79445334');puff(c,-9,-2,19,3,1,'#66345042');
    for(const side of [1,-1]) {
      const [fx,fy,kx,ky]=walk?footCycle[(step+(side===1?6:0))%12]:[side*(4+lift),-lift,side*4,-8-lift];
      const back=side>0;
      limbs(c,side*3,y+25,kx,ky,fx,fy-3,back?'#393253':'#524b76',back?'#645982':'#938db5',3);
      sneaker(c,fx,fy,back?shade:shirt,shine);
    }
    const swing=walk?Math.round(Math.cos(step*Math.PI/6)*7):0;
    function arm(back) {
      const side=back?1:-1;
      const base=back?shade:shirt, light=back?shirt:shine;
      let elbow=side*9, ey=y+23, x=side*9, handY=y+28;
      const up=cheer||wave&&!back;
      if(up) {
        const sway=wave?Math.round(Math.sin(step*Math.PI/3)*2):0;
        elbow=side*12;ey=y+19; x=side*(16+sway); handY=y+12+Math.abs(sway)-lift;
      } else if(exchange) {
        elbow=back?10:0;ey=y+24;
        x=back?15:(pose==='receive'?11:10);handY=back?-16:-14;
      } else if(walk) {
        elbow=side*7+Math.round(side*swing*.6);
        x=side*6+side*swing+2;handY=y+27-Math.round(Math.abs(swing)*.6);
      }
      limbs(c,side*6+lean,y+19,elbow,ey,x,handY,base,light,3);
      const cx=Math.round(x+(elbow-x)*.33), cy=Math.round(handY+(ey-handY)*.33);
      rect(c,cx-1,cy-1,3,2,light);
      mitten(c,x,handY,skin,blush,up);
    }
    arm(true);
    around(c,-9+lean,y,false,()=>{
      torso(c,i);
      rect(c,4,26,11,1,shade);rect(c,10,25,2,1,shine);
      rect(c,13,21,3,3,'#fffbe7');rect(c,14,22,2,1,'#ff9868');
    });
    const nod=(wave||exchange)&&step>6&&step<10?1:0;
    around(c,-9+lean,y+nod,false,()=>personHead(c,i,blink,photo,grin));
    if(pose==='give')taskFolder(c);
    arm(false);
    if(cheer) {
      for(const side of [-1,1]) {
        const x=side*16;
        sparkle(c,x,y+3+(side<0?4:0),'#fffbd5');
        rect(c,x+side*2,y+7,2,2,side>0?'#ff9161':'#ffdc5c');
      }
    }
  }

  function trainerShoe(c,x,y,color) {
    sneaker(c,x,y+1,color,'#ffcb91');
  }
  function weight(c,x,y,color) {
    rect(c,x-7,y-1,15,3,ink);rect(c,x-5,y,11,1,'#d4e5f6');
    for(const a of [-6,4]) {
      puff(c,x+a-1,y-4,5,9,2,ink);puff(c,x+a,y-3,3,7,1,color);
      rect(c,x+a,y-2,1,4,'#ffffff62');rect(c,x+a+1,y-3,1,1,'#fff8cc');
    }
  }
  function steel(c,x,y,w,h) {
    puff(c,x,y,w,h,1,'#352c50');
    rect(c,x+1,y+1,w-2,h-2,'#747eaa');
    if(h>4)rect(c,x+1,y+1,1,h-3,'#b9d1ee');
    if(w>6)rect(c,x+2,y+1,w-4,1,'#dceeff');
    if(w>9&&h>4) {
      rect(c,x+2,y+h-2,w-4,1,'#54567c');
      rect(c,x+2,y+2,1,1,'#fff4c5');rect(c,x+w-3,y+2,1,1,'#fff4c5');
    }
  }
  function gymStation(c,i,frame,status,blink,photo,station,away=false) {
    const [,,,shade,shirt,shine,,skin,blush] = looks[i];
    const move=away?0:status==='working'?1:status==='idle'?.5:0;
    const phase=frame*.27;
    const u=(1+Math.sin(phase))*move*.5;
    const style=station%4;
    const colors=['#399e9c','#a083dd','#ed795b','#479ccd'];
    band(c,-8,10,13,71,3,61,'#78545366');
    band(c,-10,10,11,69,1,59,'#554555');
    band(c,-9,8,11,66,3,58,colors[style]);
    band(c,-8,6,14,63,8,57,'#fff2cd41');
    for(const x of [9,12,15])line(c,x,-3,x+4,-7,1,'#fffbce8a');
    if(style===0) { // Treadmill
      steel(c,7,-8,61,6);puff(c,10,-7,50,4,2,'#444366');
      for(let j=0;j<5;j++)rect(c,19+j*9-(move?Math.floor(frame)%9:0),-6,4,1,'#898da9');
      rect(c,10,-8,48,1,'#bebfde');rect(c,59,-6,6,2,'#56d9cb');
      line(c,60,-9,55,-37,5,ink);line(c,61,-8,56,-37,3,'#747caa');
      line(c,61,-10,56,-36,1,'#c3dff8');
      puff(c,56,-12,11,6,2,ink);puff(c,57,-11,9,4,1,'#9399bd');
      rect(c,59,-10,6,1,'#fff5bb');
      steel(c,48,-41,18,12);rect(c,50,-39,14,6,'#244862');
      if(away||status==='offline') {
        rect(c,52,-36,8,1,'#75badd');rect(c,63,-36,1,1,'#8cf6d9');
      }else{
        sprite(c,51,-38,['  g    rr rr',' g g  rrrrrr','gg g   rrrr ','    gg  rr  '],{g:'#75f6cb',r:'#ff837e'});
        rect(c,51+Math.floor(frame/3)%6,-34,1,1,'#fffce8');
      }
      rect(c,51,-32,4,1,'#7bfbd2');rect(c,56,-32,4,1,'#ffdb70');rect(c,61,-32,3,1,'#ff766d');
      steel(c,42,-30,18,3);rect(c,43,-29,7,1,'#56d9cb');
      if(away)return;
      const step=Math.round(Math.sin(phase*1.5+.8)*10*move);
      const bob=Math.round(Math.abs(step)*.22);
      for(const side of [1,-1]) {
        const stride=side*step;
        const knee=33+Math.round(stride*.76),foot=29+Math.round(stride*1.36)+side*3;
        const lift=Math.round(Math.max(0,-side*Math.cos(phase*1.5+.8))*6*move);
        const fy=-9-lift;
        limbs(c,29+side*2,-22-bob,knee,-16-Math.max(0,Math.round(stride*.36)),foot,fy-2,'#403858','#767091',3);
        trainerShoe(c,foot,fy,side===1?shade:shirt);
      }
      const reach=44-Math.round(step*.55);
      limbs(c,35,-27-bob,reach-5,-21-bob,reach,-27-bob,shade,shirt,3);
      mitten(c,reach,-27-bob,skin,blush);
      around(c,22,-47-bob,false,()=>{
        torso(c,i);personHead(c,i,blink,photo);
        const swing=Math.round(step*.78);
        limbs(c,7,20,4+swing,26,10+swing,24-Math.round(swing*.72),shirt,shine,3);
        mitten(c,10+swing,24-Math.round(swing*.72),skin,blush);
      });
    } else if(style===1) { // Squat rack
      steel(c,10,-4,52,4);
      for(const x of [13,54]) {
        steel(c,x,-48,5,45);
        for(let j=0;j<7;j++)rect(c,x+2,-42+j*5,1,2,ink);
        steel(c,x-2,-8,9,5);
        steel(c,x-2,-29,9,3);
        rect(c,x-1,-7,6,1,'#ae93e9');
      }
      steel(c,11,-49,50,4);rect(c,24,-48,23,1,'#e1d6bc');
      const squat=Math.round(u*9), px=33-Math.floor(squat/2), py=-45+squat;
      if(!away) {
        for(const side of [-1,1]) {
          const dx=34+side*6;
          limbs(c,px,py+25,dx+Math.floor(squat*.6),py+31,dx,-6,'#4a425f','#716e88');
          trainerShoe(c,dx,-3,shirt);
        }
        around(c,px-8,py,false,()=>{torso(c,i);personHead(c,i,blink,photo);});
        for(const side of [-1,1])limbs(c,px+side*4,py+20,px+side*8,py+23,px+side*10,py+18,shirt,shine,3);
      }
      steel(c,7,py+15,59,3);
      for(const x of [15,54]) {
        puff(c,x-3,py+9,7,15,2,ink);
        puff(c,x-2,py+10,5,13,2,'#cf4567');rect(c,x,py+11,2,9,'#ff846e');
        rect(c,x-1,py+10,3,1,'#ffdbad');
        rect(c,x-1,py+11,1,10,'#ee5a69');
      }
      if(!away)for(const side of [-1,1])mitten(c,px+side*10,py+16,skin,blush);
    } else if(style===2) { // Dumbbell press
      rect(c,11,-6,52,2,'#39324347');
      steel(c,3,-19,17,3);steel(c,4,-16,3,12);steel(c,16,-16,3,12);
      steel(c,3,-7,17,3);
      weight(c,11,-24,'#72cbe6');weight(c,11,-12,'#ae95f6');
      if(away) {
        weight(c,33,-6,'#5dc7c4');weight(c,51,-6,'#5dc7c4');
        return;
      }
      for(const side of [-1,1]) {
        limbs(c,44,-20,44+side*5,-13,44+side*7,-5,'#41425b','#696782');
        trainerShoe(c,44+side*7,-3,shirt);
        const h=-26-Math.round(u*16),hand=44+side*17;
        limbs(c,44+side*6,-26,44+side*14,-21-Math.round(u*11),hand,h,shirt,shine,3);
        weight(c,hand,h,'#5dc7c4');
        mitten(c,hand,h,skin,blush);
      }
      around(c,35,-45,false,()=>{torso(c,i);personHead(c,i,blink,photo);});
    } else { // Seated cable row
      steel(c,8,-14,29,5);steel(c,12,-9,4,7);steel(c,30,-9,4,7);
      puff(c,7,-17,31,5,2,ink);puff(c,8,-16,29,3,1,'#478ecc');
      rect(c,10,-16,24,1,'#87def3');
      steel(c,54,-39,13,37);steel(c,50,-5,20,4);
      rect(c,57,-36,7,27,'#3f4464');rect(c,60,-36,1,27,'#b8e2e8');
      for(let j=0;j<5;j++) {
        const y=-9-j*4-Math.round(u*7);
        steel(c,55,y,11,4);rect(c,58,y+1,4,1,j===3?'#ffd467':'#89dfee');
      }
      puff(c,51,-24,8,8,4,ink);puff(c,52,-23,6,6,3,'#9db3d1');
      rect(c,54,-21,2,2,'#413758');
      const reach=Math.round(u*9),grip=away?47:36-reach;
      if(!away) {
        limbs(c,19,-16,33,-16,43,-5,'#41425b','#767191');
        trainerShoe(c,43,-3,shirt);
        around(c,12-Math.round(reach/3),-41,false,()=>{torso(c,i);personHead(c,i,blink,photo);});
      }
      rect(c,grip,-20,55-grip,1,ink);
      steel(c,grip-2,-25,4,11);
      rect(c,grip-1,-23,2,7,'#54c8d9');
      if(!away) {
        limbs(c,16,-21,24-reach,-18,grip,-20,shirt,shine);
        mitten(c,grip,-20,skin,blush);
      }
    }
  }
  function signal(c,status,frame) {
    const lift = frame%20>10?1:0;
    if(status==='review') {
      sprite(c,-5,-55-lift,[
        '   dddddd','  dlyyyyyd',' dlyyydyyyd',' dlyyydyyyd',' dyyyydyyyd',' dyyyydyyyd',
        ' dyyyyyyyyd','  dyyydyyd','   ddyydd','     dyyd','       dd'
      ],{d:'#503741',l:'#fff6ab',y:'#ffd34e'});
    } else if(status==='working') {
      sprite(c,-3,-50-lift,['  ddd',' dlppd','dllpppd',' dppsd','  dsd','   d'],
        {d:'#453665',p:'#a590f0',s:'#7651bc',l:'#eee8ff'});
    } else if(status==='break') {
      sprite(c,-2,-51-lift,['wwwww','   ww','  ww',' ww','wwwww'],{w:'#676599'});
    }
  }
  const artCss = [
    '.pixel-stage{position:relative}.pixel-stage button.pixel-zoom{padding:5px;display:grid;place-items:center;position:absolute;left:7px;top:7px;width:27px;height:27px;min-height:0;background:#fffaf1ef;color:#633f54;border:1px solid #6741564d;box-shadow:0 2px 0 #67415647;border-radius:7px;cursor:zoom-in}.pixel-zoom svg{width:15px;height:15px}',
    'dialog.pixel-viewer{width:min(96vw,1160px);max-width:96vw;max-height:96dvh;border:0;border-radius:18px;background:#fffaf0;padding:0;overflow:hidden;margin:auto;box-shadow:0 18px 80px #271b4066}.pixel-viewer::backdrop{background:#221539a6}.pixel-pan{overflow:auto;overscroll-behavior:contain;max-height:calc(96dvh - 54px);position:relative}.pixel-pan .studio-art-room{min-width:720px}.pixel-title{display:flex;align-items:center;justify-content:space-between;height:54px;padding:0 17px;color:#553957}.pixel-title button{background:#5e50a4;color:#fff;border:0;border-radius:9px;padding:7px 13px;cursor:pointer}',
    '.studio-art-room{width:100%;position:relative;isolation:isolate;overflow:hidden;line-height:1;background:#f5d0a6}',
    '.studio-art-room canvas{display:block;position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated}',
    '.studio-art-room button.studio-seat{box-sizing:border-box;position:absolute;display:flex;align-items:flex-end;justify-content:center;overflow:visible;cursor:pointer;touch-action:manipulation;user-select:none;margin:0;padding:0;min-width:0;min-height:0;background:transparent;color:#2f2731;border:0;outline-offset:1px;box-shadow:none;transform:none;font-family:inherit;border-radius:8px}',
    '.studio-art-room .studio-name{display:flex;align-items:center;justify-content:center;gap:.38em;background:#fffcf0;border:1px solid #b06b514f;color:#312832;font-weight:650;line-height:1.28;white-space:nowrap;max-width:94%;border-radius:.34em;box-shadow:0 2px 0 #97503947;padding:.19em .53em;transition:background .13s,transform .13s;pointer-events:none}',
    '.studio-art-room .studio-name span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.studio-art-room .studio-name i{display:block;flex:0 0 .53em;width:.53em;height:.53em;border-radius:1px;background:var(--indicator)}',
    '.studio-art-room .studio-seat:hover .studio-name{transform:translateY(-2px);border-color:#7361b4}',
    '.studio-art-room .studio-seat[aria-pressed=true] .studio-name{background:#4f417f;color:white;border-color:#493b74;box-shadow:0 2px 2px #6a3c4040}',
    '.studio-art-room .studio-seat[aria-pressed=true] i{outline:1px solid #ffffff70}',
    '.studio-art-room .studio-seat:focus-visible{outline:2px solid #6a55cd}'
  ].join('\n');

  function arrangement(n) {
    if(n<=3) return [n];
    if(n===4) return [2,2];
    if(n<7) return [3,n-3];
    return [3,3,n-6];
  }
  // Preserve the second tap when the host immediately remounts on selection.
  let lastTap = null;
  const lastFrame = {gym:0, office:0};
  const equipmentState=new Map(), previewPhotos=new WeakMap();
  function equipment(canvas,member,state,frame) {
    const c=canvas.getContext('2d');
    c.imageSmoothingEnabled=false;
    rect(c,0,0,112,84,'#f7eaff');rect(c,0,0,112,42,'#e8e4ff');
    box(c,11,0,90,37,'#af91cd','#fff8e5','#fff');
    rect(c,13,0,86,33,'#bdecff');rect(c,13,20,86,13,'#91d3f1');
    for(const [x,y] of [[19,8],[72,14],[46,5]]){
      puff(c,x,y,19,4,2,'#ffffee');puff(c,x+4,y-3,8,6,3,'#ffffee');
    }
    for(let x=14;x<98;x+=7)rect(c,x,25-(x*13%7),6,8+(x*13%7),'#7eb4d9');
    for(const x of [36,73])rect(c,x,0,2,33,'#fff8e5');
    rect(c,0,42,112,42,'#ffdaa9');rect(c,0,40,112,3,'#d79781');
    for(let y=52;y<84;y+=12){
      rect(c,0,y,112,1,'#f2b88e');rect(c,0,y+1,112,1,'#fff2bf');
    }
    sparkle(c,15,33,'#fff9cb');sparkle(c,93,47,'#fff9cb');
    const i=indexOfLook(member.look);
    let photo=previewPhotos.get(canvas);
    if(!photo&&/^data:image\/(png|webp);base64,/i.test(member.avatar||'')){
      photo=new Image();photo.src=member.avatar;previewPhotos.set(canvas,photo);
      photo.onload=()=>{if(canvas.isConnected&&frame===0)equipment(canvas,member,state,frame);};
    }
    const f=state.running?Math.floor(frame*[0,.82,1.15,1.55][state.level]):0;
    around(c,18,74,false,()=>gymStation(c,i,f,state.running?'working':'stopped',f%50===49,photo,state.station));
  }
  function scene(container,{agents=[],selectedId,paused=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,mode='office',onSelect,onOpen,closeOnSelect=false,onNotice,onRoom,onEquipment,ambient=true}={}) {
    const gym=mode==='gym', members=agents.slice(0,8);
    let compact=container.clientWidth<520, zoomed=false;
    const root=document.createElement('div');
    const viewport=document.createElement('div');
    const zoom=document.createElement('button');
    const popup=document.createElement('dialog');
    const close=document.createElement('button');
    const crop=document.createElement('div');
    const bar=document.createElement('div');
    const title=document.createElement('strong');
    viewport.className='pixel-stage';
    zoom.type=close.type='button';
    zoom.className='pixel-zoom';
    zoom.title='放大场景';
    zoom.setAttribute('aria-label',zoom.title);
    zoom.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4" stroke="currentColor" stroke-width="2" fill="none"/></svg>';
    popup.className='pixel-viewer';
    popup.setAttribute('aria-label','放大的工作场景');
    bar.className='pixel-title';
    title.textContent=gym?'健身房':'办公室';
    close.textContent='收起场景 ×';
    crop.className='pixel-pan';
    bar.append(title,close);popup.append(bar,crop);
    viewport.append(root,zoom);container.replaceChildren(viewport,popup);
    let control,worker;
    const rebuild=()=>{
      const replay=control?.life.meeting?.event;
      control?.destroy();
      const layout=compact&&!zoomed;
      control=mount(root,layout);
      if(worker)control.setWorker(worker);
      if(replay&&!replay.ambient)control.play(replay);
    };
    function collapse(){
      if(!zoomed)return;
      zoomed=false;
      popup.close();
      viewport.prepend(root);
      rebuild();
    }
    close.addEventListener('click',collapse);
    popup.addEventListener('cancel',e=>{e.preventDefault();collapse();});
    popup.addEventListener('click',e=>{if(e.target===popup)collapse();});
    zoom.addEventListener('click',()=>{
      zoomed=true;
      // Reserve the original space when moving the scene into the dialog.
      viewport.style.height=viewport.offsetHeight+'px';
      crop.append(root);popup.showModal();rebuild();
      const chosen=root.querySelector('[aria-pressed=true]');
      crop.scrollLeft=chosen ? chosen.offsetLeft+(chosen.offsetWidth-crop.clientWidth)/2 : 0;
      crop.scrollTop=chosen ? chosen.offsetTop+(chosen.offsetHeight-crop.clientHeight)/2 : 0;
    });
    const watch=new ResizeObserver(()=>{
      const next=container.clientWidth<520;
      if(compact!==next && container.clientWidth>0){
        compact=next;
        if(!zoomed)rebuild();
      }
    });
    watch.observe(container);rebuild();
    const dispose=()=>{watch.disconnect();control?.destroy();popup.close();popup.remove();viewport.remove();};
    return Object.assign(dispose,{
      play:e=>control.play(e),say:(...args)=>control.say(...args),
      celebrate:(id,title)=>control.life.celebrate(id,title),
      deliver:(id,title)=>control.life.deliver(id,title),
      stroll:id=>control.stroll(id),gear:id=>control.adjust(id),
      setAmbient:v=>{ambient=v;control.life.setAmbient(v);},
      setWorker:id=>{worker=id;control.setWorker(id);},
      pause:v=>{paused=v;control.pause(v);},
      select:id=>{
        selectedId=id;
        for(const [k,button] of [...root.querySelectorAll('.studio-seat')].entries())button.setAttribute('aria-pressed',String(members[k]?.id===id));
        if(paused)control.redraw();
      }
    });

    function mount(root,narrow) {
      if(!zoomed)viewport.style.removeProperty('height');
      // A phone gets two larger desks per row. Keep side walls and furniture
      // intact by removing one section of the window, not scaling the sprites.
      const width=narrow?264:W;
      const rows=narrow?Array.from({length:Math.ceil(members.length/2)},(_,r)=>Math.min(2,members.length-2*r)):arrangement(members.length);
      const h=(narrow?102:98)+Math.max(0,rows.length-1)*78+72;
      root.className='studio-art-room';
      root.style.aspectRatio=width+' / '+h;
      const style=document.createElement('style');
      style.textContent=artCss;
      const c=surface(width,h);
      c.canvas.setAttribute('aria-hidden','true');
      root.replaceChildren(style,c.canvas);
      const layer=surface(W,h);
      room(layer,h,gym);
      const seats=[];
      const track = gym ? 'gym' : 'office';
      let cursor=0,dead=false,timer,frame=lastFrame[track];
      rows.forEach((count,r)=>{
        const centers = narrow ? (count===2?[76,188]:[132]) : count===3 ? [82,180,278] : count===2 ? [118,241] : [180];
        const y=(narrow?102:98)+r*78;
        centers.forEach((x,j)=>{
          if(!count) return;
          const k=cursor++, member=members[k], id=member.id;
          const i=indexOfLook(member.look,k);
          const status=Object.prototype.hasOwnProperty.call(states,member.status)?member.status:'idle';
          const [label,color]=states[status];
          const flip=count>1 && j===count-1;
          const card=document.createElement('button');
          card.type='button';card.className='studio-seat';
          card.title=member.name+' · '+label+' · 双击查看详情';
          card.setAttribute('aria-label',member.name+'，'+label);
          card.setAttribute('aria-pressed',String(selectedId===id));
          card.style.left=(x-43)*100/width+'%';card.style.width=86*100/width+'%';
          card.style.top=(y-56)*100/h+'%';card.style.height=71*100/h+'%';
          const tag=document.createElement('span');
          tag.className='studio-name';
          tag.style.setProperty('--indicator',color);
          const text=document.createElement('span');
          text.textContent=member.name;
          tag.append(document.createElement('i'),text);card.appendChild(tag);
          card.addEventListener('click',e=>{
            const now=performance.now();
            if(seats[k].suppressUntil>now)return;
            const double=lastTap && lastTap.id===id && now-lastTap.at<390;
            if(onOpen && (double || e.detail>1 || (e.detail===0 && card.getAttribute('aria-pressed')==='true'))) {
              lastTap=null;selectedId=id;collapse();onOpen(id);return;
            }
            lastTap={id,at:now};selectedId=id;
            for(const seat of seats)seat.card.setAttribute('aria-pressed',String(card===seat.card));
            if(closeOnSelect&&zoomed)collapse();
            else if(paused)paint(frame);
            if(onSelect) onSelect(id);
          });
          root.appendChild(card);
          let photo;
          if(/^data:image\/(png|webp);base64,/i.test(member.avatar||'')) {
            photo=new Image();photo.onload=()=>paint(frame);photo.src=member.avatar;
          }
          seats.push({id,member,x,y,k,i,status,flip,tag,card,photo});
        });
      });
      const life=window.StudioLife.create({seats,width,height:h,gym,ambient});
      const bubble=document.createElement('button');
      bubble.type='button';
      bubble.className='room-words';
      bubble.hidden=true;
      bubble.setAttribute('aria-live','polite');
      const speaker=document.createElement('b'), words=document.createElement('span');
      bubble.append(speaker,words);root.append(bubble);
      bubble.onclick=()=>{
        const id=life.speech?.roomId;
        if(id&&onRoom){collapse();onRoom(id);}
      };
      const seatOf=id=>seats.find(s=>s.id===id);
      const selected=()=>seatOf(selectedId)||seats[0];
      function announce(text){
        if(onNotice)onNotice(text);
        else if(selected())life.say(selected().id,text,46,'ambient');
      }
      function position(seat,actor){
        const {card,x,y}=seat,away=actor.away;
        const w=away?36:86;
        const px=away?Math.round(actor.x):x,py=away?Math.round(actor.y):y;
        card.style.left=(px-w/2)*100/width+'%';
        card.style.width=w*100/width+'%';
        card.style.top=(py-56)*100/h+'%';
        card.dataset.away=String(away);
        const hidden=life.members.some(a=>a!==actor&&a.away&&Math.abs(a.x-px)<29&&a.y>py&&a.y-py<59);
        seat.tag.style.visibility=hidden?'hidden':'';
        if(away){
          card.style.zIndex=String(5+Math.floor(py/h*2));
          card.title=seat.member.name+' · '+({walk:'走动中',wave:'打招呼',give:'交接中',receive:'接收中',cheer:'庆祝'}[actor.pose]||'站立');
        }else{
          card.style.removeProperty('z-index');
          card.title=seat.originalTitle;
        }
      }
      let prevSpeech;
      function speech(){
        const s=life.speech;
        if(!s){bubble.hidden=true;prevSpeech=null;return;}
        const a=life.byId(s.id),seat=seatOf(s.id);
        if(s!==prevSpeech){
          prevSpeech=s;
          const name=seat.member.name;
          const label=s.style==='handoff'?'交接':s.style==='exchange'?'交流':s.style==='gear'?'器械':s.style==='success'?'任务完成':'消息';
          bubble.dataset.type=s.style;
          bubble.dataset.link=String(!!s.roomId&&!!onRoom);
          speaker.textContent=name+' · '+label;
          words.textContent=s.text;
          bubble.title=name+' · '+s.text;
          bubble.hidden=false;
          bubble.tabIndex=s.roomId&&onRoom?0:-1;
        }
        const x=a.away?a.x:a.home.x, y=a.away?a.y:seat.y;
        const dx=root.clientWidth*x/width,dy=root.clientHeight*(y-52)/h;
        const left=Math.max(5,Math.min(root.clientWidth-bubble.offsetWidth-5,dx-bubble.offsetWidth/2));
        bubble.style.left=Math.round(left)+'px';
        bubble.style.setProperty('--tail',Math.max(13,Math.min(dx-left,bubble.offsetWidth-13))+'px');
        const below=dy-bubble.offsetHeight<10;
        bubble.dataset.side=below?'below':'above';
        bubble.style.top=Math.round(below?root.clientHeight*(y+16)/h+9:dy-bubble.offsetHeight-9)+'px';
      }
      let gearDispose, pin, pettedAt=-100;
      const pet=document.createElement('button');
      pet.className='room-cat';
      pet.type='button';
      pet.title='摸摸小猫';
      pet.setAttribute('aria-label',pet.title);
      pet.style.left=(width-77)*100/width+'%';
      pet.style.width=47*100/width+'%';
      pet.style.height=27*100/h+'%';
      pet.onclick=()=>{
        if(paused){announce('请先继续动画，再摸摸小猫。');return;}
        pettedAt=life.tick;
      };
      root.append(pet);
      const gearFor=seat=>equipmentState.get(seat.id)||{station:seat.k%4,running:true,level:1};
      const gearLabel=seat=>{
        const g=gearFor(seat);
        const name=seat.member.name+' · '+StudioLife.stationNames[g.station]+' · '+g.level+' 档'+(g.running?'':' · 已停止');
        seat.gear.title='调整器械 · '+name;
        seat.gear.setAttribute('aria-label','调整器械 · '+name);
        seat.gear.dataset.stopped=String(!g.running);
      };
      function adjust(id){
        const seat=seatOf(id);
        if(!gym||!seat)return;
        const {member}=seat;
        if(['offline','break'].includes(seat.status)){announce('该成员暂不在岗');return;}
        gearDispose=window.StudioEquipment.open({host:root,member,station:seat.k%4,state:gearFor(seat),paused,
          onChange:state=>{
            if(dead)return;
            equipmentState.set(id,state);
            selectedId=id;
            for(const s of seats)s.card.setAttribute('aria-pressed',String(s===seat));
            life.home(id);
            gearLabel(seat);
            const note=StudioLife.stationNames[state.station]+(state.running?' · 第 '+state.level+' 档':' · 已停止');
            if(!life.meeting)life.say(id,note,46,'gear');
            onEquipment?.(id,state);
            paint(frame);
          }});
      }
      for(const seat of seats){
        seat.originalTitle=seat.card.title;
        if(!gym)continue;
        const gear=document.createElement('button');
        gear.type='button';gear.className='room-gear';
        gear.innerHTML='<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M0 6h2v4H0zM3 4h2v8H3zM5 7h6v2H5zM11 4h2v8h-2zM14 6h2v4h-2z"/></svg>';
        gear.style.left=(seat.x+(seat.flip?-33:33))*100/width+'%';
        gear.style.top=(seat.y-44)*100/h+'%';
        gear.onclick=()=>adjust(seat.id);
        seat.gear=gear;gearLabel(seat);
        root.append(gear);
      }
      function walk(id,x,y) {
        if(paused){announce('请先继续动画，再安排走动。');return;}
        if(life.move(id,x,y)){
          const a=life.byId(id);
          pin={...(a.path.at(-1)||{x:a.x,y:a.y}),at:life.tick,id};
        }else announce('该成员暂不在岗或正在交接，请稍后再试。');
      }
      function point(e){
        const bounds=c.canvas.getBoundingClientRect();
        return {x:(e.clientX-bounds.left)*width/bounds.width,y:(e.clientY-bounds.top)*h/bounds.height};
      }
      c.canvas.addEventListener('click',e=>{
        const seat=selected();if(!seat)return;
        const p=point(e);walk(seat.id,p.x,p.y);
      });
      // 鼠标可直接拖角色。触摸使用点击地板，保留手机原生滚动。
      for(const seat of seats){
        const card=seat.card;
        let drag=null;
        card.addEventListener('pointerdown',e=>{
          if(e.pointerType!=='mouse'||e.button!==0)return;
          drag={x:e.clientX,y:e.clientY};
          card.setPointerCapture(e.pointerId);
        });
        card.addEventListener('pointercancel',()=>drag=null);
        card.addEventListener('pointerup',e=>{
          const start=drag;drag=null;
          if(!start||Math.hypot(e.clientX-start.x,e.clientY-start.y)<6)return;
          seat.suppressUntil=performance.now()+250;
          selectedId=seat.id;
          for(const s of seats)s.card.setAttribute('aria-pressed',String(s===seat));
          const p=point(e);
          walk(seat.id,p.x,p.y);
          onSelect?.(seat.id);
        });
        card.addEventListener('keydown',e=>{
          const d={ArrowLeft:[-21,0],ArrowRight:[21,0],ArrowUp:[0,-35],ArrowDown:[0,35]}[e.key];
          if(!d)return;
          e.preventDefault();
          const a=life.byId(seat.id);walk(seat.id,a.x+d[0],a.y+d[1]);
        });
      }
      function resize() {
        const size=Math.max(10,Math.min(18,root.clientWidth*8.5/width));
        for(const {tag} of seats)tag.style.fontSize=size+'px';
        speech();
      }
      const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(resize):null;
      observer?.observe(root);resize();
      const heart=['  dd dd',' dppdppd','dlppppppd','dpppppppd',' dspppsd','  dspsd','   dsd','    d'];
      function paint(t) {
        if(dead)return;
        lastFrame[track]=t;
        if(narrow){
          c.drawImage(layer.canvas,0,0,56,h,0,0,56,h);
          c.drawImage(layer.canvas,152,0,W-152,h,56,0,W-152,h);
        }else c.drawImage(layer.canvas,0,0);
        around(c,width-W,0,false,()=>dozingCat(c,h,t,life.tick-pettedAt));
        if(pin){
          const p=life.byId(pin.id);
          if(!p?.path.length||p.kind!=='visit')pin=null;
          else{
            const x=pin.x,y=pin.y;
            puff(c,x-8,y-2,17,5,2,'#fff9daa3');
            puff(c,x-5,y-1,11,3,1,'#b672dd');
            sprite(c,x-3,y-12+(t%8<4?0:1),['ddddddd','dwwwpwd',' dpppd','  dpd','   d'],{d:'#62458d',w:'#fff',p:'#c594fe'});
          }
        }
        const walkers=life.members.filter(a=>a.away).sort((a,b)=>a.y-b.y);
        function drawPerson(a){
          const seat=seatOf(a.id),x=Math.round(a.x),y=Math.round(a.y);
          const f=a.pose==='walk'?a.step:t+seat.k*13;
          around(c,x,y,a.left,()=>walker(c,seat.i,f,(t+seat.k*5)%58<2,seat.photo,a.pose));
          if(a.id===selectedId&&!life.speech&&!life.meeting)
            sprite(c,x-4,y-59+(t%16<8?0:1),heart,{d:'#742b55',s:'#ed4c78',p:'#ff799d',l:'#fff7d9'});
        }
        let z=0;
        for(const seat of seats){
          const {x,y,k,i,status,flip,photo,card,id}=seat;
          while(z<walkers.length&&walkers[z].y<=y-15)drawPerson(walkers[z++]);
          const a=life.members[k],away=a.away;
          if(away||seat.wasAway||walkers.length||seat.covered)position(seat,a);
          seat.wasAway=away;seat.covered=walkers.length>0;
          const rest=status==='break'||status==='offline';
          const f=status==='offline'?0:t+13*k;
          const blink=rest||(f+23)%(51+k)<2;
          around(c,x+(flip?39:-39),y,flip,()=>{
            if(status==='offline')c.globalAlpha=.65;
            if(gym){
              const g=gearFor(seat);
              const st=rest?status:g.running?(equipmentState.has(id)?'working':status):'stopped';
              const frame=g.running?Math.floor(f*[0,.82,1.15,1.55][g.level]):0;
              gymStation(c,i,frame,st,blink,photo,g.station,away);
            }else office(c,i,f,status,blink,photo,away);
          });
          if(away)continue;
          const offset=(flip?1:-1)*(gym?34:39);
          around(c,x+offset,y+(gym?8:3),false,()=>signal(c,status,f));
          if(card.getAttribute('aria-pressed')==='true'&&life.speech?.id!==id){
            const first=y<130;
            const sx=x+(flip?1:-1)*(first?(gym?8:19):(gym?23:6));
            const sy=y-(first?(gym?66:61):54)+(t%16<8?0:1);
            sprite(c,sx-4,sy,heart,{d:'#742b55',s:'#ed4c78',p:'#ff799d',l:'#fff7d9'});
          }
        }
        while(z<walkers.length)drawPerson(walkers[z++]);
        const effect=life.effect;
        if(effect){
          const {x,y,at}=effect,age=life.tick-at;
          for(let j=0;j<10;j++){
            const u=j*Math.PI/5;
            const dx=Math.round(x+Math.cos(u)*(9+age*1.6)),dy=Math.round(y-22+Math.sin(u)*(10+age)-age);
            const col=['#fffad6','#ff8aa2','#d692fa','#66dfbd','#ffbe49'][j%5];
            if(age<12)sparkle(c,dx,dy,col);else rect(c,dx,dy,1,2,col);
          }
        }
        speech();
      }
      function animate(){
        if(dead||!root.isConnected)return;
        if(!document.hidden&&root.clientWidth){
          life.step();
          paint(frame+Math.floor(life.tick*10/17));
        }
        timer=setTimeout(animate,50);
      }
      const actions={
        life,adjust,redraw:()=>paint(lastFrame[track]),
        setWorker(ids){
          // 只改变现场显示。工作结束后恢复工牌状态，不中断已经排队的交流。
          for(const seat of seats){
            const onTask=ids.includes(seat.id);
            seat.card.classList.toggle('onTask',onTask);
            const value=onTask?'working':seat.member.status;
            if(!Object.hasOwn(states,value)||value===seat.status)continue;
            seat.status=value;
            life.byId(seat.id).status=value;
            const [label,color]=states[value];
            seat.tag.style.setProperty('--indicator',color);
            seat.card.title=seat.member.name+' · '+label+' · 双击查看详情';
            seat.card.setAttribute('aria-label',seat.member.name+'，'+label);
          }
          if(paused)paint(lastFrame[track]);
        },
        pause(value){
          clearTimeout(timer);
          if(!value)timer=setTimeout(animate,50);
        },
        stroll(id){
          const a=life.byId(id);
          if(!a)return;
          if(a.away&&a.kind!=='home')life.home(id);
          else walk(id,width/2+(a.x<width/2?18:-18),h-24);
        },
        say(id,text,roomId){life.say(id,text,95,'message',roomId);paint(lastFrame[track]);},
        play(event){
          if(!life.play(event))return false;
          if(paused)life.say(event.toId,event.second,60,event.kind,event.roomId);
          paint(lastFrame[track]);return true;
        },
        destroy(){
          if(dead)return;
          dead=true;clearTimeout(timer);gearDispose?.();observer?.disconnect();
          for(const {photo} of seats)if(photo)photo.onload=null;
          root.replaceChildren();
        }
      };
      paint(frame);
      if(!paused)timer=setTimeout(animate,50);
      return actions;

    }
  }
  window.StudioArt=Object.freeze({avatar,scene,equipment});
})();
