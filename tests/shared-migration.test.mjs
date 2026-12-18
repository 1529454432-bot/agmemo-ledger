import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,append} from './helpers.mjs'
import {projects} from '../lib/base.mjs'
import {applyLocalRatings,manageGlobal,sharedRecall,prepareSharedMigration} from '../lib/global-memory.mjs'
import {assessOne} from '../lib/global-rating.mjs'
import {classifyScope} from '../lib/shared-scope.mjs'
const rating={category:'software',globalScores:[20,10,10,8,7],categoryScores:[32,18,18,13,9],transfer:[8,6,6],scenarios:[],
  boundary:'适用于需要核验恢复步骤的数据库迁移。'}
const summary='数据库迁移失败时，先核对备份并测试数据恢复，再检查表结构是否一致。'
const query={query:'数据库迁移'}
function setup(t,options={}){
  const f=fixture(t),{a,b,dir}=f
  fs.writeFileSync(path.join(a.root,'plan.md'),summary)
  append(a,{target:'mistakes',title:'数据库迁移排查',summary,kind:'verified',ref:'plan.md',source:'合成排查材料'})
  const describe=p=>({id:p.id,label:p.id,status:'ready'})
  const view=()=>manageGlobal(dir,describe)
  const {id}=view().candidates[0]
  const reason='数据库迁移时可复核备份结果。'
  const card={kind:'experience',title:'数据库迁移排查',summary}
  const initial={id,reason,scores:[28,18,18,14,14],scope:'数据迁移',...card,facts:[1]}
  applyLocalRatings(a,[{...initial,...options}])
  const call=(action,more={})=>manageGlobal(dir,describe,{action,revision:view().revision,...more})
  const suggestions=[a,b].map(p=>({id:p.id,suggested:'software',reason:'开发工具和自动化。'}))
  const stage=(args={},opts)=>prepareSharedMigration(dir,describe,view().revision,suggestions,[{id,reason,rating,...args}],opts)
  const values={alpha:'software',bravo:'software'}
  const preview=(categories=values)=>call('previewMigration',{categories})
  const confirm=(categories=values)=>({categories,confirm:preview(categories).migration.confirm})
  return {...f,id,view,call,stage,preview,values,confirm,card,initial}
}
test('migration preview does not publish, confirm covers every category and one rollback restores the original grants',t=>{
  const {dir,view,stage,b,call,values,preview,confirm}=setup(t)
  const baseline=view()
  const config=path.join(dir,'projects.local.json'),before=fs.readFileSync(config,'utf8')
  assert.equal(stage({},{preview:true})[0].level,'category')
  assert.equal(view().revision,baseline.revision)
  const s=stage()
  assert.equal(s.migration.phase,'pending')
  assert.equal(s.migration.rows.length,1)
  assert.deepEqual(s.entries,baseline.entries)
  assert.equal(s.migration.confirm,undefined)
  assert.deepEqual(preview().migration.rows[0].targets,['alpha','bravo'])
  assert.equal(fs.readFileSync(config,'utf8'),before)
  assert.deepEqual(sharedRecall(b,query),[])
  assert.throws(()=>call('migrate',{categories:values,confirm:'invalid'}))
  assert.throws(()=>call('migrate',{...confirm(),categories:{...values,bravo:'hardware'}}))
  assert.throws(()=>preview({alpha:'software'}))
  const result=call('migrate',confirm())
  assert.equal(result.migration.phase,'applied')
  assert.equal(result.migration.canRollback,true)
  assert.equal(result.entries[0].policy.mode,'category')
  assert.equal(result.entries[0].rating.level,'category')
  assert.equal(sharedRecall(b,query).length,1)
  assert.deepEqual(projects(dir).map(p=>p.category),['software','software'])
  const restored=call('rollbackMigration')
  assert.deepEqual(restored.entries,baseline.entries)
  assert.deepEqual(JSON.parse(fs.readFileSync(config,'utf8')),JSON.parse(before))
  assert.equal(restored.migration.phase,'pending')
  assert.deepEqual(sharedRecall(b,query),[])
  assert.throws(()=>call('rollbackMigration'))
})
test('category-only updates preview access, keep pending classifications, and cannot silently widen historical scope',t=>{
  const {id,b,stage,call,values,preview,confirm}=setup(t)
  stage()
  const changed={...values,bravo:'hardware'}
  const first=call('categories',confirm(changed))
  assert.deepEqual(first.entries[0].grants,[])
  assert.deepEqual(first.migration.rows[0].targets,['alpha'])
  const different=preview({...values,alpha:'research'})
  assert.equal(different.migration.rows[0].level,'local')
  assert.deepEqual(different.migration.rows[0].targets,[])
  call('migrate',confirm(changed))
  assert.equal(sharedRecall(b,query).length,0)
  assert.deepEqual(preview().migration.accessChanges.map(x=>x.id),[id])
  call('categories',confirm())
  assert.equal(sharedRecall(b,query).length,1)
  assert.throws(()=>call('rollbackMigration'))
})
test('manual pause, source drift and later approvals invalidate outstanding migration or undo',t=>{
  const {a,id,view,stage,confirm,call}=setup(t)
  stage()
  const saved=confirm()
  const next=call('grant',{id,policy:{mode:'none',category:'general',excluded:[]},grants:[]})
  assert.equal(next.migration.phase,'stale')
  assert.throws(()=>call('migrate',saved))
  assert.throws(()=>stage())
  fs.appendFileSync(path.join(a.root,'plan.md'),'变动')
  assert.equal(view().entries[0].stale,true)
})
test('one-step undo restores the reviewed candidate, recipients, ignore status and feedback',t=>{
  const {call,card,b,id,view}=setup(t,{scores:[23,15,15,13,12]})
  const first=view()
  const ignored=call('ignore',{id})
  assert.equal(ignored.undo.id,id)
  assert.equal(ignored.undo.action,'ignore')
  assert.equal(call('undo',{id}).candidates[0].ignored,false)
  assert.throws(()=>call('undo',{id}))
  const next=call('approve',{id,...card,grants:[b.id]})
  assert.equal(next.undo.id,id)
  assert.equal(sharedRecall(b,query).length,1)
  assert.deepEqual(call('undo',{id}).candidates,first.candidates)
  assert.deepEqual(view().assessment.feedback,first.assessment.feedback)
  assert.deepEqual(sharedRecall(b,query),[])
})
test('malformed promotion stays private and cannot turn a local request into a global preference',t=>{
  const {id,stage,card,call,confirm}=setup(t,{scores:[8,7,12,4,3]})
  const staged=stage({projection:{...card,kind:'preference',facts:[1],scope:'数据迁移'}})
  assert.equal(staged.migration.rows[0].status,'blocked')
  const next=call('migrate',confirm())
  assert.equal(next.entries.length,0)
  assert.equal(next.assessment.rows.find(x=>x.id===id).code,'SCOPE')
})
test('punctuation tricks and additional unsupported actions are not eligible for global sharing',t=>{
  const {a,initial,id}=setup(t)
  const p={...a,category:'software'}
  const scenarios=['research','writing','software'].map((category,i)=>({category,family:i?'verify':'plan',task:'重复同一个迁移操作'+'！。，'[i]}))
  assert.equal(classifyScope(p,{...rating,scenarios,globalScores:[50,15,15,10,10],transfer:[25,15,10]}).rating.level,'category')
  const row={facts:[{kind:'verified',text:summary,index:1}],limits:[]}
  assert.equal(assessOne(p,row,{...initial,summary:summary+'删除原始记录。'},id).code,'UNGROUNDED')
})
