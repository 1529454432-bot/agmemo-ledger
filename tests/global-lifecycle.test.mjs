import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {pair,result,rootCause} from './batch-client.mjs'
import {append} from './helpers.mjs'
import {day} from '../lib/base.mjs'
import {identity} from '../lib/shared-scope.mjs'
import {call} from '../lib/protocol.mjs'
import {decodeAssessment,switches} from '../lib/assessment-runner.mjs'
import {plannedBatch} from '../lib/assessment-queue.mjs'
import {registerSkills,manageSkills,skillContext} from '../lib/skills.mjs'
import {manageGlobal,globalWork,assessNow,previewAssessment} from '../lib/global-memory.mjs'
import {settings,snapshot} from '../lib/organize.mjs'
import {readNotes} from '../lib/notes.mjs'

const describe=p=>({id:p.id,label:p.id,status:'ready'})
const action=async(p,client,args)=>JSON.parse(await call(p,'memory_organize',args,client,(id,view)=>'/'+view+'#'+id))
function mode(p,mode){
  const values={mode}
  settings(p,values,settings(p,values).confirm)
}
function setup(t,client='codex'){
  const f=pair(t,client)
  mode(f.a,'session')
  const state=()=>manageGlobal(f.dir,describe)
  const change=(payload,p=f.a)=>manageGlobal(f.dir,describe,{...payload,project:p.id,revision:state().revision})
  const act=(args,p=f.a,actor=client)=>action(p,actor,args)
  return {...f,state,change,act}
}
function planFor(dir,project,revision){
  const preview=previewAssessment(dir,describe,{action:'previewAssessment',project,revision})
  return {action:'assessNow',project,revision,proof:preview.proof}
}
const low=items=>JSON.stringify({items:items.map(({id})=>({id,facts:[1],scores:[1,1,1,1,1],reason:'只描述单次进度。'}))})
const previous={...result,title:'历史检查记录',summary:'归档日志中的检查结果应当按时间排序，以便复核部署时各阶段的处理结果。',ref:'previous.md'}
function seed(p){
  fs.writeFileSync(path.join(p.root,previous.ref),previous.summary)
  assert.equal(append(p,previous).status,'saved')
}
test('large estimates accumulate without trimming the batch or expanding the requested scope',()=>{
  const prior={day:'2000-01-01',calls:3,tokens:48000,short:day(),limits:{dailyCalls:1,dailyTokens:4096}}
  let data={v:JSON.stringify(prior)}
  const db={prepare:()=>({get:()=>data,run:(key,v)=>{data={v}}})}
  const waiting=[60000,4000,5000].map((size,i)=>({size,id:String(i),row:{date:'2026-01-01'}}))
  const plan=(ids,preview=false)=>plannedBatch(db,{binding:'example',waiting},ids,item=>item,
    rows=>rows.reduce((sum,x)=>sum+x.size,4096),{preview})
  assert.equal(plan(['missing']).status,'empty')
  assert.equal(plan(['0'],true).amount,64096)
  assert.deepEqual(JSON.parse(data.v),prior)
  assert.deepEqual(plan(['0']).items,[waiting[0]])
  const claimed=JSON.parse(data.v)
  assert.equal(claimed.day,day())
  assert.equal(claimed.limits,undefined)
  assert.equal(claimed.short,undefined)
  assert.deepEqual(plan().items,waiting)
  assert.equal(JSON.parse(data.v).calls,2)
  assert.equal(JSON.parse(data.v).tokens,64096+73096)
})

