import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,append,client,sample} from './helpers.mjs'
import {undo} from '../lib/record.mjs'
import {graph,relation,handoff} from '../lib/knowledge.mjs'
import {schedule,claim,snapshot} from '../lib/organize.mjs'
import {review,submit} from '../lib/review.mjs'

function approved(p,request){
  return relation(p,request,relation(p,request).confirm)
}
test('scoped edges need a reviewed pair, are filtered when evidence changes and return on undo',async t=>{
  const {a,b,run}=fixture(t)
  const {send,apply}=await client(t,a)
  const g=graph(a)
  assert.equal(g.nodes.length,4)
  assert.equal(g.edges.length,0)
  const [one,two]=g.nodes
  const request={action:'relate',src:one.id,dst:two.id,relation:'depends'}
  const plan=relation(a,request)
  assert.equal(plan.status,'preview')
  assert.throws(()=>relation(b,request,plan.confirm))
  assert.throws(()=>relation(a,{...request,src:two.id},plan.confirm))
  assert.throws(()=>relation(a,{...request,dst:graph(b).nodes[1].id},plan.confirm))
  assert.throws(()=>relation(a,{...request,relation:'supports'},plan.confirm))
  assert.equal(approved(a,request).status,'saved')
  assert.throws(()=>approved(a,request))
  assert.equal((await send()).organize.graph.edges.length,1)
  assert.equal(graph(b).edges.length,0)
  assert.equal(JSON.parse(run('cli',['organize','graph'])).edges[0].relation,'depends')
  const note=(await send()).notes.find(x=>x.id===one.noteId)
  const {version}=await apply({op:'edit',id:note.id,title:'新版记录',body:note.body})
  assert.equal(graph(a).edges.length,0)
  undo(a,version,undo(a,version).confirm)
  assert.equal(graph(a).edges.length,1)
  approved(a,{...request,action:'unlink'})
  assert.equal(graph(a).edges.length,0)
})
test('approved conflicts are graph facts, replacement history follows the Markdown version',t=>{
  const {a}=fixture(t)
  append(a)
  schedule(a,'queue')
  const work=claim(a,'codex')
  const sources=work.entries.filter(x=>x.kind==='decisions').map(x=>x.id).toReversed()
  submit(a,'codex',work.token,{items:['conflict','supersede'].map(type=>({type,sources,reason:'规则更新'}))})
  assert.equal(graph(a).edges.length,0)
  const versions=snapshot(a).drafts.map(item=>{
    const request={action:'accept',id:item.id}
    return review(a,request,review(a,request).confirm).version
  })
  const g=graph(a)
  assert.ok(g.edges.some(x=>x.relation==='contradicts'))
  assert.ok(g.edges.some(x=>x.relation==='supersedes'&&x.derived))
  assert.equal(g.nodes.filter(x=>x.obsolete).length,1)
  undo(a,versions[1],undo(a,versions[1]).confirm)
  assert.deepEqual(graph(a).edges.map(x=>x.relation),['contradicts'])
})
test('a grounded handoff retains evidence levels and file references, with no raw or profile content',t=>{
  const {a,b,run}=fixture(t)
  append(a,{...sample,title:'检查多分区并发',kind:'hypothesis',summary:'两套分区可能互相覆盖，需要补充并发测试。'})
  const draft=handoff(a)
  assert.equal(draft.actor,'rules')
  assert.ok(draft.sections.risks.some(x=>x.text.includes('并发')))
  assert.ok(draft.sections.progress.length)
  for(const line of Object.values(draft.sections).flat())for(const ref of line.refs)
    assert.equal(graph(a).nodes.find(x=>x.id===ref.id)?.noteId,ref.noteId)
  assert.match(draft.markdown,/推测/)
  assert.match(draft.markdown,/README\.md/)
  assert.match(draft.markdown,/memory\/progress\.md#L/)
  assert.doesNotMatch(draft.markdown,/偏好记录|旧装置|bravo|网格/)
  assert.doesNotMatch(handoff(b).markdown,/alpha|并发/)
  assert.equal(JSON.parse(run('cli',['organize','handoff'])).markdown,draft.markdown)
})
test('client handoff lines require same-batch citations and vanish when their source is stale',t=>{
  const {a}=fixture(t)
  schedule(a,'queue')
  const work=claim(a,'codex')
  const cite=work.entries.find(x=>x.kind==='progress').id
  const post=report=>submit(a,'codex',work.token,{items:[],report})
  assert.throws(()=>post({next:[{text:'复核本地用例',sources:['foreign']}]}))
  assert.throws(()=>post({next:[{text:'复核本地用例',sources:[cite],verified:true}]}))
  assert.throws(()=>post({next:[{text:'password=fake',sources:[cite]}]}))
  post({next:[{text:'复核本地用例',sources:[cite]}]})
  assert.equal(handoff(a).actor,'codex')
  assert.match(handoff(a).markdown,/复核本地用例/)
  assert.match(handoff(a).markdown,/待复核/)
  fs.appendFileSync(path.join(a.root,'memory','progress.md'),'\n后来修订。\n')
  assert.equal(handoff(a).actor,'rules')
  assert.doesNotMatch(handoff(a).markdown,/复核本地用例/)
})
