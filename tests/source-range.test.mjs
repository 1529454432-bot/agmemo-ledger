import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture} from './helpers.mjs'
import {categoryNames,hash} from '../lib/base.mjs'
import {assess,clean,cleanReference,evidence,evidencePreview,excludedReference,recordReference,sourceHash} from '../lib/evidence.mjs'

const statement='实测独立网格的对照结果，确认热场偏差小于两毫米。'
const extra='复算 12 组网格，确认收敛范围为 0.03。'
const marker='OUTSIDE_MARKER'
const expressions=[
  "const opts={Authorization:'Bearer '+url.hash.slice(1),'X-Header':'example'}",
  'const fields={"Authorization":""}',
  "call({question:'token=synthetic'})"
]
function source(t){
  const {a,b}=fixture(t)
  const file='cases.mjs'
  const write=(lines,nl='\n')=>fs.writeFileSync(path.join(a.root,file),lines.join(nl))
  const entry=(suffix,summary=statement)=>({kind:'verified',target:'progress',summary,ref:file+suffix})
  return {a,b,file,write,entry}
}

test('ranged references expose exactly the selected lines and bind the complete original file',t=>{
  const {a,b,file,write,entry}=source(t)
  const lines=['\ufeff'+marker,'',statement,extra,'',marker,'']
  write(lines,'\r\n')
  const ref=file+'#L3-L4',one=file+'#L3'
  const parsed=recordReference(a,ref)
  assert.equal(parsed.ref,ref)
  assert.equal(parsed.file,file)
  assert.equal(cleanReference(ref),ref)
  assert.throws(()=>clean('summary#L3',1,220))
  const bytes=fs.readFileSync(path.join(a.root,file))
  assert.equal(sourceHash(a,file),hash(bytes))
  const preview=evidencePreview(a,ref)
  assert.equal(preview.text,statement+'\n'+extra)
  assert.equal(preview.truncated,false)
  assert.doesNotMatch(JSON.stringify(preview),/OUTSIDE_MARKER/)
  assert.equal(sourceHash(a,ref),preview.fingerprint)
  assert.notEqual(sourceHash(a,one),preview.fingerprint)
  assert.equal(evidencePreview(a,one).text,statement)
  assert.equal(sourceHash(b,ref),null)
  const pair={...entry('#L3-L4'),claims:[{kind:'verified',text:extra}]}
  assert.equal(assess(a,pair).fingerprint,preview.fingerprint)
  assert.equal(assess(a,{...pair,ref:one}).code,'SOURCE_UNRELATED')
  write(lines)
  const lf=sourceHash(a,ref)
  assert.ok(lf&&lf!==preview.fingerprint)
  lines[5]='changed'
  write(lines)
  assert.notEqual(sourceHash(a,ref),lf)
})

test('only complete inert fixtures away from the selected lines may be omitted, in all project categories',t=>{
  const {a,file,write,entry}=source(t)
  const body=[...expressions,'',statement,'',marker]
  write(body,'\r\n')
  for(const category of Object.keys(categoryNames)){
    const p={...a,category}
    assert.equal(evidence(p,entry('')).code,'SENSITIVE_RECORD')
    for(const ref of ['#L1','#L2','#L3','#L4-L5']){
      assert.deepEqual(evidencePreview(p,file+ref),{code:'SENSITIVE_RECORD'})
      assert.equal(sourceHash(p,file+ref),null)
      assert.throws(()=>recordReference(p,file+ref))
    }
    const accepted=assess(p,entry('#L5'))
    assert.ok(accepted.fingerprint)
    assert.equal(evidencePreview(p,file+'#L5').text,statement)
    assert.doesNotMatch(JSON.stringify(accepted),/Bearer|synthetic|Authorization|OUTSIDE_MARKER/)
  }
})

test('a second match anywhere or a partially imitated fixture never opens the selected excerpt',t=>{
  const {a,file,write,entry}=source(t)
  for(const text of [
    'token=synthetic_suffix','token=synthetic\n + extra','token=synthetic; more',
    "call({question:'token=synthetic'+suffix})","call({question:'token=synthetic',secret:'VALUE'})",
    "{Authorization:'Bearer '+url.hash.slice(1)+privateValue}",
    "{Authorization:'Bearer '+url.hash.slice(1),token:'VALUE'}",
    "{Authorization:'Bearer '+url.hash.slice(2)}","{Authorization:'Bearer EXAMPLE_PRIVATE'}",
    "{Authorization:'' + secretValue}",'password =\nVALUE','pass\nword=VALUE','to\\\nken=VALUE',
    't\u200boken=VALUE','authorization:\nBearer EXAMPLE_PRIVATE','person@example.invalid',
    path.posix.join('/home','fixture_user','source.md'),'电话 13800000000',
    'token=synthetic\npassword=VALUE','-----BEGIN PRIVATE KEY-----'
  ]){
    write([statement,'',...expressions,text])
    assert.deepEqual(evidencePreview(a,file+'#L1'),{code:'SENSITIVE_RECORD'},text)
    assert.deepEqual(assess(a,entry('#L1')),{code:'SENSITIVE_RECORD'},text)
    assert.equal(sourceHash(a,file+'#L1'),null)
  }
})

