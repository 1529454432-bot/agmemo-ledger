import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {fixture} from './helpers.mjs'
import {projects} from '../lib/base.mjs'
import {beginRecent,endRecent,cacheAction,stagePreferenceReview} from '../lib/recent.mjs'
import {writeback,writebackStatus} from '../lib/writeback-admin.mjs'
import {sessionPreferences,sharedRecall} from '../lib/global-memory.mjs'
import {pair as hookPair} from './batch-client.mjs'
import {reviewLauncher} from '../lib/manager.mjs'
import {call} from '../lib/protocol.mjs'

const day=86400000,start=Date.now()-50000
function setup(t,other='software'){
  const {dir}=fixture(t),file=path.join(dir,'projects.local.json'),r=JSON.parse(fs.readFileSync(file))
  r.projects.alpha.category='software'
  r.projects.bravo.category=other
  fs.writeFileSync(file,JSON.stringify(r))
  const list=projects(dir)
  for(const p of list)cacheAction(p,'mode',{mode:'standard',apply:true})
  return list
}
const states=(p,at)=>writebackStatus(p,at).evolution.items
const trial=(p,text,at=start,{task=randomUUID(),continued=false,phase='completed',noOffer=false,localOnly=false,answer='已完成，测试通过。'}={})=>{
  const id=randomUUID()
  const notice=beginRecent(p,'codex','user',id,text,at,{task,step:1,type:'work',continued,localOnly})
  endRecent(p,'codex','user',id,answer,at+1,{phase,noOffer,coverage:'saved',localOnly})
  return notice
}
const one='请修复列表排序。我确认以后先给结论。',two='请实现页面搜索。请先给结论。'
function pair(p,at=start){
  trial(p,one,at)
  trial(p,two,at+10)
}
function another(p,at=start+20){
  trial(p,'请编写产品介绍。以后都先给结论。',at)
  trial(p,'请核验导出结果。我确认以后先给结论。',at+10)
}
function change(p,id,choice){
  const request={action:'evolution',id,choice}
  const plan=writeback(p,request)
  assert.equal(plan.status,'preview')
  assert.equal(writeback(p,request,plan.confirm).status,'saved')
  assert.throws(()=>writeback(p,request,plan.confirm))
}
test('two independent completed tasks with confirmation grant a bounded project trial without leaking text',t=>{
  const [a,b]=setup(t)
  pair(a)
  assert.equal(states(a)[0].scope,'trial')
  assert.deepEqual(states(b),[])
  assert.deepEqual(sessionPreferences(b),[])
  assert.match(sessionPreferences(a)[0].summary,/结论/u)
  assert.equal(sharedRecall(a,{query:'结论'}).length,1)
  assert.equal(states(a,start+15*day)[0].scope,'candidate')
  assert.deepEqual(states(a,start+31*day),[])
  assert.doesNotMatch(fs.readFileSync(path.join(a.base,'.private/global-memory.sqlite'),'utf8'),/列表排序|页面搜索|alpha|bravo|游戏 a|以后请先给/u)
  assert.match(trial(a,'请修复网格绘制。',start+45),/memory_status/u)
  assert.doesNotMatch(trial(a,'请修复字体显示。',start+46)??'',/memory_status/u)
})
test('task replay, weak signals, followups, unsafe or failed turns, imports and expiry cannot confirm a trial',t=>{
  const [a,b]=setup(t)
  const task=randomUUID()
  for(let n=0;n<10;n++)trial(a,one,start+n,{task})
  trial(a,one,start+11)
  for(const options of [{task},{continued:true},{localOnly:true},{noOffer:true},{phase:'failed'},{answer:'任务终止，尚未验证。'},{answer:null}]){
    trial(a,two,start+12,options)
    assert.deepEqual(states(a),[])
  }
  trial(a,two,start+8*day)
  assert.deepEqual(states(a,start+8*day+1),[])
  trial(b,two)
  trial(b,'请实现批量导入。请先给结论。',start+10)
  assert.deepEqual(states(b),[])
  stagePreferenceReview(b,[{topic:'conclusion',count:5,threads:2}])
  trial(b,one,Date.now()+50)
  assert.deepEqual(states(b,Date.now()+60),[])
})
test('category and cross-domain promotions need disjoint evidence and independent task families',t=>{
  const [a,b]=setup(t)
  pair(a)
  another(b)
  assert.equal(states(a)[0].scope,'category')
  assert.equal(states(b)[0].scope,'category')
  assert.equal(states(a,start+50*day)[0].scope,'category')
  const file=path.join(a.base,'projects.local.json'),r=JSON.parse(fs.readFileSync(file))
  r.projects.bravo.category='writing'
  fs.writeFileSync(file,JSON.stringify(r))
  assert.equal(states(a)[0].scope,'trial')
  const [c,d]=setup(t,'writing')
  pair(c)
  pair(d)
  assert.equal(states(c)[0].scope,'trial')
  const [e,f]=setup(t,'writing')
  pair(e)
  another(f)
  assert.equal(states(e)[0].scope,'all')
  assert.equal(states(f)[0].scope,'all')
  assert.equal(states(e,start+50*day)[0].scope,'all')
  cacheAction(f,'mode',{mode:'strict',apply:true})
  assert.deepEqual(states(f),[])
  assert.equal(states(e)[0].scope,'trial')
})
test('exclusion, local-only, revocation, disable and cache erasure take effect immediately',t=>{
  const [a,b]=setup(t)
  pair(a)
  another(b)
  const {id}=states(a)[0]
  const stale=writeback(b,{action:'evolution',id,choice:'withdraw'})
  change(a,id,'exclude')
  assert.deepEqual(sessionPreferences(a),[])
  assert.throws(()=>writeback(b,{action:'evolution',id,choice:'withdraw'},stale.confirm))
  change(a,id,'restore')
  change(a,id,'local')
  assert.equal(states(b)[0].scope,'trial')
  change(a,id,'withdraw')
  assert.deepEqual(states(a),[])
  assert.deepEqual(states(b),[])
  assert.deepEqual(writebackStatus(b).preferences,[])
  pair(a,Date.now()+10)
  assert.deepEqual(states(a,Date.now()+100),[])
  change(b,'settings','disable')
  assert.equal(writebackStatus(b).evolution.enabled,false)
  change(b,'settings','enable')
  const [x]=setup(t)
  pair(x)
  cacheAction(x,'clear',{apply:true})
  assert.deepEqual(states(x),[])
})
test('same work across categories stays local, disabled evidence and general categories cannot vote',t=>{
  const [a,b]=setup(t,'writing')
  pair(a)
  trial(b,'请修改表格列宽。我确认以后先给结论。',start+20)
  trial(b,'请修复表头颜色。请先给结论。',start+30)
  assert.equal(states(a)[0].scope,'trial')
  const [c,d]=setup(t,'general')
  pair(c)
  another(d)
  assert.equal(states(c)[0].scope,'trial')
  const [x]=setup(t)
  trial(x,one)
  change(x,'settings','disable')
  change(x,'settings','enable')
  trial(x,two)
  assert.deepEqual(states(x),[])
})
test('independent contrary direction pauses a trial and clears recall, regardless of additional samples',t=>{
  const [a]=setup(t)
  pair(a)
  trial(a,'请修复日期显示。以后不要先给结论。',start+40)
  assert.equal(states(a)[0].status,'paused')
  assert.deepEqual(sessionPreferences(a),[])
  another(a,start+80)
  assert.deepEqual(sessionPreferences(a),[])
})
for(const actor of ['codex','antigravity'])test(actor+' completed turns nominate one trial and a standalone correction pauses it',async t=>{
  const f=hookPair(t,actor)
  cacheAction(f.a,'mode',{mode:'standard',apply:true})
  for(const text of [one,two]){
    f.start(text)
    f.hook('Stop',{last_assistant_message:'本次任务已完成。',lastAssistantMessage:'本次任务已完成。',
      terminationReason:'NO_TOOL_CALL',fullyIdle:true,executionNum:0,continuationActive:false,stop_hook_active:false})
  }
  const [item]=states(f.a)
  assert.equal(item?.scope,'trial')
  const launcher=await reviewLauncher(f.a,()=>{})
  t.after(launcher.close)
  const info=JSON.parse(await call(f.a,'memory_status',{},actor,launcher.link))
  assert.ok(info.preferenceUpdates[0].preferenceReviewLink.endsWith(':'+item.id+')'))
  f.start('以后不要先给结论。')
  assert.equal(states(f.a)[0].status,'paused')
  assert.deepEqual(sessionPreferences(f.a),[])
})
