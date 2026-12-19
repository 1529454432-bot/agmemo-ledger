import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {fixture, sample, init, req} from './helpers.mjs'
import {diagnostics,receipt} from '../lib/turns.mjs'
import {databaseFile} from '../lib/store.mjs'
import {writebackStatus} from '../lib/writeback-admin.mjs'
import {publicReport} from '../lib/outcomes.mjs'
import {policy} from '../lib/policy.mjs'
import {explain} from '../lib/rejections.mjs'
import {pair,result} from './batch-client.mjs'

test('input diagnostics expose only a bounded reason, never a matched value or inferred legacy cause',()=>{
  const task='请测试导出功能。\n',file='/tmp/example.txt'
  for(const [value,reason] of [
    ['token=FAKE_VALUE','credential'],['demo@example.invalid','contact'],
    [file+' 私密内容','private'],[file+' 12345678','digits'],['/tmp/doc[1]','pathBoundary'],
    ['## codex-clipboard-x.png: '+file,'attachment'],['/tmp/doc%250A','encoding']
  ]){
    const info=policy(task+value)
    assert.equal(info.code,'SENSITIVE_INPUT')
    assert.equal(info.inputReason,reason)
    assert.equal(info.query,'')
    const help=explain(info.code,'input',undefined,undefined,reason)
    assert.equal(help.inputReason,reason)
    assert.ok(!JSON.stringify(help).includes(value))
  }
  assert.equal(policy(file).inputReason,'pathOnly')
  assert.equal(policy(task+file,'software',{paths:'block'}).inputReason,'pathPolicy')
  for(const reason of ['PRIVATE_FRAGMENT','constructor',{},null]){
    assert.deepEqual(explain('SENSITIVE_INPUT','input',undefined,undefined,reason),explain('SENSITIVE_INPUT','input'))
  }
})
for(const actor of ['codex','antigravity'])test(actor+' retains the same input diagnostic with or without a write attempt',t=>{
  const {a,start,stop,before}=pair(t,actor)
  const text='请测试导出功能。\n/tmp/PRIVATE_FOLDER/example.txt 12345678'
  const guide=start(text)
  assert.match(JSON.stringify(guide),/连续数字/)
  const first=receipt(a).outcome
  assert.equal(first.inputBlocked,'SENSITIVE_INPUT')
  assert.equal(first.inputReason,'digits')
  assert.equal(first.refusal,undefined)
  assert.equal(publicReport({...first,inputReason:'PRIVATE_FRAGMENT'}).inputReason,undefined)
  stop()
  start('请测试导出功能。demo@example.invalid')
  const pre=before({candidates:[result]})
  assert.match(JSON.stringify(pre),/联系方式/)
  const current=receipt(a)
  assert.equal(current.lastRejection.inputReason,'contact')
  const state=writebackStatus(a)
  const prev=state.recent.find(x=>x.id===first.id)
  assert.equal(prev.help.inputReason,'digits')
  assert.equal(prev.refusal,undefined)
  assert.equal(prev.items.length,0)
  const now=state.recent.find(x=>x.id===current.outcome.id)
  assert.equal(now.refusalStage,'preflight')
  assert.equal(now.help.inputReason,'contact')
  assert.equal(state.pending,0)
  assert.doesNotMatch(JSON.stringify([guide,pre,now,prev,current]),/PRIVATE_FOLDER|12345678|demo@example/)
})

function work(t) {
  const f=fixture(t)
  const base={cwd:f.a.root,workspacePaths:[f.a.root],conversationId:'isolated-test',rootConversationId:'isolated-test',invocationNum:0}
  const hook=(event,text,extra={})=>JSON.parse(f.run('antigravity',['--project','alpha'],JSON.stringify({
    ...base,hookEventName:event,lastUserInput:text,...extra
  })))
  const tool=(args=sample)=>({toolCall:{name:'mcp_agent_memory_alpha_memory_record',args}})
  const before=(text,args=sample,extra={})=>hook('PreToolUse',text,{...tool(args),...extra})
  const begin=q=>hook('PreInvocation',q)
  const end=q=>hook('Stop',q,{terminationReason:'NO_TOOL_CALL',fullyIdle:true,continuationActive:false,executionNum:0})
  return {...f,hook,tool,before,begin,end}
}
function denied(value,expected){
  assert.equal(value.decision,'deny')
  assert.ok(value.reason.includes('[AM_'+expected+']'),value.reason)
  assert.match(value.reason,/[\p{Script=Han}]{3}/u)
  assert.doesNotMatch(value.reason,/PRIVATE_|isolated-test|测试夹具|FAKE_|README\.md/)
}
const decision='就用方案 C，按这个更新设定。'
const choice={...sample,kind:'request',source:'用户确认的导出方案',title:'导出格式定稿',summary:'本项目最终选择方案 C，保留清单中的全部日期。'}
const fact='请核对文档中的导出规则。'