test('an explicit confidentiality label covers the whole report and every excerpt without blocking a separate public source',t=>{
  const {a,file,write,entry}=source(t)
  const publicRef='public.md'
  fs.writeFileSync(path.join(a.root,publicRef),statement)
  for(const label of ['本报告包含保密内容。','【保密】内部测量记录','# 机密','密级：秘密','## 仅供内部使用',
    '**Confidential**','Internal use only','Classification: confidential','This report is confidential.']){
    write([statement,'旁注','附录','说明','范围',label])
    for(const suffix of ['','#L1']){
      assert.deepEqual(evidencePreview(a,file+suffix),{code:'SENSITIVE_RECORD'},label)
      assert.equal(assess(a,entry(suffix)).code,'SENSITIVE_RECORD',label)
      assert.equal(sourceHash(a,file+suffix),null)
    }
    assert.ok(evidence(a,{...entry(''),ref:publicRef+'#L1'}).fingerprint)
  }
  for(const text of ['公开材料不包含保密内容。','## 保密制度的公开说明','## Confidentiality policy','Example of the word confidential.']){
    write([statement,'附录',text])
    assert.ok(sourceHash(a,file+'#L1'),text)
  }
})

test('adjacent caveats veto a partial quotation and neighbourhood cannot supply a missing result',t=>{
  const {a,write,entry}=source(t)
  for(const caution of ['以下仅为假设','但是没有完成','尚未通过验证','本结论不成立','最终复验失败。','This did not pass.','However, that was provisional.']){
    write([caution,'','',statement])
    assert.equal(assess(a,entry('#L4')).code,'SOURCE_UNRELATED')
    write([statement,'','数据对照','','',caution])
    assert.equal(assess(a,entry('#L1')).code,'SOURCE_UNRELATED')
    write([statement,caution])
    assert.equal(assess(a,entry('#L1-L2')).code,'SOURCE_UNRELATED')
  }
  write([statement,'单独的一段旁注。',extra])
  assert.equal(evidence(a,entry('#L2'),{allowWeak:true}).code,'SOURCE_UNRELATED')
  assert.equal(assess(a,entry('#L3',extra.replace('12','15'))).code,'SOURCE_UNRELATED')
  assert.equal(assess(a,entry('#L1',statement.replace('确认','未确认'))).code,'SOURCE_UNRELATED')
  assert.ok(assess(a,entry('#L1')).fingerprint)
  const power='实测稳态功率为 2 mW，对应漂移为 -3 μm。'
  write([power])
  assert.ok(assess(a,entry('#L1',power)).fingerprint)
  for(const value of [power.replace('mW','MW'),power.replace('-3','+3')])
    assert.equal(assess(a,entry('#L1',value)).code,'SOURCE_UNRELATED')
})

test('invalid fragments, oversized excerpts and protected paths fail without returning source text',t=>{
  const {a,file,write}=source(t)
  write([statement,'',extra,''])
  for(const suffix of ['#L0','#L-1','#L01','#L3-L1','#L1-L4','#L4','#L2','#L1-3','#L1-','#L1#L2','#L3-L3x',
    '#L1-L201','#L10000000','#l3','#L３','#L3%00','#L3?x','#L3/../file','#L3\n']){
    const ref=file+suffix
    assert.throws(()=>recordReference(a,ref),suffix)
    assert.deepEqual(evidencePreview(a,ref),{code:'INVALID_REFERENCE'},suffix)
  }
  for(const ref of ['test.key#L1','demo.pem#L1','../doc.md#L1','credentials/a#L1','memory/project.md#L1','.env#L1']){
    assert.ok(excludedReference(a,ref),ref)
    assert.throws(()=>recordReference(a,ref))
  }
  for(const lines of [[],[''],['a'.repeat(16001)],['first','x'.repeat(1024*1024)]]){
    write(lines)
    assert.equal(sourceHash(a,file+'#L1'),null)
    assert.deepEqual(evidencePreview(a,file+'#L1'),{code:'INVALID_REFERENCE'})
  }
  write([statement+'\r'+marker])
  assert.equal(sourceHash(a,file+'#L1'),null)
})
