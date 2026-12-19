import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {fixture,sample,init,req,rpc} from './helpers.mjs'
import {diagnostics,receipt,verifyTurn} from '../lib/turns.mjs'
import {readNotes} from '../lib/notes.mjs'
import {policy} from '../lib/policy.mjs'

function client(t){
  const f=fixture(t)
  const base={cwd:f.a.root,workspacePaths:[f.a.root],conversationId:'PRIVATE_SESSION_ID',rootConversationId:'PRIVATE_SESSION_ID',invocationNum:0,lastUserInput:'本轮长期约定涉及护甲与补给 INPUT_DO_NOT_RETAIN'}
  const hook=(hookEventName,extra={})=>JSON.parse(f.run('antigravity',['--project','alpha'],JSON.stringify({...base,hookEventName,...extra})))
  const tool={toolCall:{name:'mcp_agent_memory_alpha_memory_record',args:{...sample,source:'TOOL_DO_NOT_RETAIN'}}}
  const idle={terminationReason:'NO_TOOL_CALL',executionNum:0,fullyIdle:true,continuationActive:false}
  return {...f,hook,base,tool,idle}
}
test('Antigravity loads current notes once, retrieves selectively, and does not save inputs or replies',t=>{
  const {hook,dir,a,idle,tool,base}=client(t)
  const start=hook('SessionStart')
  assert.match(JSON.stringify(start),/AM-START-.+当前基线/)
  assert.doesNotMatch(JSON.stringify(start),/补给恢复生命|INPUT_DO_NOT_RETAIN/)
  assert.deepEqual(hook('SessionStart'),{})
  const info=hook('PreInvocation')
  assert.match(JSON.stringify(info),/AM-RECALL-.+补给恢复生命/)
  assert.doesNotMatch(JSON.stringify(info),/INPUT_DO_NOT_RETAIN|装备更换网格/)
  assert.deepEqual(hook('PreInvocation',{invocationNum:1}),{})
  assert.deepEqual(hook('PreToolUse',tool),{})
  const confirm='f'.repeat(32)
  const second={toolCall:{...tool.toolCall,args:{...tool.toolCall.args,confirm}}}
  assert.deepEqual(hook('PostToolUse',{...tool,result:JSON.stringify({status:'preview',confirm,other:'REPLY_DO_NOT_RETAIN'})}),{})
  assert.deepEqual(hook('PreToolUse',second),{})
  assert.deepEqual(hook('PostToolUse',{...second,result:{status:'saved',file:'memory/decisions.md',project:'alpha'}}),{})
  assert.deepEqual(hook('Stop',idle),{})
  const expected=readNotes(a,{only:['decisions']}).map(r=>r.id)
  const receipt=verifyTurn(a,base.conversationId,base.lastUserInput,JSON.stringify([start,info]),expected)
  assert.deepEqual(receipt,{startMatched:true,recallMatched:true,sourceMatched:true,sameInput:true,stopped:true,attemptedWrites:2})
  const bad=verifyTurn(a,base.conversationId,'其他主题','made up marker',[])
  assert.ok(!bad.recallMatched&&!bad.sourceMatched&&!bad.sameInput&&!bad.startMatched)
  const result=diagnostics(a)
  assert.deepEqual([result.started,result.lookups,result.injected,result.previews,result.saves,result.attempts,result.stops,result.reminders],[1,1,1,1,1,2,1,0])
  for(const item of fs.readdirSync(path.join(dir,'data'),{recursive:true})){
    const file=path.join(dir,'data',item)
    if(fs.statSync(file).isFile())for(const phrase of ['PRIVATE_SESSION_ID','DO_NOT_RETAIN'])assert.ok(!fs.readFileSync(file).includes(phrase))
  }
  const another=hook('PreInvocation',{lastUserInput:'只读，请问护甲？'})
  assert.equal(another.injectSteps.length,1)
  assert.match(another.injectSteps[0].systemMessage.systemMessage,/AM_READ_ONLY.*只读/)
  assert.doesNotMatch(JSON.stringify(another),/AM-RECALL|护甲/)
  assert.equal(hook('PreToolUse',{...tool,lastUserInput:'只读，请问护甲？'}).decision,'deny')
})
test('Stop nudges once only for a confirmed milestone with no write attempt',t=>{
  const {hook,idle}=client(t)
  hook('PreInvocation')
  const reminder=hook('Stop',idle)
  assert.equal(reminder.decision,'continue')
  assert.match(reminder.reason,/agent_memory_alpha_memory_record/)
  assert.deepEqual(hook('Stop',idle),{})
  assert.deepEqual(hook('Stop',{...idle,executionNum:1,continuationActive:true}),{})
  for(const extra of [{executionNum:1},{fullyIdle:false},{continuationActive:true},{error:'failed'},{terminationReason:'ERROR'},{terminationReason:'USER_CANCELED'},{terminationReason:'MAX_INVOCATIONS'}]){
    hook('PreInvocation')
    assert.deepEqual(hook('Stop',{...idle,...extra}),{})
  }
})
test('no reads or writes across projects, multi-root workspaces or subagents',t=>{
  const {a,b,hook,tool}=client(t)
  for(const extra of [{cwd:b.root},{cwd:''},{workspacePaths:[]},{workspacePaths:[b.root]},{workspacePaths:[a.root,b.root]},{rootConversationId:'other-session'}]){
    assert.deepEqual(hook('SessionStart',extra),{})
    assert.deepEqual(hook('PreInvocation',extra),{})
    assert.equal(hook('PreToolUse',{...tool,...extra}).decision,'deny')
  }
  assert.equal(diagnostics(a).sessions,0)
})
test('no write on read-only, opt-out, secrets, malformed messages, or declined tools',t=>{
  const {hook,tool,idle}=client(t)
  for(const text of ['请记住 token=fake','只读，验证通过','无需记录本轮约定','请不要写回任何记忆','dont save','read-only','no changes','do not persist this','禁止使用工具','不要自动更新记忆',undefined]){
    assert.equal(policy(text).readOnly,true,text)
    const input={lastUserInput:text}
    hook('PreInvocation',input)
    assert.equal(hook('PreToolUse',{...tool,...input}).decision,'deny')
    assert.deepEqual(hook('Stop',{...idle,...input}),{})
  }
  hook('PreInvocation')
  hook('PreToolUse',tool)
  hook('PostToolUse',{...tool,error:'Permission denied'})
  assert.deepEqual(hook('Stop',idle),{})
  const plan=hook('PreInvocation',{permissionMode:'plan',lastUserInput:'月票图案我投给第二套。'})
  assert.match(JSON.stringify(plan),/AM_READ_ONLY/)
})
test('a different sensitive cause starts a distinct Antigravity turn even without a stop callback',t=>{
  const {a,hook,tool}=client(t)
  const first={lastUserInput:'核对 token=SAMPLE_SENTINEL'}
  const next={lastUserInput:'核对 sample@example.invalid'}
  hook('SessionStart')
  assert.match(JSON.stringify(hook('PreInvocation',first)),/AM_SENSITIVE_INPUT.*凭据/)
  const notice=hook('PreInvocation',next)
  assert.match(JSON.stringify(notice),/AM_SENSITIVE_INPUT.*联系方式/)
  assert.deepEqual(hook('PreInvocation',{...next,invocationNum:1}),{})
  const current=receipt(a)
  const stale=hook('PreToolUse',{...tool,...first})
  assert.match(stale.reason,/AM_SENSITIVE_INPUT.*凭据/)
  assert.deepEqual(receipt(a),current)
  assert.doesNotMatch(JSON.stringify([notice,stale,current]),/SAMPLE_SENTINEL|example\.invalid/)
})
test('document review never authorizes recording a user request, explicit preferences still work',t=>{
  const {hook,tool,idle}=client(t)
  const fact={lastUserInput:'文档复核验证通过。这是本项目长期约定。根据价格表计算优惠价。'}
  assert.match(JSON.stringify(hook('PreInvocation',fact)),/kind=verified/)
  const send=(prompt,args)=>hook('PreToolUse',{...prompt,toolCall:{...tool.toolCall,args:{...sample,...args}}})
  assert.equal(send(fact,{kind:'request'}).decision,'deny')
  assert.equal(send(fact,{kind:'verified'}).decision,'deny')
  hook('Stop',{...fact,...idle})
  hook('PreInvocation',fact)
  assert.equal(send(fact,{kind:'verified',source:'文档复核与用户确认的价格'}).decision,'deny')
  hook('Stop',{...fact,...idle})
  hook('PreInvocation',fact)
  assert.deepEqual(send(fact,{kind:'verified',source:'定价文档'}),{})
  const wish={lastUserInput:'我的长期偏好是浅色界面，以后请保持。'}
  hook('PreInvocation',wish)
  assert.deepEqual(send(wish,{kind:'request',source:'用户偏好'}),{})
})
test('questions about milestones, historical commands and short chatter do not trigger a follow-up',()=>{
  for(const text of ['上次的验证通过了吗？','本项目有哪些长期约定？','已验收的功能有哪些？','继续','What decision made the tests pass?','是否要做下一个里程碑？']){
    const out=policy(text)
    assert.equal(out.readOnly,true,text)
    assert.equal(out.durable,false,text)
  }
  assert.ok(policy('本轮文档复核验证通过。请算出还有多少积分？').durable)
  assert.ok(policy('我希望今后都使用浅色界面。').durable)
  assert.equal(policy('请帮我修复这个错误，能否补一个测试？').readOnly,false)
})
test('ACP lazy MCP names respect the same project and leave unrelated tools alone',t=>{
  const {hook,base}=client(t)
  const lazy=(name,tool,fields)=>({toolCall:{name:'call_mcp_tool',args:{ServerName:name,ToolName:tool,Arguments:fields}}})
  hook('PreInvocation')
  assert.deepEqual(hook('PreToolUse',lazy('agent_memory_alpha','memory_record',sample)),{})
  assert.equal(hook('PreToolUse',lazy('agent_memory_alpha','memory_record',sample)).decision,'deny')
  hook('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true,executionNum:0})
  hook('PreInvocation')
  assert.deepEqual(hook('PreToolUse',lazy('agent_memory_alpha','memory_record',JSON.stringify(sample))),{})
  const read={lastUserInput:'只读，查看上次的进度'}
  hook('PreInvocation',read)
  assert.equal(hook('PreToolUse',{...read,...lazy('agent_memory_alpha','memory_record',sample)}).decision,'deny')
  assert.equal(hook('PreToolUse',{...read,...lazy('agent_memory_alpha_21a35b20','memory_record',sample)}).decision,'deny')
  assert.deepEqual(hook('PreToolUse',{...read,...lazy('calendar','memory_record',sample)}),{})
  assert.deepEqual(hook('PreToolUse',{...base,cwd:'',...lazy('agent_memory_alpha','memory_search',{})}),{})
})
test('MCP client attribution bound to preview, mutual visibility and duplicate suppression',t=>{
  const {run}=fixture(t)
  const agent=(client,input)=>JSON.parse(run('mcp',['--project','alpha','--client',client],[...init,req(2,'tools/call',{name:'memory_record',arguments:input})].map(e=>JSON.stringify(e)).join('\n')+'\n').split('\n').at(-1)).result
  const preview=JSON.parse(agent('antigravity',sample).content[0].text)
  assert.match(preview.section,/Antigravity/)
  const saved={...sample,confirm:preview.confirm}
  assert.equal(agent('codex',saved).isError,true)
  assert.equal(JSON.parse(agent('antigravity',saved).content[0].text).status,'saved')
  assert.equal(JSON.parse(agent('codex',sample).content[0].text).status,'duplicate')
  const recall=rpc(run,[...init,req(2,'tools/call',{name:'memory_search',arguments:{query:'相邻节拍'}})]).at(-1).result
  assert.match(recall.content[0].text,/Antigravity/)
})

test('a read-only CLI receipt shows the latest session markers without creating state or exposing inputs',t=>{
  const {a,dir,run,hook,idle}=client(t)
  const check=(id='alpha')=>JSON.parse(run('cli',['receipt','-p',id]))
  assert.deepEqual(check(),{project:'alpha',status:'no_recent_session'})
  assert.ok(!fs.existsSync(path.join(dir,'data')))
  const start=hook('SessionStart')
  const recall=hook('PreInvocation',{lastUserInput:'只读。护甲与补给怎么使用？'})
  hook('Stop',{...idle,lastUserInput:'只读。护甲与补给怎么使用？'})
  const state=check()
  assert.equal(state.status,'latest_session')
  assert.equal(state.start,JSON.stringify(start).match(/AM-START-[a-f0-9]{10}/)[0])
  assert.equal(state.lastRecall,JSON.stringify(recall).match(/AM-RECALL-[a-f0-9]{10}/)[0])
  assert.deepEqual([state.lookups,state.injections,state.recordAttempts,state.saves,state.stopped],[1,1,0,0,true])
  assert.doesNotMatch(JSON.stringify(state),/护甲|补给|PRIVATE_SESSION|DO_NOT_RETAIN|sources|sig/)
  assert.deepEqual(check('bravo'),{project:'bravo',status:'no_recent_session'})
  const data=path.join(dir,'data')
  const file=fs.readdirSync(data,{recursive:true}).find(f=>f.endsWith('turns.sqlite'))
  const bytes=fs.readFileSync(path.join(data,file))
  assert.deepEqual(check(),state)
  assert.ok(fs.readFileSync(path.join(data,file)).equals(bytes))
  hook('SessionStart',{conversationId:'another',rootConversationId:'another'})
  assert.equal(check().lastRecall,null)
  assert.equal(check().stopped,false)
  assert.equal(a.id,'alpha')
})
test('Antigravity research recognizes a replication question and limits it to verified outcomes',t=>{
  const {hook,run,a,idle}=client(t)
  run('cli',['category','research','-p','alpha','--apply'])
  const args={...sample,kind:'verified',target:'mistakes',ref:'replication.md',source:'算例复算表',
    summary:'复算边界算例后发现误差超过上界，已定位为末项符号错误。'}
  fs.writeFileSync(path.join(a.root,args.ref),'边界算例，末项符号错误。')
  const prompt={lastUserInput:'能否复现这个实验？'}
  const tool=(changes={})=>({...prompt,toolCall:{name:'mcp_agent_memory_alpha_memory_record',args:{...args,...changes}}})
  assert.match(JSON.stringify(hook('PreInvocation',prompt)),/研究.*verified/)
  const record=changes=>{
    const input=tool(changes)
    assert.deepEqual(hook('PreToolUse',input),{})
    const data=[...init,req(2,'tools/call',{name:'memory_record',arguments:input.toolCall.args})]
    const reply=run('mcp',['--project','alpha','--client','antigravity'],data.map(v=>JSON.stringify(v)).join('\n')+'\n')
    const result=JSON.parse(reply.split('\n').at(-1)).result
    hook('PostToolUse',{...input,result})
    return JSON.parse(result.content[0].text)
  }
  const preview=record({})
  assert.equal(preview.status,'preview')
  assert.equal(record({confirm:preview.confirm}).status,'saved')
  assert.equal(diagnostics(a).saves,1)
  assert.deepEqual(hook('Stop',{...idle,...prompt}),{})
  hook('PreInvocation',prompt)
  assert.match(hook('PreToolUse',tool({target:'decisions'})).reason,/RESEARCH_RESULT_ONLY/)
  assert.match(hook('PreToolUse',tool()).reason,/TURN_RESTRICTED/)
  assert.deepEqual(hook('Stop',{...idle,...prompt}),{})
  hook('PreInvocation',prompt)
  assert.match(hook('PreToolUse',tool({kind:'request'})).reason,/UNCONFIRMED_REQUEST/)
  hook('Stop',{...idle,...prompt})
  hook('PreInvocation',prompt)
  assert.match(hook('PreToolUse',tool({confirm:'a'.repeat(32)})).reason,/STALE_PREVIEW/)
})
