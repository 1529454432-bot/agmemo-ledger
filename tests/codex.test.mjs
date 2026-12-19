import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,init,req,sample} from './helpers.mjs'
import {receipt,diagnostics} from '../lib/turns.mjs'
import {connect} from '../lib/setup.mjs'

const durable='我决定选择第二套图案。'
const tool_name='mcp__agent_memory__memory_record'
function codex(t){
  const f=fixture(t)
  let round=0
  const hook=(hook_event_name,data={})=>JSON.parse(f.run('hooks',['--project','alpha'],JSON.stringify({
    hook_event_name,cwd:f.a.root,session_id:'SESSION_SENTINEL',turn_id:'round-'+round,...data
  })))
  const start=(prompt=durable,data={})=>{round++;return hook('UserPromptSubmit',{prompt,...data})}
  const pre=(args=sample,other={})=>hook('PreToolUse',{tool_name,tool_input:args,tool_use_id:args?.confirm?'c2':'c1',...other})
  const post=(tool_response,args=sample,other={})=>hook('PostToolUse',{tool_name,tool_input:args,tool_response,tool_use_id:args?.confirm?'c2':'c1',...other})
  const stop=(args={})=>hook('Stop',{stop_hook_active:false,last_assistant_message:'核对已完成。',...args})
  const call=args=>{
    const data=[...init,req(2,'tools/call',{name:'memory_record',arguments:args})].map(v=>JSON.stringify(v)).join('\n')+'\n'
    return JSON.parse(f.run('mcp',['--client','codex','--project','alpha'],data).split('\n').at(-1)).result
  }
  return {...f,hook,start,stop,pre,post,call}
}
function denied(r,code){
  assert.equal(r.hookSpecificOutput?.permissionDecision,'deny')
  assert.ok(r.hookSpecificOutput.permissionDecisionReason.includes('AM_'+code))
}
test('Codex matches approved calls with the real MCP replies, ignores replay and reports a saved note once',t=>{
  const {a,start,hook,pre,post,call,stop,dir}=codex(t)
  hook('SessionStart')
  assert.match(start().hookSpecificOutput?.additionalContext??'',/memory_record/)
  assert.deepEqual(pre(),{})
  const result=call(sample)
  post(result,sample,{tool_use_id:'wrong'})
  assert.equal(receipt(a).currentTurn.unreported,1)
  post(result)
  post(result)
  const confirm=JSON.parse(result.content[0].text).confirm
  const args={...sample,confirm}
  assert.deepEqual(pre(args),{})
  post(call(args),args)
  assert.deepEqual(stop(),{})
  const r=receipt(a)
  assert.deepEqual(r.currentTurn,{recordAttempts:2,previews:1,saves:1,rejected:0,unreported:0})
  assert.equal(r.client,'codex')
  assert.equal(r.stopped,true)
  assert.equal(diagnostics(a).reminders,0)
  const bytes=fs.readFileSync(path.join(dir,'data',fs.readdirSync(path.join(dir,'data'))[0],'turns.sqlite'))
  for(const v of [durable,sample.summary,'SESSION_SENTINEL',confirm])assert.ok(!bytes.includes(v))
})
test('Codex checks turn identity, restrictions, subagents, preview integrity and leaves other tools alone',t=>{
  const {a,b,start,pre,post,call,stop,hook}=codex(t)
  denied(pre(),'TURN_MISSING')
  assert.deepEqual(pre(sample,{tool_name:'mcp__other__memory_record'}),{})
  for(const [q,code] of [['只读检查','READ_ONLY'],['选择第二套，不要记住','NO_WRITE'],['哪个更好？','QUESTION'],['我先考虑一下','TENTATIVE'],['密码=FAKE_TEST','SENSITIVE_INPUT']]){
    start(q)
    denied(pre(),code)
    assert.equal(receipt(a).lastRejection.code,code)
    assert.deepEqual(stop(),{})
  }
  start('请核对测试结果。')
  denied(pre({...sample,kind:'request'}),'UNCONFIRMED_REQUEST')
  start()
  denied(pre(sample,{turn_id:'old'}),'TURN_MISMATCH')
  denied(pre(sample,{agent_id:'child'}),'SUBAGENT')
  denied(pre(sample,{cwd:b.root}),'WORKSPACE_MISMATCH')
  start()
  denied(pre({...sample,confirm:'1'.repeat(32)}),'STALE_PREVIEW')
  start()
  pre()
  const result=call(sample)
  post(result)
  denied(pre({...sample,title:'不同标题',confirm:JSON.parse(result.content[0].text).confirm}),'STALE_PREVIEW')
  start()
  hook('Interrupt')
  denied(pre(),'TURN_ENDED')
  assert.deepEqual(stop(),{})
})
test('Codex requests one review on a missed milestone, never loops or retries an incomplete call',t=>{
  const {a,start,stop,pre,post,hook}=codex(t)
  start()
  const first=stop()
  assert.equal(first.decision,'block')
  assert.match(first.reason,/memory_record/)
  assert.deepEqual(stop({stop_hook_active:true}),{})
  assert.deepEqual(stop(),{})
  assert.equal(diagnostics(a).reminders,1)
  start()
  assert.deepEqual(stop({stop_hook_active:true}),{})
  start()
  assert.deepEqual(stop({last_assistant_message:'任务失败，尚未完成。'}),{})
  start()
  pre()
  assert.deepEqual(stop(),{})
  assert.equal(receipt(a).resultNotice.code,'RESULT_UNREPORTED')
  start()
  pre()
  post({isError:true,content:[{text:'Permission denied by user: PRIVATE_DETAIL'}]})
  assert.equal(receipt(a).lastRejection.code,'CLIENT_DENIED')
  assert.ok(!JSON.stringify(receipt(a)).includes('PRIVATE_DETAIL'))
  assert.deepEqual(stop(),{})
  start('请修复导出日期。')
  assert.equal(stop({last_assistant_message:'导出日期已修复，回归测试通过。'}).decision,'block')
  hook('UserPromptSubmit',{prompt:first.reason})
  assert.deepEqual(stop({stop_hook_active:true}),{})
})
test('Codex limits only Interrupt to three seconds on a fresh connection',t=>{
  const {a}=fixture(t)
  connect(a,'codex',{apply:true})
  const {hooks}=JSON.parse(fs.readFileSync(path.join(a.root,'.codex','hooks.json')))
  assert.equal(hooks.Interrupt[0].hooks[0].timeout,3)
  for(const name of ['SessionStart','UserPromptSubmit','Stop','PreToolUse','PostToolUse']){
    assert.equal(hooks[name][0].hooks[0].timeout,10)
  }
})
test('Codex previews and upgrades only the stock ten-second Interrupt hook once',t=>{
  const {a}=fixture(t)
  connect(a,'codex',{apply:true})
  const file=path.join(a.root,'.codex','hooks.json')
  const read=()=>JSON.parse(fs.readFileSync(file))
  const old=read()
  old.hooks.Interrupt[0].hooks[0].timeout=10
  fs.writeFileSync(file,JSON.stringify(old))
  const plan=connect(a,'codex')
  assert.deepEqual(plan.changes.map(c=>c.file),['.codex/hooks.json'])
  assert.deepEqual(read(),old)
  assert.deepEqual(connect(a,'codex',{apply:true}).changes,plan.changes)
  const expected=structuredClone(old)
  expected.hooks.Interrupt[0].hooks[0].timeout=3
  assert.deepEqual(read(),expected)
  assert.deepEqual(connect(a,'codex').changes,[])

  old.hooks.Interrupt[0].hooks[0].enabled=false
  fs.writeFileSync(file,JSON.stringify(old))
  assert.throws(()=>connect(a,'codex',{apply:true}))
  assert.deepEqual(read(),old)
})
test('Codex upgrades the exact old hook set but refuses a customized one',t=>{
  const {a}=fixture(t)
  connect(a,'codex',{apply:true})
  const file=path.join(a.root,'.codex','hooks.json')
  const cfg=JSON.parse(fs.readFileSync(file))
  for(const k of ['PreToolUse','PostToolUse','Interrupt'])delete cfg.hooks[k]
  fs.writeFileSync(file,JSON.stringify(cfg))
  assert.equal(connect(a,'codex',{apply:true}).changes.length,1)
  const updated=JSON.parse(fs.readFileSync(file))
  assert.equal(new RegExp(updated.hooks.PreToolUse[0].matcher).test(tool_name),true)
  assert.equal(updated.hooks.Interrupt[0].hooks[0].timeout,3)
  updated.hooks.Stop[0].hooks[0].enabled=false
  fs.writeFileSync(file,JSON.stringify(updated))
  assert.throws(()=>connect(a,'codex',{apply:true}))
})