test('legacy limits never block a client or manual batch, and usage follows the source and local day',async t=>{
  const {a,b,dir,start,act,state,change}=setup(t)
  mode(b,'session')
  seed(b)
  // Keep the organizer's first scan from admitting unrelated fixture notes.
  for(const kind of ['profile','decisions','mistakes','progress'])
    fs.writeFileSync(path.join(a.root,'memory',kind+'.md'),'# '+kind+'\n\n<!-- agent-memory:empty -->\n')
  fs.writeFileSync(path.join(a.root,previous.ref),previous.summary)
  const titles=Array.from('甲乙丙丁戊己庚辛壬',x=>'批次校验'+x)
  for(const title of [...titles,'仅限本项目使用']){
    fs.appendFileSync(path.join(a.root,'memory','progress.md'),'\n## '+day()+' · '+title+
      '\n\n【已验证】'+previous.summary+'\n\n来源见[检查记录](../previous.md)。\n')
  }
  manageGlobal(dir,describe,{action:'rescan',revision:state().revision})
  const db=new DatabaseSync(path.join(dir,'.private','global-memory.sqlite'))
  const high={calls:100,tokens:1000000}
  try{
    const store=db.prepare('INSERT OR REPLACE INTO preferences VALUES(?,?)')
    store.run('queue:'+identity(a),JSON.stringify({...high,day:day(),short:day(),limits:{dailyCalls:1,dailyTokens:4096}}))
    store.run('queue:'+identity(b),JSON.stringify({...high,day:'2000-01-01',short:day(),limits:{dailyCalls:0}}))
  }finally{db.close()}
  const queue=p=>globalWork(p).queue
  for(const p of [a,b]){
    assert.equal(queue(p).state,'ready')
    assert.equal(queue(p).budget,undefined)
    assert.deepEqual(queue(p).usage,p===a?high:{calls:0,tokens:0})
  }
  assert.equal(queue(a).waiting,9)
  change({action:'requestAssessment'})
  const preview=p=>previewAssessment(dir,describe,{action:'previewAssessment',project:p.id,revision:state().revision})
  const plan=preview(a)
  assert.equal(plan.items.length,8)
  assert.ok(plan.items.every(x=>x.title.startsWith('批次校验')))
  assert.deepEqual(queue(a).usage,high)
  const ticket=/ticket=([a-f0-9-]{36})/.exec(JSON.stringify(start()))[1]
  const batch=await act({action:'global_claim',ticket})
  assert.deepEqual(batch.items,plan.items)
  await assert.rejects(act({action:'global_claim',ticket}))
  await act({action:'global_release',ticket,token:batch.token})
  assert.deepEqual(queue(a).usage,{calls:101,tokens:high.tokens+plan.amount})
  const next=preview(a)
  const done=await assessNow(dir,describe,{action:'assessNow',project:a.id,revision:next.revision,proof:next.proof},
    async(_,{items})=>JSON.parse(low(items)).items)
  assert.equal(done.runResult.summary.low,8)
  assert.deepEqual(queue(a).usage,{calls:102,tokens:high.tokens+plan.amount+next.amount})
  const remaining=preview(a).items
  assert.equal(remaining.length,1)
  assert.deepEqual([...next.items,...remaining].map(x=>x.title).sort(),titles.sort())
  assert.deepEqual(preview(b).items.map(x=>x.title),[previous.title])
  assert.deepEqual(queue(b).usage,{calls:0,tokens:0})
  assert.equal(snapshot(a).used.calls,0)
})

