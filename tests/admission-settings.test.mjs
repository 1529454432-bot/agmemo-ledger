import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {projects} from '../lib/base.mjs'
import {fixture,client} from './helpers.mjs'
import {pair,profile,result,rootCause} from './batch-client.mjs'
import {writeback} from '../lib/writeback-admin.mjs'
import {screenProject} from '../lib/global-screen.mjs'
import {sharedRecall} from '../lib/global-memory.mjs'
import {hub} from '../lib/manager.mjs'
import {cacheAction,beginRecent,endRecent,history} from '../lib/recent.mjs'

const op=body=>({op:'writeback',request:JSON.stringify(body)})
const config=(values,scope='project')=>op({action:'privacy',scope,values})
const get=p=>writeback(p,{action:'status'}).privacy
const settings=(p,values,scope='project')=>{
  const request={action:'privacy',scope,values}
  const plan=writeback(p,request)
  assert.equal(plan.status,'preview')
  return writeback(p,request,plan.confirm)
}
test('hub defaults, per-project overrides and inheritance are previewed, separated and reversible',async t=>{
  const {dir,a,b}=fixture(t)
  const server=await hub(dir)
  t.after(()=>server.close())
  const {origin,hash}=new URL(server.url)
  const headers={authorization:'Bearer '+hash.slice(1),origin,'content-type':'application/json'}
  const [one,two]=(await (await fetch(origin+'/api/projects',{headers})).json()).projects
  const send=async(p,body)=>{
    const r=await fetch(origin+p.route+'/api/'+(body?'action':'state'),{headers,method:body?'POST':'GET',body:body&&JSON.stringify(body)})
    const j=await r.json()
    if(!r.ok)throw Error(j.error)
    return j
  }
  const local=await client(t,a)
  assert.equal((await send(one)).writeback.privacy.effective.maxCorrections,1)
  const global=config({maxCorrections:2,conventions:false},'default')
  await assert.rejects(local.send(global))
  const preview=await send(one,global)
  assert.equal(preview.status,'preview')
  assert.match(preview.preview,/2 个项目/)
  assert.equal(get(b).effective.maxCorrections,1)
  await assert.rejects(send(two,{...global,confirm:preview.confirm}))
  await send(one,{...global,confirm:preview.confirm})
  assert.equal(get(b).effective.maxCorrections,2)
  await local.apply(config({maxCorrections:0}))
  assert.equal(get(a).effective.maxCorrections,0)
  settings(b,{maxCorrections:1,conventions:true},'default')
  assert.equal(get(a).effective.conventions,true)
  assert.equal(get(a).effective.maxCorrections,0)
  assert.equal(get(b).effective.maxCorrections,1)
  await local.apply(config({maxCorrections:null}))
  assert.equal(get(a).effective.maxCorrections,1)
  assert.deepEqual(get(a).overrides,{})
  for(const invalid of [{maxCorrections:3},{maxCorrections:-1},{maxCorrections:0.5},{contacts:'allow'},
    {secrets:true},{crossProject:true},{semanticReview:'yes'},{unknown:null}])await assert.rejects(local.send(config(invalid)))
})
test('a change invalidates stale previews, including correction tokens, and never revives old attempts',async t=>{
  const {a,start,call,before}=pair(t,'codex')
  const {send,apply}=await client(t,a)
  start()
  const fix=call({candidates:[{...result,ref:'missing.md'}]}).items[0]
  const old=await send(config({conventions:false}))
  await apply(config({maxCorrections:0}))
  await assert.rejects(send({...config({conventions:false}),confirm:old.confirm}))
  assert.match(JSON.stringify(before({candidates:[result],revise:fix.candidate})),/AM_TURN_RESTRICTED/)
  start()
  const blocked=call({candidates:[{...result,ref:'missing.md'}]}).items[0]
  assert.equal(blocked.status,'review')
  assert.equal(blocked.candidate,undefined)
  await apply(config({maxCorrections:2}))
  start()
  const x=call({candidates:[{...result,ref:'old.md'}]}).items[0]
  const y=call({candidates:[{...result,ref:'absent.md'}],revise:x.candidate}).items[0]
  const z=call({candidates:[result],revise:y.candidate}).items[0]
  assert.equal(z.status,'ready')
  assert.equal(z.remaining,0)
})
test('scope choice requires a closed, non-denied candidate, a local decision, evidence and a fresh confirmation',async t=>{
  const {a,b,start,call,stop}=pair(t,'codex')
  const {send,apply}=await client(t,a)
  start()
  call({candidates:[profile,result]})
  const scopeItem=async()=> (await send()).writeback.recent[0].items.find(x=>x.target==='profile')
  const original=await scopeItem()
  assert.equal(original.help.route,'scope')
  assert.match(original.help.reason,/用户/)
  assert.ok(original.help.actionEn)
  const id=original.id
  const request=op({action:'scope',id,choice:'convention',entry:{...profile,target:'convention',summary:'本项目图注采用短句并在末尾注明量纲。'}})
  await assert.rejects(send(request))
  stop()
  const draft=await send(request)
  assert.equal(draft.status,'preview')
  assert.match(draft.preview,/项目约定/)
  assert.ok(!fs.readFileSync(path.join(a.root,'memory','decisions.md'),'utf8').includes('项目约定'))
  await assert.rejects((await client(t,b)).send(request))
  await assert.rejects(send({...op({action:'scope',id,choice:'profile',entry:profile}),confirm:draft.confirm}))
  fs.appendFileSync(path.join(a.root,'fig.md'),' 变更')
  await assert.rejects(send({...request,confirm:draft.confirm}))
  const accepted=await apply(request)
  assert.equal(accepted.status,'saved')
  assert.equal(accepted.file,'memory/decisions.md')
  await assert.rejects(send(request))
  assert.equal((await scopeItem()).status,'saved')
})
test('task-only decisions and manual profile choices do not grant continuing approval',async t=>{
  const {a,start,call,stop}=pair(t,'antigravity')
  const {send,apply}=await client(t,a)
  async function choose(text){
    start(text)
    assert.equal(call({candidates:[profile]}).items[0].status,'scope')
    stop()
    return (await send()).writeback.recent[0].items[0].id
  }
  const id=await choose('请修改示意图。')
  assert.equal((await apply(op({action:'scope',id,choice:'task'}))).status,'saved')
  assert.ok(!fs.readFileSync(path.join(a.root,'memory/profile.md'),'utf8').includes(profile.title))
  const again=await choose('请复核图注。')
  const value=await apply(op({action:'scope',id:again,choice:'profile',entry:profile}))
  assert.equal(value.file,'memory/profile.md')
  assert.ok(fs.readFileSync(path.join(a.root,'memory/profile.md'),'utf8').includes(profile.title))
  await choose('请复核图中的量纲。')
})
test('a confirmed cross-project preference remains subject to global screening, never an immediate grant',t=>{
  const {a,b,start,call,stop}=pair(t,'codex')
  const entry={...profile,summary:'所有项目的图注统一采用短句并在末尾注明量纲。'}
  fs.writeFileSync(path.join(a.root,entry.ref),entry.summary)
  start()
  assert.equal(call({candidates:[entry]}).items[0].status,'scope')
  stop()
  const item=()=>writeback(a,{action:'status'}).recent[0].items[0]
  const req={action:'scope',id:item().id,choice:'sharedProfile',entry}
  assert.throws(()=>writeback(a,{...req,choice:'profile'}))
  assert.throws(()=>writeback(a,{...req,entry:profile}))
  const draft=writeback(a,req)
  assert.match(draft.preview,/共享评估/)
  assert.equal(writeback(a,req,draft.confirm).status,'saved')
  assert.equal(item().scopeChoice,'sharedProfile')
  assert.equal(screenProject(a).find(x=>x.title===entry.title)?.code,'ELIGIBLE')
  assert.deepEqual(sharedRecall(b,{query:'图注'}),[])
  assert.throws(()=>writeback(a,req,draft.confirm))
})
test('sensitive fields are replaced by labels. Contact review and local path policy never turn into raw storage',t=>{
  const {a,start,call,before}=pair(t,'codex')
  const withPath={...result,summary:'复算得到相对误差小于千分之三。位置 '+a.root}
  const contact={...rootCause,summary:'核对表格后定位空列错误，反馈地址 fixture@example.invalid。'}
  start()
  const r=call({candidates:[withPath,contact]})
  assert.deepEqual(r.items.map(x=>x.status),['revise','review'])
  assert.equal(r.items[0].code,'LOCAL_PATH')
  assert.equal(r.items[1].code,'PERSONAL_DATA')
  assert.equal(r.items[1].candidate,undefined)
  assert.doesNotMatch(JSON.stringify(r),/游戏 a|fixture@/)
  settings(a,{paths:'block',contacts:'block',ambiguous:'skip',conventions:false})
  start()
  const deny=call({candidates:[withPath,contact,profile,{...profile,target:'convention'}]})
  assert.deepEqual(deny.items.map(x=>x.status),['blocked','blocked','blocked','blocked'])
  start()
  const secret=before({candidates:[{...contact,summary:contact.summary+' password=TEST_ONLY'}]})
  assert.match(JSON.stringify(secret),/AM_SENSITIVE_RECORD/)
  assert.doesNotMatch(JSON.stringify(secret),/TEST_ONLY|fixture@/)
})
test('research extraction opt-out does not affect another project or alter its cache mode',t=>{
  const {a,b,dir,run}=fixture(t)
  for(const p of [a,b]){
    run('cli',['category','research','-p',p.id,'--apply'])
    cacheAction(p,'mode',{mode:'standard',apply:true})
  }
  settings(a,{research:false})
  const observed=projects(dir).map(p=>{
    beginRecent(p,'codex','study','case','开始进行网格加密实验，步长 h=0.025。')
    endRecent(p,'codex','study','case','仿真实验 h=0.025，重复 12 次，误差为 0.48%。')
    assert.equal(cacheAction(p,'status').mode,'standard')
    return history(p).some(r=>!!r.study)
  })
  assert.deepEqual(observed,[false,true])
})