test('preview without save is diagnosed separately and stale or malformed responses cannot credit a save',t=>{
  const {a,start,pre,post,call,stop}=codex(t)
  start();pre()
  const r=call(sample)
  post(r)
  assert.deepEqual(stop(),{})
  assert.equal(receipt(a).resultNotice?.code,'PREVIEW_ONLY')
  start();pre();post(r)
  const confirm={...sample,confirm:JSON.parse(r.content[0].text).confirm}
  assert.deepEqual(pre(confirm),{})
  post({content:[{text:'{"status":"saved"}'}]},confirm)
  assert.equal(receipt(a).saves,0)
  assert.equal(receipt(a).lastRejection.code,'TOOL_ERROR')
  start();stop();stop({stop_hook_active:true})
  assert.equal(receipt(a).resultNotice?.code,'NO_ATTEMPT')
})
test('plan mode on a tool event, read-only guidance or a negative turn cannot grant write access',t=>{
  const {start,pre,stop}=codex(t)
  start()
  denied(pre(sample,{permission_mode:'plan'}),'READ_ONLY')
  start('地图方案先评估一下，先别做。')
  assert.deepEqual(stop({last_assistant_message:'已修复并测试通过。'}),{})
})
test('a same-turn opt-out suppresses later write instructions until the next Codex turn',t=>{
  const {start,hook,pre,stop}=codex(t)
  start('请检查图例。')
  const submit=prompt=>hook('UserPromptSubmit',{prompt})
  assert.match(submit('请不要记录。').hookSpecificOutput.additionalContext,/AM_NO_WRITE/)
  assert.deepEqual(submit('为什么边框出现异常？'),{})
  assert.doesNotMatch(JSON.stringify(submit(durable)),/memory_record|candidates/)
  denied(pre(),'NO_WRITE')
  assert.deepEqual(stop(),{})
  assert.match(start().hookSpecificOutput.additionalContext,/candidates/)
})
const finding={target:'progress',kind:'verified',title:'奇数求和的校验',source:'求和对照表',ref:'check.md',
  summary:'逐项复算前四个奇数之和，得到十六，与项数的平方一致。'}