for(const actor of ['codex','antigravity'])test(actor+' a confirmed write can be assessed now, with no older queue or foreign project access',async t=>{
  const {a,b,start,call,save,act,state}=setup(t,actor)
  seed(a)
  start()
  const backlog=globalWork(a).waiting
  const plan=call({candidates:[result,rootCause]})
  assert.equal(plan.globalAssessment,undefined)
  const first=save(result,plan.items[0].candidate)
  const second=save(rootCause,plan.items[1].candidate)
  assert.equal(first.globalAssessment.state,'ready')
  assert.equal(second.globalAssessment.state,'ready')
  assert.match(second.globalQueueLink,/queue#/)
  const {ticket}=second.globalAssessment
  const request={action:'global_now',ticket}
  await assert.rejects(act({action:'global_claim',ticket}),/领取方式/)
  await assert.rejects(act(request,b),/未获/)
  await assert.rejects(act(request,a,actor==='codex'?'antigravity':'codex'),/未获/)
  await assert.rejects(act({action:'claim',ticket}),/未获/)
  const claimed=await act(request)
  assert.equal(claimed.status,'claimed')
  assert.deepEqual(claimed.items.map(x=>x.title).sort(),[result.title,rootCause.title].sort())
  assert.doesNotMatch(JSON.stringify(claimed.items),/grid\.md|cell\.md|previous\.md/)
  const submitted=await act({action:'global_submit',ticket,token:claimed.token,result:low(claimed.items)})
  assert.equal(submitted.status,'completed')
  assert.equal(submitted.summary.low,2,JSON.stringify(submitted.items))
  assert.equal(globalWork(a).waiting,backlog)
  assert.equal(state().queues.find(x=>x.project===a.id).usage.calls,1)
  assert.equal(snapshot(a).used.calls,0)
  await assert.rejects(act(request))
  assert.deepEqual((await act({...request,ticket:first.globalAssessment.ticket})).status,'empty')
  assert.equal(state().queues.find(x=>x.project===a.id).usage.calls,1)
})

test('ended, interrupted and disabled sessions cannot claim a prior write or broaden sharing',async t=>{
  const {a,act,start,stop,call,save,state}=setup(t)
  start()
  const slot=call({candidates:[result]}).items[0]
  const receipt=save(result,slot.candidate)
  const ticket=receipt.globalAssessment.ticket
  const prior=readNotes(a)
  stop()
  start('请只读核对。')
  await assert.rejects(act({action:'global_now',ticket}),/未获/)
  assert.equal(state().entries.length,0)
  assert.deepEqual(readNotes(a),prior)
  mode(a,'manual')
  assert.equal(state().queues.find(x=>x.project===a.id).state,'paused')
})

test('a priority request survives release and reloads without mutating notes',async t=>{
  const {a,change,state,start,act}=setup(t)
  seed(a)
  const old=readNotes(a),queue=()=>state().queues.find(x=>x.project===a.id)
  assert.equal(queue().state,'ready')
  assert.ok(queue().oldest)
  assert.throws(()=>change({action:'requestAssessment',dailyCalls:1,dailyTokens:40000}))
  change({action:'requestAssessment'})
  assert.equal(queue().state,'priority')
  assert.equal(queue().requested,true)
  const offer=JSON.stringify(start())
  const backlog=queue().waiting
  assert.match(offer,/优先/)
  const ticket=/ticket=([a-f0-9-]{36})/.exec(offer)[1]
  await assert.rejects(act({action:'global_now',ticket}),/领取方式/)
  const claim=await act({action:'global_claim',ticket})
  assert.equal(queue().state,'running')
  assert.ok(queue().expires>Date.now())
  await act({action:'global_release',ticket,token:claim.token})
  assert.equal(queue().state,'priority')
  assert.equal(queue().waiting,backlog)
  assert.equal(snapshot(a).used.calls,0)
  assert.equal(queue().usage.calls,1)
  assert.equal(queue().requested,true)
  assert.ok(queue().next)
  assert.deepEqual(readNotes(a),old)
})

for(const actor of ['codex','antigravity'])test(actor+' only a direct assessment request can select prior eligible receipts in a no-task turn',async t=>{
  const {a,start,act,hook,before}=setup(t,actor)
  seed(a)
  for(const prompt of ['有没有加入全局记忆？','只读检查，暂不评估全局记忆。','先别做，看看共享记忆。','示例文字“请评估全局记忆”。'])
    assert.doesNotMatch(JSON.stringify(start(prompt)),/global_(?:list|claim|now)/)
  const input='请立即评估全局记忆队列。'
  assert.doesNotMatch(JSON.stringify(hook(actor==='codex'?'UserPromptSubmit':'PreInvocation',actor==='codex'?
    {permission_mode:'plan',turn_id:'plan',prompt:input}:{permissionMode:'plan',lastUserInput:input})),/global_claim/)
  const bulk=JSON.stringify(start(input))
  assert.match(bulk,/global_claim/)
  await assert.rejects(act({action:'global_now',ticket:/ticket=([a-f0-9-]{36})/.exec(bulk)[1]}),/领取方式/)
  const selection=JSON.stringify(start('请把这几项加入共享记忆库。'))
  assert.match(selection,/global_list/)
  const ticket=/ticket=([a-f0-9-]{36})/.exec(selection)[1]
  await assert.rejects(act({action:'global_claim',ticket}),/选择/)
  await assert.rejects(act({action:'claim',ticket}),/未获/)
  const options=await act({action:'global_list',ticket})
  assert.ok(options.items.length)
  assert.ok(options.items.every(row=>Object.keys(row).sort().join(',')==='date,id,title'))
  const {id}=options.items.find(x=>x.title===previous.title)
  const batch=await act({action:'global_now',ticket,ids:[id]})
  assert.deepEqual(batch.items.map(x=>x.id),[id])
  const reply=await act({action:'global_submit',ticket,token:batch.token,result:low(batch.items)})
  assert.equal(reply.summary.low,1)
  assert.match(JSON.stringify(before({candidates:[result]})),/TURN_RESTRICTED/)
})

test('a successful write that never got assessed gets exactly one reminder, without a new write',async t=>{
  const {a,start,save,call,stop,act}=setup(t)
  start()
  const receipt=save(result,call({candidates:[result]}).items[0].candidate)
  const previous=readNotes(a)
  const reminder=stop()
  assert.match(reminder.reason,/global_now/)
  const ticket=/ticket=([a-f0-9-]{36})/.exec(reminder.reason)[1]
  await assert.rejects(act({action:'global_now',ticket:receipt.globalAssessment.ticket}))
  const batch=await act({action:'global_now',ticket})
  assert.equal(batch.items.length,1)
  await act({action:'global_release',ticket,token:batch.token})
  assert.deepEqual(stop(),{})
  assert.deepEqual(readNotes(a),previous)
})

test('on-demand assessment holds no DB lock over inference, rejects stale approvals and never exposes other projects',async t=>{
  const {a,b,dir,state}=setup(t)
  seed(a)
  const foreign={...result,ref:'other.md',title:'只在另一个空间记录',summary:'对照另一个数据源，检查测试任务对总数的统计是否一致。'}
  fs.writeFileSync(path.join(b.root,foreign.ref),foreign.summary)
  append(b,foreign)
  const ask=()=>planFor(dir,a.id,state().revision)
  const run=(input,execute)=>assessNow(dir,describe,input,execute)
  const first=ask()
  let calls=0
  const fail=async(_,batch)=>{
    calls++
    assert.equal(state().queues.find(q=>q.project===a.id).state,'running')
    assert.ok(batch.items.some(x=>x.title===previous.title))
    assert.ok(!JSON.stringify(batch).includes(foreign.title))
    throw Error('no data')
  }
  const preview=previewAssessment(dir,describe,{action:'previewAssessment',project:a.id,revision:first.revision})
  assert.equal(preview.items.length,1)
  assert.equal(preview.items[0].title,previous.title)
  assert.ok(preview.amount>4096)
  assert.equal(preview.proof,first.proof)
  assert.doesNotMatch(JSON.stringify(preview),/previous\.md|另一个数据源|other\.md/)
  await assert.rejects(run({...first,proof:'0'.repeat(64)},fail))
  assert.equal(state().revision,first.revision)
  assert.deepEqual(globalWork(a).queue.usage,{calls:0,tokens:0})
  await assert.rejects(run({...first,endpoint:'x'},fail))
  assert.equal((await run(first,fail)).runResult.status,'unavailable')
  assert.deepEqual(globalWork(a).queue.usage,{calls:1,tokens:preview.amount})
  await assert.rejects(run(first,fail))
  assert.equal(calls,1)
  const now=ask()
  const done=await run(now,async(_,{items})=>JSON.parse(low(items)).items)
  assert.equal(done.runResult.status,'completed')
  assert.equal(done.runResult.summary.low,1)
  assert.deepEqual(globalWork(a).queue.usage,{calls:2,tokens:2*preview.amount})
  assert.deepEqual(globalWork(b).queue.usage,{calls:0,tokens:0})
  assert.equal(globalWork(a).waiting,0)
  assert.ok(globalWork(b).waiting)
})

test('model response cannot apply after the project opts out during the on-demand run',async t=>{
  const {a,dir,state}=setup(t)
  seed(a)
  const input=planFor(dir,a.id,state().revision)
  const done=await assessNow(dir,describe,input,async(_,{items})=>{
    mode(a,'manual')
    return JSON.parse(low(items)).items
  })
  assert.equal(done.runResult.status,'unavailable')
  assert.equal(globalWork(a).waiting,1)
  assert.equal(globalWork(a).queue.usage.calls,1)
  assert.equal(globalWork(a).queue.state,'paused')
})

test('an unrelated model response releases the lease without rejecting or retrying the source',async t=>{
  const {a,dir,state}=setup(t)
  seed(a)
  const input=planFor(dir,a.id,state().revision)
  const done=await assessNow(dir,describe,input,async()=>[{id:'0'.repeat(32),rating:{}}])
  assert.equal(done.runResult.status,'unavailable')
  assert.equal(globalWork(a).waiting,1)
  assert.equal(globalWork(a).queue.state,'ready')
  assert.equal(globalWork(a).queue.usage.calls,1)
})

test('CLI accepts final structured output only, never a tool invocation, incomplete reply or legacy auto score',()=>{
  assert.ok(switches.includes('--ephemeral')&&switches.includes('--ignore-user-config')&&switches.includes('read-only'))
  const answer={type:'item.completed',item:{type:'agent_message',text:'{"items":[{"destination":"skill"}]}'}}
  const start={type:'turn.started'},done={type:'turn.completed'}
  const feed=(...events)=>decodeAssessment(events.map(e=>JSON.stringify(e)).join('\n'))
  assert.equal(feed({type:'thread.started'},start,answer,done)[0].destination,'skill')
  assert.throws(()=>feed(start,answer))
  assert.throws(()=>feed(start,answer,done,start,answer))
  assert.throws(()=>feed(start,done,answer))
  assert.throws(()=>feed(start,{type:'item.started',item:{type:'command_execution'}},answer,done))
  assert.throws(()=>feed(start,{...answer,item:{...answer.item,text:'{"items":[{"scores":[30,20,20,15,15]}]}'}},done))
})

test('a usage-only observation links to the current skill instead of creating another cross-project copy',async t=>{
  const {a,b,dir,start,save,call,act,state}=setup(t)
  const put=(name,data)=>{
    const dest=path.join(a.root,name)
    fs.mkdirSync(path.dirname(dest),{recursive:true})
    fs.writeFileSync(dest,data,{mode:0o700})
  }
  const guide=id=>'.agents/skills/'+id+'/SKILL.md'
  for(const id of ['codex-secondary','gemini-web-delegate'])put(guide(id),'---\nname: '+id+'\n---\n示例指南')
  put('run_bridge.py','# stub')
  put('gemini_delegate/runtime.py','# stub')
  put(process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python','')
  registerSkills(dir,a.root,registerSkills(dir,a.root).confirm)
  const base=manageSkills(dir,describe).releases.current
  put('gemini_delegate/runtime.py','# new code')
  const browser={status:'eligible',title:'浏览器预热复用',facts:[{text:'多个测试进程可以安全复用准备好的浏览器。'}]}
  assert.equal(skillContext(a)(browser).name,'网页版 Gemini')
  assert.equal(skillContext(b)?.(browser),undefined)
  const sample={...result,title:'Gemini 子代理协作流程',summary:'准备问题时可预热 Gemini 网页，等问题确认后复用网页会话。',ref:'warmup.md'}
  put(sample.ref,sample.summary)
  start()
  const receipt=save(sample,call({candidates:[sample]}).items[0].candidate)
  assert.match(receipt.skillUpdateLink,/skill-update#/)
  const {ticket,skillAdvice}=receipt.globalAssessment
  assert.equal(skillAdvice.name,'网页版 Gemini')
  const {token,items}=await act({action:'global_now',ticket})
  assert.equal(items[0].skillAdvice.version,undefined)
  const id=items[0].id
  const resultText=JSON.stringify({items:[{id,destination:'skill',facts:[1]}]})
  const answer=await act({action:'global_submit',ticket,token,result:resultText})
  assert.equal(answer.summary.skill,1)
  assert.equal(state().assessment.rows.find(x=>x.id===id).code,'SKILL_USAGE')
  assert.ok(!state().entries.some(x=>x.id===id))
  assert.equal(manageSkills(dir,describe).releases.current,base)
  assert.equal(globalWork(b).waiting,0)
})
