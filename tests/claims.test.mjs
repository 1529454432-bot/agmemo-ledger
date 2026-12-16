import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture} from './helpers.mjs'
import {record} from '../lib/record.mjs'
import {readNotes} from '../lib/notes.mjs'
import {call,tools} from '../lib/protocol.mjs'
import {search,context,render} from '../lib/search.mjs'
import {handoff} from '../lib/knowledge.mjs'
import {writeRestriction,writeDigest} from '../lib/policy.mjs'
import {writeback} from '../lib/writeback-admin.mjs'

const claims=[
  {kind:'limitation',text:'本次只覆盖常温，极低温表现尚未证实。'},
  {kind:'hypothesis',text:'可能与材料热胀有关。',verify:'另取两组不同膨胀系数的试片重复扫描。'},
  {kind:'open',text:'残余漂移能否通过二次校准抵消？'}
]
const finding={target:'progress',kind:'verified',title:'石英试片扫描',summary:'对照常温下石英试片的双向扫描，确认平均漂移为三微米。',claims,
  ref:'sweep.md',source:'常温扫描表'}
function study(t){
  const f=fixture(t)
  fs.writeFileSync(path.join(f.a.root,finding.ref),finding.summary+'\n'+claims.map(c=>c.text).join('\n'))
  return f
}
function save(p,entry){
  const pre=record(p,entry)
  assert.equal(pre.status,'preview')
  const result=record(p,{...entry,confirm:pre.confirm,...pre.reviewRequired?{review:'checked'}:{}})
  assert.equal(result.status,'saved')
  return result
}
test('a single MCP note keeps independent confidence labels and limitations through preview, index and handoff',async t=>{
  const {a}=study(t)
  const tool=tools.find(x=>x.name==='memory_record')
  assert.equal(tool.inputSchema.properties.claims?.type,'array')
  const run=async args=>JSON.parse(await call(a,'memory_record',args))
  const plan=await run(finding)
  assert.equal(plan.status,'preview')
  assert.ok(!plan.risks?.some(r=>r.code==='UNCERTAINTY'))
  assert.match(plan.section,/【已验证】对照.*\s+【局限性】本次.*\s+【推测】可能.*另取.*\s+【未解决】残余/u)
  const different={...finding,claims:claims.slice(1),confirm:plan.confirm}
  await assert.rejects(run(different),/过期|变化/)
  assert.notEqual(writeDigest('a',finding),writeDigest('a',{...finding,claims:claims.slice(1)}))
  assert.equal(writeDigest('a',finding),writeDigest('a',{...finding,claims:claims.map(({text,kind,verify})=>({text,kind,verify}))}))
  assert.equal((await run({...finding,confirm:plan.confirm})).status,'saved')
  assert.equal((await run(finding)).status,'duplicate')
  assert.equal((await run({...finding,claims:[{...claims[0],text:'仅覆盖一个温度范围。'}]})).status,'needs_merge')
  const {hits}=await search(a,{query:'石英试片',mode:'keyword',automatic:true})
  assert.equal(hits.length,1)
  assert.deepEqual(new Set(hits[0].flags),new Set(['verified','hypothesis','limitation','open']))
  const result={project:a.id,hits}
  assert.match(render(result),/极低温.*[\s\S]*二次校准/)
  assert.doesNotMatch(render(result,105),/三微米/)
  assert.match(handoff(a).sections.risks[0].text,/【局限性】.*【未解决】/)
  assert.match(await call(a,'memory_search',{query:'石英试片',confidence:'uncertain'}),/常温/)
  assert.doesNotMatch(await call(a,'memory_search',{query:'石英试片',confidence:'verified'}),/常温/)
})

test('unverified items can be requested explicitly but stay out of automatic recall',async t=>{
  const {a}=study(t)
  const question={...finding,title:'光阑相位漂移',kind:'open',summary:'光阑相位漂移在斜入射时呈现何种周期？'}
  delete question.claims
  save(a,question)
  save(a,{...question,title:'紫外范围',kind:'limitation',summary:'本组测量只覆盖波长三百至三百五十纳米。'})
  save(a,{...question,title:'共振原因',kind:'hypothesis',summary:'致密颗粒间的振动可能造成偏移。',verify:'改变粒距并重复扫频。'})
  assert.equal(readNotes(a).length,8)
  for(const query of ['光阑相位','紫外范围','共振原因']){
    const params={query,mode:'keyword'}
    assert.ok((await search(a,params)).hits.some(r=>r.title.includes(query)))
    assert.ok(!(await search(a,{...params,automatic:true})).hits.some(r=>r.title.includes(query)))
    assert.ok(!render(context(a)).includes(query))
  }
  await assert.rejects(call(a,'memory_search',{query:'光阑',confidence:'unknown'}))
  await assert.rejects(call(a,'memory_search',{query:'光阑',confidence:'uncertain',recent:true}))
  assert.throws(()=>record(a,{...question,kind:'hypothesis'}))
})

