import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,client,append} from './helpers.mjs'
import {readNotes,sourceSummary} from '../lib/notes.mjs'
import {record,undo} from '../lib/record.mjs'
import {search} from '../lib/search.mjs'
import {handoff} from '../lib/knowledge.mjs'
import {admin} from '../lib/organizer-admin.mjs'
import {schedule,claim} from '../lib/organize.mjs'
import {submit} from '../lib/review.mjs'

const summary='复算轮轴径向偏移，确认误差低于两毫米。'
const item={title:'轮轴径向偏移复算',target:'progress',kind:'verified',summary,source:'偏移量对照表',ref:'check.md#L2-L3'}
const sample='背景材料\n'+summary+'\n轮轴径向偏移复算完成。\n\n\n\n\n'
const privateMarker='outside-range-marker'
const body=sample+privateMarker+'\ntoken=synthetic\n'
const apply=p=>admin(p,{action:'inspect'},admin(p,{action:'inspect'}).confirm)
const drift=p=>admin(p,{action:'status'}).history.items.find(row=>row.title===item.title)
function setup(t){
  const {a,b}=fixture(t),file=path.join(a.root,'check.md')
  fs.writeFileSync(file,body)
  return {a,b,file}
}

test('range survives Markdown, handoff and archive checks without loading source text into notes or search',async t=>{
  const {a,b}=setup(t)
  const {status}=append(a,item)
  assert.equal(status,'saved')
  const row=readNotes(a,{checkLinks:true}).find(r=>r.title===item.title)
  assert.ok(row.body.includes('](../'+item.ref+')'))
  assert.ok(handoff(a).markdown.includes(item.ref))
  assert.ok(!handoff(b).markdown.includes(item.ref))
  const found=await search(a,{query:item.title,mode:'keyword'})
  assert.ok(found.hits.some(r=>r.title===item.title))
  assert.doesNotMatch(JSON.stringify([found,handoff(a),readNotes(a)]),/outside-range-marker|token=synthetic/)
  const archive=path.join(a.root,'memory','archive','example.md')
  const section='## 2026-01-10 · 轮轴复算存档\n\n【已验证】'+summary+'\n\n来源见[结果](../../'+item.ref+')。\n'
  fs.writeFileSync(archive,section)
  assert.equal(sourceSummary(a).archived,2)
  fs.writeFileSync(archive,section.replace('#L2-L3','#L50'))
  assert.throws(()=>sourceSummary(a))
})

test('every recording target rejects unsafe or unrelated ranges and binds the entire file to the preview',t=>{
  const {a,file}=setup(t)
  const scope={confirmedConvention:true}
  for(const target of ['progress','mistakes','decisions','profile','convention']){
    const kind=['profile','convention'].includes(target)?'request':'verified'
    const entry={...item,target,kind,ref:'check.md#L2'}
    for(const ref of ['check.md#L9','check.md#L0','check.md#L8','check.md#L2-L3#L5','../check.md#L2'])
      assert.throws(()=>record(a,{...entry,ref},'',scope))
    assert.throws(()=>record(a,{...entry,summary:'会议安排的桌椅颜色使用浅蓝色。'},'',scope))
    const preview=record(a,entry,'',scope)
    assert.equal(preview.status,'preview')
    fs.appendFileSync(file,'\n')
    assert.throws(()=>record(a,{...entry,confirm:preview.confirm,review:'checked'},'',scope),/预览已过期/)
  }
  assert.equal(readNotes(a).length,5)
})

test('initial range baselines match the history scan, drift outside the selection invalidates a live lease',t=>{
  const {a,file}=setup(t)
  append(a,item)
  apply(a)
  assert.equal(drift(a),undefined)
  schedule(a,'queue')
  const work=claim(a,'codex')
  assert.doesNotMatch(JSON.stringify(work),/outside-range-marker|token=synthetic|check\.md/)
  fs.writeFileSync(file,body.replace(privateMarker,'another-safe-comment'))
  assert.throws(()=>submit(a,'codex',work.token,{items:[]}),/来源/)
  apply(a)
  assert.ok(drift(a).concerns.includes('changed'))
  fs.writeFileSync(file,sample+'password=example-only')
  apply(a)
  assert.ok(drift(a).concerns.includes('unavailable'))
  assert.ok(!handoff(a).markdown.includes(item.ref))
})

test('raw editor and restored ranges recheck the underlying file on confirmation',async t=>{
  const {a,file}=setup(t)
  const {send,apply:save}=await client(t,a)
  const id=readNotes(a).find(x=>x.kind==='progress').id
  const input={op:'edit',id,title:item.title,body:'【已验证】'+summary+'\n\n来源见[依据](../'+item.ref+')。'}
  await assert.rejects(()=>send({...input,body:input.body.replace(summary,'朗读颜色标识。')}))
  await assert.rejects(()=>send({...input,body:input.body.replace(summary,summary+'\n\n【已验证】朗读颜色标识。')}))
  await assert.rejects(()=>send({...input,body:input.body.replace('#L2-L3','#L9')}))
  const preview=await send(input)
  fs.appendFileSync(file,'\n')
  await assert.rejects(()=>send({...input,confirm:preview.confirm}),/预览已过期/)
  assert.equal((await save(input)).status,'saved')
  const fresh=readNotes(a).find(x=>x.title===item.title)
  const {version}=await save({op:'delete',id:fresh.id})
  const plan=undo(a,version)
  fs.appendFileSync(file,'\n')
  assert.throws(()=>undo(a,version,plan.confirm),/预览已过期/)
  assert.equal(undo(a,version,undo(a,version).confirm).status,'saved')
  fs.appendFileSync(file,'\n')
  apply(a)
  assert.ok(drift(a).concerns.includes('changed'))
})
