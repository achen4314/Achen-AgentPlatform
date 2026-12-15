/* 访客站只打包工作台、调度器和官方直连客户端。禁止复制项目根目录、服务端路由或用户数据。 */
'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {AGENTS,MODELS}=require('../marvis/store');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');

function build(dest){
  dest=path.resolve(dest);
  fs.mkdirSync(dest,{recursive:true,mode:0o700});
  const assets=['achen.svg','studio.css','studio-life.css','studio-life.js','studio-art.js','studio-equipment.js','studio-report.js','studio.js'];
  const allowed=new Set(['index.html','guest.js',...assets]);
  if(fs.readdirSync(dest).some(f=>!allowed.has(f)||!fs.lstatSync(path.join(dest,f)).isFile()))throw Error('请使用独立的空目录打包访客站。');
  for(const asset of assets)fs.copyFileSync(path.join(root,'public',asset),path.join(dest,asset));
  const csp="default-src 'none'; base-uri 'none'; connect-src https://api.deepseek.com/chat/completions; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; form-action 'none'; object-src 'none'";
  const html=read('public/studio.html')
    .replace('<meta charset="utf-8">','<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="'+csp+'">\n<meta name="referrer" content="no-referrer">')
    .replace('<script defer src="/studio.js">','<script defer src="/guest.js"></script>\n<script defer src="/studio.js">');
  fs.writeFileSync(path.join(dest,'index.html'),html);
  const seed={
    AGENTS:AGENTS.slice(0,6).map(({name,role,persona,skills})=>({name,role,persona,skills})),
    MODELS:MODELS.filter(m=>m.provider==='mock').map(({id,provider,model,label,capabilities})=>({id,provider,model,label,capabilities}))
  };
  // 固定白名单，构建期包裹 CommonJS，不允许在运行时下载或执行脚本。
  const modules=['deepseek-client','mission-brain','missions','studio'].map(name=>{
    const js=read('marvis/'+name+'.js');
    return JSON.stringify('./'+name)+':function(module,require,Buffer){\n'+js+'\n}';
  });
  const bundle="(function(){'use strict';\nconst seed="+JSON.stringify(seed)+";\nconst modules={\n"+
    modules.join(',\n')+"\n};\n"+read('scripts/guest-runtime.js')+"\n})();\n";
  fs.writeFileSync(path.join(dest,'guest.js'),bundle);
}
if(require.main===module){
  if(!process.argv[2])throw Error('请指定访客站点输出目录。');
  build(process.argv[2]);
}
module.exports={build};
