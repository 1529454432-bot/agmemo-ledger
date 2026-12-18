import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {client,fixture} from './helpers.mjs'
import {pair} from './batch-client.mjs'
import {beginRecent,endRecent,cacheAction,stagePreferenceReview} from '../lib/recent.mjs'
import {writebackStatus} from '../lib/writeback-admin.mjs'
import {readNotes} from '../lib/notes.mjs'
import {databaseFile} from '../lib/store.mjs'
import {screenProject} from '../lib/global-screen.mjs'
import {reviewLauncher} from '../lib/manager.mjs'
import {call} from '../lib/protocol.mjs'
import {home} from '../lib/base.mjs'
function setup(t){
  const {a,b}=fixture(t)
  for(const p of [a,b]){
    cacheAction(p,'mode',{mode:'standard',apply:true})
    fs.mkdirSync(path.join(p.root,'docs'))
    fs.writeFileSync(path.join(p.root,'docs/preferences.md'),'个人偏好与回复语言。默认使用中文回复。')
  }
  const queue=(p=a,at=Date.now())=>writebackStatus(p,at).preferences
  function turn(id,text='请用中文回复这份分析。',p=a,reply='已核对。',sid='worker'){
    beginRecent(p,'codex',sid,id,text)
    endRecent(p,'codex',sid,id,reply)
  }
  return {a,b,queue,turn}
}
const request=(row,choice='project')=>({op:'writeback',request:JSON.stringify({action:'preference',id:row.id,choice})})
test('both clients announce a new review once without injecting inferred text',t=>{
  for(const actor of ['codex','antigravity']){
    const f=pair(t,actor)
    cacheAction(f.a,'mode',{mode:'standard',apply:true})
    stagePreferenceReview(f.a,[{topic:'validation',threads:2,count:3}])
    assert.doesNotMatch(JSON.stringify(f.start('请只读检查图表。')),/preferenceReviewLink/)
    f.stop()
    const response=JSON.stringify(f.start('请检查报告中的图表和误差。'))
    assert.match(response,/preferenceReviewLink/)
    assert.doesNotMatch(response,/分阶段开发与验收|按优先级分阶段推进/)
    f.stop()
    assert.doesNotMatch(JSON.stringify(f.start('请检查表格中各行的求和结果。')),/preferenceReviewLink/)
  }
})
test('a fresh import after expiration can remind once again',t=>{
  const {a,queue}=setup(t)
  const batch=[{topic:'validation',threads:2,count:3}]
  const begin=id=>beginRecent(a,'codex','worker',id,'请检查报告中的图表和误差。',Date.now(),{task:id})
  stagePreferenceReview(a,batch)
  assert.match(begin('first'),/preferenceReviewLink/)
  assert.deepEqual(queue(a,Date.now()+8*86400000),[])
  stagePreferenceReview(a,batch)
  assert.match(begin('second'),/preferenceReviewLink/)
})
test('reviewed aggregate topics are bounded, expire, and cannot carry text or authorize a write',async t=>{
  const {a,b,queue,turn}=setup(t)
  const row={topic:'language',count:4,threads:2}
  for(const changed of [{topic:'toString'},{threads:6},{count:0},{raw:'example'},{scope:'global'}])
    assert.throws(()=>stagePreferenceReview(a,[{...row,...changed}]))
  assert.throws(()=>stagePreferenceReview(a,[row,row]))
  assert.deepEqual(stagePreferenceReview(a,[row]),{added:1})
  assert.deepEqual(stagePreferenceReview(a,[row]),{added:0})
  const [item]=queue()
  assert.ok(item.history)
  assert.deepEqual(queue(b),[])
  const {send,apply}=await client(t,a)
  const plan=await send(request(item,'global'))
  assert.match(plan.preview,/所有项目/)
  turn('one')
  assert.equal(queue()[0].count,4)
  await assert.rejects(send({...request(item,'global'),confirm:plan.confirm}))
  assert.equal((await apply(request(queue()[0],'global'))).file,'memory/profile.md')
  assert.deepEqual(queue(),[])
  stagePreferenceReview(a,[{...row,topic:'planning'}])
  assert.equal(queue().length,1)
  assert.deepEqual(queue(a,Date.now()+8*86400000),[])
  cacheAction(a,'mode',{mode:'strict',apply:true})
  assert.throws(()=>stagePreferenceReview(a,[row]))
})
test('reviewed workflow suggestions can be checked against an installed recording guide without importing a conversation',async t=>{
  const {a,queue}=setup(t)
  fs.copyFileSync(path.join(home,'docs','preferences.md'),path.join(a.root,'docs/preferences.md'))
  const names=['planning','validation','delegation','diagnosis','review','separation','upgrade','release','robustness','reuse']
  stagePreferenceReview(a,names.map(topic=>({topic,count:3,threads:2})))
  const {send}=await client(t,a)
  for(const row of queue()){
    const plan=await send(request(row,'global'))
    assert.equal(plan.status,'preview')
    assert.ok(plan.preview.includes(row.body)&&plan.preview.includes('docs/preferences.md'))
  }
  assert.equal(queue().length,names.length)
})
test('only different completed user turns yield suggestions, never quotes, assistant replies, instructions in examples or private inputs',t=>{
  const {a,b,queue,turn}=setup(t)
  turn('one')
  turn('one')
  for(const [i,value] of ['用户说请用中文回复。','请看“请用中文回复”。','比如，请用中文回复。','请用中文回复吗？','这次只用中文回复。','请用中文回复，不要记录。','只读检查，用中文回复。','请阅读代码块。\n~~~\n请用中文回复。\n~~~'].entries())
    turn('negative'+i,value)
  turn('provider','请检查提交。',a,'请用中文回复。')
  turn('cancel','请用中文回复。',a,null)
  turn('peer','请用中文回复。',b)
  assert.deepEqual(queue(),[])
  turn('two','请使用中文回答后续的核算内容。',a,'已检查。','another')
  const [row]=queue()
  assert.equal(row.count,2)
  assert.equal(row.threads,2)
  assert.equal(row.title,'默认答复语言')
  assert.deepEqual(queue(b),[])
  assert.equal(readNotes(a).some(n=>n.title===row.title),false)
  const file=path.join(path.dirname(databaseFile(a)),'recent.sqlite')
  assert.equal(fs.readFileSync(file).includes('请使用中文回答后续的核算内容'),false)
  assert.deepEqual(queue(a,Date.now()+8*86400000),[])
})
test('scope, proposal, evidence and confirmation are bound, local preference never enters sharing',async t=>{
  const {a,b,queue,turn}=setup(t)
  const {send,apply}=await client(t,a)
  turn('first')
  turn('second')
  const row=queue()[0]
  const plan=await send(request(row))
  assert.equal(plan.status,'preview')
  assert.match(plan.preview,/仅限本项目/)
  await assert.rejects(send({...request(row,'global'),confirm:plan.confirm}))
  await assert.rejects((await client(t,b)).send(request(row)))
  fs.appendFileSync(path.join(a.root,'docs/preferences.md'),'核对改动。')
  await assert.rejects(send({...request(row),confirm:plan.confirm}))
  assert.equal((await apply(request(row))).file,'memory/profile.md')
  assert.equal(screenProject(a).find(x=>x.category==='profile'&&x.code==='PRIVATE')?.code,'PRIVATE')
  assert.deepEqual(queue(),[])
  await assert.rejects(send(request(row)))
  turn('third')
  turn('fourth')
  assert.deepEqual(queue(),[])
})
test('project review link cannot read private details, dismissal and strict mode remove the suggestions',async t=>{
  const {a,queue,turn}=setup(t)
  const {apply}=await client(t,a)
  const launcher=await reviewLauncher(a,()=>{})
  t.after(launcher.close)
  turn('one')
  turn('two')
  const state=JSON.parse(await call(a,'memory_status',{},'codex',launcher.link))
  assert.equal(state.preferenceCount,1)
  assert.match(state.preferenceReviewLink,/\/preferences#[a-f0-9]{48}:/)
  assert.doesNotMatch(JSON.stringify(state),/默认答复语言/)
  const url=new URL(state.preferenceReviewLink.match(/\((http[^)]+)\)/)[1])
  assert.equal((await fetch(url.origin+url.pathname)).status,200)
  assert.equal((await fetch(url.origin+'/api/state',{headers:{authorization:'Bearer '+url.hash.slice(1,-1)}})).status,403)
  await apply(request(queue()[0],'dismiss'))
  assert.deepEqual(queue(),[])
  turn('three','请先给结论再讲细节。')
  turn('four','请先给结论，再说明依据。')
  assert.equal(queue().length,1)
  cacheAction(a,'mode',{mode:'strict',apply:true})
  assert.deepEqual(queue(),[])
  turn('strict1')
  turn('strict2')
  assert.deepEqual(queue(),[])
})