test('temporary project hands a natural choice from read-only turn through preview and commit to another client',t=>{
  const {a,begin,run,before,end,hook,tool}=work(t)
  const r='只读，不要保存。'
  begin(r);denied(before(r),'NO_WRITE');end(r)
  begin(decision)
  const mcp=(client,name,args)=>{
    const lines=[...init,req(2,'tools/call',{name,arguments:args})].map(x=>JSON.stringify(x)).join('\n')+'\n'
    const result=JSON.parse(run('mcp',['--project','alpha','--client',client],lines).split('\n').at(-1)).result
    assert.equal(result.isError,false)
    return result.content[0].text
  }
  function send(value){
    assert.deepEqual(before(decision,value),{})
    const raw=mcp('antigravity','memory_record',value)
    hook('PostToolUse',decision,{...tool(value),result:raw})
    return JSON.parse(raw)
  }
  const first=send(choice)
  assert.equal(first.status,'preview')
  assert.ok(first.section.includes(choice.summary))
  assert.equal(send({...choice,confirm:first.confirm}).status,'saved')
  assert.deepEqual(end(decision),{})
  assert.ok(mcp('codex','memory_search',{query:'导出格式定稿'}).includes(choice.summary))
  const state=receipt(a)
  assert.equal(state.previews,1)
  assert.equal(state.saves,1)
  assert.equal(state.lastRejection.inCurrentTurn,false)
})
test('questions, opt-outs, tentative ideas and ungrounded attribution return different reasons',t=>{
  const {a,begin,before,hook,tool,end,run}=work(t)
  for(const [q,args,code] of [
    ['只读测试。按方案 C 做。',choice,'READ_ONLY'],
    ['我决定用蓝色，先别记。',choice,'NO_WRITE'],
    ['请勿使用任何工具，先完成草稿。',choice,'OPERATION_LIMIT'],
    ['举个例子，我最后选 B。',choice,'REPORTED'],
    ['就选方案 C 吗？',choice,'QUESTION'],
    ['这个先讨论一下，暂时没决定。',choice,'TENTATIVE'],
    ['继续',sample,'NO_TASK'],
    ['请保存设置 token=FAKE_NOT_SAVED',sample,'SENSITIVE_INPUT'],
    [undefined,sample,'MISSING_INPUT'],
    ['甲'.repeat(64001),sample,'INPUT_LIMIT'],
    [fact,choice,'UNCONFIRMED_REQUEST'],
    [fact,{...sample,source:'用户要求的示例 PRIVATE_FRAGMENT'},'UNCONFIRMED_REQUEST'],
    [fact,{...sample,summary:'用户决定以后使用绿色作为导出文件的主题。'},'UNCONFIRMED_REQUEST']
  ]){
    begin(q)
    denied(before(q,args),code)
    const state=receipt(a)
    assert.equal(state.lastRejection.code,code)
    assert.equal(state.lastRejection.inCurrentTurn,true)
    assert.equal(state.lastRejection.stage,'preview')
    assert.match(state.lastRejection.at,/Z$/)
    assert.deepEqual(end(q),{})
  }
  const q='是否已经更新？'
  begin(q);end(q)
  const out=run('cli',['receipt','-p','alpha'])
  const info=JSON.parse(out)
  assert.equal(info.lastRejection.code,'UNCONFIRMED_REQUEST')
  assert.equal(info.lastRejection.inCurrentTurn,false)
  assert.doesNotMatch(out,/PRIVATE_|FAKE_|isolated-test|方案|绿色|测试夹具/)
  const file=path.join(path.dirname(databaseFile(a)),'turns.sqlite')
  for(const v of ['PRIVATE_FRAGMENT','FAKE_NOT_SAVED','isolated-test','方案 C','绿色'])assert.ok(!fs.readFileSync(file).includes(v))
  assert.equal(info.rejected,13)
  assert.equal(diagnostics(a).rejectionReasons.UNCONFIRMED_REQUEST,3)
  const client='请核对测试结果。'
  begin(client)
  assert.deepEqual(before(client),{})
  hook('PostToolUse',client,{...tool(),error:'Permission denied: PRIVATE_REASON'})
  assert.equal(receipt(a).lastRejection.code,'CLIENT_DENIED')
  assert.ok(!JSON.stringify(receipt(a)).includes('PRIVATE_REASON'))
})
test('safe reasons distinguish out-of-scope calls without writing session state for them',t=>{
  const {a,b,before}=work(t)
  for(const [extra,code] of [
    [{rootConversationId:'other'},'SUBAGENT'],[{workspacePaths:[]},'WORKSPACE_COUNT'],
    [{workspacePaths:[a.root,b.root]},'WORKSPACE_COUNT'],[{cwd:b.root},'WORKSPACE_MISMATCH'],
    [{workspacePaths:[b.root]},'WORKSPACE_MISMATCH'],
    [{conversationId:'',rootConversationId:''},'SESSION_MISSING']
  ])denied(before(fact,sample,extra),code)
  assert.equal(receipt(a).status,'no_recent_session')
  assert.equal(receipt(b).status,'no_recent_session')
})
test('turn gates distinguish missing, changed and late events and do not reuse 1500-character prefixes',t=>{
  const {a,before,begin,tool,hook,end}=work(t)
  denied(before(decision,choice),'TURN_MISSING')
  begin(decision)
  const lazy={toolCall:{name:'call_mcp_tool',args:{ServerName:'agent_memory_alpha_12345678',ToolName:'memory_record',Arguments:JSON.stringify(choice)}}}
  assert.deepEqual(hook('PreToolUse',decision,lazy),{})
  denied(before(fact,choice),'TURN_MISMATCH')
  denied(before(decision,'{invalid PRIVATE_JSON'),'BAD_ARGUMENTS')
  denied(hook('PreToolUse',decision,tool(null)),'BAD_ARGUMENTS')
  const long='我决定采用第二版。'+'测试样本。'.repeat(320)
  begin(long+'蓝色')
  denied(before(long+'绿色',sample),'TURN_MISMATCH')
  begin(decision)
  assert.equal(end(decision).decision,'continue')
  assert.deepEqual(end(decision),{})
  denied(before(decision,{...choice,confirm:'a'.repeat(32)}),'TURN_ENDED')
  assert.equal(receipt(a).lastRejection.stage,'confirm')
})
test('client rejections, duplicate and merge are visible without inventing an old rejection reason',t=>{
  const {a,begin,hook,tool,before,end}=work(t)
  for(const [reply,code] of [
    [{result:'{"status":"duplicate"}'},'DUPLICATE'],
    [{result:'{"status":"needs_merge"}'},'NEEDS_MERGE'],
    [{error:'read failure PRIVATE_REASON'},'TOOL_ERROR']
  ]){
    begin(fact)
    assert.deepEqual(before(fact),{})
    hook('PostToolUse',fact,{...tool(),...reply})
    assert.equal(receipt(a).lastRejection.code,code)
    assert.equal(receipt(a).outcome.status,{DUPLICATE:'exists',NEEDS_MERGE:'review',TOOL_ERROR:'unknown'}[code])
    denied(before(fact),'TURN_RESTRICTED')
    end(fact)
  }
  const db=new DatabaseSync(path.join(path.dirname(databaseFile(a)),'turns.sqlite'))
  try{
    db.prepare('UPDATE sessions SET v=?').run(JSON.stringify({attempts:1,rejected:1}))
    assert.equal(receipt(a).lastRejection.code,'LEGACY_UNKNOWN')
    db.prepare('UPDATE sessions SET v=?').run(JSON.stringify({rejected:1,lastRejection:{code:'PRIVATE_FIELD',at:Date.now(),stage:'PRIVATE_STAGE'}}))
    assert.ok(!JSON.stringify(receipt(a)).includes('PRIVATE_'))
  }finally{db.close()}
})

