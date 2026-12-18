import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {fixture} from './helpers.mjs'
import {pair,result} from './batch-client.mjs'
import {beginOutcome} from '../lib/outcomes.mjs'
import {update} from '../lib/turns.mjs'
import {writebackStatus,writeback} from '../lib/writeback-admin.mjs'
import {cacheAction} from '../lib/recent.mjs'
import {readNotes} from '../lib/notes.mjs'

const line=(status,more={})=>({id:randomUUID(),target:'progress',status,reason:'preflight',preflight:'ready',...more})
const isolated=()=>line('blocked',{preflight:'blocked',code:'SENSITIVE_RECORD',field:'ref',isolated:true})
function report(p,items,flags={}){
  const id=update(p,randomUUID(),s=>{
    beginOutcome(p,s,{query:'图表校对'},'codex')
    s.ended=true
    Object.assign(s.outcome,{items,...flags})
    return s.outcome.id
  })
  return writebackStatus(p).recent.find(row=>row.id===id)
}

test('only confirmed saves count in a mixed receipt and other reviews remain usable',t=>{
  const {a,b}=fixture(t)
  const hidden=isolated()
  const review=line('review',{preflight:'review',reason:'rule',code:'RULE_FILTERED'})
  const row=report(a,[line('saved',{version:randomUUID()}),hidden,review,line('unknown'),line('exists')])
  assert.deepEqual(row.isolation,{saved:1,isolated:1,review:1,unknown:1,exists:1})
  assert.equal(row.items[1].review,undefined)
  assert.equal(row.items[1].help.field,'ref')
  assert.equal(row.items[2].review.origin,'missing')
  assert.equal(writebackStatus(a).pending,1)
  for(const action of ['dismiss','record','scope','evidence'])
    assert.throws(()=>writeback(a,{action,id:hidden.id}))
  const request={action:'dismiss',id:review.id}
  const plan=writeback(a,request)
  assert.equal(writeback(a,request,plan.confirm).status,'saved')
  assert.equal(writebackStatus(a).pending,0)
  assert.deepEqual(writebackStatus(a).recent[0].isolation,{saved:1,isolated:1,skipped:1,unknown:1,exists:1})
  assert.equal(writebackStatus(b).recent.length,0)
})

test('all-isolated is not a success and a legacy whole-turn refusal gets no fabricated isolation counts',t=>{
  const {a}=fixture(t)
  const all=report(a,[isolated(),{...isolated(),field:'summary'}])
  assert.deepEqual(all.isolation,{saved:0,isolated:2})
  assert.equal(all.status,'blocked')
  assert.equal(all.items[1].help.field,'summary')
  const legacy=report(a,[line('review'),{...isolated(),isolated:undefined}],{blocked:true,refusal:'SENSITIVE_RECORD'})
  assert.equal(legacy.isolation,undefined)
  assert.equal(legacy.status,'blocked')
  assert.equal(writebackStatus(a).pending,0)
})

test('a previously safe draft with newly sensitive evidence hides its text and cannot be redirected',t=>{
  const {a,start,call,stop}=pair(t,'codex')
  cacheAction(a,'mode',{mode:'standard',apply:true})
  start()
  call({candidates:[result]})
  stop()
  const item=()=>writebackStatus(a).recent[0].items[0]
  assert.equal(item().review.entry.title,result.title)
  const {id}=item()
  const before=readNotes(a)
  fs.writeFileSync(path.join(a.root,result.ref),['token','PRIVATE_EXAMPLE'].join('='))
  const protectedItem=item()
  assert.equal(protectedItem.review.protected,true)
  assert.equal(protectedItem.review.entry,undefined)
  assert.doesNotMatch(JSON.stringify(protectedItem),/PRIVATE_EXAMPLE|grid\.md|网格热场校验/u)
  assert.throws(()=>writeback(a,{action:'evidence',id}))
  assert.throws(()=>writeback(a,{action:'record',id,entry:{...result,ref:'README.md'}}))
  assert.deepEqual(readNotes(a),before)
})

test('the manager can preview exactly the lines of the selected review and never a caller-supplied range',t=>{
  const {a,start,call,stop}=pair(t,'codex')
  cacheAction(a,'mode',{mode:'standard',apply:true})
  fs.writeFileSync(path.join(a.root,result.ref),['其他段落',result.summary,'重复复算。','末尾段落'].join('\r\n'))
  const value={...result,ref:result.ref+'#L2-L3'}
  start()
  call({candidates:[value]})
  stop()
  const {id}=writebackStatus(a).recent[0].items[0]
  const req={action:'evidence',id}
  const view=writeback(a,req)
  assert.deepEqual(view.range,{start:2,end:3})
  assert.equal(view.text,result.summary+'\n重复复算。')
  assert.throws(()=>writeback(a,{...req,ref:result.ref+'#L1'}))
})
