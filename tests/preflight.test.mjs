import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pair,profile,result,rootCause} from './batch-client.mjs'
import {receipt,recentReports} from '../lib/turns.mjs'
import {databaseFile} from '../lib/store.mjs'
import {projectWriteback} from '../lib/setup.mjs'
import {beginOutcome} from '../lib/outcomes.mjs'
import {preflight,response,binding} from '../lib/preflight.mjs'

function observations(a){
  const trials=[
    ['频率响应','低频扫频实测截止频率为二十赫兹。'],['采样偏移','逐点对齐时间戳后采样偏移减少两帧。'],
    ['光束宽度','刀口法实测焦平面光束直径为三毫米。'],['回波延迟','水槽对照组的回波比基线滞后九微秒。'],
    ['通带纹波','提高滤波器阶数后通带纹波降到百分之一。'],['谐振峰值','增加外接电容使主谐振峰向低频移动。'],
    ['转轴扭矩','力臂缩短一半后实测扭矩减半。'],['扫描步长','网格间隔缩小后扫描漏点数降至零。'],
    ['接触压力','更换密封垫使接触面压力恢复均匀。'],['温度漂移','恒温一小时后传感器零点漂移小于两格。'],
    ['端口阻抗','开路校准后端口阻抗稳定在五十欧姆。'],['磁通密度','霍尔探头沿中轴线移动时磁通密度逐步降低。'],
    ['脉冲能量','缩小驱动占空比后单次脉冲能量下降三成。'],['反射系数','加入匹配层后接口反射系数降低一半。'],
    ['光栅间距','显微图像显示相邻刻线间隔为六微米。'],['极化角度','检偏器转过直角时透射光强达到最小值。'],
    ['稳态电流','负载恒定时稳态电流保持在两安培。']]
  return trials.map(([title,summary],i)=>{
    const ref='trial-'+i+'.md'
    fs.writeFileSync(path.join(a.root,ref),summary)
    return {...result,ref,title,summary}
  })
}

for(const actor of ['codex','antigravity']){
  test(actor+' saves 7 of 8 research proposals with one pending scope, then continues past 16 receipts',t=>{
    const {a,b,run,start,call,save,stop}=pair(t,actor)
    run('cli',['category','research','--apply','-p',a.id])
    const findings=observations(a)
    start('请执行对照实验并复算各组误差。')
    for(const candidates of [[profile,...findings.slice(0,7)],findings.slice(7,15),findings.slice(15)]){
      const {items}=call({candidates})
      assert.deepEqual(items.map(i=>i.status),candidates.map(c=>c===profile?'scope':'ready'))
      for(const [i,c] of candidates.entries())if(c!==profile)save(c,items[i].candidate)
    }
    const duplicate=call({candidates:[findings[0]]}).items[0]
    assert.equal(duplicate.status,'exists')
    assert.equal(duplicate.candidate,undefined)
    const conflict=call({candidates:[{...findings[0],summary:'扩大频段后复测截止频率为三十赫兹。'}]}).items[0]
    assert.equal(conflict.code,'NEEDS_MERGE')
    assert.equal(conflict.candidate,undefined)
    stop()
    const info=receipt(a)
    assert.equal(info.currentTurn.saves,17)
    assert.equal(info.currentTurn.unreported,0)
    const saved=info.outcome.items.filter(i=>i.status==='saved')
    assert.equal(new Set(saved.map(x=>x.version)).size,17)
    assert.equal(info.outcome.items.at(-2).status,'exists')
    assert.equal(info.outcome.items.at(-1).reason,'conflict')
    const notes=p=>fs.readFileSync(path.join(p.root,'memory/progress.md'),'utf8')
    for(const c of findings){
      assert.equal(notes(a).split(c.summary).length,2)
      assert.ok(!notes(b).includes(c.summary))
    }
    start('请继续核对实验。')
    assert.equal(recentReports(a).find(x=>x.closed).items.length,20)
  })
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
test('a configured limit covers reservations and saves across batches, then resets on the next turn',t=>{
  const {a,start,call,save,stop}=pair(t,'codex')
  const [one,two,three]=observations(a),cfg={maxEntries:2}
  projectWriteback(a,cfg,projectWriteback(a,cfg).confirm)
  start()
  const first=call({candidates:[one]}).items[0]
  const second=call({candidates:[two,three]}).items
  assert.equal(second[0].status,'ready')
  assert.equal(second[1].code,'TURN_LIMIT')
  save(one,first.candidate)
  save(two,second[0].candidate)
  assert.equal(call({candidates:[rootCause]}).items[0].code,'TURN_LIMIT')
  stop()
  start('请复查表格。')
  assert.equal(call({candidates:[rootCause]}).items[0].status,'ready')
})
test('a later batch still checks privacy, evidence and the original correction allowance',t=>{
  const {start,call,before,save}=pair(t,'antigravity')
  start()
  save(rootCause,call({candidates:[rootCause]}).items[0].candidate)
  const issue=call({candidates:[{...result,ref:'absent.md'}]}).items[0]
  assert.equal(issue.code,'INVALID_REFERENCE')
  const last=call({candidates:[{...result,ref:'absent2.md'}],revise:issue.candidate}).items[0]
  assert.equal(last.status,'review')
  assert.match(JSON.stringify(before({candidates:[result]})),/AM_TURN_RESTRICTED/)
  start('请核对记录。')
  call({candidates:[profile]})
  const denied=JSON.stringify(before({candidates:[{...result,summary:'password=FAKE_PRIVATE_SNIPPET'}]}))
  assert.match(denied,/AM_SENSITIVE_RECORD/)
  assert.doesNotMatch(denied,/FAKE_PRIVATE_SNIPPET/)
  assert.match(JSON.stringify(before({candidates:[result]})),/AM_TURN_RESTRICTED/)
})

test('a repeated pending item gets no fresh token and cannot veto an independent finding in another batch',t=>{
  const {start,call,save}=pair(t,'codex')
  start()
  const first=call({candidates:[result,profile]})
  const second=call({candidates:[result,{...profile,target:'decisions'},rootCause]})
  assert.deepEqual(second.items.map(i=>i.status),['exists','blocked','ready'])
  assert.ok(!second.items[0].candidate&&!second.items[1].candidate)
  save(rootCause,second.items[2].candidate)
  save(result,first.items[0].candidate)
})

test('later preflights do not renew earlier tokens or hold expired reservations',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  const {a}=pair(t,'codex'),p={...a,writeback:{maxEntries:1}},s={sig:'synthetic',round:1}
  beginOutcome(p,s,{},'codex')
  const inspect=(item,id)=>{
    const input={candidates:[item]}
    assert.equal(preflight(p,s,input,id),null)
    const check=response(p,s,input,Date.now()).items[0]
    s.inspect=null
    assert.equal(check.status,'ready')
    return {...item,candidate:check.candidate}
  }
  const first=inspect(result,'first')
  t.mock.timers.tick(31*60000)
  const second=inspect(rootCause,'second')
  assert.equal(binding(p,s,first),null)
  assert.equal(binding(p,s,second).binding,second.candidate)
})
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
  assert.match(stale.content[0].text,/AM_HOOK_NOT_OBSERVED/)
  assert.ok(stale.content[0].text.includes(stale.structuredContent.diagnosticsLink))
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
