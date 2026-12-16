import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,append,client} from './helpers.mjs'
import {schedule,settings,snapshot,activity,claim,finish} from '../lib/organize.mjs'
import {provider,providerStatus,runOnce} from '../lib/provider.mjs'
import {databaseFile} from '../lib/store.mjs'
import {cacheAction,beginRecent,endRecent} from '../lib/recent.mjs'
import {versions} from '../lib/ledger.mjs'

const set=(p,patch)=>settings(p,patch,settings(p,patch).confirm)
const configure=(p,opts)=>provider(p,opts,provider(p,opts).confirm).provider
async function fake(t,handle){
  const calls=[]
  const server=createServer(async (req,res)=>{
    const chunks=[]
    for await(const data of req)chunks.push(data)
    const body=JSON.parse(Buffer.concat(chunks))
    calls.push({url:req.url,body,headers:req.headers})
    res.setHeader('content-type','application/json')
    handle(res,body)
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  return {calls,options:{mode:'local',model:'demo-chat',endpoint:'http://127.0.0.1:'+server.address().port+'/v1/chat/completions'}}
}
const respond=(res,value)=>res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]}))
test('an optional outcome reviewer sees only the exact preview, shares the project budget and cannot write or replay',async t=>{
  const {a,b,run}=fixture(t)
  const {audit}=await import('../lib/outcome-audit.mjs')
  const {writebackStatus,writeback}=await import('../lib/writeback-admin.mjs')
  const hook=args=>run('hooks',['--project','alpha'],JSON.stringify({session_id:'s',turn_id:'1',cwd:a.root,...args}))
  hook({hook_event_name:'UserPromptSubmit',prompt:'为什么曲线的边界报错？'})
  hook({hook_event_name:'Stop',last_assistant_message:'已复现边界错误，已定位到数组分支。',stop_hook_active:true})
  const id=writebackStatus(a).recent[0].items[0].id
  const facts={id,summary:'复现空数组输入的除法错误，定位到分母为零的分支。',source:'边界样例',ref:'evidence.md'}
  const file=path.join(a.root,facts.ref)
  fs.writeFileSync(file,facts.summary+'\nPRIVATE_FIXTURE_MARKER')
  const answer={verdict:'review',missing:['progress'],reason:'可保留零分母的复现条件，还需检查修复后的回归结果。'}
  let response=answer
  const {options,calls}=await fake(t,res=>respond(res,response))
  const {pin}=configure(a,options)
  await assert.rejects(audit(a,pin,facts))
  const on={action:'settings',values:{auditEnabled:true}}
  writeback(a,on,writeback(a,on).confirm)
  set(a,{mode:'session',dailyCalls:2})
  const plan=await audit(a,pin,facts)
  assert.equal(plan.status,'preview')
  assert.match(plan.preview,/零|除法/)
  assert.ok(plan.preview.includes(options.endpoint))
  await assert.rejects(audit(b,pin,facts,plan.confirm))
  await assert.rejects(audit(a,'wrong',facts,plan.confirm))
  await assert.rejects(audit(a,pin,{...facts,summary:'口令=FAKE_KEY '+facts.summary}))
  await assert.rejects(audit(a,pin,{...facts,source:'更改了的来源'},plan.confirm))
  await assert.rejects(audit(a,pin,{...facts,ref:'../elsewhere'}))
  await assert.rejects(audit(a,pin,{...facts,action:'save'}))
  assert.equal(calls.length,0)
  const result=await audit(a,pin,facts,plan.confirm)
  assert.deepEqual(result,{status:'advisory',...answer})
  assert.equal(calls.length,1)
  const sent=calls[0].body.messages[1].content
  assert.ok(plan.preview.includes(sent))
  assert.doesNotMatch(sent,/PRIVATE_FIXTURE_MARKER|alpha|evidence\.md|曲线|项目目标/)
  assert.ok(!sent.includes(id))
  await assert.rejects(audit(a,pin,facts,plan.confirm))
  assert.equal(calls.length,1)
  response={...answer,action:'record',confirm:'x'}
  await assert.rejects(audit(a,pin,facts,(await audit(a,pin,facts)).confirm))
  assert.equal(calls.length,2)
  assert.equal(snapshot(a).used.calls,2)
  assert.equal(snapshot(a).settings.mode,'session')
  assert.equal(writebackStatus(a).pending,1)
  assert.deepEqual(versions(a),[])
  await assert.rejects(audit(a,pin,facts),/额度/)
})
test('independent execution requires separate configuration, approval, project pin and opt-in',async t=>{
  const {a,b,run}=fixture(t)
  const {options,calls}=await fake(t,res=>respond(res,{items:[]}))
  assert.equal(providerStatus(a),null)
  assert.throws(()=>set(a,{mode:'independent'}))
  const preview=provider(a,options)
  assert.throws(()=>provider(b,options,preview.confirm))
  assert.throws(()=>provider(a,{...options,model:'other'},preview.confirm))
  const result=JSON.parse(run('cli',['organize','provider','--confirm',preview.confirm],JSON.stringify(options)))
  const {pin}=result.provider
  assert.ok(pin)
  assert.equal(snapshot(a).settings.mode,'manual')
  await assert.rejects(runOnce(a,pin))
  set(a,{mode:'independent',threshold:1,idleMinutes:0})
  await assert.rejects(runOnce(a,'wrong'))
  await assert.rejects(runOnce(b,pin))
  assert.equal(calls.length,0)
  const {send,apply}=await client(t,a)
  assert.equal((await send()).organize.provider.pin,pin)
  await assert.rejects(send({op:'organize',request:JSON.stringify({action:'provider',values:options})}))
  await apply({op:'organize',request:JSON.stringify({action:'settings',values:{mode:'manual'}})})
  assert.equal(provider(a,{mode:'off'},provider(a,{mode:'off'}).confirm).provider,null)
  assert.equal(providerStatus(a),null)
})
test('reject secret fields, redirects in URLs, non-loopback local endpoints and unprotected cloud access',async t=>{
  const {a}=fixture(t)
  const base={mode:'local',model:'chat',endpoint:'http://127.0.0.1:4545/v1/chat/completions'}
  for(const endpoint of ['http://example.invalid/v1/chat/completions',base.endpoint+'?a=b',base.endpoint+'#x',
    'http://127.0.0.1@remote.invalid/v1/chat/completions','file:///v1/chat/completions','http://127.0.0.1:4000/admin']){
    assert.throws(()=>provider(a,{...base,endpoint}))
  }
  assert.throws(()=>provider(a,{...base,key:'do-not-save'}))
  assert.throws(()=>provider(a,{...base,model:'a\nb'}))
  assert.throws(()=>provider(a,{...base,mode:'remote'}))
  const remote={mode:'remote',model:'chat',endpoint:'https://api.example.invalid/v1/chat/completions'}
  const {keyEnv,pin}=configure(a,remote)
  assert.match(keyEnv,/^AGENT_MEMORY_MODEL_[A-F0-9]+$/)
  assert.notEqual(provider(a,{...remote,model:'another'}).provider.keyEnv,keyEnv)
  set(a,{mode:'independent'})
  schedule(a,'queue')
  await assert.rejects(runOnce(a,pin),/环境变量/)
  assert.equal(snapshot(a).used.calls,0)
})
test('loopback completion sends bounded, project-only excerpts, stages review and consumes only one claim',async t=>{
  const {a,b}=fixture(t)
  append(a)
  cacheAction(a,'mode',{mode:'standard',apply:true})
  beginRecent(a,'codex','one','one','极地灯塔的颜色如何选择？')
  endRecent(a,'codex','one','one','沿岸的橙红色')
  const {options,calls}=await fake(t,(res,body)=>{
    const data=JSON.parse(body.messages[1].content)
    const ids=data.entries.filter(x=>x.kind==='decisions').map(x=>x.id)
    respond(res,{items:[{type:'link',relation:'depends',sources:ids,reason:'护甲涉及特定触发方式'}]})
  })
  const {pin}=configure(a,options)
  assert.throws(()=>set(a,{mode:'independent',includeTopics:true}))
  set(a,{mode:'independent',idleMinutes:0,threshold:1})
  const results=await Promise.all([runOnce(a,pin),runOnce(a,pin)])
  assert.deepEqual(results.map(x=>x.status).sort(),['busy','completed'])
  assert.equal(calls.length,1)
  assert.equal(calls[0].url,'/v1/chat/completions')
  assert.equal(calls[0].headers.authorization,undefined)
  assert.equal(calls[0].body.model,options.model)
  assert.doesNotMatch(JSON.stringify(calls[0].body),/README|偏好记录|极地|灯塔|沿岸|bravo|网格|旧装置/)
  assert.equal(snapshot(a).drafts.length,1)
  assert.equal(snapshot(b).drafts.length,0)
  assert.equal(versions(a).length,1)
  assert.equal((await runOnce(a,pin)).status,'idle')
})
test('provider failures cannot follow redirects, expose response details, or spend another call on immediate retry',async t=>{
  for(const problem of ['redirect','oversize','unexpected','code']){
    const {a}=fixture(t)
    const {options,calls}=await fake(t,res=>{
      if(problem==='redirect'){res.writeHead(307,{location:'/steal'});res.end();return}
      if(problem==='oversize'){res.end('x'.repeat(80000));return}
      if(problem==='code'){res.writeHead(400);res.end('PRIVATE_DETAILS');return}
      respond(res,{items:[],tool:'PRIVATE_DETAILS'})
    })
    const {pin}=configure(a,options)
    set(a,{mode:'independent'})
    schedule(a,'queue')
    await assert.rejects(runOnce(a,pin),e=>!e.message.includes('PRIVATE_DETAILS'))
    assert.equal((await runOnce(a,pin)).status,'cooldown')
    assert.equal(calls.length,1)
    assert.equal(snapshot(a).changes,4)
    assert.doesNotMatch(fs.readFileSync(path.join(path.dirname(databaseFile(a)),'organize.sqlite')).toString(),/PRIVATE_DETAILS/)
  }
})
test('configuration or project changes during inference invalidate the response',async t=>{
  const {a}=fixture(t)
  const {options}=await fake(t,res=>{
    configure(a,{mode:'off'})
    respond(res,{items:[]})
  })
  const {pin}=configure(a,options)
  set(a,{mode:'independent'})
  schedule(a,'queue')
  await assert.rejects(runOnce(a,pin))
  assert.equal(snapshot(a).settings.mode,'manual')
  assert.equal(snapshot(a).changes,4)
  assert.equal(snapshot(a).drafts.length,0)
})
test('a new activity window delays the next automatic provider batch and invalidates pending configuration changes',async t=>{
  const {a}=fixture(t)
  const now=Date.now(),minute=60000
  const {options,calls}=await fake(t,res=>respond(res,{items:[]}))
  configure(a,options)
  set(a,{mode:'independent',threshold:1,idleMinutes:10})
  const file=path.join(a.root,'memory','progress.md')
  for(let i=0;i<16;i++)fs.appendFileSync(file,'\n## 2026-01-14 · 工序 '+i+'\n\n【已验证】第 '+i+' 组负载测试通过。\n\n来源为本机用例。\n')
  const update={...options,model:'newer'}
  const plan=provider(a,update)
  const start=now+12*minute
  const work=claim(a,'provider',start)
  assert.equal(work.status,'claimed')
  assert.throws(()=>provider(a,update,plan.confirm))
  assert.ok(finish(a,'provider',work.token,()=>({count:0}),start).remaining>0)
  activity(a,'codex',false,start+minute)
  assert.equal(claim(a,'provider',start+2*minute).status,'waiting')
  assert.equal(claim(a,'provider',start+12*minute).status,'claimed')
  assert.equal(calls.length,0)
})

