import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {pathToFileURL} from 'node:url'
import {fixture,append,sample} from './helpers.mjs'
import {home} from '../lib/base.mjs'
import {databaseFile} from '../lib/store.mjs'
import {cacheAction,beginRecent,endRecent} from '../lib/recent.mjs'
import {snapshot,settings,schedule,claim,finish,release} from '../lib/organize.mjs'

const minute=60000,day=1440*minute
const configure=(p,patch,at)=>settings(p,patch,settings(p,patch,undefined,at).confirm,at)
const done=(p,lease,at)=>finish(p,'codex',lease.token,()=>({count:0}),at)
test('passive checks have no side effects in manual mode and explicit requests coalesce',t=>{
  const {a,b}=fixture(t)
  const file=path.join(path.dirname(databaseFile(a)),'organize.sqlite')
  const now=Date.now()
  assert.equal(snapshot(a).settings.mode,'manual')
  assert.equal(schedule(a).status,'idle')
  assert.equal(claim(a,'codex').status,'idle')
  assert.equal(fs.existsSync(file),false)
  const id=schedule(a,'queue',now).id
  assert.ok(id)
  assert.equal(schedule(a,'queue',now).id,id)
  const work=claim(a,'codex',now)
  assert.equal(work.status,'claimed')
  assert.equal(work.id,id)
  assert.equal(work.entries.length,4)
  assert.doesNotMatch(JSON.stringify(work),/bravo|网格|偏好记录|README|旧装置/)
  assert.equal(claim(a,'antigravity',now).status,'busy')
  assert.throws(()=>done(b,work,now))
  assert.throws(()=>release(a,'antigravity',work.token,now))
  assert.throws(()=>done(a,{token:'not-the-lease'},now))
  assert.equal(done(a,work,now).status,'completed')
  assert.throws(()=>done(a,work,now))
  assert.equal(snapshot(a,now).changes,0)
  assert.equal(schedule(a,'queue',now).status,'idle')
  assert.equal(snapshot(b,now).changes,4)
  append(a)
  assert.equal(snapshot(a,now+10).changes,1)
  schedule(a,'queue',now+10)
  const next=claim(a,'codex',now+10)
  assert.deepEqual(next.entries.filter(x=>x.changed).map(x=>x.title),[sample.title])
  assert.doesNotMatch(fs.readFileSync(file).toString(),new RegExp(next.token))
})
test('competing independent processes claim the same project exactly once',async t=>{
  const {a}=fixture(t)
  schedule(a,'queue')
  const processClaim=async name=>{
    const js="import {claim} from '"+pathToFileURL(path.join(home,'lib/organize.mjs'))+"';console.log(claim("+JSON.stringify(a)+",'"+name+"').status)"
    const child=spawn(process.execPath,['--input-type=module','-e',js],{windowsHide:true})
    let out='',err=''
    child.stdout.on('data',x=>out+=x)
    child.stderr.on('data',x=>err+=x)
    const [code]=await once(child,'close')
    assert.equal(code,0,err)
    return out.trim()
  }
  assert.deepEqual((await Promise.all(['codex','antigravity'].map(processClaim))).sort(),['busy','claimed'])
})
test('expired leases, stale sources and failed work never advance the cursor',t=>{
  const {a}=fixture(t)
  const now=Date.now()
  configure(a,{dailyCalls:6},now)
  schedule(a,'queue',now)
  const first=claim(a,'codex',now),later=now+20*minute
  const second=claim(a,'codex',later)
  assert.notEqual(first.token,second.token)
  assert.throws(()=>done(a,first,later))
  fs.appendFileSync(path.join(a.root,'memory','decisions.md'),'\n修订后。\n')
  assert.throws(()=>done(a,second,later),/变|过期/)
  release(a,'codex',second.token,later)
  assert.equal(claim(a,'codex',later).status,'cooldown')
  const third=claim(a,'codex',later+10*minute)
  assert.equal(third.status,'claimed')
  assert.throws(()=>finish(a,'codex',third.token,()=>{throw Error('invalid')},later+10*minute))
  assert.equal(snapshot(a,later+10*minute).changes,4)
  done(a,third,later+10*minute)
  assert.equal(snapshot(a,later+10*minute).changes,0)
})
test('reviewed schedules enforce idle windows, timers, batch threshold and a per-project daily budget',t=>{
  const {a,b}=fixture(t)
  const at=new Date(2030,0,1,3).valueOf()
  const options={mode:'session',idleMinutes:10,threshold:5,dailyCalls:1}
  const preview=settings(a,options,undefined,at)
  assert.throws(()=>settings(b,options,preview.confirm,at))
  assert.throws(()=>settings(a,{...options,threshold:1},preview.confirm,at))
  assert.throws(()=>settings(a,{idleMinutes:-1}))
  assert.throws(()=>settings(a,{threshold:'1'}))
  assert.throws(()=>settings(a,{root:b.root}))
  settings(a,options,preview.confirm,at)
  assert.equal(schedule(a,'tick',at+minute).status,'idle')
  assert.equal(schedule(a,'tick',at+day).reason,'interval')
  done(a,claim(a,'codex',at+day),at+day)
  configure(a,{threshold:1},at+day)
  append(a)
  assert.equal(schedule(a,'tick',at+day+minute).status,'idle')
  assert.equal(schedule(a,'tick',at+day+11*minute).reason,'threshold')
  assert.equal(claim(a,'codex',at+day+11*minute).status,'budget')
  assert.equal(claim(a,'codex',at+2*day).status,'claimed')
  assert.equal(snapshot(b,at).used.calls,0)
})
test('near expiry honors the standard topics override and forget invalidates a claim',t=>{
  const {a}=fixture(t),at=Date.now()
  cacheAction(a,'mode',{mode:'standard',apply:true},at)
  beginRecent(a,'codex','one','one','能否比较雪原补给和灯塔航线两种方案？',at)
  endRecent(a,'codex','one','one','灯塔航线覆盖沿岸补给站',at)
  const later=at+6*day
  configure(a,{mode:'session',idleMinutes:0,includeTopics:false},later)
  assert.equal(schedule(a,'tick',later).status,'idle')
  configure(a,{includeTopics:true},later)
  assert.equal(schedule(a,'tick',later).reason,'expiry')
  const lease=claim(a,'codex',later)
  assert.equal(lease.entries.length,1)
  assert.equal(lease.entries[0].kind,'topic')
  assert.doesNotMatch(JSON.stringify(lease),/能否比较|覆盖沿岸补给站/)
  cacheAction(a,'clear',{apply:true},later)
  assert.throws(()=>done(a,lease,later))
  assert.equal(snapshot(a,later).changes,4)
})
test('manual queues refresh changed evidence before claiming, including the last outstanding item',t=>{
  const {a}=fixture(t)
  schedule(a,'queue')
  done(a,claim(a,'codex'))
  append(a)
  const id=schedule(a,'queue').id
  fs.appendFileSync(path.join(a.root,'memory','decisions.md'),'\n补充更正。\n')
  const work=claim(a,'codex')
  assert.equal(work.id,id)
  assert.deepEqual(work.entries.filter(x=>x.changed).map(x=>x.title),[sample.title])
  done(a,work)
  assert.equal(snapshot(a).changes,0)
})
test('auto milestones trigger only with verified results, deep work rechecks older notes only after changes',t=>{
  const {a}=fixture(t),at=Date.now()
  configure(a,{mode:'session',idleMinutes:0,intervalHours:720,threshold:50,deepDays:7,dailyCalls:5},at)
  append(a,{...sample,title:'项目阶段完成',target:'progress'})
  assert.equal(schedule(a,'tick',at).reason,'milestone')
  done(a,claim(a,'codex',at),at)
  assert.equal(schedule(a,'tick',at+8*day).status,'idle')
  append(a,{...sample,title:'界面渲染',summary:'尺寸使用逻辑像素，移动端增加纵向排版。'})
  assert.equal(schedule(a,'tick',at+9*day).reason,'weekly')
  const task=claim(a,'codex',at+9*day)
  assert.equal(task.entries.filter(x=>x.changed).length,6)
  done(a,task,at+9*day)
  assert.equal(snapshot(a,at+10*day).deepAt,at+9*day)
})
test('an encrypted cache is never opened by the scheduler including when the key is unavailable',t=>{
  const {a}=fixture(t)
  const original=process.env.AGENT_MEMORY_CACHE_KEY
  try{
    process.env.AGENT_MEMORY_CACHE_KEY=Buffer.alloc(32,7).toString('base64')
    cacheAction(a,'mode',{mode:'encrypted',apply:true})
    beginRecent(a,'codex','one','one','能否比较雪原和沿岸补给路线？')
    endRecent(a,'codex','one','one','沿岸补给清单')
    delete process.env.AGENT_MEMORY_CACHE_KEY
    assert.equal(snapshot(a).settings.includeTopics,true)
    schedule(a,'queue')
    const work=claim(a,'codex')
    assert.equal(work.entries.length,4)
    assert.doesNotMatch(JSON.stringify(work),/沿岸|雪原/)
  }finally{
    if(original===undefined)delete process.env.AGENT_MEMORY_CACHE_KEY
    else process.env.AGENT_MEMORY_CACHE_KEY=original
  }
})
test('a stale settings preview cannot invalidate a newer lease or queue',t=>{
  const {a}=fixture(t)
  const patch={threshold:9}
  const preview=settings(a,patch)
  schedule(a,'queue')
  assert.throws(()=>settings(a,patch,preview.confirm),/变化/)
  const second=settings(a,patch)
  const work=claim(a,'codex')
  assert.throws(()=>settings(a,patch,second.confirm),/变化/)
  assert.equal(done(a,work).status,'completed')
})
