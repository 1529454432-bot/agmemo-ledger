import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pair,profile,result,rootCause} from './batch-client.mjs'
import {receipt,recentReports} from '../lib/turns.mjs'
import {databaseFile} from '../lib/store.mjs'

for(const actor of ['codex','antigravity']){
  test(actor+' inspects three candidates without writing, holds one preference and saves both independent findings',t=>{
    const {a,b,start,send,call,save,stop}=pair(t,actor)
    const input={candidates:[profile,result,rootCause]}
    start()
    assert.ok(send(input).isError)
    const r=call(input)
    assert.equal(r.status,'preflight')
    assert.deepEqual(r.items.map(x=>x.status),['scope','ready','ready'])
    assert.equal(r.items[0].code,'UNCONFIRMED_REQUEST')
    assert.ok(r.items[0].field&&r.items[0].actionEn)
    assert.equal(r.items[0].candidate,undefined)
    assert.equal(receipt(a).currentTurn.saves,0)
    assert.ok(send(input).isError)
    save(result,r.items[1].candidate)
    save(rootCause,r.items[2].candidate)
    stop()
    const info=receipt(a)
    assert.equal(info.currentTurn.saves,2)
    assert.equal(info.currentTurn.unreported,0)
    assert.equal(info.outcome.items.filter(x=>x.status==='saved').length,2)
    assert.equal(recentReports(a)[0].items.find(x=>x.target==='profile').reason,'scope')
    for(const item of input.candidates){
      const read=p=>fs.readFileSync(path.join(p.root,'memory',item.target+'.md'),'utf8')
      assert.equal(read(a).includes(item.summary),item!==profile)
      assert.equal(read(b).includes(item.summary),false)
    }
    const db=fs.readFileSync(path.join(path.dirname(databaseFile(a)),'turns.sqlite'))
    for(const x of [profile.summary,result.title,rootCause.source,r.items[1].candidate])assert.equal(db.includes(x),false)
  })
  test(actor+' rejects forbidden turns even before preflight and returns usable private guidance',t=>{
    const {start,before,a}=pair(t,actor)
    for(const [prompt,code] of [['只读检查图表。','READ_ONLY'],['请修复图表，但不要记录。','NO_WRITE'],['密钥=FAKE_TOKEN_VALUE','SENSITIVE_INPUT']]){
      start(prompt)
      const r=JSON.stringify(before({candidates:[result]}))
      assert.ok(r.includes('AM_'+code),r)
      assert.doesNotMatch(r,/FAKE_TOKEN_VALUE|grid.md/)
      assert.ok(receipt(a).lastRejection.action)
    }
  })
}
test('a missing reference can be repaired once with a new preflight, no stale approval survives',t=>{
  const {start,call,save,a,before}=pair(t,'codex')
  start()
  const slot=call({candidates:[{...result,ref:'absent.md'}]}).items[0]
  assert.equal(slot.status,'revise')
  assert.equal(slot.field,'ref')
  assert.equal(slot.remaining,1)
  const fix=call({candidates:[result],revise:slot.candidate}).items[0]
  assert.equal(fix.status,'ready')
  assert.notEqual(fix.candidate,slot.candidate)
  assert.equal(fix.remaining,0)
  save(result,fix.candidate)
  assert.equal(receipt(a).currentTurn.saves,1)
  assert.match(JSON.stringify(before({...result,candidate:slot.candidate})),/AM_/)
})
test('a submitted secret is never echoed, returned as repairable, or offered back to memory',t=>{
  const {a,start,before}=pair(t,'codex')
  start()
  const denied=before({candidates:[{...result,summary:'password=FAKE_PRIVATE_SNIPPET'},rootCause]})
  assert.match(JSON.stringify(denied),/AM_SENSITIVE_RECORD/)
  assert.doesNotMatch(JSON.stringify([denied,receipt(a)]),/FAKE_PRIVATE_SNIPPET|grid\.md/)
  assert.equal(receipt(a).lastRejection.field,'summary')
  assert.ok(receipt(a).lastRejection.actionEn)
})