test('a manual comparative research audit binds each source and never reads an experiment summary into model input',async t=>{
  const {a,run}=fixture(t)
  const {audit}=await import('../lib/outcome-audit.mjs')
  const {writebackStatus,writeback}=await import('../lib/writeback-admin.mjs')
  run('cli',['category','research','-p','alpha','--apply'])
  const {options,calls}=await fake(t,res=>respond(res,{verdict:'needs_evidence',missing:['mistakes'],reason:'应核对网格加密后边界误差是否仍存在。'}))
  const {pin}=configure(a,options)
  const on={action:'settings',values:{auditEnabled:true}}
  writeback(a,on,writeback(a,on).confirm)
  cacheAction(a,'mode',{mode:'standard',apply:true})
  const hook=args=>run('hooks',['--project','alpha'],JSON.stringify({session_id:'a',turn_id:'1',cwd:a.root,...args}))
  hook({hook_event_name:'UserPromptSubmit',prompt:'进行弧线仿真，h=0.03125。'})
  hook({hook_event_name:'Stop',last_assistant_message:'仿真确认边界误差下降到 0.26%。',stop_hook_active:true})
  const id=writebackStatus(a).recent[0].items[0].id
  const input={id,summary:'复算粗网格积分，观察到边界误差为百分之二。',source:'粗网格记录',ref:'coarse.md',
    compare:[{summary:'复算细网格积分，确认边界误差降至百分之一。',source:'细网格记录',ref:'fine.md'}]}
  for(const row of [input,...input.compare])fs.writeFileSync(path.join(a.root,row.ref),row.summary+'\nPRIVATE_FIXTURE_MARKER')
  const plan=await audit(a,pin,input)
  assert.match(plan.preview,/粗网格.*细网格/)
  assert.doesNotMatch(plan.preview,/0\.03125|0\.26%|PRIVATE_FIXTURE_MARKER|fine\.md/)
  await assert.rejects(audit(a,pin,{...input,compare:Array(3).fill(input.compare[0])}))
  await assert.rejects(audit(a,pin,{...input,compare:[{...input.compare[0],source:'伪造路径',ref:'../else.md'}]}))
  fs.appendFileSync(path.join(a.root,'fine.md'),'\nnew')
  await assert.rejects(audit(a,pin,input,plan.confirm))
  assert.equal(calls.length,0)
  const result=await audit(a,pin,input,(await audit(a,pin,input)).confirm)
  assert.equal(result.status,'advisory')
  assert.equal(calls.length,1)
  const content=calls[0].body.messages[1].content
  assert.equal(JSON.parse(content).entries.length,2)
  assert.ok(plan.preview.includes(content))
  assert.deepEqual(versions(a),[])
  assert.equal(writebackStatus(a).pending,1)
})

