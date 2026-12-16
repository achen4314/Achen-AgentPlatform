'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'achen-static-'));
try{
  require('./build-guest').build(dir);
  const assets=Object.fromEntries(fs.readdirSync(dir).map(f=>[f,fs.readFileSync(path.join(dir,f),'utf8')]));
  assets['index.html']=assets['index.html'].replace('connect-src https',"connect-src 'self' https")
    .replace(/<script defer src="\/guest.js"><\/script>\s*<script defer src="\/studio.js">/,'<script type="module" src="/cloud.js">');
  if(assets['index.html'].includes('/guest.js'))throw Error('启动脚本冲突');
  assets['cloud.js']=fs.readFileSync(__dirname+'/cloud-client.mjs','utf8');
  const target=path.resolve(process.argv[2],'worker');
  fs.mkdirSync(target,{recursive:true});
  fs.writeFileSync(target+'/index.js','const assets='+JSON.stringify(assets)+';\n'+fs.readFileSync(__dirname+'/site-worker.mjs','utf8'));
}finally{fs.rmSync(dir,{recursive:true,force:true})}
