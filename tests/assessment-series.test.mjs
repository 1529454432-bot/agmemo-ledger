import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {day} from '../lib/base.mjs'
import {pair} from './batch-client.mjs'
import {call} from '../lib/protocol.mjs'
import {settings} from '../lib/organize.mjs'
import {globalWork} from '../lib/global-memory.mjs'

const prompt='请把目前积压的全局记忆全部评估一下。'
function setup(t,client){
  const {a,b,start,stop}=pair(t,client)
  const values={mode:'session'}
  settings(a,values,settings(a,values).confirm)
  const text='逐项验证导出表格的字段顺序与汇总值，已确认所有归档记录完整。'
  fs.writeFileSync(path.join(a.root,'report.md'),text)
  for(const kind of ['profile','decisions','mistakes','progress'])
    fs.writeFileSync(path.join(a.root,'memory',kind+'.md'),'# '+kind+'\n\n<!-- agent-memory:empty -->\n')
  const add=name=>fs.appendFileSync(path.join(a.root,'memory','progress.md'),'\n## '+day()+' · 对照检查'+name+'\n\n【已验证】'+text+'\n\n来源见[对照材料](../report.md)。\n')
  for(const label of '甲乙丙丁戊己庚辛壬癸')add(label)
  const act=async(args,p=a,actor=client)=>JSON.parse(await call(p,'memory_organize',args,actor,(id,view)=>'/'+view+'#'+id))
  function open(){
    const response=JSON.stringify(start(prompt))
    assert.match(response,/nextTicket/)
    return /ticket=([a-f0-9-]{36})/u.exec(response)[1]
  }
  return {a,b,add,start,act,open,stop}
}
const low=batch=>JSON.stringify({items:batch.items.map(({id})=>({id,facts:[1],scores:[1,1,1,1,1],reason:'单次运行的完成情况。'}))})
for(const client of ['codex','antigravity']){
  test(client+' all-items request processes eight then two without including later additions or reusing grants',async t=>{
    const {a,b,add,act,open}=setup(t,client)
    const ticket=open()
    const initial=globalWork(a)
    assert.equal(initial.waiting,10)
    assert.equal(initial.cohort,undefined)
    add('后续')
    const first=await act({action:'global_claim',ticket})
    assert.equal(first.items.length,8)
    assert.ok(first.items.every(s=>!s.title.includes('后续')))
    const submit={action:'global_submit',ticket,token:first.token,result:low(first)}
    const next=await act(submit)
    assert.equal(next.summary.low,8)
    assert.equal(next.remaining,2)
    assert.ok(next.nextTicket&&next.nextTicket!==ticket)
    assert.equal(next.remainingIds,undefined)
    await assert.rejects(act(submit))
    await assert.rejects(act({action:'global_claim',ticket}))
    const more={action:'global_claim',ticket:next.nextTicket}
    await assert.rejects(act(more,b))
    await assert.rejects(act(more,a,client==='codex'?'antigravity':'codex'))
    await assert.rejects(act({...more,action:'global_now'}))
    const second=await act(more)
    assert.equal(second.items.length,2)
    assert.ok(second.items.every(s=>!s.title.includes('后续')))
    assert.equal(new Set([...first.items,...second.items].map(x=>x.id)).size,10)
    const last=await act({action:'global_submit',ticket:next.nextTicket,token:second.token,result:low(second)})
    assert.equal(last.summary.low,2)
    assert.equal(last.nextTicket,undefined)
    await assert.rejects(act(more))
    assert.equal(globalWork(a).waiting,1)
    assert.equal(globalWork(a).queue.usage.calls,2)
  })
  test(client+' a release, a closed turn or an entirely invalid result does not authorize another batch',async t=>{
    const {a,act,open,start,stop}=setup(t,client)
    for(const q of ['只读，请全部评估全局记忆。','有没有全部评估全局记忆？','示例“全部评估全局记忆”。','请评估全局记忆。'])
      assert.doesNotMatch(JSON.stringify(start(q)),/nextTicket/)
    const ticket=open()
    const batch=await act({action:'global_claim',ticket})
    const answer=await act({action:'global_release',ticket,token:batch.token})
    assert.equal(answer.nextTicket,undefined)
    await assert.rejects(act({action:'global_claim',ticket}))
    stop()
    const unused=open()
    stop()
    await assert.rejects(act({action:'global_claim',ticket:unused}))
    const fresh=open()
    const job=await act({action:'global_claim',ticket:fresh})
    const invalid=await act({action:'global_submit',ticket:fresh,token:job.token,result:'{"items":[]}'})
    assert.equal(invalid.summary.blocked,8)
    assert.equal(invalid.nextTicket,undefined)
    assert.equal(globalWork(a).waiting,2)
  })
}
