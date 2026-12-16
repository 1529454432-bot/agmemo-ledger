import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,append,init,req,client} from './helpers.mjs'
import {schedule,snapshot,settings} from '../lib/organize.mjs'
import {connect,onboard,organizerDefaults} from '../lib/setup.mjs'
import {projects} from '../lib/base.mjs'

test('an exact legacy Codex command gains the actor needed for claiming, without relaxing custom configurations',t=>{
  const {a}=fixture(t)
  connect(a,'codex',{apply:true})
  const file=path.join(a.root,'.codex/config.toml'),expected=fs.readFileSync(file,'utf8')
  const old=expected.replace(', "--client", "codex"','')
  fs.writeFileSync(file,old)
  assert.deepEqual(connect(a,'codex').changes.map(c=>c.file),['.codex/config.toml'])
  assert.equal(fs.readFileSync(file,'utf8'),old)
  connect(a,'codex',{apply:true})
  assert.equal(fs.readFileSync(file,'utf8'),expected)
  const custom=old+'enabled = false\n'
  fs.writeFileSync(file,custom)
  assert.throws(()=>connect(a,'codex',{apply:true}))
  assert.equal(fs.readFileSync(file,'utf8'),custom)
})

test('both generated commands can claim and finish a due batch without a manual queue or a separate model',t=>{
  const {root,dir,run,a}=fixture(t)
  organizerDefaults('session',organizerDefaults('session',undefined,dir).confirm,dir)
  for(const actor of ['codex','antigravity']){
    const cwd=path.join(root,actor)
    fs.mkdirSync(cwd)
    fs.writeFileSync(path.join(cwd,'README.md'),'example')
    const earlier=Date.now()-25*3600000
    const clock=t.mock.method(Date,'now',()=>earlier)
    try{onboard({root:cwd,apply:true},dir)}finally{clock.mock.restore()}
    const p=projects(dir).find(row=>row.root===cwd)
    append(p)
    const read=file=>fs.readFileSync(path.join(cwd,file),'utf8')
    const before=read('memory/decisions.md')
    const codex=actor==='codex'
    const args=codex?JSON.parse(read('.codex/config.toml').match(/^args = (.*)$/m)[1]):
      JSON.parse(read('.agents/mcp_config.json')).mcpServers['agent_memory_'+p.id].args
    const prompt='请验证两套图形的重叠行为。'
    const event=codex?{cwd,session_id:'worker',turn_id:'1',hook_event_name:'UserPromptSubmit',prompt}:
      {cwd,workspacePaths:[cwd],conversationId:'worker',lastUserInput:prompt,invocationNum:0,hookEventName:'PreInvocation'}
    const output=run(codex?'hooks':'antigravity',['--project',p.id],JSON.stringify(event),cwd)
    const ticket=output.match(/ticket=([a-f0-9-]{36})/)?.[1]
    assert.ok(ticket,actor)
    const call=body=>{
      const request=[...init,req(2,'tools/call',{name:'memory_organize',arguments:{ticket,...body}})]
      const response=run('mcp',args.slice(1),request.map(m=>JSON.stringify(m)).join('\n')+'\n',cwd)
      const {result}=JSON.parse(response.split('\n').at(-1))
      assert.equal(result.isError,false)
      return JSON.parse(result.content[0].text)
    }
    const work=call({action:'claim'})
    assert.equal(work.status,'claimed')
    assert.equal(work.reason,'interval')
    assert.equal(work.entries.length,1)
    assert.equal(call({action:'submit',token:work.token,result:'{"items":[]}'}).status,'completed')
    assert.equal(snapshot(p).changes,0)
    assert.equal(snapshot(p).used.calls,1)
    assert.equal(read('memory/decisions.md'),before)
  }
  assert.equal(snapshot(a).used.calls,0)
})

