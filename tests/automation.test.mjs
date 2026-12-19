import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {append,fixture} from './helpers.mjs'
import {pair,result,rootCause} from './batch-client.mjs'
import {call} from '../lib/protocol.mjs'
import {settings} from '../lib/organize.mjs'
import {admin} from '../lib/organizer-admin.mjs'
import {applyLocalRatings,globalWork,manageGlobal,pendingGlobal} from '../lib/global-memory.mjs'
import {screenProject} from '../lib/global-screen.mjs'
import {plannedBatch} from '../lib/assessment-queue.mjs'

const previous={...result,title:'表格顺序校验',summary:'验证导出报表时原始顺序与输入一致，排序后编号没有丢失。',ref:'table.md'}
function seed(p){
  fs.writeFileSync(path.join(p.root,previous.ref),previous.summary)
  assert.equal(append(p,previous).status,'saved')
}
function session(p){
  const input={mode:'session'}
  settings(p,input,settings(p,input).confirm)
}
for(const client of ['codex','antigravity']){
  test(client+' one ordinary authorized invitation batches both fresh and queued results without a second stop',async t=>{
    const f=pair(t,client)
    session(f.a)
    seed(f.a)
    const act=async args=>JSON.parse(await call(f.a,'memory_organize',args,client))
    const intro=JSON.stringify(f.start())
    const ticket=/ticket=([a-f0-9-]{36})/.exec(intro)[1]
    const older=globalWork(f.a).waiting
    const plan=f.call({candidates:[result,rootCause]})
    f.save(result,plan.items[0].candidate)
    const saved=f.save(rootCause,plan.items[1].candidate).globalAssessment
    assert.equal(saved.combine,true)
    assert.match(saved.instructions,/global_claim/)
    assert.notEqual(saved.ticket,ticket)
    const batch=await act({action:'global_claim',ticket})
    assert.equal(batch.status,'claimed')
    assert.ok([result.title,rootCause.title].includes(batch.items[0].title))
    for(const item of [result,previous,rootCause])assert.ok(batch.items.some(i=>i.title===item.title))
    assert.equal(batch.items.length,older+2)
    const items=batch.items.map(({id})=>({id,facts:[1],scores:[3,5,7,3,1],reason:'校验条件仅能说明单次结果。'}))
    const reply=await act({action:'global_submit',ticket,token:batch.token,result:JSON.stringify({items})})
    assert.equal(reply.summary.low,batch.items.length)
    assert.equal(globalWork(f.a).waiting,0)
    assert.equal(globalWork(f.a).queue.usage.calls,1)
    assert.deepEqual(f.stop(),{})
  })
  test(client+' no history grant is manufactured for an uninvited or already attempted session',async t=>{
    const f=pair(t,client)
    f.start()
    session(f.a)
    seed(f.a)
    const saved=f.save(result,f.call({candidates:[result]}).items[0].candidate).globalAssessment
    assert.equal(saved.combine,undefined)
    assert.match(saved.instructions,/global_now/)
    const scoped=JSON.parse(await call(f.a,'memory_organize',{action:'global_now',ticket:saved.ticket},client))
    assert.deepEqual(scoped.items.map(x=>x.title),[result.title])
    await call(f.a,'memory_organize',{action:'global_release',ticket:saved.ticket,token:scoped.token},client)
    f.stop()
  })
}

test('one batch balances arrivals and the backlog without outranking an explicit request',()=>{
  const waiting=Array.from({length:21},(_,i)=>({id:'n'+i,row:{date:'2026-01-'+String(i+1).padStart(2,'0')}}))
  const fresh=waiting.slice(10).map(x=>x.id)
  const data={priority:['n5']}
  const db={prepare:()=>({get:()=>({v:JSON.stringify(data)})})}
  const plan=ids=>plannedBatch(db,{binding:'fixture',waiting},ids,x=>x,()=>5024,{preview:true,fresh}).items.map(x=>x.id)
  const any=plan()
  assert.equal(any.length,8)
  assert.deepEqual(any,['n5','n10','n0','n11','n1','n12','n2','n13'])
  assert.ok(any.includes('n0'))
  assert.ok(any.includes('n10'))
  assert.deepEqual(plan(['n16','n18']),['n16','n18'])
})

