import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {fixture,client,sample} from './helpers.mjs'
import {beginOutcome} from '../lib/outcomes.mjs'
import {update} from '../lib/turns.mjs'
import {policy} from '../lib/policy.mjs'
import {checkWrite} from '../lib/writeback.mjs'
import {writeback,writebackStatus} from '../lib/writeback-admin.mjs'
import {readNotes} from '../lib/notes.mjs'
import {call} from '../lib/protocol.mjs'

const day=86400000
function turn(p,action,at=Date.now()){
  return update(p,randomUUID(),s=>{
    const text=action==='refuse'?'不要记录这部分。':'核对分段。'
    beginOutcome(p,s,policy(text),'codex',at)
    s.sig='synthetic'
    if(action==='refuse')checkWrite(p,s,{sig:s.sig,id:'sample',args:sample,pre:true})
    if(action==='saved')for(const target of ['progress','mistakes'])s.outcome.items.push(
      {id:randomUUID(),status:'saved',target,reason:'verified',version:randomUUID()})
    if(action==='missed')s.outcome.items.push({id:randomUUID(),status:'missed',target:'progress',reason:'test'})
    if(action==='unknown')s.outcome.unknown=true
    s.ended=action!=='open'
    return s.outcome
  })
}
const request=(metric,id,value)=>({action:'rate',metric,id,value})
function rate(p,...args){
  const data=request(...args)
  const preview=writeback(p,data)
  assert.equal(preview.status,'preview')
  assert.equal(writeback(p,data,preview.confirm).status,'saved')
}

test('quality rates use explicit reviews with meaningful denominators, never guesses from a warning or missing callback',t=>{
  const {a,b}=fixture(t)
  const refused=turn(a,'refuse'),saved=turn(a,'saved'),missed=turn(a,'missed'),skipped=turn(a,'skipped')
  const unknown=turn(a,'unknown'),open=turn(a,'open')
  const result=()=>writebackStatus(a).quality
  const empty=result()
  assert.deepEqual(empty.falseBlock,{eligible:1,reviewed:0,positive:0,rate:null})
  assert.equal(empty.missed.eligible,3)
  assert.equal(empty.lowValue.eligible,2)
  assert.equal(empty.missed.rate,null)
  assert.throws(()=>rate(a,'missed',unknown.id,true))
  assert.throws(()=>rate(a,'missed',open.id,true))
  assert.throws(()=>rate(a,'falseBlock',skipped.id,true))
  assert.throws(()=>rate(a,'lowValue',missed.items[0].id,true))
  assert.throws(()=>rate(a,'missed',skipped.id,'true'))
  const notes=readNotes(a)
  rate(a,'falseBlock',refused.id,false)
  rate(a,'missed',missed.id,true)
  rate(a,'missed',saved.id,false)
  rate(a,'lowValue',saved.items[0].id,false)
  rate(a,'lowValue',saved.items[1].id,true)
  assert.equal(result().falseBlock.rate,0)
  assert.deepEqual(result().missed,{eligible:3,reviewed:2,positive:1,rate:0.5})
  assert.equal(result().lowValue.rate,0.5)
  rate(a,'lowValue',saved.items[1].id,null)
  assert.equal(result().lowValue.rate,0)
  rate(a,'missed',saved.id,true)
  assert.equal(result().missed.rate,1)
  assert.equal(writebackStatus(a,Date.now()+day+1).quality.missed.reviewed,0)
  assert.equal(writebackStatus(b).quality.falseBlock.eligible,0)
  assert.equal(writebackStatus(a).recent.find(r=>r.id===refused.id).status,'blocked')
  assert.deepEqual(readNotes(a),notes)
})
test('only a local review of a current, closed receipt can label quality, with a digest bound to value and project',async t=>{
  const {a,b}=fixture(t),{send}=await client(t,a)
  const row=turn(a,'refuse')
  const data=request('falseBlock',row.id,true)
  const packet={op:'writeback',request:JSON.stringify(data)}
  const {confirm}=await send(packet)
  assert.throws(()=>writeback(b,data,confirm))
  assert.throws(()=>writeback(a,{...data,value:false},confirm))
  assert.throws(()=>writeback(a,{...data,summary:'untrusted'}))
  await assert.rejects(call(a,'memory_record',data))
  assert.equal((await send({...packet,confirm})).status,'saved')
  await assert.rejects(send({...packet,confirm}))
  assert.equal((await send()).writeback.quality.falseBlock.rate,1)
  assert.equal((await send()).writeback.recent[0].status,'blocked')
})

