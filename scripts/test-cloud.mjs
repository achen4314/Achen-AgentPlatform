import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker from './site-worker.mjs';
import {unlock,syncQueue} from './cloud-client.mjs';
import {setTimeout as sleep} from 'node:timers/promises';

test('模拟 Sites 身份与对象存储，验证跨设备解锁、用户隔离、冲突和密文完整性',async()=>{
  const origin='https://site.example',files=new Map();
  const env={BUCKET:{
    get:k=>files.get(k),
    put(k,body,{onlyIf}){
      const old=files.get(k);
      if(onlyIf.get?.('If-None-Match')==='*'?old:old?.etag!==onlyIf.etagMatches)return null;
      const etag=createHash('md5').update(body).digest('hex');
      files.set(k,{body,etag});return {etag};
    }
  }};
  const call=(id,init={},source=origin)=>{
    const headers=new Headers(init.headers);
    if(id)headers.set('oai-authenticated-user-id',id);
    headers.set('Origin',source);
    if(init.body)headers.set('Content-Length',init.body.length);
    return worker.fetch(new Request(origin+'/api/vault',{...init,headers}),env);
  };
  assert.equal((await call('')).status,401);
  assert.equal((await call('',{method:'HEAD'})).status,401);
  const probe=await call('a',{method:'HEAD'});
  assert.equal(probe.status,204);
  assert.equal(probe.body,null);
  const owner=(await call('a')).headers.get('X-Owner'),other=(await call('b')).headers.get('X-Owner');
  assert.notEqual(owner,other);
  assert.equal(probe.headers.get('X-Owner'),owner);
  const pass=crypto.randomUUID(),vault=await unlock(pass,owner);
  const state={secret:crypto.randomUUID(),studios:[{agents:['甲'],projects:['乙'],missions:['丙']}]};
  const orig=globalThis.fetch;
  let first,last;
  globalThis.fetch=(_,init)=>{if(init.method==='POST'){assert.equal(init.referrerPolicy,'same-origin');first??=init}return call('a',init)};
  try{
    const q=syncQueue(owner,'new',vault.seal,m=>last=m);
    q.save({});q.save(state);
    for(let n=0;n<150&&q.dirty();n++)await sleep(10);
    assert.match(last,/已加密同步/);
    assert.equal((await call('b')).status,204);
    assert.equal((await call('b',first)).status,403);
    assert.equal((await call('a',first,'https://else.example')).status,403);
    assert.equal((await call('a',first)).status,409);
    const isolated=await worker.fetch(new Request(origin+'/api/sync-check',{headers:{'oai-authenticated-user-id':'a'}}),env);
    assert.equal(isolated.status,204);
    assert.notEqual(isolated.headers.get('X-Owner'),owner);
    const file=await call('a'),data=new Uint8Array(await file.arrayBuffer());
    assert.ok(!Buffer.from(data).includes(state.secret));
    assert.deepEqual((await unlock(pass,owner,data)).state,state);
    await assert.rejects(unlock(pass,other,data));
    await assert.rejects(unlock(pass+'x',owner,data));
    data[45]^=1;
    await assert.rejects(unlock(pass,owner,data));
    const stale=syncQueue(owner,'new',vault.seal,m=>last=m);
    stale.save({});await sleep(80);
    assert.match(last,/冲突/);
    assert.equal((await call('a')).headers.get('X-Version'),file.headers.get('X-Version'));
  }finally{globalThis.fetch=orig}
});

test('核对云端时只读，区分相同副本、身份变化、版本冲突与内容异常',async()=>{
  const orig=globalThis.fetch,bytes=new Uint8Array([1,2,3]);
  const state={studios:[{studio:{agents:[{}, {archived:true}],projects:[{},{}],missions:[{status:'done'},{status:'running'}]}}]};
  const queue=syncQueue('mine','v1',null,()=>{},bytes,state);
  let owner='mine',version='v1',content=bytes;
  globalThis.fetch=async(_,options)=>{
    assert.equal(options.method,undefined);
    return new Response(content,{headers:{'X-Owner':owner,'X-Version':version}});
  };
  try{
    assert.deepEqual(await queue.verify(),{'团队成员':1,'项目':2,'团队任务':2,'已完成':1});
    owner='other';await assert.rejects(queue.verify(),/账号/);
    owner='mine';version='v2';await assert.rejects(queue.verify(),/更新/);
    version='v1';content=new Uint8Array([1,2,4]);await assert.rejects(queue.verify(),/更新/);
  }finally{globalThis.fetch=orig}
});

test('登录过期后保留待写密文，原账号重新登录后可手动重试',async()=>{
  const orig=globalThis.fetch;
  let calls=0,body;
  const q=syncQueue('mine','v1',async()=>new Uint8Array([1,2,3]),()=>{});
  globalThis.fetch=async(_,init)=>{
    if(!calls++){body=init.body;return new Response(null,{status:401})}
    assert.equal(init.body,body);
    assert.equal(init.headers['X-Owner'],'mine');
    assert.equal(init.headers['X-Version'],'v1');
    return new Response(null,{status:204,headers:{'X-Version':'v2'}});
  };
  try{
    await q.save({studios:[]});
    assert.ok(q.needsLogin()&&q.dirty());
    await q.retry();
    assert.ok(!q.needsLogin()&&!q.dirty());
  }finally{globalThis.fetch=orig}
});