test('optional preflight review transmits only approved facts and labels, and cannot submit a correction',async t=>{
  const {pair,result,rootCause,profile}=await import('./batch-client.mjs')
  const {audit}=await import('../lib/outcome-audit.mjs')
  const {writebackStatus,writeback}=await import('../lib/writeback-admin.mjs')
  const {a,start,call,stop}=pair(t,'antigravity')
  start()
  call({candidates:[{...result,source:'用户要求的图注'},profile,{...rootCause,summary:'记录转交至 fixture@example.invalid。'}]})
  stop()
  const items=writebackStatus(a).recent[0].items
  const facts={id:items[0].id,summary:result.summary,source:result.source,ref:result.ref}
  const advice={verdict:'review',missing:[],reason:'现有数据支持实验事实，用户意图仍待核对。',assessment:'possible_false_positive',next:'check_facts'}
  let response=advice
  const {options,calls}=await fake(t,res=>respond(res,response))
  const {pin}=configure(a,options)
  const apply=r=>writeback(a,r,writeback(a,r).confirm)
  await assert.rejects(audit(a,pin,facts))
  apply({action:'settings',values:{auditEnabled:true}})
  set(a,{mode:'session',dailyCalls:4})
  for(const x of items.slice(1))await assert.rejects(audit(a,pin,{...facts,id:x.id}))
  const plan=await audit(a,pin,facts)
  assert.match(plan.preview,/UNCONFIRMED_REQUEST/)
  assert.doesNotMatch(plan.preview,/fixture@|用户要求的图注|grid\.md/)
  apply({action:'privacy',scope:'project',values:{maxCorrections:0}})
  await assert.rejects(audit(a,pin,facts,plan.confirm))
  assert.equal(calls.length,0)
  const review=async()=>audit(a,pin,facts,(await audit(a,pin,facts)).confirm)
  assert.deepEqual(await review(),{status:'advisory',...advice})
  assert.equal(calls.length,1)
  const entry=JSON.parse(calls[0].body.messages[1].content).entries[0]
  assert.deepEqual(entry.preflight,{code:'UNCONFIRMED_REQUEST',field:'source'})
  assert.doesNotMatch(JSON.stringify(entry),/fixture@|用户要求的图注|grid\.md|alpha|candidate/)
  response={...advice,next:'allow'}
  await assert.rejects(review())
  response={...advice,assessment:'approved'}
  await assert.rejects(review())
  response={...advice,action:'record'}
  await assert.rejects(review())
  assert.equal(calls.length,4)
  assert.equal(writebackStatus(a).pending,3)
  assert.deepEqual(versions(a),[])
})
