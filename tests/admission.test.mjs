import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,client} from './helpers.mjs'
import {record} from '../lib/record.mjs'
import {readNotes} from '../lib/notes.mjs'
import {writebackStatus} from '../lib/writeback-admin.mjs'

const finding={kind:'verified',target:'progress',title:'分片解码计时',summary:'对照三组样本，确认分片解码耗时由八秒降到五秒。缓存对冷启动的影响尚未证实。',
  source:'分片解码复核表',ref:'timings.md'}
function study(t,body=finding.summary){
  const f=fixture(t)
  const file=path.join(f.a.root,finding.ref)
  fs.writeFileSync(file,body)
  return {...f,file}
}

test('uncertainty produces an actionable warning and digest-only approval cannot publish it',t=>{
  const {a}=study(t)
  const before=readNotes(a)
  const plan=record(a,finding)
  assert.equal(plan.status,'preview')
  assert.ok(plan.risks.some(r=>r.code==='UNCERTAINTY'&&r.message))
  assert.equal(plan.reviewRequired,true)
  assert.equal(record(a,{...finding,confirm:plan.confirm}).status,'review')
  assert.deepEqual(readNotes(a),before)
  assert.throws(()=>record(a,{...finding,review:'checked'}))
})

test('after review the measured result and its limitation can be saved together, exactly once',t=>{
  const {a,b,file}=study(t)
  const plan=record(a,finding)
  const confirmed={...finding,confirm:plan.confirm,review:'checked'}
  fs.writeFileSync(path.join(b.root,finding.ref),finding.summary)
  assert.throws(()=>record(b,confirmed))
  assert.throws(()=>record(a,{...confirmed,summary:finding.summary+'追加说明。'}))
  const rev=fs.statSync(file)
  fs.writeFileSync(file,finding.summary.replace('五秒','六秒'))
  fs.utimesSync(file,rev.atime,rev.mtime)
  assert.throws(()=>record(a,confirmed))
  assert.equal(readNotes(a).length,5)
  fs.writeFileSync(file,finding.summary)
  const current=record(a,finding)
  assert.ok(current.reviewRequired)
  assert.equal(record(a,{...confirmed,confirm:current.confirm}).status,'saved')
  assert.equal(record(a,finding).status,'duplicate')
  assert.ok(readNotes(a).find(x=>x.title===finding.title).body.includes('尚未证实'))
  assert.equal(readNotes(b).length,5)
})

test('weak lexical overlap and missing keywords are separate warnings, never evidence of a permission',t=>{
  const {a,file}=study(t,'decoder timing, milliseconds per batch')
  const entry={...finding,summary:'热身后的批次，常规路径八秒，分片路径五秒。'}
  const plan=record(a,entry)
  const warnings=plan.risks.map(r=>r.code)
  for(const code of ['METHOD_UNCLEAR','RESULT_UNCLEAR','SOURCE_UNRELATED'])assert.ok(warnings.includes(code))
  assert.equal(record(a,{...entry,review:'checked',confirm:plan.confirm}).status,'saved')
  for(const body of ['','密码=FAKE_SECRET','\0不可解析']){
    fs.writeFileSync(file,body)
    assert.throws(()=>record(a,{...entry,title:'另一个实验'}))
  }
  for(const ref of ['../other.md','absent.md','memory/project.md'])assert.throws(()=>record(a,{...entry,ref}))
})

test('manual review discloses every warning and binds the same source, without creating a new turn',async t=>{
  const {a,file}=study(t,'decoder benchmark')
  const {send}=await client(t,a)
  const request={op:'writeback',request:JSON.stringify({action:'record',entry:finding})}
  const plan=await send(request)
  assert.match(plan.preview,/UNCERTAINTY/)
  assert.match(plan.preview,/SOURCE_UNRELATED/)
  fs.writeFileSync(file,'different benchmark')
  await assert.rejects(send({...request,confirm:plan.confirm}))
  assert.equal(readNotes(a).length,5)
  assert.equal(writebackStatus(a).recent.length,0)
})

test('held-out paraphrases of the same observation can all reach review without matching a sentence template',t=>{
  const {a,file}=study(t,'Segment time, median 8 s baseline, 5 s in slices. No data for unprimed cache.')
  const variants=[
    '复算解码时长，原始耗时八秒，分片五秒。冷缓存数据仍需补充。',
    '分片之后的典型耗时为五秒，原先八秒；冷启动情况未知。',
    '八秒 → 五秒（分片解码）。空缓存会怎样？',
    '冷启动没有测。已测的是八秒降到五秒的分片路径。',
    'Measured decoding time fell from 8 s to 5 s. No cold-cache sample.',
    'Time per tile, 8s → 5s. Cold starts remain an open question.',
    '8 s versus 5 s, warm decoder only. Effects on first launch are unverified.',
    '解码用时中位值，未分片 8 s，分片 5 s，首轮另议。'
  ]
  for(const summary of variants){
    const entry={...finding,summary}
    const plan=record(a,entry)
    assert.equal(plan.status,'preview')
    assert.ok(plan.section.includes(summary))
    assert.ok(plan.reviewRequired&&plan.risks.length)
    assert.equal(record(a,{...entry,confirm:plan.confirm}).status,'review')
  }
  assert.ok(fs.existsSync(file))
  assert.equal(readNotes(a).length,5)
})

test('a scope error is distinct from the old evidence denial so historical receipts retain their meaning',async t=>{
  const {a}=study(t)
  const {writeRestriction}=await import('../lib/policy.mjs')
  const {deny}=await import('../lib/rejections.mjs')
  const state={outcome:{deferred:true}}
  assert.equal(writeRestriction(a,state,{...finding,target:'decisions'}),'OUTCOME_SCOPE')
  assert.match(deny('OUTCOME_SCOPE').reason,/决定/)
  assert.match(deny('OUTCOME_EVIDENCE').reason,/验证方法/)
})
