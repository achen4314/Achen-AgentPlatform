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
  const owner=(await call('a')).headers.get('X-Owner'),other=(await call('b')).headers.get('X-Owner');
  assert.notEqual(owner,other);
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