test('Codex research question can preview and save a verified finding once, scoped to the selected project',t=>{
  const {a,run,start,pre,post,call,stop}=codex(t)
  const prompt='这个公式对正整数成立吗？'
  fs.writeFileSync(path.join(a.root,finding.ref),'1 + 3 + 5 + 7 = 16 = 4²')
  start(prompt)
  assert.deepEqual(pre(finding),{})
  assert.ok(receipt(a).outcome.items[0].risks.includes('QUESTION'))
  stop()
  run('cli',['category','research','-p','alpha','--apply'])
  assert.match(start(prompt).hookSpecificOutput.additionalContext,/研究.*verified/)
  assert.deepEqual(pre(finding),{})
  const result=call(finding)
  post(result,finding)
  const args={...finding,confirm:JSON.parse(result.content[0].text).confirm}
  assert.deepEqual(pre(args),{})
  post(call(args),args)
  assert.deepEqual(stop(),{})
  assert.equal(receipt(a).currentTurn.saves,1)
  assert.ok(fs.readFileSync(path.join(a.root,'memory','progress.md'),'utf8').includes(finding.summary))
  assert.equal(JSON.parse(run('cli',['category','status','-p','bravo'])).category,'general')
})
test('Codex research does not promote decisions, guesses, absent references or plain discussion',t=>{
  const {a,run,start,pre,stop}=codex(t)
  fs.writeFileSync(path.join(a.root,finding.ref),'对照结果为十六')
  fs.writeFileSync(path.join(a.root,'empty.md'),'')
  run('cli',['category','research','-p','alpha','--apply'])
  for(const [fields,reason] of [
    [{kind:'request'},'UNCONFIRMED_REQUEST'],[{summary:'用户确认以后统一使用第二种推导方法。'},'UNCONFIRMED_REQUEST'],
    [{kind:'hypothesis'},'BAD_ARGUMENTS'],[{target:'profile'},'RESEARCH_RESULT_ONLY'],
    [{target:'decisions'},'RESEARCH_RESULT_ONLY'],[{ref:'missing.md'},'INVALID_REFERENCE'],
    [{ref:'../other.md'},'INVALID_REFERENCE'],
    [{ref:'empty.md'},'INVALID_REFERENCE']
  ]){
    start('请推导这个公式。')
    denied(pre({...finding,...fields}),reason)
    assert.deepEqual(stop({last_assistant_message:'验证通过。'}),{})
  }
  for(const summary of ['推导的结果可能符合原始公式，仍需验证。','尚不能证明该命题对全部整数成立。','我们今天讨论了奇数求和的几个问题。']){
    start('请推导这个公式。')
    assert.deepEqual(pre({...finding,summary}),{})
    assert.ok(receipt(a).outcome.items[0].risks.length)
    stop()
    assert.equal(receipt(a).currentTurn.saves,0)
  }
  start('你喜欢哪个证明方法？')
  denied(pre({...finding,target:'profile'}),'QUESTION')
  for(const [text,reason] of [['只读。请证明命题。','READ_ONLY'],
    ['请推导公式，不要记住。','NO_WRITE'],['请证明定理。密码=FAKE','SENSITIVE_INPUT']]){
    start(text)
    denied(pre(finding),reason)
  }
  start('请证明这个定理。',{permission_mode:'plan'})
  denied(pre(finding),'READ_ONLY')
  start('请证明这个定理。')
  assert.deepEqual(stop({last_assistant_message:'这里有一些思路。'}),{})
  start('请证明这个定理。')
  run('cli',['category','general','-p','alpha','--apply'])
  denied(pre(finding),'TURN_RESTRICTED')
})