test('bounded correction cannot elevate a finding, reopen a batch or change approval fields',t=>{
  const {start,before,call}=pair(t,'codex')
  start()
  const revise=call({candidates:[{...result,ref:'absent.md'}]}).items[0].candidate
  const next=call({candidates:[{...result,ref:'absent2.md'}],revise}).items[0]
  assert.equal(next.status,'review')
  assert.equal(next.remaining,0)
  assert.equal(next.candidate,undefined)
  assert.match(JSON.stringify(before({candidates:[result],revise})),/AM_CANDIDATE_STALE/)
  start('请复核导出图例。')
  const a=call({candidates:[{...result,ref:'absent.md'}]}).items[0].candidate
  assert.match(JSON.stringify(before({candidates:[{...result,kind:'request'}],revise:a})),/AM_CANDIDATE_STALE/)
  start('请复核导出表格。')
  const ready=call({candidates:[result]}).items[0]
  assert.match(JSON.stringify(before({...result,summary:rootCause.summary,candidate:ready.candidate})),/AM_CANDIDATE_STALE/)
})
test('explicit project conventions are distinct from personal preferences, with no new project files',t=>{
  const {start,call,save,a}=pair(t,'codex')
  const standard={...profile,target:'convention',summary:'本项目图注统一采用短句并在末尾注明量纲。'}
  start('今后统一让本项目的图注使用短句并标明量纲。')
  const offer=call({candidates:[standard]}).items[0]
  assert.equal(offer.status,'ready')
  assert.equal(save(standard,offer.candidate).file,'memory/decisions.md')
  assert.match(fs.readFileSync(path.join(a.root,'memory/decisions.md'),'utf8'),/项目约定/)
  assert.ok(!fs.readFileSync(path.join(a.root,'memory/profile.md'),'utf8').includes(standard.summary))
})
test('preflight acknowledgements are mandatory, one-shot and scoped to the same session',t=>{
  const {start,before,call,send,after,a,stop}=pair(t,'antigravity')
  start()
  const batch={candidates:[result]}
  assert.deepEqual(before(batch,'seen'),{})
  assert.equal(send(batch).isError,false)
  assert.equal(send(batch).isError,true)
  assert.ok(receipt(a).resultNotice)
  assert.match(JSON.stringify(before(result)),/AM_/)
  stop()
  start('请复查热场。','second')
  const item=call(batch).items[0]
  start('请复查热场。','third')
  assert.match(JSON.stringify(before({...result,candidate:item.candidate})),/AM_CANDIDATE_STALE/)
  start('请检查图表。','fourth')
  assert.deepEqual(before(batch,'callx'),{})
  after(batch,'callx',{isError:true,content:[{type:'text',text:'Permission denied by user'}]})
  assert.equal(receipt(a).lastRejection.code,'CLIENT_DENIED')
  assert.match(JSON.stringify(before(batch)),/AM_TURN_RESTRICTED/)
})
test('a wrong reference in one item or an ambiguous attribution does not veto other admitted records',t=>{
  const {start,call,save,a,stop}=pair(t,'codex')
  start()
  const inaccurate={...result,source:'用户要求的记录'}
  const r=call({candidates:[inaccurate,rootCause]})
  assert.equal(r.items[0].status,'revise')
  assert.equal(r.items[0].field,'source')
  const f=call({candidates:[result],revise:r.items[0].candidate}).items[0]
  assert.equal(f.status,'ready')
  save(result,f.candidate)
  save(rootCause,r.items[1].candidate)
  stop()
  assert.equal(receipt(a).currentTurn.saves,2)
})