test('a previous callback does not stop the next turn or credit a save to the wrong turn',t=>{
  const {a,hook,tool,before,begin,end}=work(t)
  begin(fact)
  assert.deepEqual(before(fact),{})
  begin(decision)
  hook('PostToolUse',fact,{...tool(),result:'{"status":"saved"}'})
  end(fact)
  assert.equal(receipt(a).stopped,false)
  assert.equal(receipt(a).saves,0)
  assert.deepEqual(before(decision,choice),{})
  const pending=receipt(a)
  assert.equal(pending.resultNotice?.code,'RESULT_UNREPORTED')
  assert.match(pending.resultNotice.reason,/未收到|没有收到/)
  assert.equal(pending.lastRejection,null)
  assert.deepEqual(pending.currentTurn,{recordAttempts:1,previews:0,saves:0,rejected:0,unreported:1})
  hook('PostToolUse',decision,{...tool(choice),result:{content:[{text:JSON.stringify({status:'preview',confirm:'2'.repeat(32)})}]}})
  hook('PostToolUse',decision,{...tool(choice),result:{status:'preview'}})
  assert.equal(receipt(a).resultNotice,null)
  assert.deepEqual(receipt(a).currentTurn,{recordAttempts:1,previews:1,saves:0,rejected:0,unreported:0})
  const confirmed={...choice,confirm:'2'.repeat(32)}
  assert.deepEqual(before(decision,confirmed),{})
  hook('PostToolUse',decision,{...tool(confirmed),error:{message:'Permission denied by user'}})
  assert.equal(receipt(a).lastRejection.stage,'confirm')
  assert.equal(receipt(a).lastRejection.code,'CLIENT_DENIED')
  begin('上次记录了吗？')
  const next=receipt(a)
  assert.equal(next.recordAttempts,3)
  assert.equal(next.lastRejection.inCurrentTurn,false)
  assert.deepEqual(next.currentTurn,{recordAttempts:0,previews:0,saves:0,rejected:0,unreported:0})
})

