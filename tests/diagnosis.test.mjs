import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,client} from './helpers.mjs'
import {receipt} from '../lib/turns.mjs'

const fault={kind:'verified',title:'空序列截断问题',target:'mistakes',ref:'proof.md',source:'对照样例',
  summary:'复现空序列输入后列表截断，定位到末行的错误判断。'}
const issue='已复现空序列输入失败，已定位到具体根因。'
const request=body=>({op:'writeback',request:JSON.stringify(body)})
function user(t){
  const f=fixture(t),{a,run}=f
  let n=0
  const file=path.join(a.root,fault.ref)
  fs.writeFileSync(file,fault.summary)
  const hook=(event,opts)=>JSON.parse(run('hooks',['--project','alpha'],JSON.stringify({
    cwd:a.root,turn_id:'ticket'+n,session_id:'private-synthetic-label',hook_event_name:event,...opts})))
  const start=prompt=>{n++;return hook('UserPromptSubmit',{prompt})}
  const stop=(text,repeat=false)=>hook('Stop',{last_assistant_message:text,stop_hook_active:repeat})
  const missed=()=>{
    start('请修复空序列错误。')
    assert.equal(stop(issue).decision,'block')
    stop(issue,true)
  }
  const pre=tool_input=>hook('PreToolUse',{tool_name:'mcp__agent_memory__memory_record',tool_input,tool_use_id:'try'})
  return {...f,file,start,stop,missed,pre}
}

test('weak association creates a warning while empty and unsafe references remain blocked',t=>{
  const {a,file,start,stop,pre}=user(t)
  fs.writeFileSync(file,'画布上有三个红色图形。')
  start('为什么列表会被截断？')
  assert.deepEqual(pre(fault),{})
  assert.ok(receipt(a).outcome.items[0].risks.includes('SOURCE_UNRELATED'))
  stop('')
  for(const [body,code] of [['','INVALID_REFERENCE'],['密码=FAKE_CONTENT','SENSITIVE_RECORD']]){
    fs.writeFileSync(file,body)
    start('为什么列表会被截断？')
    assert.match(JSON.stringify(pre(fault)),new RegExp('AM_'+code))
    assert.deepEqual(stop(issue),{})
    assert.equal(receipt(a).outcome.status,code==='SENSITIVE_RECORD'?'blocked':'review')
  }
  fs.writeFileSync(file,fault.summary)
  start('为什么列表被截断？')
  assert.deepEqual(pre(fault),{})
})

test('software, learning and writing select project-specific verified outcomes and leave ordinary questions alone',async t=>{
  const {a,b,run,start,pre,stop}=user(t)
  const {send,apply}=await client(t,a)
  for(const [category,question,summary] of [
    ['software','构造最小复现用例。','通过最小复现定位到空序列截断的根因。'],
    ['learning','订正这一组错题。','逐题订正后发现负号遗漏，复算结果一致。'],
    ['writing','统一本章术语。','逐条校对后确认本章名词与术语表一致。']
  ]){
    const before=(await send()).cache
    await apply({op:'category',category})
    const state=await send()
    assert.equal(state.category,category)
    assert.equal(state.cache.mode,before.mode)
    assert.equal(JSON.parse(run('cli',['category','status','-p',b.id])).category,'general')
    fs.writeFileSync(path.join(a.root,fault.ref),summary)
    assert.match(JSON.stringify(start(question)),/verified/)
    assert.deepEqual(pre({...fault,summary}),{})
    stop('')
    start('你觉得写哪种更好？')
    assert.match(JSON.stringify(pre({...fault,summary,target:'decisions'})),/AM_QUESTION/)
    stop('')
    start('只读。'+question)
    assert.match(JSON.stringify(pre({...fault,summary})),/AM_READ_ONLY/)
  }
})

