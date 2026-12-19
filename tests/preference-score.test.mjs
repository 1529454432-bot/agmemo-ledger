import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {fixture} from './helpers.mjs'
import {projects} from '../lib/base.mjs'
import {beginRecent,endRecent,cacheAction,stagePreferenceReview} from '../lib/recent.mjs'
import {writeback,writebackStatus} from '../lib/writeback-admin.mjs'
import {sessionPreferences} from '../lib/global-memory.mjs'

const day=86400000
function setup(t){
  const {dir}=fixture(t)
  const file=path.join(dir,'projects.local.json')
  const reg=JSON.parse(fs.readFileSync(file))
  reg.projects.alpha.category='software'
  reg.projects.bravo.category='writing'
  fs.writeFileSync(file,JSON.stringify(reg))
  const list=projects(dir)
  for(const p of list)cacheAction(p,'mode',{mode:'standard',apply:true})
  return list
}
function turn(p,text,at,{task=randomUUID(),localOnly=false,phase='completed'}={}){
  const id=randomUUID()
  beginRecent(p,'codex','client',id,text,at,{task,type:'work',step:1,localOnly})
  endRecent(p,'codex','client',id,'已经完成。',at+1,{phase,coverage:'skipped',localOnly})
}
function change(p,id,choice){
  const request={action:'evolution',id,choice}
  const plan=writeback(p,request)
  assert.equal(plan.status,'preview')
  assert.equal(writeback(p,request,plan.confirm).status,'saved')
}
const status=(p,at=Date.now())=>writebackStatus(p,at)
const cards=(p,at)=>status(p,at).evolution.items
const scores=rows=>rows.map(x=>x.preferenceScore.score)
const first='请修复列表排序。我确认以后先给结论。'
const second='请实现页面搜索。请先给结论。'

test('rank independent recent tasks and cross-scene evidence ahead of repeated weak requests, without automatic adoption',t=>{
  const [p]=setup(t),at=Date.now()-10000
  // Deliberately insert the highest score first, not in the display order.
  turn(p,'请编写产品介绍。请用中文回复。',at)
  turn(p,'请核验导出结果。请用中文回复。',at+10)
  turn(p,'请修改表格列宽。请先给结论。',at+20)
  turn(p,second,at+30)
  for(let i=0;i<5;i++)turn(p,'请修改日期格式。需要我操作时，请给我直达入口。',at+40+i)
  const rows=status(p).preferences
  assert.deepEqual(rows.map(x=>x.key),['language','conclusion','actions'])
  assert.deepEqual(scores(rows),[70,55,15])
  for(const {preferenceScore} of rows){
    assert.deepEqual(Object.keys(preferenceScore).sort(),['reason','score'])
    assert.match(preferenceScore.reason,/独立任务.*确认.*近期.*场景/u)
    assert.doesNotMatch(preferenceScore.reason,/列表|导出|日期|介绍|页面|client|alpha/u)
  }
  assert.deepEqual(sessionPreferences(p),[])
  assert.deepEqual(cards(p),[])
  const older=status(p,at+4*day).preferences
  assert.ok(scores(older)[0]<scores(rows)[0])
  assert.deepEqual(older.map(x=>x.id),rows.map(x=>x.id))
  assert.deepEqual(status(p,at+8*day).preferences,[])
})

test('history contributes only bounded ordering hints and cannot count as a task or a confirmation',t=>{
  const [p]=setup(t)
  stagePreferenceReview(p,[{topic:'planning',count:1,threads:1},{topic:'conclusion',count:100000,threads:200}])
  const at=Date.now()-100
  turn(p,first,at)
  turn(p,second,at+10)
  const rows=status(p).preferences
  assert.deepEqual(rows.map(x=>x.key),['conclusion','planning'])
  assert.ok(scores(rows)[0]>scores(rows)[1]&&scores(rows)[0]<15)
  assert.match(rows[0].preferenceScore.reason,/历史.*人工复核/u)
  assert.deepEqual(cards(p),[])
  assert.deepEqual(sessionPreferences(p),[])
  assert.deepEqual(status(p,at+8*day).preferences,[])
})

test('one confirmed direction can prioritize a manual candidate without treating unrelated broad requests as completed evidence',t=>{
  const [p]=setup(t),at=Date.now()-10000
  for(let i=0;i<2;i++)turn(p,'请先给结论再讲排版理由。',at+i)
  const [before]=status(p).preferences
  assert.ok(before.preferenceScore.score<15)
  turn(p,first,at+10)
  turn(p,second,at+20,{localOnly:true})
  turn(p,second,at+30,{phase:'failed'})
  const [after]=status(p).preferences
  assert.equal(after.preferenceScore.score,40)
  assert.match(after.preferenceScore.reason,/确认或纠正 25/u)
  assert.deepEqual(cards(p),[])
  assert.deepEqual(sessionPreferences(p),[])
})

test('confirmation adds evidence, cross-project support can expire or be withdrawn, local exceptions always win',t=>{
  const [a,b]=setup(t),at=Date.now()-100000
  turn(a,first,at)
  turn(a,second,at+10)
  const [trial]=cards(a)
  assert.equal(trial.scope,'trial')
  assert.equal(trial.preferenceScore.score,80)
  assert.doesNotMatch(JSON.stringify(sessionPreferences(a)),/preferenceScore|列表排序|页面搜索/u)
  turn(b,'请编写产品介绍。我确认以后先给结论。',at+20)
  turn(b,'请核验导出结果。请先给结论。',at+30)
  const [all]=cards(a)
  assert.equal(all.scope,'all')
  assert.equal(all.preferenceScore.score,100)
  assert.doesNotMatch(JSON.stringify(all.preferenceScore),/页面|导出|alpha|bravo|产品|software|writing/u)
  change(b,all.id,'exclude')
  assert.equal(cards(b)[0].preferenceScore.score,0)
  assert.equal(cards(a)[0].scope,'trial')
  assert.equal(cards(a)[0].preferenceScore.score,80)
  assert.deepEqual(sessionPreferences(b),[])
  const [candidate]=cards(a,at+15*day)
  assert.equal(candidate.scope,'candidate')
  assert.ok(candidate.preferenceScore.score<trial.preferenceScore.score)
  assert.deepEqual(cards(a,at+31*day),[])
})

test('manual review and trial ordering do not change authorization, blocked inputs or expired exceptions',t=>{
  const [p]=setup(t),at=Date.now()-10000
  turn(p,first,at)
  turn(p,second,at+10)
  turn(p,'请编写产品介绍。纠正一下，请用中文回复。',at+20)
  turn(p,'请测试表格样式。请用中文回复。',at+30)
  assert.deepEqual(scores(cards(p)),[95,80])
  assert.deepEqual(sessionPreferences(p).map(row=>row.title),['答复顺序','默认答复语言'])
  turn(p,'请修复日期显示。以后不要先给结论。',at+40)
  const paused=cards(p).find(row=>row.status==='paused')
  assert.equal(paused.preferenceScore.score,0)
  assert.equal(cards(p,at+32*day)[0].status,'paused')
  assert.equal(cards(p,at+32*day)[0].preferenceScore.score,0)
  cacheAction(p,'mode',{mode:'strict',apply:true})
  assert.deepEqual(cards(p),[])
  assert.deepEqual(status(p).preferences,[])
})
