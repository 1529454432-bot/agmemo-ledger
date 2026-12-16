import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import {fixture,client} from './helpers.mjs'
import {cacheAction,history,beginRecent,endRecent} from '../lib/recent.mjs'
import {databaseFile} from '../lib/store.mjs'

const day=86400000
const limits={short:400,stage:200}
function add(p,i,at){
  beginRecent(p,'codex','grid-'+i,'x','我决定采用网格曲线方案。',at)
  endRecent(p,'codex','grid-'+i,'x','开始核查。',at)
}

test('a legacy snapshot inherits 400/200 and retaining more never resurrects evicted rows',t=>{
  const {a,b}=fixture(t),now=Date.now()
  cacheAction(a,'mode',{mode:'standard',shortDays:10,apply:true},now)
  add(a,0,now)
  const db=new DatabaseSync(path.join(path.dirname(databaseFile(a)),'recent.sqlite'))
  try{
    const body=JSON.parse(db.prepare('SELECT payload FROM recent WHERE id=1').get().payload)
    delete body.limits
    const rows=body.items
    body.items=Array.from({length:405},(_,i)=>rows.map(row=>({...row,id:row.id+'-'+i,at:now-i}))).flat()
    db.prepare('UPDATE recent SET payload=? WHERE id=1').run(JSON.stringify(body))
  }finally{db.close()}
  const status=cacheAction(a,'status',{},now)
  assert.deepEqual(status.limits,limits)
  assert.equal(status.short,400)
  assert.equal(status.stage,200)
  assert.equal(status.retention.shortDays,10)
  const rows=history(a,now)
  assert.equal(Math.min(...rows.filter(r=>r.layer==='short').map(x=>x.at)),now-399)
  assert.equal(Math.min(...rows.filter(r=>r.layer==='stage').map(x=>x.at)),now-199)
  assert.equal(cacheAction(a,'retention',{shortLimit:500,apply:true},now).short,400)
  assert.deepEqual(cacheAction(b,'status',{},now).limits,limits)
  assert.equal(fs.existsSync(path.join(path.dirname(databaseFile(b)),'recent.sqlite')),false)
})

test('per-project count and age reductions preview distinct losses and bind confirmation to all fields',async t=>{
  const {a,b}=fixture(t)
  const {send,apply}=await client(t,a)
  const before=await send()
  assert.deepEqual(before.cache.limits,limits)
  await apply({op:'mode',mode:'standard',shortLimit:'5',stageLimit:'4',shortDays:'12'})
  const base=Date.now()-4*day
  for(let i=0;i<5;i++)add(a,i,base+i*day)
  const smaller={op:'retention',shortLimit:'3',stageDays:'3',stageLimit:'2'}
  const preview=await send(smaller)
  assert.match(preview.preview,/5 条.*3 条/)
  assert.deepEqual(preview.expiring,{short:2,stage:2})
  assert.equal((await send()).cache.short,5)
  await assert.rejects(send({...smaller,shortLimit:'1',confirm:preview.confirm}))
  await send({...smaller,confirm:preview.confirm})
  const state=(await send()).cache
  assert.deepEqual(state.limits,{short:3,stage:2})
  assert.deepEqual(state.retention,{shortDays:12,stageDays:3})
  assert.deepEqual([state.short,state.stage],[3,2])
  await assert.rejects(send({...smaller,confirm:preview.confirm}))
  for(const value of ['0','3.4','100000000',' 1','2e2','-3','NaN','']){
    await assert.rejects(send({op:'retention',shortLimit:value}))
  }
  await assert.rejects(send({op:'clear',stageLimit:'1'}))
  assert.deepEqual(cacheAction(b,'status').limits,limits)
  await apply({op:'clear'})
  assert.deepEqual((await send()).cache.limits,state.limits)
})

test('CLI limits are independent of opting in and invalid requests never change capacity',t=>{
  const {run,a}=fixture(t)
  const cli=(...args)=>JSON.parse(run('cli',['cache',...args]))
  assert.deepEqual(cli('retention','--short-limit','2').requestedLimits,{short:2,stage:200})
  assert.deepEqual(cli('status').limits,limits)
  assert.equal(cli('retention','--short-limit','2','--stage-limit','7','--apply').mode,'strict')
  cli('mode','standard','--apply')
  for(const args of [['retention','--short-limit','4','--short-limit','6'],['retention','--stage-limit','0'],
    ['retention','--short-limit','0.1'],['clear','--short-limit','4']])run('cli',['cache',...args,'--apply'],'',a.root,1)
  assert.deepEqual(cli('status').limits,{short:2,stage:7})
})

test('count reduction warns when encrypted originals will be lost and retains only the newest',t=>{
  const {a}=fixture(t),now=Date.now(),old=process.env.AGENT_MEMORY_CACHE_KEY
  t.after(()=>{if(old===undefined)delete process.env.AGENT_MEMORY_CACHE_KEY;else process.env.AGENT_MEMORY_CACHE_KEY=old})
  process.env.AGENT_MEMORY_CACHE_KEY=randomBytes(32).toString('base64')
  cacheAction(a,'mode',{mode:'encrypted',apply:true},now)
  add(a,1,now)
  add(a,2,now+1)
  const args={shortLimit:1,review:true}
  const preview=cacheAction(a,'retention',args,now+1)
  assert.equal(preview.removesOriginals,true)
  const rows=history(a,now+1).filter(x=>x.layer==='short')
  cacheAction(a,'retention',{...args,confirm:preview.confirm,apply:true},now+1)
  assert.throws(()=>cacheAction(a,'reveal',{id:rows[1].id,apply:true},now+1))
  assert.ok(cacheAction(a,'reveal',{id:rows[0].id,apply:true},now+1).original)
})