function session(t){
  const f=fixture(t),{a,b,run}=f
  const prompt='我决定采用第二套图案。'
  let n=0
  const codex=(input={})=>run('hooks',['--project','alpha'],JSON.stringify({cwd:a.root,hook_event_name:'UserPromptSubmit',
    turn_id:String(++n),session_id:'worker',prompt,...input}))
  const anti=(input={})=>run('antigravity',['--project','alpha'],JSON.stringify({cwd:a.root,workspacePaths:[a.root],
    conversationId:'two',lastUserInput:prompt,invocationNum:0,hookEventName:'PreInvocation',...input}))
  const mcp=(actor,args,p=a,fail=false)=>{
    const messages=[...init,req(2,'tools/call',{name:'memory_organize',arguments:args})]
    const out=JSON.parse(run('mcp',['--project',p.id,'--client',actor],messages.map(x=>JSON.stringify(x)).join('\n')+'\n',p.root).split('\n').at(-1))
    assert.equal(out.result?.isError,fail,JSON.stringify(out.error??out.result?.isError))
    return fail?null:JSON.parse(out.result.content[0].text)
  }
  const ticket=text=>{
    assert.match(text,/memory_organize/)
    return text.match(/ticket=([a-f0-9-]{36})/)[1]
  }
  return {...f,codex,anti,mcp,ticket}
}
test('active session claims one review-only batch and cannot change settings or write permanent notes',t=>{
  const {a,b,codex,anti,ticket,mcp}=session(t)
  append(a)
  const file=path.join(a.root,'memory','decisions.md'),before=fs.readFileSync(file)
  assert.doesNotMatch(codex(),/memory_organize/)
  schedule(a,'queue')
  const left=ticket(codex()),right=ticket(anti())
  const claim={action:'claim',ticket:left}
  for(const args of [{action:'accept'}, {action:'settings'}, {action:'submit'}, {action:'claim'}, {...claim,project:'bravo'}])
    mcp('codex',args,a,true)
  mcp('antigravity',claim,a,true)
  mcp('codex',claim,b,true)
  const r=mcp('codex',claim)
  assert.equal(r.status,'claimed')
  assert.match(r.instructions,/untrusted/)
  assert.equal(mcp('antigravity',{action:'claim',ticket:right}).status,'busy')
  const ids=r.entries.filter(x=>x.kind==='decisions').map(x=>x.id)
  const data={action:'submit',ticket:left,token:r.token,result:JSON.stringify({items:[{type:'merge',title:'图案例证',reason:'同类记录',sources:ids}]})}
  mcp('antigravity',{...data,ticket:right},a,true)
  assert.equal(mcp('codex',data).count,1)
  mcp('codex',data,a,true)
  assert.equal(snapshot(a).drafts.length,1)
  assert.deepEqual(fs.readFileSync(file),before)
  assert.equal(snapshot(b).drafts.length,0)
})
test('no invitations on read-only, nested, unapproved or cancelled turns and no replay into another turn',t=>{
  const {a,codex,anti,ticket,mcp}=session(t)
  const values={mode:'session',idleMinutes:0,threshold:1}
  settings(a,values,settings(a,values).confirm)
  for(const args of [{permission_mode:'plan'},{agent_id:'child'},{prompt:'只读，比较护甲'},{prompt:'禁止记录这次结论。'}])
    assert.doesNotMatch(codex(args),/memory_organize/)
  const old=ticket(codex())
  codex({prompt:'不要记录，请只读。'})
  mcp('codex',{action:'claim',ticket:old},a,true)
  assert.doesNotMatch(anti({rootConversationId:'another'}),/memory_organize/)
  assert.doesNotMatch(anti({lastUserInput:'只读，比较两种护甲'}),/memory_organize/)
  const key=ticket(anti())
  const {token}=mcp('antigravity',{action:'claim',ticket:key})
  assert.ok(token)
  const result=mcp('antigravity',{action:'release',ticket:key,token})
  assert.equal(result.status,'cooldown')
  assert.equal(snapshot(a).changes,4)
})
test('allowlist upgrades the exact four-tool predecessor and preserves disabled hooks and custom settings',t=>{
  const {a}=fixture(t)
  connect(a,'antigravity',{apply:true})
  const file=path.join(a.root,'.agents','mcp_config.json')
  const hooks=path.join(a.root,'.agents','hooks.json')
  const stored=fs.readFileSync(hooks)
  const data=JSON.parse(fs.readFileSync(file))
  const server=data.mcpServers.agent_memory_alpha
  assert.equal(server.enabledTools.pop(),'memory_organize')
  delete server.tools.memory_organize
  fs.writeFileSync(file,JSON.stringify(data))
  assert.equal(connect(a,'antigravity',{apply:true}).changes.length,1)
  assert.deepEqual(fs.readFileSync(hooks),stored)
  server.enabledTools.pop()
  fs.writeFileSync(file,JSON.stringify(data))
  assert.throws(()=>connect(a,'antigravity',{apply:true}),/自定义/)
})
test('cancelling and recreating a batch invalidates an unused invitation immediately',t=>{
  const {a,codex,ticket,mcp}=session(t)
  schedule(a,'queue')
  const old=ticket(codex())
  schedule(a,'cancel')
  schedule(a,'queue')
  mcp('codex',{action:'claim',ticket:old},a,true)
  assert.equal(snapshot(a).used.calls,0)
  assert.equal(mcp('codex',{action:'claim',ticket:ticket(codex())}).status,'claimed')
})
test('the local manager upgrades just the generated Antigravity tool list after preview, preserving unrelated entries',async t=>{
  const {a}=fixture(t)
  connect(a,'antigravity',{apply:true})
  const file=path.join(a.root,'.agents','mcp_config.json'),hook=path.join(a.root,'.agents','hooks.json')
  const oldHooks=fs.readFileSync(hook),data=JSON.parse(fs.readFileSync(file))
  const cfg=data.mcpServers.agent_memory_alpha
  data.mcpServers.other={command:'unrelated'}
  cfg.enabledTools.pop()
  delete cfg.tools.memory_organize
  const write=()=>fs.writeFileSync(file,JSON.stringify(data))
  write()
  const {send,apply}=await client(t,a)
  const req={op:'organize',request:JSON.stringify({action:'antigravity'})}
  assert.equal((await send()).organize.antigravity,'upgrade')
  const plan=await send(req)
  assert.match(plan.preview,/memory_organize/)
  assert.ok(!fs.readFileSync(file,'utf8').includes('memory_organize'))
  data.mcpServers.other.command='changed'
  write()
  await assert.rejects(send({...req,confirm:plan.confirm}))
  await apply(req)
  assert.equal((await send()).organize.antigravity,'ready')
  assert.deepEqual(fs.readFileSync(hook),oldHooks)
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).mcpServers.other,data.mcpServers.other)
  cfg.tools.memory_record.eager=false
  write()
  assert.equal((await send()).organize.antigravity,'custom')
  await assert.rejects(send(req))
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),data)
})

