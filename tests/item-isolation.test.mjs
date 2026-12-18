import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pair,result,rootCause} from './batch-client.mjs'
import {databaseFile} from '../lib/store.mjs'
import {cacheAction,reviewData} from '../lib/recent.mjs'
import {readNotes} from '../lib/notes.mjs'
import {prepare} from '../lib/record.mjs'
import {call as invoke} from '../lib/protocol.mjs'
import {receipt} from '../lib/turns.mjs'
import {writebackStatus} from '../lib/writeback-admin.mjs'
import {categoryNames} from '../lib/base.mjs'
import {beginOutcome} from '../lib/outcomes.mjs'
import {preflight,response} from '../lib/preflight.mjs'

const bad={...result,title:'隐去的实验项',source:'本地校验样例',summary:'统计新的计时偏差并复算，得到四毫秒的结果。',ref:'hidden-sample.md'}
const privateBody=['password','TEST_PRIVATE_MARKER'].join('=')
const good=[
  ['箱体冲击','验证箱体缓冲垫承受跌落冲击，结果符合设计上限。'],
  ['釉面烧制','实测陶瓷窑炉的保温阶段温度，确认没有超调。'],
  ['光栅条纹','计算光栅条纹周期，得到蓝光中心的衍射间距。'],
  ['声道均衡','对照立体声道波形，确认低频增益恢复正常。'],
  ['管线流速','复算供水支管流量，得到稳定的出口速度。'],
  ['岭线高度','验证地形等高线插值方法，山脊轮廓与测绘一致。'],
  ['日照时长','计算温室在春分当天的日照时长，结果等于十二小时。']
].map(([title,summary],i)=>({...result,title,summary,ref:'proof-'+i+'.md'}))
const write=(p,value,text)=>fs.writeFileSync(path.join(p.root,value.ref),text)
function assertPrivate(p,...states){
  const forbidden=/hidden-sample|TEST_PRIVATE_MARKER|隐去的实验项|计时偏差并复算/
  assert.doesNotMatch(JSON.stringify([receipt(p),readNotes(p),writebackStatus(p),...states]),forbidden)
  const dir=path.dirname(databaseFile(p))
  for(const file of fs.readdirSync(dir)){
    const loc=path.join(dir,file)
    if(fs.statSync(loc).isFile())assert.doesNotMatch(fs.readFileSync(loc).toString('utf8').match(forbidden)?.[0]??'',forbidden)
  }
}
for(const suffix of ['','#L1'])test('a change during the final locked read only invalidates the consumed candidate '+suffix,async t=>{
  const f=pair(t,'codex')
  f.start()
  const proposal={...result,ref:result.ref+suffix}
  const plan=f.call({candidates:[proposal,rootCause]})
  const first={...proposal,candidate:plan.items[0].candidate}
  const input={...first,confirm:f.call(first).confirm}
  assert.deepEqual(f.before(input,'race'),{})
  const open=fs.openSync
  const spy=t.mock.method(fs,'openSync',(file,...opts)=>{
    const fd=open(file,...opts)
    if(path.basename(String(file))==='.agent-memory.lock')write(f.a,result,privateBody)
    return fd
  })
  const reply=await invoke(f.a,'memory_record',input,'codex')
  spy.mock.restore()
  assert.equal(JSON.parse(reply).isolated,true,reply)
  f.after(input,'race',{isError:false,content:[{type:'text',text:reply}]})
  f.save(rootCause,plan.items[1].candidate)
  f.stop()
  assert.deepEqual(writebackStatus(f.a).recent[0].isolation,{saved:1,isolated:1})
  assertPrivate(f.a)
})
test('evidence isolation uses no save quota in every category, across batches and changed references',t=>{
  const {a}=pair(t,'codex')
  write(a,bad,privateBody)
  for(const category of Object.keys(categoryNames)){
    const p={...a,category,writeback:{maxEntries:1}},s={sig:'fixture',round:1}
    beginOutcome(p,s,{},'codex')
    const input={candidates:[bad,result,rootCause]}
    assert.equal(preflight(p,s,input,'first'),null)
    const x=response(p,s,input,Date.now()).items
    assert.deepEqual(x.map(i=>i.status),['blocked','ready','review'])
    assert.equal(x[2].code,'TURN_LIMIT')
    s.inspect=null
    const changed={candidates:[{...bad,target:'mistakes',ref:result.ref,title:bad.title+'。',summary:bad.summary+'!'}]}
    assert.equal(preflight(p,s,changed,'later'),null)
    const item=response(p,s,changed,Date.now()).items[0]
    assert.equal(item.status,'blocked')
    assert.equal(item.candidate,undefined)
    const scoped={sig:'scope',round:1}
    beginOutcome(p,scoped,{},'codex')
    const request={candidates:[{...bad,target:'profile',kind:'request'}]}
    assert.equal(preflight(p,scoped,request,'scope'),null)
    assert.equal(response(p,scoped,request,Date.now()).items[0].isolated,true)
  }
})
test('an alternate reference for the same proposal never takes the last slot, regardless of order',t=>{
  const {a}=pair(t,'codex')
  write(a,bad,privateBody)
  const twin={...bad,ref:result.ref}
  for(const order of [[bad,twin],[twin,bad]]){
    const p={...a,writeback:{maxEntries:1}},s={sig:'fixture',round:1}
    beginOutcome(p,s,{},'codex')
    const input={candidates:[...order,rootCause]}
    assert.equal(preflight(p,s,input,'first'),null)
    const {items}=response(p,s,input,Date.now())
    assert.deepEqual(items.map(i=>i.status),['blocked','blocked','ready'])
    assert.ok(items.slice(0,2).every(i=>!i.candidate))
  }
})
test('legacy direct writes and extra fields cannot skip validation at the client boundary',t=>{
  const {a,start,call,before}=pair(t,'codex')
  write(a,bad,privateBody)
  const direct={...bad,target:'decisions'}
  assert.throws(()=>prepare(a,direct,''),/敏感/)
  start()
  assert.match(JSON.stringify(before(direct)),/AM_SENSITIVE_RECORD/)
  start('请检查热场误差。')
  const plan=call({candidates:[result]})
  const extra=before({...result,candidate:plan.items[0].candidate,extra:privateBody})
  assert.match(JSON.stringify(extra),/AM_BAD_ARGUMENTS/)
  assertPrivate(a,extra)
})
for(const actor of ['codex','antigravity']){
  test(actor+' saves seven independent items while isolating one sensitive file without an actionable draft',t=>{
    const {a,b,start,stop,call,save}=pair(t,actor)
    cacheAction(a,'mode',{mode:'standard',apply:true})
    const original=readNotes(a).length
    for(const item of good)write(a,item,item.summary)
    write(a,bad,privateBody)
    start()
    const candidates=[...good]
    candidates.splice(3,0,bad)
    const plan=call({candidates})
    assert.equal(plan.isolated,1)
    assert.equal(plan.items.length,8)
    assert.equal(plan.items[3].status,'blocked')
    assert.equal(plan.items[3].isolated,true)
    assert.equal(plan.items[3].code,'SENSITIVE_RECORD')
    assert.equal(plan.items[3].field,'ref')
    assert.equal(plan.items[3].candidate,undefined)
    assert.equal(plan.items[3].remaining,0)
    assert.match(plan.items[3].diagnosticsLink,/\/diagnostics#/)
    assert.equal(plan.items[3].reviewLink,undefined)
    assert.equal(readNotes(a).length,original)
    assertPrivate(a,plan)
    assert.ok(!reviewData(a).drafts.size)
    for(const [i,row] of plan.items.entries())if(i!==3){
      assert.equal(row.status,'ready')
      assert.equal(save(candidates[i],row.candidate).status,'saved')
    }
    stop()
    const status=writebackStatus(a)
    assert.equal(status.pending,0)
    assert.deepEqual(status.recent[0].isolation,{saved:7,isolated:1})
    assert.equal(receipt(a).currentTurn.saves,7)
    assert.equal(readNotes(a).length,original+7)
    assert.equal(writebackStatus(b).recent.length,0)
    assertPrivate(a)
  })
  test(actor+' all private references yield no tokens or saves; raw credentials and turn refusals never pass the hook',t=>{
    const {a,start,call,stop,before}=pair(t,actor)
    write(a,bad,privateBody)
    start()
    const plan=call({candidates:[bad,{...rootCause,ref:bad.ref}]})
    assert.equal(plan.isolated,2)
    assert.ok(plan.items.every(i=>i.isolated&&!i.candidate&&!i.reviewLink))
    stop()
    assert.equal(receipt(a).outcome.status,'blocked')
    assertPrivate(a,plan)
    start('不要记录。请校对。')
    assert.match(JSON.stringify(before({candidates:[result,bad]})),/AM_NO_WRITE/)
    start('请排查异常并验证图表。')
    const raw=before({candidates:[result,{...bad,claims:[{kind:'open',text:privateBody}]}]})
    assert.match(JSON.stringify(raw),/AM_SENSITIVE_RECORD/)
    assertPrivate(a,raw)
    start('请验证图表和结论。')
    const disguised=before({candidates:[{...result,claims:[{kind:privateBody,text:'补充实验的完整边界。'}]}]})
    assert.match(JSON.stringify(disguised),/AM_SENSITIVE_RECORD/)
    assertPrivate(a,disguised)
  })
  test(actor+' a source becoming sensitive during preview or confirmation invalidates only the bound item',t=>{
    for(const stage of ['preview','confirm','in-flight']){
      const {a,start,call,before,send,after,save,stop}=pair(t,actor)
      cacheAction(a,'mode',{mode:'standard',apply:true})
      start()
      const plan=call({candidates:[result,rootCause]})
      const input={...result,candidate:plan.items[0].candidate}
      if(stage==='confirm')input.confirm=call(input).confirm
      if(stage==='in-flight')assert.deepEqual(before(input,'race'),{})
      write(a,result,privateBody)
      if(stage==='in-flight'){
        const reply=send(input)
        const value=JSON.parse(reply.content[0].text)
        assert.ok(value.itemOnly&&value.isolated&&!reply.isError)
        assert.doesNotMatch(JSON.stringify(value),/TEST_PRIVATE_MARKER/)
        after(input,'race',reply)
      }else{
        const denied=JSON.stringify(before(input))
        assert.match(denied,/AM_SENSITIVE_RECORD/)
        assert.match(denied,/可继续其他/)
      }
      assert.equal(save(rootCause,plan.items[1].candidate).status,'saved')
      stop()
      const row=writebackStatus(a).recent[0]
      assert.deepEqual(row.isolation,{saved:1,isolated:1})
      assert.equal(row.items[0].review,undefined)
      assert.equal(receipt(a).outcome.refusal,undefined)
      assert.equal(reviewData(a).drafts.size,0)
      assertPrivate(a)
    }
  })
  test(actor+' precise independent evidence survives a distant test fixture and is checked again before confirmation',t=>{
    const {a,start,call,before,save,stop}=pair(t,actor)
    const body=['call({question:"token=synthetic"})','','试验记录','',result.summary,'','附页'].join('\n')
    write(a,result,body)
    start()
    const scoped={...result,ref:result.ref+'#L5'}
    const plan=call({candidates:[scoped,rootCause]})
    assert.equal(plan.items[0].status,'ready')
    const input={...scoped,candidate:plan.items[0].candidate}
    const preview=call(input)
    assert.equal(preview.status,'preview')
    write(a,result,body+'\n新版本')
    assert.match(JSON.stringify(before({...input,confirm:preview.confirm})),/AM_STALE_PREVIEW/)
    save(rootCause,plan.items[1].candidate)
    stop()
    start('请复查网格误差的计算过程。')
    const item=call({candidates:[scoped]}).items[0]
    assert.equal(save(scoped,item.candidate).status,'saved')
    stop()
    assert.ok(readNotes(a).some(note=>note.body.includes('grid.md#L5')))
  })
}
