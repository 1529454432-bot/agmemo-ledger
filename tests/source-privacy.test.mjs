import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture} from './helpers.mjs'
import {selection,sourceRisk} from '../lib/source-range.mjs'
import {evidencePreview,sourceHash} from '../lib/evidence.mjs'

const result='对照测量结果符合预期。'
const fence="const examples=['data\\n~~~\\nexample\\n~~~']"
const header="const req={headers:{authorization:'Bearer '+url.hash.slice(1,-1)}}"
const excerpt={first:1,last:1}
const blocked={code:'SENSITIVE_RECORD'}
test('diagnostic exposure never grants access or reveals source details',()=>{
  for(const [lines,risk] of [[[result,'','附录',header],20],[[result,header],60],[[result,'','附录','token=EXAMPLE'],80],[[result,'保密'],100]]){
    let observed
    const row=selection(lines.join('\n'),excerpt,x=>{observed=sourceRisk(x)})
    assert.equal(observed.score,risk)
    assert.doesNotMatch(observed.reason,/EXAMPLE|Bearer|token/u)
    assert.equal(row.code,risk>=60?'SENSITIVE_RECORD':undefined)
  }
})
const evaluate=(tail,nl='\n')=>selection([result,'','附录',tail].join(nl),excerpt)

test('only exact runtime headers and escaped fenced examples away from a citation are inert',()=>{
  for(const expression of [
    header,header.replace('1,-1','1'),header.replace('1,-1','1, -1'),
    header.replace('authorization','"authorization"'),header.replace('authorization',"'Authorization'"),
    fence,header+'\n'+fence
  ]){
    for(const nl of ['\n','\r\n']){
      assert.deepEqual(evaluate(expression,nl),{text:result})
      const body=[result,expression].join(nl)
      assert.deepEqual(selection(body,{}),blocked)
      assert.deepEqual(selection(body,excerpt),blocked)
      assert.deepEqual(selection(body,{first:2,last:2}),blocked)
    }
  }
})

test('unknown data, credential concatenation and unpaired path-like sequences still veto an excerpt',()=>{
  for(const suspect of [
    header.replace('1,-1','1,2'),header.replace('1,-1','1,end'),header.replace('1,-1','2'),
    header.replace('slice(1,-1)','slice(1,-1) + suffix'),
    header.replace('slice(1,-1)','slice(1,-1)\n + suffix'),
    header.replace('Bearer ','Bearer EXAMPLE'),
    header.replace('url.hash','get().hash'),header.replace('url.hash','url.data'),
    header.replace(')}}',"),token:'EXAMPLE'}}"),
    header.replace('url.hash',['sk','fixture_abcdefghijklmnopqrstuvwxyz.hash'].join('_')),
    fence.replace('~~~\\nexample','~~~\\notes\\contents'),
    fence.replace('~~~\\nexample','~~~\\npassword=EXAMPLE'),
    fence.replace('~~~\\nexample','~~~\\n~/notes'),
    fence.replace("~~~']","end']"),
    'pass\\\nword=EXAMPLE','token=synthetic + extra','保密','Classification: confidential',
    'person@example.invalid','value\u200bhere'
  ]){
    assert.deepEqual(evaluate([header,fence,suspect].join('\n')),blocked,suspect)
  }
})

test('successful isolated citations still bind all source bytes and stop on a later secret',t=>{
  const {a}=fixture(t)
  const file='isolated.mjs',ref=file+'#L1'
  const write=rest=>fs.writeFileSync(path.join(a.root,file),[result,'',header,fence,...rest].join('\n'))
  write([])
  const first=evidencePreview(a,ref)
  assert.equal(first.text,result)
  assert.equal(sourceHash(a,ref),first.fingerprint)
  assert.equal(sourceHash(a,file),null)
  write(['additional material'])
  const next=sourceHash(a,ref)
  assert.ok(next&&next!==first.fingerprint)
  write(['additional material','secret=EXAMPLE'])
  assert.equal(sourceHash(a,ref),null)
  assert.deepEqual(evidencePreview(a,ref),blocked)
})