test('a stale evidence file closes only its slot before preview',t=>{
  const {a,start,before,call,save}=pair(t,'codex')
  start()
  const x=call({candidates:[result,rootCause]})
  fs.writeFileSync(path.join(a.root,result.ref),'新版本的热场记录已改变。')
  assert.match(JSON.stringify(before({...result,candidate:x.items[0].candidate})),/AM_STALE_PREVIEW/)
  save(rootCause,x.items[1].candidate)
  assert.deepEqual(receipt(a).outcome.items.map(x=>x.status),['review','saved'])
})
test('one-off instructions cannot authorize a project convention, and declined items do not get a new token',t=>{
  const {start,call,before}=pair(t,'codex')
  start('我希望这次只修改一下图注。')
  const one=call({candidates:[profile,{...profile,target:'convention'}]})
  assert.deepEqual(one.items.map(x=>x.status),['scope','scope'])
  assert.ok(!one.items.some(x=>x.candidate))
  assert.match(JSON.stringify(before({candidates:[{...profile,target:'decisions'}]})),/AM_TURN_RESTRICTED/)
})
test('formal denials report a safe trigger field on both adapters',t=>{
  for(const actor of ['codex','antigravity']){
    const {start,before}=pair(t,actor)
    start()
    const answer=JSON.stringify(before(profile))
    assert.match(answer,/AM_UNCONFIRMED_REQUEST/)
    assert.match(answer,/字段 kind/)
    assert.doesNotMatch(answer,/图注形式|fig.md/)
  }
})
test('an unacknowledged inspection cannot yield a scope approval or an automatic retry',t=>{
  const {a,start,before,send,stop}=pair(t,'codex')
  start()
  const input={candidates:[profile,result]}
  assert.deepEqual(before(input),{})
  assert.equal(send(input).isError,false)
  stop()
  assert.equal(receipt(a).outcome.status,'unknown')
})
test('identical proposals are recognized before admission and limits do not consume an extra write',t=>{
  const {start,call,save,before,a}=pair(t,'codex')
  start()
  const plans=call({candidates:[result,result,rootCause]})
  assert.deepEqual(plans.items.map(i=>i.status),['ready','exists','ready'])
  save(result,plans.items[0].candidate)
  assert.match(JSON.stringify(before({...result,candidate:plans.items[0].candidate})),/AM_CANDIDATE_STALE/)
  assert.equal(receipt(a).currentTurn.saves,1)
})

test('the stdio client gets bilingual safe diagnostics even if no hook delivered the error',t=>{
  const {send}=pair(t,'codex')
  const stale=send({candidates:[result]})
  assert.equal(stale.isError,true)
  assert.match(stale.content[0].text,/AM_CANDIDATE_STALE/)
  assert.equal(stale.structuredContent.retry,false)
  assert.ok(stale.structuredContent.reasonEn&&stale.structuredContent.location)
  const invalid=send({candidates:[{...profile,unknown:'PRIVATE_VALUE'}]})
  assert.equal(invalid.structuredContent.code,'BAD_ARGUMENTS')
  assert.doesNotMatch(JSON.stringify(invalid),/PRIVATE_VALUE|fig\.md/)
})

test('a fix is confined to the flagged fact, cannot mutate other claims and must preserve the evidence',t=>{
  const {start,before,call,a}=pair(t,'antigravity')
  const claim={kind:'limitation',text:'其他边界尚未覆盖。'}
  start()
  const original={...result,source:'用户要求保留工况'}
  const item=call({candidates:[original]}).items[0]
  assert.equal(item.status,'revise')
  const wrong={...result,summary:rootCause.summary}
  assert.match(JSON.stringify(before({candidates:[wrong],revise:item.candidate})),/AM_CANDIDATE_STALE/)
  start('请核对分项误差。')
  const withClaim={...result,claims:[claim,{kind:'limitation',text:'补充核对。'}]}
  const first=call({candidates:[{...withClaim,claims:[claim,{kind:'limitation',text:'路径 '+a.root}]}]}).items[0]
  assert.equal(first.code,'LOCAL_PATH')
  const swapped={...withClaim,claims:[{kind:'verified',text:'另一项结论。'},withClaim.claims[1]]}
  assert.match(JSON.stringify(before({candidates:[swapped],revise:first.candidate})),/AM_CANDIDATE_STALE/)
})
test('removing a spurious request label does not silently turn unsupported claims into verified evidence',t=>{
  const {start,call}=pair(t,'codex')
  start('请核对这份记录。')
  const wrong={...result,kind:'request',summary:'用户要求所有项目修改文件扩展名。'}
  const item=call({candidates:[wrong]}).items[0]
  assert.equal(item.status,'revise')
  const fixed=call({candidates:[{...result,summary:'所有项目都已改为统一文件扩展名。'}],revise:item.candidate}).items[0]
  assert.equal(fixed.status,'review')
  assert.equal(fixed.code,'SOURCE_UNRELATED')
  assert.equal(fixed.candidate,undefined)
})
test('preflight does not confuse one-time directions with a decision or a preference',t=>{
  const {start,call}=pair(t,'codex')
  for(const text of ['我希望仅本次报告采用短句。','I prefer short sentences for this task only.']){
    start(text)
    const items=call({candidates:[profile,{...profile,target:'decisions'}]}).items
    assert.deepEqual(items.map(x=>x.status),['scope','scope'])
  }
})
test('preflight is not a substitute for a direct tool receipt or for a user permission decision',t=>{
  const {start,before,after,a}=pair(t,'codex')
  start()
  assert.deepEqual(before(result,'result'),{})
  after(result,'result',{project:a.id,status:'preflight',inspection:'fake'})
  assert.equal(receipt(a).lastRejection.code,'TOOL_ERROR')
  start('请检查附件。')
  const batch={candidates:[result]}
  assert.deepEqual(before(batch,'inspect'),{})
  after(batch,'inspect',{isError:true,content:[{text:'[AM_INVALID_REFERENCE] Permission denied by user'}]})
  assert.equal(receipt(a).lastRejection.code,'CLIENT_DENIED')
})

