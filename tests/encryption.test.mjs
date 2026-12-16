import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {cacheAction,beginRecent,endRecent,history,recall} from '../lib/recent.mjs'
import {databaseFile} from '../lib/store.mjs'
import {fixture} from './helpers.mjs'

const q='旅行保险箱的图例需要什么颜色？'
const reply='建议使用蓝色以便辨认。'
function prepare(t){
  const f=fixture(t)
  const prev=process.env.AGENT_MEMORY_CACHE_KEY
  const set=key=>{if(key)process.env.AGENT_MEMORY_CACHE_KEY=key;else delete process.env.AGENT_MEMORY_CACHE_KEY}
  t.after(()=>set(prev))
  const key=randomBytes(32).toString('base64')
  set(key)
  const apply=mode=>cacheAction(f.a,'mode',{mode,apply:true})
  const save=()=>{
    beginRecent(f.a,'codex','session','t',q)
    endRecent(f.a,'codex','session','t',reply)
  }
  const file=path.join(path.dirname(databaseFile(f.a)),'recent.sqlite')
  return {...f,apply,key,set,save,file}
}
test('encrypted mode protects both prompt and answer at rest, shows raw content only on explicit local request',t=>{
  const {a,apply,save,run,key,file}=prepare(t)
  assert.equal(apply('encrypted').mode,'encrypted')
  save()
  const [row]=history(a)
  assert.ok(row)
  const bytes=fs.readFileSync(file)
  for(const v of [q,reply,key,'保险','蓝色','session'])assert.ok(!bytes.includes(v))
  assert.doesNotMatch(JSON.stringify([row,recall(a,'图例')]),/旅行保险箱的图例|建议使用蓝色/)
  const args=['cache','reveal',row.id]
  assert.doesNotMatch(run('cli',args),/旅行保险箱的图例|建议使用蓝色/)
  assert.deepEqual(JSON.parse(run('cli',[...args,'--apply'])).original,{prompt:q,answer:reply})
  apply('standard')
  assert.throws(()=>cacheAction(a,'reveal',{id:row.id,apply:true}))
  for(const v of [q,reply,key])assert.ok(!fs.readFileSync(file).includes(v))
  apply('strict')
  assert.equal(history(a).length,0)
})
test('missing or wrong keys, altered ciphertext and a database copied to another project never fall back to plaintext',t=>{
  const {a,b,apply,key,set,save,file}=prepare(t)
  set()
  assert.throws(()=>apply('encrypted'),/密钥/)
  set(key)
  apply('encrypted')
  save()
  const snapshot=fs.readFileSync(file)
  for(const k of [null,'bad',randomBytes(32).toString('base64')]){
    set(k)
    assert.throws(()=>history(a),/密钥|解密/)
    assert.throws(()=>apply('standard'))
    assert.throws(save)
    assert.deepEqual(fs.readFileSync(file),snapshot)
  }
  set(key)
  const copy=path.join(path.dirname(databaseFile(b)),'recent.sqlite')
  fs.mkdirSync(path.dirname(copy),{recursive:true})
  fs.copyFileSync(file,copy)
  assert.throws(()=>history(b),/解密/)
  const db=new DatabaseSync(file)
  const payload=db.prepare('SELECT payload FROM recent').get().payload
  const altered=payload.slice(0,40)+(payload[40]==='A'?'B':'A')+payload.slice(41)
  db.prepare('UPDATE recent SET payload=?').run(altered)
  db.close()
  assert.throws(()=>history(a),/解密/)
})
test('encrypted originals never reach a stage summary and disappear on expiration, opt-out and clear',t=>{
  const {a,apply,save}=prepare(t)
  apply('encrypted')
  save()
  const [row]=history(a)
  cacheAction(a,'compact',{apply:true})
  const at=Date.now()+8*86400000
  const [stage]=history(a,at)
  assert.equal(stage.layer,'stage')
  for(const id of [row.id,stage.id])assert.throws(()=>cacheAction(a,'reveal',{id,apply:true},at))
  beginRecent(a,'codex','s','a','请不要缓存保险箱的图例。',at)
  endRecent(a,'codex','s','a',reply,at)
  assert.equal(history(a,at).length,1)
  cacheAction(a,'clear',{apply:true},at)
  assert.deepEqual(history(a,at),[])
})

test('cache key material is skipped in prompts and replies, even when embedded in diagnostics',t=>{
  const {a,apply,key}=prepare(t)
  apply('encrypted')
  for(const [i,text] of [key,'AGENT_MEMORY_CACHE_KEY='+key,'AGENT_MEMORY_CACHE_KEY = <redacted>',randomBytes(32).toString('base64')].entries()){
    beginRecent(a,'codex','s','p'+i,q+' '+text)
    endRecent(a,'codex','s','p'+i,reply)
    beginRecent(a,'codex','s','r'+i,q)
    endRecent(a,'codex','s','r'+i,reply+' '+text)
    assert.equal(history(a).length,0)
  }
})

test('retention settings are encrypted with the items and shortening discards the matching original',t=>{
  const {a,apply,file,save,key,set}=prepare(t)
  apply('encrypted')
  save()
  const [row]=history(a)
  assert.equal(row.expires,row.at+7*86400000)
  const at=row.at+3*86400000
  set(null)
  assert.throws(()=>cacheAction(a,'retention',{shortDays:2,apply:true},at))
  set(key)
  const args={shortDays:2,stageDays:20}
  assert.equal(cacheAction(a,'retention',args,at).expiring.short,1)
  assert.equal(cacheAction(a,'retention',args,at).removesOriginals,true)
  assert.deepEqual(cacheAction(a,'reveal',{id:row.id,apply:true},at).original,{prompt:q,answer:reply})
  cacheAction(a,'retention',{...args,apply:true},at)
  assert.throws(()=>cacheAction(a,'reveal',{id:row.id,apply:true},at))
  assert.deepEqual(cacheAction(a,'status',{},at).retention,args)
  assert.ok(!fs.readFileSync(file).includes('shortDays'))
})