test('error envelopes and quoted success text never count as a save',t=>{
  const {a,hook,tool,before,begin,end}=work(t)
  for(const [result,code] of [
    [{isError:true,content:[{text:'预览已过期或内容发生变化，请重新核对'}]},'STALE_PREVIEW'],
    [{isError:true,content:[{text:'来源必须是项目内的公开代码、说明或测试文件'}]},'INVALID_REFERENCE'],
    [{isError:true,content:[{text:'疑似敏感字段或本机路径，已停止处理，请先脱敏'}]},'SENSITIVE_RECORD'],
    [{isError:true,content:[{text:'{"status":"saved"}'}]},'TOOL_ERROR'],
    ['tool rejected {"status":"saved"}','TOOL_ERROR'],
    [{status:'saved',project:'bravo'},'TOOL_ERROR'],
    [{message:'{"status":"saved"}'},'TOOL_ERROR']
  ]){
    begin(fact)
    assert.deepEqual(before(fact),{})
    hook('PostToolUse',fact,{...tool(),result})
    assert.equal(receipt(a).lastRejection?.code,code)
    assert.equal(receipt(a).saves,0)
    end(fact)
  }
})
test('project and state failures explain the affected check without blocking other MCP servers',t=>{
  const {a,before,run}=work(t)
  const noProject=(extra)=>JSON.parse(run('antigravity',['--project','missing'],JSON.stringify({cwd:a.root,conversationId:'test',workspacePaths:[a.root],
    hookEventName:'PreToolUse',lastUserInput:fact,toolCall:extra})))
  assert.deepEqual(noProject({name:'call_mcp_tool',args:{ServerName:'weather',ToolName:'memory_search'}}),{})
  denied(noProject({name:'mcp_agent_memory_missing_memory_record',args:choice}),'PROJECT_CONFIG')
  const file=path.join(path.dirname(databaseFile(a)),'turns.sqlite')
  fs.mkdirSync(file,{recursive:true})
  denied(before(fact),'STATE_UNAVAILABLE')
})

test('without the optional encoder the reason is explicit and an uncertain choice cannot be reclassified as a fact',t=>{
  const {begin,before,hook,tool,a}=work(t)
  const indirect='月票图案我投给第二套。'
  begin(indirect)
  denied(before(indirect,choice),'SEMANTIC_UNAVAILABLE')
  hook('PostToolUse',indirect,{...tool(choice),error:'blocked'})
  assert.equal(receipt(a).rejected,1)
  assert.equal(receipt(a).currentTurn.unreported,0)
  denied(before(indirect,sample),'SEMANTIC_UNAVAILABLE')
  begin(decision)
  assert.deepEqual(before(decision,choice),{})
})

test('a direct note task can use checked evidence without granting a user claim from the tool',t=>{
  const {begin,before,end}=work(t)
  const capture='请把这次的决定记录到记忆库里。'
  assert.match(JSON.stringify(begin(capture)),/kind=verified/)
  assert.deepEqual(before(capture,sample),{})
  end(capture)
  begin(capture)
  denied(before(capture,choice),'UNCONFIRMED_REQUEST')
  const adoption='把我们刚才已拍板的决定记进去。'
  begin(adoption)
  assert.deepEqual(before(adoption,choice),{})
})