test('a missed outcome survives later turns as metadata, needs human evidence, preview and current confirmation',async t=>{
  const {a,b,file,start,stop,missed}=user(t)
  const {send}=await client(t,a),other=await client(t,b)
  const original=fs.readFileSync(path.join(a.root,'memory/mistakes.md'))
  missed()
  start('什么是几何数列？')
  stop('普通解释。')
  const state=await send()
  assert.ok(state.writeback)
  const {recent,pending}=state.writeback
  assert.equal(recent.length,2)
  assert.equal(recent[0].status,'skipped')
  assert.equal(recent[1].status,'missed')
  assert.equal(pending,1)
  assert.doesNotMatch(JSON.stringify(recent),/空序列|private-synthetic|ticket|\.md|普通解释/)
  const item=recent[1].items[0]
  assert.equal(item.target,'mistakes')
  const action=request({action:'record',id:item.id,entry:fault})
  const plan=await send(action)
  assert.match(plan.preview,/空序列截断问题/)
  assert.deepEqual(fs.readFileSync(path.join(a.root,'memory/mistakes.md')),original)
  await assert.rejects(other.send({...action,confirm:plan.confirm}))
  await assert.rejects(send(request({action:'record',id:item.id,entry:{...fault,kind:'request'}})))
  await assert.rejects(send(request({action:'record',id:item.id,entry:{...fault,target:'progress'}})))
  fs.writeFileSync(file,'此文档只列出颜色名称')
  await assert.rejects(send({...action,confirm:plan.confirm}))
  fs.writeFileSync(file,fault.summary)
  const saved=await send({...action,confirm:(await send(action)).confirm})
  assert.equal(saved.status,'saved')
  const after=await send()
  assert.equal(after.writeback.pending,0)
  assert.equal(after.writeback.recent[1].items[0].version,saved.version)
  assert.ok(after.notes.some(n=>n.title===fault.title))
  await assert.rejects(send({...action,confirm:plan.confirm}))
})

test('manager dismissals resolve only the addressed candidate and historical backfill never bypasses duplicate checks',async t=>{
  const {a,missed}=user(t)
  missed()
  const {send,apply}=await client(t,a)
  const state=await send()
  assert.ok(state.writeback)
  const id=state.writeback.recent[0].items[0].id
  const dismiss=request({action:'dismiss',id})
  const stale=await send(dismiss)
  await apply(dismiss)
  await assert.rejects(send({...dismiss,confirm:stale.confirm}))
  assert.equal((await send()).writeback.recent[0].items[0].status,'skipped')
  const manual=request({action:'record',entry:fault})
  await apply(manual)
  await assert.rejects(send(manual),/已有|重复|相近/)
  await assert.rejects(send(request({action:'record',entry:{...fault,ref:'../other.md'}})))
  assert.equal((await send()).notes.filter(x=>x.title===fault.title).length,1)
})

test('per-project review rules need a current preview, bound limits and never loosen a privacy decision',async t=>{
  const {a,b,run,start,pre,stop}=user(t)
  const {send,apply}=await client(t,a)
  const settings=values=>request({action:'settings',values})
  const config=(await send()).writeback.settings
  assert.equal(config.taskMinutes,60)
  assert.equal(config.maxEntries,0)
  assert.equal(config.auditEnabled,false)
  const change=settings({maxEntries:1,taskMinutes:20,reviewOnly:['mistakes']})
  const plan=await send(change)
  await assert.rejects(send({...settings({maxEntries:4}),confirm:plan.confirm}))
  for(const fields of [...[-1,1.5,'0',null,false,Number.MAX_SAFE_INTEGER+1].map(maxEntries=>({maxEntries})),
    {taskMinutes:1.5},{reviewOnly:['profile']},{auditEnabled:1},{allowReadOnly:true}]){
    await assert.rejects(send(settings(fields)))
  }
  await apply(change)
  await assert.rejects(send({...change,confirm:plan.confirm}))
  const read=p=>JSON.parse(run('cli',['writeback','status','-p',p.id])).settings
  assert.deepEqual(read(a),{...config,maxEntries:1,taskMinutes:20,reviewOnly:['mistakes']})
  await apply(settings({maxEntries:25}))
  assert.equal(read(a).maxEntries,25)
  const reset=settings({maxEntries:0})
  const preview=await send(reset)
  assert.match(preview.preview,/25 项/)
  assert.match(preview.preview,/不限量/)
  assert.equal(read(a).maxEntries,25)
  await apply(reset)
  assert.deepEqual(read(a),{...config,taskMinutes:20,reviewOnly:['mistakes']})
  assert.deepEqual(read(b),config)
  start('为什么输入会被截断？')
  assert.deepEqual(stop(issue),{})
  assert.equal(receipt(a).outcome.items[0].reason,'rule')
  start('请检查空序列分支。')
  assert.match(JSON.stringify(pre(fault)),/AM_RULE_FILTERED/)
  stop('')
  start('请检查空序列，不要记录。')
  assert.match(JSON.stringify(pre(fault)),/AM_NO_WRITE/)
})
