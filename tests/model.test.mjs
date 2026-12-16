import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {home} from '../lib/base.mjs'
import {getEncoder,dimension,dot,tokenizer} from '../lib/embed.mjs'
import {search} from '../lib/search.mjs'
import {status} from '../lib/store.mjs'
import {fixture,sample} from './helpers.mjs'
const runtime=path.join(home,'runtime')
const skip=!fs.existsSync(path.join(runtime,'model.onnx'))
// Exercise the private fallback (including short-lived hooks). Shared inference
// has separate integration coverage in a disposable installation in pool.test.
process.env.AGENT_MEMORY_SHARED_MODEL='0'
test('native Chinese model: unit vectors, sensible ordering, no provider needed',{skip},async()=>{
  const enc=await getEncoder()
  assert.equal(process.env.ORT_DISABLE_TELEMETRY,'1')
  const a=await enc('角色被怪物包围，如何脱身')
  const b=await enc('角色被敌人围住，可以通过冲刺穿过敌人。')
  const c=await enc('夏天的西瓜要怎么挑选才甜')
  assert.equal(a.length,dimension)
  assert.ok(Math.abs(dot(a,a)-1)<0.00001)
  assert.ok(dot(a,b)>dot(a,c))
  const tok=tokenizer(fs.readFileSync(path.join(runtime,'vocab.txt'),'utf8'))
  const ids=tok('一'.repeat(1000))
  assert.ok(ids.length===384 && ids[0]===101 && ids.at(-1)===102)
})
test('full model index can still serve keyword searches while disconnected',{skip},async t=>{
  const {a}=fixture(t)
  const r=await status(a,{runtime,verifyModel:true})
  assert.ok(r.embedded)
  assert.equal(r.vectors,r.notes)
  const h=await search(a,{query:'护甲',runtime})
  assert.equal(h.used,'hybrid')
  const fallback=await search(a,{query:'护甲'})
  assert.equal(fallback.used,'keyword')
  assert.ok(fallback.warning)
  assert.equal(fallback.hits[0].title,'护甲与零件')
  await assert.rejects(search(a,{query:'护甲',mode:'vector'}))
})
test('filename references and exact scope discovery',async t=>{
  const {a}=fixture(t)
  const hits=(await search(a,{query:'README.md',mode:'keyword',kind:'mistakes'})).hits
  assert.equal(hits.length,1)
  assert.ok(hits[0].via.includes('来源'))
})

test('local intent inference handles indirect commitments but cannot overrule boundaries or speak for other people',{skip},async t=>{
  const {a,dir,run}=fixture(t)
  fs.cpSync(runtime,path.join(dir,'runtime'),{recursive:true})
  function event(name,text){
    const payload={hookEventName:name,conversationId:'synthetic',cwd:a.root,workspacePaths:[a.root],lastUserInput:text,
      invocationNum:0,toolCall:{name:'mcp_agent_memory_alpha_memory_record',id:'sample',args:{...sample,kind:'request',source:'用户决定'}}}
    return JSON.parse(run('antigravity',['--project',a.id],JSON.stringify(payload)))
  }
  for(const text of ['月票图案我投给第二套。','我最后还是把这一票投向了后者。','我这票归第二套，核对文档吧。']){
    const start=event('PreInvocation',text)
    assert.deepEqual(event('PreToolUse',text),{})
    assert.match(JSON.stringify(start),/语义/)
  }
  for(const text of ['月票图案我投给第二套，先别记。','我把票投给第三套好吗？','他把票投给了第三套。','这回我站第二套，尚未决定。','第二套是他们选的。','方案 A 最终通过了测试。','这回我站第二套，只读。','上次我把票投给了第二套。','我投反对票给第二套。','我支持把第二套列为备选。','我投给第二套，不过这次别记。','他们问我站第二套还是第一套。','示例：我把票投给了第三套。']){
    event('PreInvocation',text)
    assert.equal(event('PreToolUse',text).decision,'deny',text)
  }
})