const legacy={...previous,target:'mistakes',title:'数据库恢复流程',summary:'数据库文件损坏后，先核对备份，再恢复并检查索引是否可用。'}
function legacySetup(t){
  const {a,dir}=fixture(t)
  const describe=p=>({id:p.id,label:p.id,status:'ready'})
  const view=()=>manageGlobal(dir,describe)
  fs.writeFileSync(path.join(a.root,legacy.ref),legacy.summary)
  assert.equal(append(a,legacy).status,'saved')
  const [first]=pendingGlobal(a)
  assert.ok(first)
  const id=first.id
  const change=(action,data)=>manageGlobal(dir,describe,{action,revision:view().revision,...data})
  const find=()=>view().candidates.find(x=>x.id===id)
  return {a,id,change,view,find}
}

test('an enabled client evaluates before prompting the user, with a manual fallback and a single mid-score review',async t=>{
  const {a,id,change,view,find}=legacySetup(t)
  const status=async args=>JSON.parse(await call(a,'memory_status',args,'codex',async(id='',view)=>'/'+view+'/'+id))
  assert.equal(find().status,'review')
  session(a)
  assert.equal(find().status,'reserve')
  assert.ok(find().preliminary)
  assert.equal(find().score,undefined)
  assert.equal(view().assessment.rows.find(r=>r.id===id).status,'waiting')
  assert.deepEqual(pendingGlobal(a),[])
  const info=await status({})
  assert.ok(info.globalAssessment.waiting)
  assert.ok(info.globalQueueLink)
  assert.equal(info.globalReviewLink,undefined)
  change('settings',{client:false,auto:true})
  assert.equal(find().status,'review')
  assert.equal(pendingGlobal(a)[0].id,id)
  change('settings',{client:true,auto:true})
  assert.deepEqual(pendingGlobal(a),[])
  const item={id,facts:[1],title:legacy.title,kind:'experience',summary:legacy.summary,scores:[22,16,16,10,11],scope:'数据库文件损坏',reason:'恢复步骤可独立核对。'}
  assert.equal(applyLocalRatings(a,[item]).items[0].status,'review')
  assert.equal(find().status,'review')
  assert.equal(find().score,75)
  assert.equal((await status({})).pendingGlobalReviews,1)
  const specific=await status({diagnosticId:'b'.repeat(36)})
  assert.ok(specific.diagnosticUnavailable)
  for(const key of ['globalAssessment','globalReviewLink','globalDiagnosticsLink','skillScopeLink','reviewClueLink'])assert.equal(specific[key],undefined)
})

test('an optional early decision survives automatic and manual mode changes',t=>{
  const {a,id,change,view,find}=legacySetup(t)
  session(a)
  assert.equal(find().preliminary,true)
  change('ignore',{id})
  assert.equal(find().ignored,true)
  assert.equal(view().assessment.rows.find(r=>r.id===id).status,'ignored')
  change('settings',{client:false,auto:true})
  assert.deepEqual(pendingGlobal(a),[])
  change('settings',{client:true,auto:true})
  assert.deepEqual(pendingGlobal(a),[])
  assert.equal(find().ignored,true)
})

test('file drift, unsafe sources, absent files and restored originals are not conflicts',t=>{
  const {a}=fixture(t)
  seed(a)
  const file=path.join(a.root,previous.ref)
  const scan=()=>{
    const request={action:'inspect'}
    admin(a,request,admin(a,request).confirm)
  }
  const row=()=>screenProject(a).filter(x=>x.category==='progress').at(-1)
  const original=row()
  assert.equal(original.status,'eligible')
  fs.appendFileSync(file,'\n额外的说明。')
  scan()
  assert.equal(row().code,'SOURCE_CHANGED')
  fs.writeFileSync(file,'保密\n'+previous.summary)
  scan()
  assert.equal(row().code,'SENSITIVE')
  fs.unlinkSync(file)
  scan()
  assert.equal(row().code,'INVALID_REFERENCE')
  fs.writeFileSync(file,previous.summary+' 追加。')
  assert.equal(row().code,'SOURCE_CHANGED')
  fs.writeFileSync(file,previous.summary)
  assert.equal(row().status,'eligible')
  assert.equal(row().proof,original.proof)
})
