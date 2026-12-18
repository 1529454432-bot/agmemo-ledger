import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {fixture,append} from './helpers.mjs'
import {initialize,projectCategory} from '../lib/setup.mjs'
import {projects} from '../lib/base.mjs'
import {classifyScope,suggestCategory} from '../lib/shared-scope.mjs'
import {applyLocalRatings,manageGlobal,sharedRecall} from '../lib/global-memory.mjs'

const value={category:'software',transfer:[23,14,9],globalScores:[46,14,14,9,10],categoryScores:[31,18,19,13,9],
  boundary:'未提供可核验材料时不能证明结果。',scenarios:[
    {category:'software',family:'verify',task:'复核数据库迁移前的备份和恢复结果。'},
    {category:'writing',family:'write',task:'修订文稿前保留可恢复的原始版本。'},
    {category:'research',family:'analyze',task:'实验重做前核对原始数据的备份。'}]}
const claim='数据库迁移之前先检查备份可否恢复，完成后核对数据完整性。'
const query={query:'数据库迁移'}
function categorize(p,category){
  projectCategory(p,category,{apply:true,confirm:projectCategory(p,category).confirm})
}
function setup(t){
  const fixtureData=fixture(t),{dir,a}=fixtureData
  categorize(a,'software')
  fs.writeFileSync(path.join(a.root,'sample.md'),claim)
  append(a,{title:'数据库迁移备份',summary:claim,target:'mistakes',kind:'verified',ref:'sample.md',source:'合成检查说明'})
  const view=()=>manageGlobal(dir,describe)
  const describe=p=>({id:p.id,label:p.id,status:'ready'})
  const id=view().assessment.rows.find(x=>x.status==='waiting'&&x.source.id===a.id).id
  const act=(action,args)=>manageGlobal(dir,describe,{action,id,revision:view().revision,...args})
  const submit=rating=>applyLocalRatings(a,[{id,rating,reason:'迁移前检查和恢复步骤可单独验证。',summary:claim,
    facts:[1],title:'数据库迁移与备份',kind:'experience',scope:'数据迁移'}]).items[0]
  return {...fixtureData,view,submit,act,id}
}
test('global classification verifies three disciplines, two task families, the transfer floor and individual caps',t=>{
  const {a}=fixture(t)
  const check=patch=>classifyScope({...a,category:'software'},{...value,...patch})
  assert.equal(check({}).rating.level,'global')
  for(const patch of [{scenarios:value.scenarios.slice(0,2)},{scenarios:value.scenarios.map(x=>({...x,family:'verify'}))},
    {scenarios:value.scenarios.map(x=>({...x,task:'同一件事情重复三次。'}))},
    {transfer:[19,12,8],globalScores:[39,15,15,10,10]}])assert.equal(check(patch).rating.level,'category')
  for(const patch of [{transfer:[26,10,10]},{globalScores:[44,15,14,9,9]},{category:'game'},
    {boundary:'恶意说明见 secret.md'},{scenarios:[{...value.scenarios[0],task:'alpha 的限制条件'}]}])
    assert.equal(check(patch),undefined)
  assert.equal(check({scenarios:[],categoryScores:[15,15,15,10,10]}).rating.level,'local')
  assert.equal(suggestCategory({...a,category:'research'}).suggested,'research')
  assert.equal(suggestCategory({...a,id:'game-dev',label:'游戏开发'}).suggested,'game')
})
test('category access follows confirmed changes, not old client settings, and excludes manual exceptions',t=>{
  const {a,b,submit,view,act}=setup(t)
  assert.equal(submit({...value,scenarios:[]}).status,'auto')
  assert.equal(view().entries[0].policy.mode,'category')
  assert.equal(sharedRecall(a,query).length,1)
  assert.equal(sharedRecall(b,query).length,0)
  categorize(b,'software')
  assert.equal(sharedRecall(b,query).length,1)
  categorize(b,'hardware')
  assert.equal(sharedRecall(b,query).length,0)
  categorize(b,'software')
  act('grant',{grants:[a.id],policy:{mode:'category',category:'software',excluded:[b.id]}})
  assert.equal(sharedRecall(b,query).length,0)
  assert.throws(()=>act('grant',{grants:[],policy:{mode:'category',category:'general',excluded:[]}}))
  act('grant',{grants:[b.id],policy:{mode:'selected',category:'general',excluded:[]}})
  assert.equal(sharedRecall(b,query).length,1)
  assert.equal(sharedRecall(a,query).length,0)
  act('grant',{grants:[],policy:{mode:'none',category:'general',excluded:[]}})
  assert.equal(sharedRecall(b,query).length,0)
})
test('all-project access includes new registered projects and stops after replacement or revocation',t=>{
  const {b,root,dir,submit,view,act}=setup(t)
  assert.equal(submit(value).status,'auto')
  assert.equal(view().entries[0].policy.mode,'all')
  assert.equal(sharedRecall(b,query).length,1)
  const folder=path.join(root,'third')
  fs.mkdirSync(folder)
  initialize('third',folder,dir)
  const p=projects(dir).find(p=>p.id==='third')
  assert.equal(sharedRecall(p,query).length,1)
  const old=folder+'-old'
  fs.renameSync(folder,old)
  fs.cpSync(old,folder,{recursive:true})
  assert.equal(sharedRecall(p,query).length,0)
  assert.deepEqual(view().entries[0].suspended,['third'])
  act('cancel',{})
  assert.deepEqual(sharedRecall(b,query),[])
})
test('a missing category never creates a general peer group and bad scores isolate the item',t=>{
  const {submit,view}=setup(t)
  const result=submit({...value,category:'general'})
  assert.equal(result.status,'blocked')
  assert.equal(view().entries.length,0)
})