test('batch receipts require a consumed invocation even when an unverified callback looks like a save',t=>{
  const {a,start,call,before,after,stop}=pair(t,'antigravity')
  start()
  const candidate=call({candidates:[result]}).items[0].candidate
  const preview=call({...result,candidate})
  const confirm={...result,candidate,confirm:preview.confirm}
  assert.deepEqual(before(confirm,'lost'),{})
  after(confirm,'lost',{project:a.id,status:'saved',file:'memory/progress.md',version:'00000000-0000-4000-a000-000000000000'})
  stop()
  assert.equal(receipt(a).currentTurn.saves,0)
  assert.equal(receipt(a).outcome.status,'unknown')
  assert.equal(receipt(a).lastRejection.code,'TOOL_ERROR')
})
test('a second correction cannot discard attribution checks or mark write calls as idempotent',async t=>{
  const {a,start,call}=pair(t,'codex')
  const {writeback}=await import('../lib/writeback-admin.mjs')
  const cfg={action:'privacy',scope:'project',values:{maxCorrections:2}}
  writeback(a,cfg,writeback(a,cfg).confirm)
  start()
  const first=call({candidates:[{...result,kind:'request',ref:'missing.md'}]}).items[0]
  const second=call({candidates:[{...result,ref:'missing.md'}],revise:first.candidate}).items[0]
  assert.equal(second.code,'INVALID_REFERENCE')
  const final=call({candidates:[{...result,ref:rootCause.ref}],revise:second.candidate}).items[0]
  assert.equal(final.code,'SOURCE_UNRELATED')
  assert.equal(final.status,'review')
  const {tools}=await import('../lib/protocol.mjs')
  assert.equal(tools.find(t=>t.name==='memory_record').annotations.idempotentHint,false)
})

test('legacy and batch responses have useful diagnostics even without a preview, including conflicts and risk review',async t=>{
  const {a,start,call,save}=pair(t,'codex')
  start()
  const same=call({candidates:[result,result]})
  assert.equal(same.items[1].status,'exists')
  assert.equal(same.items[1].code,'BATCH_DUPLICATE')
  assert.match(same.items[1].reason,/同批/)
  save(result,same.items[0].candidate)
  const {record}=await import('../lib/record.mjs')
  const duplicate=record(a,result)
  assert.equal(duplicate.help.code,'DUPLICATE')
  assert.equal(duplicate.help.retry,false)
  const conflict=record(a,{...result,summary:rootCause.summary})
  assert.equal(conflict.help.code,'NEEDS_MERGE')
  const risky={...rootCause,summary:'初步排查表格发现空白行，具体原因尚未验证。'}
  const draft=record(a,risky)
  const held=record(a,{...risky,confirm:draft.confirm})
  assert.equal(held.help.code,'REVIEW_REQUIRED')
  assert.match(held.help.location,/待复核/)
  assert.ok(held.help.actionEn)
})
test('an absolute local path cannot pass a direct write even if no preflight ran',async t=>{
  const {a}=pair(t,'antigravity')
  const {record}=await import('../lib/record.mjs')
  assert.throws(()=>record(a,{...result,summary:'网格复算结果位于 /tmp/fixture/sim.md。'}),/敏感|脱敏/)
})