test('preflight reserves only ready unique items against the live limit and keeps a bounded repair trail',t=>{
  const {a,start,call,stop}=pair(t,'codex')
  const rule={action:'settings',values:{maxEntries:1}}
  writeback(a,rule,writeback(a,rule).confirm)
  settings(a,{maxCorrections:2})
  start()
  const r=call({candidates:[profile,{...result,ref:'missing.md'},rootCause,rootCause]})
  assert.deepEqual(r.items.map(i=>i.status),['scope','revise','ready','exists'])
  const again=call({candidates:[{...result,ref:'missing2.md'}],revise:r.items[1].candidate}).items[0]
  const limit=call({candidates:[result],revise:again.candidate}).items[0]
  assert.equal(limit.status,'review')
  assert.equal(limit.code,'TURN_LIMIT')
  assert.equal(limit.candidate,undefined)
  assert.match(limit.location,/复核设置/)
  stop()
  const record=writeback(a,{action:'status'}).recent[0].items[1]
  assert.deepEqual(record.steps.map(t=>t.code),['INVALID_REFERENCE','INVALID_REFERENCE'])
  assert.equal(record.help.code,'TURN_LIMIT')
})
test('a closed scope cannot be activated after denial or an unknown result, and protected values never enter reports',t=>{
  const {a,start,call,before,after,stop}=pair(t,'antigravity')
  const status=()=>writeback(a,{action:'status'})
  for(const denied of [true,false]){
    start(denied?'请核对图表甲。':'请核对图表乙。')
    const r=call({candidates:[profile,result]})
    const attempt={...result,candidate:r.items[1].candidate}
    assert.deepEqual(before(attempt,'no-result'),{})
    if(denied)after(attempt,'no-result',{isError:true,content:[{type:'text',text:'Permission denied by user'}]})
    stop()
    const row=status().recent[0]
    assert.ok(['blocked','unknown'].includes(row.status))
    const req={action:'scope',choice:'profile',id:row.items[0].id,entry:profile}
    assert.throws(()=>writeback(a,req))
  }
  start('请复算误差。')
  const r=before({candidates:[{...result,claims:[{kind:'verified',text:'password=synthetic_only'}]}]})
  assert.match(JSON.stringify(r),/写回诊断/)
  assert.match(JSON.stringify(r),/隐私与写入设置/)
  assert.doesNotMatch(JSON.stringify(status()),/synthetic_only/)
  const help=status().recent[0].help
  assert.equal(help.field,'claims')
  assert.equal(help.retry,false)
  assert.equal(help.editable,false)
})
test('disabling factual reinterpretation never turns an unconfirmed attribution into manual profile approval',t=>{
  const {a,start,call,stop}=pair(t,'codex')
  settings(a,{semanticReview:false})
  start()
  const r=call({candidates:[{...result,source:'用户要求的图注'}]})
  assert.equal(r.items[0].status,'review')
  assert.equal(r.items[0].route,'privacy')
  assert.equal(r.items[0].candidate,undefined)
  stop()
  const row=writeback(a,{action:'status'}).recent[0]
  assert.throws(()=>writeback(a,{action:'scope',id:row.items[0].id,choice:'profile',entry:profile}))
})
test('plaintext credentials cannot be repaired via a path, a contact or privilege reclassification',t=>{
  const {start,before,call,a}=pair(t,'codex')
  for(const [i,entry] of [
    {...result,summary:'已验证，密钥=fixture@example.invalid'},
    {...result,ref:'keys/password=DEMO_VALUE.md'},
    {...result,summary:'已复核图注，电话 000 0000 0000，口令=DEMO_VALUE'}
  ].entries()){
    start('请核对第 '+i+' 张图。')
    assert.match(JSON.stringify(before({candidates:[entry]})),/AM_SENSITIVE_RECORD/)
  }
  start('请核对图注的单位。')
  const phone=call({candidates:[{...result,summary:'已验证图注单位，电话 000 0000 0000。'}]}).items[0]
  assert.equal(phone.code,'PERSONAL_DATA')
  assert.doesNotMatch(JSON.stringify([phone,writeback(a,{action:'status'})]),/000 0000|DEMO_VALUE|example.invalid/)
})