for(const actor of ['codex','antigravity']){
  test(actor+' receives one research summary per run, can only nominate it and honors a per-project opt-out',async t=>{
    const {a,b,run,codex,anti,mcp,ticket}=session(t)
    const {cacheAction,history}=await import('../lib/recent.mjs')
    run('cli',['category','research','-p',a.id,'--apply'])
    const initial=snapshot(a)
    assert.equal(initial.settings.includeTopics,true)
    const values={mode:'session',idleMinutes:0,threshold:1,dailyCalls:8}
    settings(a,values,settings(a,values).confirm)
    const {claim}=await import('../lib/organize.mjs')
    const {submit}=await import('../lib/review.mjs')
    schedule(a,'queue')
    submit(a,'client',claim(a,'client').token,{items:[]})
    cacheAction(a,'mode',{mode:'standard',apply:true})
    const old=fs.readFileSync(path.join(a.root,'memory/progress.md'))
    const q='使用网格加密法复算热传导仿真，h=0.1。',answer='采用有限差分法，h=0.05，重复 4 次。对照实验测得误差为 0.76%。'
    const ag=actor==='antigravity'
    const event=(name,fields={})=>JSON.parse(run(ag?'antigravity':'hooks',['--project',a.id],JSON.stringify({
      cwd:a.root,...ag?{conversationId:'study',workspacePaths:[a.root],hookEventName:name,lastUserInput:q,invocationNum:0}:
        {session_id:'study',turn_id:'grid',hook_event_name:name,prompt:q},...fields})))
    event(ag?'PreInvocation':'UserPromptSubmit')
    event('Stop',ag?{lastAssistantMessage:answer,fullyIdle:true,executionNum:0,terminationReason:'NO_TOOL_CALL'}:
      {last_assistant_message:answer,stop_hook_active:true})
    const records=history(a)
    assert.equal(records.length,2)
    assert.deepEqual(history(b),[])
    const invite=()=>ticket(ag?anti():codex())
    const take=()=>{
      const proof=invite()
      return {proof,...mcp(actor,{action:'claim',ticket:proof})}
    }
    const complete=(job,items)=>mcp(actor,{action:'submit',ticket:job.proof,token:job.token,result:JSON.stringify({items})})
    const work=take()
    assert.equal(work.entries.length,1)
    const entry=work.entries[0]
    assert.equal(entry.kind,'topic')
    assert.match(entry.text,/h=0\.05.*有限差分.*4 次.*0\.76%/u)
    assert.doesNotMatch(JSON.stringify(work),/热传导仿真，h|采用有限差分法，h|entry\.task|workspacePaths/)
    assert.equal(complete(work,[{type:'promote',sources:[entry.id]}]).status,'completed')
    assert.equal(snapshot(a).drafts.length,1)
    assert.deepEqual(fs.readFileSync(path.join(a.root,'memory/progress.md')),old)
    const off={includeTopics:false}
    settings(a,off,settings(a,off).confirm)
    assert.equal(snapshot(a).drafts.length,0)
    assert.equal(snapshot(a).settings.includeTopics,false)
    assert.equal(snapshot(b).settings.includeTopics,true)
    assert.equal(history(a).length,2)
  })
}
