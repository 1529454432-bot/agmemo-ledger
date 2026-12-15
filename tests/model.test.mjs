import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {home} from '../lib/base.mjs'
import {getEncoder,dimension,dot,tokenizer} from '../lib/embed.mjs'
import {search} from '../lib/search.mjs'
import {status} from '../lib/store.mjs'
import {fixture} from './helpers.mjs'
const runtime=path.join(home,'runtime')
const skip=!fs.existsSync(path.join(runtime,'model.onnx'))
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
