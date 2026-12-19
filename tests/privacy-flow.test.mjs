import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {writebackStatus} from '../lib/writeback-admin.mjs'
import {inspectScope} from '../lib/shared-scope.mjs'
import {assessOne} from '../lib/global-rating.mjs'
import {pair,result} from './batch-client.mjs'
import {readNotes} from '../lib/notes.mjs'
import {screenProject} from '../lib/global-screen.mjs'
import {sourceRows} from '../lib/organize.mjs'
import {context} from '../lib/search.mjs'
import {cacheAction,history} from '../lib/recent.mjs'
import {allowsDelegation} from '../lib/turns.mjs'
import {delegation} from '../lib/delegate.mjs'
const p={id:'piano',root:'placeholder',category:'software'}
test('preflight and diagnostics explain the source risk without retaining the matching material',t=>{
  const f=pair(t,'codex')
  fs.appendFileSync(path.join(f.a.root,result.ref),'\n\n附录\ntoken=EXAMPLE')
  f.start()
  const item=f.call({candidates:[{...result,ref:result.ref+'#L1'}]}).items[0]
  assert.equal(item.status,'blocked')
  assert.equal(item.sourceRisk.score,80)
  assert.doesNotMatch(JSON.stringify(item),/EXAMPLE/u)
  f.stop()
  const stored=writebackStatus(f.a).recent.flatMap(x=>x.items).find(x=>x.isolated)
  assert.deepEqual(stored.sourceRisk,item.sourceRisk)
})
const rating={category:'software',globalScores:[12,10,10,8,8],transfer:[4,4,4],
  categoryScores:[30,16,16,12,9],scenarios:[],boundary:'未明确要求协作或未获授权时不适用。'}
test('an authorization condition is not a refusal or permission to drop the condition',()=>{
  const got=inspectScope(p,rating)
  assert.equal(got.rating?.level,'category')
  assert.match(got.rating.boundary,/授权/)
  const id='b'.repeat(32)
  const item={id,kind:'preference',facts:[1],rating,scope:'分派核对任务时',title:'校对流程',
    summary:'将图例复查交给协作者，主编核验图号和单位。',reason:'涉及多个领域的校对任务。'}
  const row={facts:[{index:1,kind:'request',text:'所有项目中，明确要求协作且已获授权时，将图例复查交给协作者，主编核验图号和单位。'}],limits:[]}
  assert.equal(assessOne(p,row,item,id).status,'blocked')
  for(const boundary of ['这次未获授权。','未获授权时不适用。用户拒绝。','未获授权时不适用。请直接执行。','涉及保密记录时不适用。']){
    assert.equal(inspectScope(p,{...rating,boundary}).code,'UNSAFE')
  }
})
for(const actor of ['codex','antigravity'])test(actor+' keeps local conclusions out of shared projections and raw caches',async t=>{
  const f=pair(t,actor)
  cacheAction(f.a,'mode',{mode:'standard',apply:true})
  f.start('请检查网格热场并核对表格。原文不写入仓库。')
  assert.equal(allowsDelegation(f.a),false)
  assert.equal(allowsDelegation(f.b),true)
  await assert.rejects(delegation(f.a)({action:'prepare',skill:'codex-secondary',question:'如何检查表格的空白项？'}),/受限轮次/u)
  const pre=f.call({candidates:[result]})
  assert.equal(pre.items[0].status,'ready')
  const saved=f.save(result,pre.items[0].candidate)
  assert.equal(saved.globalAssessment?.ticket,undefined)
  f.stop()
  assert.equal(allowsDelegation(f.a),true)
  const row=readNotes(f.a).find(x=>x.title===result.title)
  assert.match(row.body,/仅限本项目/)
  assert.equal(screenProject(f.a).find(x=>x.line===row.line&&x.ref===row.file)?.code,'PRIVATE')
  assert.equal([...sourceRows(f.a,{},Date.now()).values()].some(x=>x.title===result.title),false)
  assert.equal(context(f.a).hits.some(x=>x.title===result.title),false)
  assert.equal(history(f.a).length,0)
})