test('correction limits link to the exact privacy control and do not obscure prior causes', t=>{
  const {a,start,call,stop}=pair(t,'antigravity')
  const missing={...result,ref:'absent.md'}
  for(const count of [0,1]){
    settings(a,{maxCorrections:count})
    start('请核实第 '+count+' 批数据。')
    const first=call({candidates:[missing]}).items[0]
    const last=count?call({candidates:[{...missing,ref:'missing.md'}],revise:first.candidate}).items[0]:first
    assert.equal(last.code,'INVALID_REFERENCE')
    assert.equal(last.status,'review')
    assert.equal(last.limit.code,count?'CORRECTION_LIMIT':'CORRECTION_DISABLED')
    assert.equal(last.limit.route,'privacy')
    assert.match(last.limit.location,/隐私与写入设置/)
    assert.equal(last.limit.editable,true)
    stop()
    const item=writeback(a,{action:'status'}).recent[0].items[0]
    assert.equal(item.limitHelp.code,last.limit.code)
    assert.equal(item.help.code,'INVALID_REFERENCE')
  }
})
test('blocked contact and path guidance reflects current policy and never offers a retry',t=>{
  const {a,start,call}=pair(t,'codex')
  settings(a,{paths:'block',contacts:'block'})
  start()
  const out=call({candidates:[{...result,summary:'核实日志中的路径 /tmp/fixture/sim.md。'},{...rootCause,source:'test@example.invalid'}]})
  for(const item of out.items){
    assert.equal(item.status,'blocked')
    assert.equal(item.retry,false)
    assert.match(item.action,/当前设置/)
    assert.equal(item.route,'privacy')
    assert.equal(item.editable,true)
    assert.equal(item.candidate,undefined)
    assert.doesNotMatch(JSON.stringify(item),/example\.invalid|fixture/)
  }
})
