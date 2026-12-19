import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,init,rpc,req,sample} from './helpers.mjs'
import {pair} from './batch-client.mjs'
import {cacheAction,history} from '../lib/recent.mjs'
import {receipt} from '../lib/turns.mjs'

test('MCP handshake, ping, five tools, scoped query and cross-project denial',t=>{
  const {run,b}=fixture(t)
  const resp=rpc(run,[...init,req(2,'ping'),req(3,'tools/list'),req(4,'tools/call',{name:'memory_search',arguments:{query:'盔甲'}}),
    req(5,'tools/call',{name:'memory_search',arguments:{query:'护甲',project:'bravo'}}),req(6,'tools/call',{name:'memory_context'}),req(7,'tools/call',{name:'memory_status'})])
  assert.equal(resp[0].result.protocolVersion,'2025-11-25')
  assert.deepEqual(resp[1].result,{})
  assert.equal(resp[2].result.tools.length,5)
  assert.match(resp[3].result.content[0].text,/补给恢复生命/)
  assert.equal(resp[4].result.isError,true)
  assert.match(resp[5].result.content[0].text,/当前基线/)
  assert.equal(JSON.parse(resp[6].result.content[0].text).project,'alpha')
  assert.equal(run('mcp',['--project','alpha'],'',b.root,1),'')
})
test('MCP safely recovers after malformed frames, premature requests and unknown tools',t=>{
  const {run}=fixture(t)
  const out=rpc(run,['oops','x'.repeat(140000),req(0,'tools/list'),...init,req(2,'tools/call',{name:'unknown'}),req(3,'bad'),req(4,'ping')])
  assert.deepEqual(out.map(x=>x.error?.code),[-32700,-32700,-32002,undefined,-32602,-32601,undefined])
})
test('MCP reviewed summary written once, fresh connection can recall it',t=>{
  const {run}=fixture(t)
  const send=input=>rpc(run,[...init,req(2,'tools/call',{name:'memory_record',arguments:input})]).at(-1).result
  const p=JSON.parse(send(sample).content[0].text)
  assert.equal(p.status,'preview')
  assert.equal(JSON.parse(send({...sample,confirm:p.confirm}).content[0].text).status,'saved')
  assert.equal(JSON.parse(send(sample).content[0].text).status,'duplicate')
  const secret=send({...sample,source:'password=DO_NOT_LOG'})
  assert.equal(secret.isError,true)
  assert.doesNotMatch(JSON.stringify(secret),/DO_NOT_LOG/)
  const text=rpc(run,[...init,req(2,'tools/call',{name:'memory_search',arguments:{query:'相邻节拍'}})]).at(-1).result.content[0].text
  assert.match(text,/装备并行计时校验/)
})
test('SessionStart loads only goal and progress. Prompt is ephemeral, scoped and bounded',t=>{
  const {a,b,run,dir}=fixture(t)
  const hook=(hook_event_name,obj={})=>JSON.parse(run('hooks',['--project','alpha'],JSON.stringify({cwd:a.root,hook_event_name,...obj})))
  const start=hook('SessionStart').hookSpecificOutput
  assert.equal(start.hookEventName,'SessionStart')
  assert.match(start.additionalContext,/当前基线/)
  assert.doesNotMatch(start.additionalContext,/恢复生命/)
  const prompt=hook('UserPromptSubmit',{prompt:'护甲 SAMPLE_SENTINEL_PROMPT'}).hookSpecificOutput
  assert.match(prompt.additionalContext,/恢复生命/)
  assert.ok(prompt.additionalContext.length<=2600)
  assert.doesNotMatch(prompt.additionalContext,/SAMPLE_SENTINEL/)
  assert.deepEqual(hook('UserPromptSubmit',{prompt:'继续'}),{})
  assert.deepEqual(hook('UserPromptSubmit',{prompt:'护甲 token=FAKE_VALUE'}),{})
  assert.deepEqual(hook('UserPromptSubmit',{prompt:'火星种西红柿'}),{})
  assert.ok(!hook('SessionStart',{cwd:b.root}).hookSpecificOutput)
  assert.deepEqual(hook('Stop',{last_assistant_message:'SAMPLE_SENTINEL_REPLY',transcript_path:'do-not-read'}),{})
  for(const folder of [path.join(dir,'data'),path.join(a.root,'memory')]) {
    for(const item of fs.readdirSync(folder,{recursive:true})){
      const f=path.join(folder,item)
      if(fs.statSync(f).isFile())assert.ok(!fs.readFileSync(f).includes('SAMPLE_SENTINEL'))
    }
  }
})

for(const actor of ['codex','antigravity'])test(actor+' advises the assistant once on hard input restrictions without triggering a write or caching the turn',t=>{
  const f=pair(t,actor)
  const codex=actor==='codex'
  const submit=codex?'UserPromptSubmit':'PreInvocation'
  cacheAction(f.a,'mode',{mode:'standard',apply:true})
  f.hook('SessionStart')
  for(const [text,code] of [
    ['请记住 token=SAMPLE_SENTINEL','SENSITIVE_INPUT'],
    ['核对图例，不要记录。','NO_WRITE'],
    ['核对图例，不要修改文件。','OPERATION_LIMIT'],
    ['只读检查图例。','READ_ONLY'],
    ['','MISSING_INPUT'],
    ['x'.repeat(64001),'INPUT_LIMIT']
  ]){
    const output=f.start(text)
    const guide=codex?output.hookSpecificOutput?.additionalContext:output.injectSteps?.at(-1).systemMessage.systemMessage
    assert.ok(guide?.includes('[AM_'+code+']'),code)
    assert.match(guide,/本轮禁止写回.*不要调用 memory_record.*不重试.*无需向用户/)
    if(code==='SENSITIVE_INPUT')assert.match(guide,/凭据/)
    assert.doesNotMatch(JSON.stringify(output),/SAMPLE_SENTINEL|图例|xxxxx|candidates|memory_organize|reviewLink|diagnosticsLink|补录/)
    assert.doesNotMatch(JSON.stringify(f.hook(submit,{invocationNum:1})),/memory_record|AM_|candidates/)
    assert.deepEqual(f.stop(),{})
    const r=receipt(f.a)
    assert.equal(r.outcome.status,'blocked')
    assert.equal(r.outcome.inputBlocked,code)
    assert.deepEqual(r.outcome.items,[])
    assert.deepEqual(r.currentTurn,{recordAttempts:0,previews:0,saves:0,rejected:0,unreported:0})
  }
  assert.deepEqual(history(f.a),[])
  const plan=f.hook(submit,codex?{turn_id:'plan',permission_mode:'plan',prompt:'我决定采用护甲。'}:
    {permissionMode:'plan',lastUserInput:'我决定采用护甲。'})
  assert.match(JSON.stringify(plan),/AM_READ_ONLY/)
  assert.match(JSON.stringify(plan),/补给恢复生命/)
  assert.doesNotMatch(JSON.stringify(plan),/candidates|memory_organize/)
  assert.deepEqual(f.start('什么是云层？'),{})
  assert.match(JSON.stringify(f.start('为什么边框出现故障？')),/可验证成果/)
  assert.match(JSON.stringify(f.start('继续')),/可验证成果/)
})