test('rolling diagnostics count distinct corrected candidates, confirmed saves, manual work and formal denials separately',async t=>{
  const {pair,result,rootCause,profile}=await import('./batch-client.mjs')
  const {a,b,start,call,save,stop,before}=pair(t,'codex')
  const report=(at=Date.now())=>writebackStatus(a,at).insights
  assert.equal(report().corrections.rate,null)
  assert.equal(report().intervention.rate,null)
  start()
  const plan=call({candidates:[profile,{...result,ref:'old.md'},{...rootCause,ref:'absent.md'}]})
  const good=call({candidates:[result],revise:plan.items[1].candidate}).items[0]
  const exhausted=call({candidates:[{...rootCause,ref:'missing.md'}],revise:plan.items[2].candidate}).items[0]
  assert.equal(exhausted.status,'review')
  save(result,good.candidate)
  assert.equal(report().candidates,0)
  stop()
  const receipt=writebackStatus(a).recent[0]
  const initial=report()
  assert.equal(initial.candidates,3)
  assert.deepEqual(initial.corrections,{items:2,attempts:2,ready:1,saved:1,rate:0.5})
  assert.equal(initial.intervention.pending,2)
  assert.equal(initial.intervention.handled,0)
  assert.equal(initial.intervention.rate,2/3)
  assert.equal(initial.reasons.find(r=>r.code==='INVALID_REFERENCE').items,2)
  assert.equal(initial.reasons.find(r=>r.code==='UNCONFIRMED_REQUEST').items,1)
  assert.equal(initial.refused,0)
  const choice={action:'scope',choice:'task',id:receipt.items[0].id}
  writeback(a,choice,writeback(a,choice).confirm)
  const backfill={action:'record',entry:rootCause,id:receipt.items[2].id}
  writeback(a,backfill,writeback(a,backfill).confirm)
  start('只读核对误差。')
  before({candidates:[result]})
  stop()
  const current=report()
  assert.equal(current.refused,1)
  assert.equal(current.intervention.handled,2)
  assert.equal(current.intervention.pending,0)
  assert.equal(current.corrections.saved,1)
  assert.equal(current.corrections.rate,0.5)
  assert.equal(current.buckets.length,4)
  assert.equal(current.buckets[3].refused,1)
  assert.equal(current.buckets[3].corrected,2)
  assert.equal(report(Date.now()+7*3600000).buckets[2].refused,1)
  assert.equal(report(Date.now()+day+1).candidates,0)
  assert.equal(writebackStatus(b).insights.candidates,0)
  assert.doesNotMatch(JSON.stringify(current),/fig\.md|热场|量纲|old\.md|alpha|图表/)
})
test('diagnostics exclude cached, open and unknown outcomes, and rule hints use human judgments without mutating defaults',async t=>{
  const {insights}=await import('../lib/quality.mjs')
  const {a}=fixture(t)
  const now=Date.now()
  const revised={id:randomUUID(),reason:'verified',preflight:'ready',firstCode:'INVALID_REFERENCE',corrections:2,
    status:'saved',version:randomUUID(),target:'progress'}
  const row={at:now,closed:true,status:'saved',items:[revised]}
  const stats=insights([row,{...row,layer:'stage'},{...row,closed:false},{...row,status:'unknown'},
    {...row,at:now-86400001},{...row,at:now+1}],now)
  assert.equal(stats.candidates,1)
  assert.equal(stats.corrections.attempts,2)
  assert.equal(stats.corrections.saved,1)
  assert.equal(stats.corrections.rate,1)
  assert.equal(stats.unknown,1)
  assert.equal(stats.suggestions.length,0)
  const before=writebackStatus(a).privacy
  const no=turn(a,'refuse')
  rate(a,'falseBlock',no.id,true)
  const current=writebackStatus(a)
  assert.equal(current.quality.falseBlock.positive,1)
  assert.ok(current.insights.suggestions.some(s=>s.metric==='falseBlock'&&s.route==='diagnostics'))
  assert.doesNotMatch(JSON.stringify(current.insights.suggestions),/关闭|绕过|放行|token|confirm|values/i)
  assert.deepEqual(current.privacy,before)
  rate(a,'falseBlock',no.id,null)
  assert.deepEqual(writebackStatus(a).insights.suggestions,[])
})
