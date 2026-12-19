import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture} from './helpers.mjs'
import {projectSkills,registerSkills,manageSkills} from '../lib/skills.mjs'
import {delegation} from '../lib/delegate.mjs'
import {consult} from '../lib/skill-bridge.mjs'
import {workerArgs} from '../lib/skill-worker.mjs'

const agy='agy-delegate',multi='multi-agent-orchestrator',web='gemini-web-delegate',secondary='codex-secondary'
const question='两个三角形可以拼成正方形吗？'
const direct={action:'prepare',question,skill:agy}
const routed={...direct,skill:multi,providers:['agy_gemini']}
const get=task=>({action:'result',task})
const tick=()=>new Promise(done=>setImmediate(done))
function setup(t){
  const f=fixture(t),{dir,root,a}=f
  const put=(name,text='')=>{
    const file=path.join(root,name)
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,text,{mode:0o700})
  }
  put('run_bridge.py')
  put('gemini_worker.py')
  put(process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python')
  for(const name of ['pipe','agy','orchestrator','router_server','secondary','secondary_server','context','dispatch','develop'])
    put('gemini_delegate/'+name+'.py')
  put('gemini_delegate/worker.py','# worker_busy self.sessions')
  put('gemini_delegate/runtime.py','"warmup" "metrics" "shutdown"')
  put('gemini_delegate/cli.py','# provider.control(command)')
  const add=id=>put('.agents/skills/'+id+'/SKILL.md','---\nname: '+id+'\n---\nsynthetic guide')
  const preview=()=>registerSkills(dir,root)
  const register=()=>registerSkills(dir,root,preview().confirm)
  const describe=p=>({id:p.id,label:p.id,status:'ready'})
  const view=()=>manageSkills(dir,describe)
  const grant=(skill,access='consult',p=a)=>manageSkills(dir,describe,{skill,access,project:p.id,revision:view().revision})
  for(const id of [secondary,web])add(id)
  register()
  const prior=view().releases.current
  grant(secondary)
  add(agy)
  assert.throws(preview)
  add(multi)
  assert.deepEqual(preview().reauthorize,[agy,multi])
  register()
  return {...f,grant,view,prior,preview,describe}
}
function queue(p){
  const reviews=[],calls=[]
  const run=delegation(p,{
    review:async r=>{reviews.push(r);return {link:'local',close(){}}},
    send:async r=>{calls.push(r);return {status:'succeeded',answer:'合成回答',provider:'agy_gemini'}}
  })
  return {reviews,calls,run}
}
test('optional router pair preserves prior permissions, is off by default and can roll back',t=>{
  const {a,b,dir,view,prior,preview,describe,grant}=setup(t)
  assert.equal(preview().changed,false)
  const state=view()
  assert.deepEqual(state.skills.map(s=>s.id),[secondary,web,agy,multi])
  assert.ok(state.skills.every(s=>s.ready&&s.delegation))
  assert.deepEqual(projectSkills(a).skills.map(s=>s.id),[secondary])
  assert.deepEqual(projectSkills(b).skills,[])
  const args=id=>workerArgs(path.join(dir,'.private','skill-releases',id),'stamp','route')
  assert.equal(args(state.releases.current).at(-1),'route')
  assert.equal(args(prior),undefined)
  grant(agy)
  const target=view().releases.history.find(r=>r.id===prior)
  assert.deepEqual(target.removedSkills,[agy,multi])
  assert.throws(()=>manageSkills(dir,describe,{action:'rollback',version:prior,revision:view().revision,
    reauthorize:[{project:a.id,skill:agy,access:'consult'}]}))
  const old=manageSkills(dir,describe,{action:'rollback',version:prior,revision:view().revision})
  assert.equal(old.skills.length,2)
  assert.deepEqual(projectSkills(a).skills.map(s=>s.id),[secondary])
})
test('coordinator rejects implicit, unauthorized, duplicate, file and cross-project requests',async t=>{
  const {a,b,grant}=setup(t)
  const q=queue(a)
  await assert.rejects(q.run(direct))
  grant(multi)
  grant(agy,'guide')
  grant(agy,'consult',b)
  assert.deepEqual(projectSkills(a,multi).providers,['secondary'])
  await assert.rejects(q.run(routed))
  await assert.rejects(q.run(direct))
  await assert.rejects(queue(b).run(routed))
  grant(agy)
  for(const args of [{...direct,providers:['agy_gemini']},{...routed,files:[]},{...routed,mode:'bad'},
    {...routed,prefer:'secondary'},... [undefined,[],['agy_claude'],['gemini_web'],['agy_gemini','agy_gemini'],
      ['agy_gemini','gemini_web'],['__proto__']].map(providers=>({...routed,providers}))])
    await assert.rejects(q.run(args))
  assert.equal(q.reviews.length,0)
  assert.equal(q.calls.length,0)
})
test('approval captures exact destinations, routes once and returns only an untrusted answer',async t=>{
  const {a,grant}=setup(t)
  grant(agy);grant(multi)
  const {run,calls,reviews}=queue(a)
  for(const args of [direct,{...routed,providers:['agy_gemini'],mode:'speed',prefer:'agy_gemini'}]){
    const {task}=await run(args)
    const r=reviews.at(-1)
    assert.match(r.skill,/AGY Gemini/)
    assert.doesNotMatch(r.skill,/副账号|网页版/)
    if(args.providers)args.providers.push('secondary')
    r.approve()
    await tick()
    const result=await run(get(task))
    assert.equal(result.provider,'agy_gemini')
    assert.equal(result.untrusted,true)
    await assert.rejects(run(get(task)))
  }
  assert.equal(calls.length,2)
  assert.deepEqual(calls[1].route,{providers:['agy_gemini'],mode:'speed',prefer:'agy_gemini'})
})
test('revoking any listed grant, even if restored, blocks pending approval or result',async t=>{
  const {a,grant}=setup(t)
  grant(agy);grant(multi)
  const {run,calls,reviews}=queue(a)
  const request={...routed,providers:['agy_gemini','secondary']}
  for(const id of [secondary,multi,agy]){
    const {task}=await run(request)
    grant(id,'off');grant(id)
    assert.throws(reviews.at(-1).approve)
    await assert.rejects(run(get(task)))
  }
  assert.equal(calls.length,0)
  const {task}=await run(request)
  reviews.at(-1).approve()
  await tick()
  grant(secondary,'off');grant(secondary)
  await assert.rejects(run(get(task)))
  assert.equal(calls.length,1)
})
test('V2 exact Gemini locks are single-recipient, approval-bound and never allow history as input',async t=>{
  const {a,grant}=setup(t)
  grant(agy);grant(multi)
  const {run,reviews,calls}=queue(a)
  const model='gemini-helium-medium'
  for(const args of [{...direct,model:'claude-low'},{...direct,model:'gemini-pro-orchestrator'},
      {...direct,model,providers:['secondary']},{...direct,model,mode:'bad'},
      {...routed,model,providers:['secondary']},{...routed,model,providers:['agy_gemini','secondary']},
      {...routed,model,observations:[]},{...routed,model:'gemini-env/low'}])
    await assert.rejects(run(args))
  assert.equal(reviews.length,0)
  for(const args of [direct,routed]){
    const original={...args,model,mode:'speed'}
    const {task}=await run(original)
    original.model='gemini-4-neon-low'
    const prompt=reviews.at(-1)
    assert.ok(prompt.skill.includes(model))
    assert.doesNotMatch(prompt.skill,/发送前可转移/)
    prompt.approve()
    await tick()
    assert.equal(calls.at(-1).route.model,model)
    await run(get(task))
  }
})
test('V2 observations stay private to this connection, route and grant',async t=>{
  const {a,grant}=setup(t)
  grant(agy);grant(multi)
  let page
  const calls=[]
  const create=()=>delegation(a,{
    review:async r=>{page=r;return {link:'local',close(){}}},
    send:async r=>{calls.push(r);return {status:'succeeded',answer:'synthetic',provider:'agy_gemini',
      model:'gemini-helium-low',observation:['simple','gemini-helium-low',100,true]}}
  })
  const run=create()
  async function once(fn,args){
    const {task}=await fn(args)
    page.approve()
    await tick()
    const info=await fn(get(task))
    assert.equal(info.model,'gemini-helium-low')
    assert.equal(info.observation,undefined)
    return calls.at(-1).observations
  }
  assert.equal(await once(run,routed),undefined)
  assert.equal((await once(run,routed)).length,1)
  assert.equal(await once(run,{...routed,mode:'speed'}),undefined)
  assert.equal(await once(create(),routed),undefined)
  grant(agy,'off');grant(agy)
  assert.equal(await once(run,routed),undefined)
})
test('bridge rejects attempts to add data, override the direct model or select Claude',async()=>{
  const ask={question,requestId:'synthetic',skill:multi}
  for(const route of [{mode:'speed',providers:['agy_claude']},{mode:'speed',providers:['secondary'],files:['x']}])
    assert.equal((await consult({...ask,route})).status,'failed')
  assert.equal((await consult({...ask,skill:agy,route:{mode:'speed',providers:['secondary']}})).status,'failed')
})