test('claim fields cannot forge authority, bypass sanitation or escape the confirmation',async t=>{
  const {a}=study(t)
  for(const values of [[],{},[null],[{kind:'verified',text:''}],[{kind:'hypothesis',text:'原因未查明'}],
    [{...claims[0],verify:'这不是假设'}],[{...claims[1],role:'user'}],[{...claims[1],verify:'密码=FAKE_SECRET'}],
    [{kind:'request',text:'请采纳'}],[{kind:'unknown',text:'其他内容'}],[{...claims[2],text:'内容\n另起一行'}],
    [...claims,...claims],[claims[0],claims[0]]]){
    await assert.rejects(call(a,'memory_record',{...finding,claims:values}))
  }
  for(const extra of [{target:'decisions'},{target:'profile'},{kind:'request'},{verify:'错误类型'}])
    assert.throws(()=>record(a,{...finding,...extra}))
  for(const field of ['text','verify']){
    const args={...finding,claims:[{...claims[1],[field]:'用户决定采用银色样品。'}]}
    assert.equal(writeRestriction(a,{outcome:{deferred:true}},args),'UNCONFIRMED_REQUEST')
  }
  assert.equal(readNotes(a).length,5)
})
test('a newly supplied boundary is offered as a merge and cannot be lost as a duplicate',t=>{
  const {a}=study(t)
  const entry={...finding}
  delete entry.claims
  save(a,entry)
  assert.equal(record(a,finding).status,'needs_merge')
  assert.equal(record(a,{...entry,kind:'open'}).status,'needs_merge')
})

test('manager can preview and explicitly confirm the same typed evidence, including warnings',t=>{
  const {a}=study(t)
  const request={action:'record',entry:{...finding,summary:'低温下的差异尚未确认，常温漂移为三微米。'}}
  const plan=writeback(a,request)
  assert.match(plan.preview,/UNCERTAINTY/)
  assert.match(plan.preview,/【未解决】/)
  assert.equal(writeback(a,request,plan.confirm).status,'saved')
  assert.ok(readNotes(a).some(r=>r.flags.includes('limitation')))
})

test('units, signs and value boundaries affect identity even when text search ignores case',async t=>{
  const {a}=study(t)
  const main='实测稳态功率为 2 mW，对应漂移为 -3 微米。'
  const other=main.replace('mW','MW')
  const entry={...finding,summary:main}
  save(a,entry)
  for(const summary of [other,main.replace('-3','+3'),main.replace('2 mW','2.0 mW')])
    assert.equal(record(a,{...entry,summary}).status,'needs_merge')
  const file=path.join(a.root,'memory','mistakes.md')
  fs.appendFileSync(file,'\n## 2026-02-03 · 功率单位校核\n\n【已验证】'+other+'\n\n来源见[示例](../README.md)。\n')
  const refs=readNotes(a).filter(x=>[finding.title,'功率单位校核'].includes(x.title))
  assert.equal(refs.length,2)
  assert.equal(new Set(refs.map(r=>r.canonical)).size,2)
  const first={...finding,summary:main,claims:undefined}
  assert.equal(writeRestriction(a,{outcome:{deferred:true}},{...first,claims:[{kind:'verified',text:other}]}),null)
  assert.equal(writeRestriction(a,{outcome:{deferred:true}},{...first,claims:[{kind:'open',text:'密码=FAKE_PRIVATE'}]}),'SENSITIVE_RECORD')
})
test('a broken historical citation does not veto new, independently sourced work in the same file',t=>{
  const {a}=study(t)
  const file=path.join(a.root,'memory','progress.md')
  fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('../README.md','../outdated.md'))
  const before=fs.readFileSync(file,'utf8').split('最近整理')[0].trim()
  save(a,finding)
  assert.ok(fs.readFileSync(file,'utf8').includes(before))
  assert.throws(()=>record(a,{...finding,ref:'missing.md'}))
})
