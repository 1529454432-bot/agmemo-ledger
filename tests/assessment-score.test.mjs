import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture} from './helpers.mjs'
import {pair,result} from './batch-client.mjs'
import {assess,evidence} from '../lib/evidence.mjs'
import {receipt} from '../lib/turns.mjs'
import {readNotes} from '../lib/notes.mjs'
import {writebackStatus} from '../lib/writeback-admin.mjs'
import {analyze} from '../lib/intent.mjs'
import {categoryNames} from '../lib/base.mjs'
import {screenProject} from '../lib/global-screen.mjs'

const code=[
  "test('export keeps columns and row order', () => {",
  '  const output = exportTable(rows)',
  '  assert.deepEqual(output.columns, columns)',
  '  assert.deepEqual(output.rows, rows)',
  '})'
]
const summary='验证导出表格后保留列名及原始行顺序。'
function example(t){
  const {a}=fixture(t)
  const check=(rows,text=summary)=>{
    fs.writeFileSync(path.join(a.root,'table.mjs'),rows.join('\n'))
    return assess(a,{...result,summary:text,ref:'table.mjs#L1-L'+rows.length})
  }
  return {a,check}
}
test('Chinese claims require observable aligned English assertions and disclose the review boundary',t=>{
  const {check}=example(t)
  const match=check(code)
  assert.ok(match.fingerprint)
  assert.ok(match.relevance.score>=70)
  assert.equal(match.relevance.kind,'assertions')
  assert.ok(match.risks.includes('CROSS_LANGUAGE'))
  for(const rows of [
    code.slice(0,2),code.map(s=>'// '+s),code.map(s=>s.replace('test(','test.skip(')),
    code.map(s=>s.replace('deepEqual','notDeepEqual')),code.map(s=>s.replace('deepEqual','deepStrictNotEqual')),
    [code[0],'  assert.equal(temperature, 50)','})'],code.filter(x=>!x.includes('output.rows')),
    ["test('export keeps columns and row order',()=>{})","test('unrelated',()=>{","assert.equal(output.columns, columns)","})"],
    code.map(s=>s.replace('output.rows, rows','output.rows, []')),
    code.map(s=>s.replace('output.rows, rows','output.rows.length, rows.length')),
    code.map(s=>s.replace('output.rows, rows','output.rows, rows.toReversed()')),
    code.map(s=>s.replace('output.rows, rows','rows, rows')),
    [code[0],'assert.throws(()=>exportTable(rows,columns))','})'],
    [code[0],'assert.ok(!matches(table.rows, table.columns))','})']
  ])assert.equal(check(rows).code,'SOURCE_UNRELATED',rows.join(' '))
  for(const text of ['验证导出表格后移除列名及原始行顺序。','验证导出表格后保留列名及原始行顺序，另测得电压 3 V。','验证导出表格后保留列名及原始行顺序，传输加密成功。'])
    assert.equal(check(code,text).code,'SOURCE_UNRELATED',text)
})
test('measured values belong to the corresponding assertion, not the union of numbers',t=>{
  const {check}=example(t)
  const observations=["test('power and temperature',()=>{","assert.equal(output.power, '2 mW')","assert.equal(output.temperature, 5)","})"]
  const measured='实测功率为 2 mW，温度等于 5。'
  assert.ok(check(observations,measured).fingerprint)
  for(const power of ["const title='2 mW'\nassert.equal(output.power, '2 MW')","assert.equal(other.power, '5 mW')\nassert.equal(output.current, '2 mW')"]){
    assert.equal(check(observations.with(1,power),measured).code,'SOURCE_UNRELATED')
  }
  const crossed=["test('input and output',()=>{",'assert.equal(value.voltage, 2)','assert.equal(value.current, 5)','})']
  assert.equal(check(crossed,'实测电压等于 5，电流等于 2。').code,'SOURCE_UNRELATED')
  assert.equal(check(crossed,'实测电压等于 5 且电流等于 2。').code,'SOURCE_UNRELATED')
})
test('an isolated set of assertions cannot lift a skipped host or contradict the claim',t=>{
  const {a,check}=example(t)
  check(code.map(s=>s.replace('test(','test.skip(')))
  assert.equal(assess(a,{...result,ref:'table.mjs#L2-L4',summary}).code,'SOURCE_UNRELATED')
  const rules=["test('update preserves exclusions',()=>{","assert.equal(change.excluded, 1)","assert.equal(change.guide, guide)","})"]
  assert.equal(check(rules,'验证更新指南时保留排除项。').relevance.kind,'assertions')
  for(const text of ['验证更新指南时取消排除项。','验证更新指南时删除排除项。','验证更新指南时对所有项目开放。',
    '验证更新指南时不保留排除项。','验证更新指南时忽略原排除项。','验证更新指南时丢弃原排除项。'])
    assert.equal(check(rules,text).code,'SOURCE_UNRELATED')
})
test('the weakest finding limits a multi-claim reference and disclosure remains a hard veto',t=>{
  const {a,check}=example(t)
  check(code)
  const entry={...result,ref:'table.mjs#L1-L5',summary,claims:[{kind:'verified',text:'实测模拟器在加电时完成电源电压采样。'}]}
  assert.equal(evidence(a,entry,{allowWeak:true}).code,'SOURCE_UNRELATED')
  assert.equal(check([...code,'保密']).code,'SENSITIVE_RECORD')
  assert.equal(check([...code,'However, this check failed.']).code,'SOURCE_UNRELATED')
})
const strong={...result,title:'网格误差复算',summary:'对照网格加密前后的数值仿真，复算得到相对误差小于千分之三。'}
const fixtures=[['两组网格的误差有多大？','QUESTION'],['开始扩散数值仿真。','NO_TASK']]
for(const actor of ['codex','antigravity']){
  test(actor+' binds a checked cross-language finding through preview, receipt and later inspection',t=>{
    const f=pair(t,actor)
    const file=path.join(f.a.root,'table.mjs')
    fs.writeFileSync(file,code.join('\n'))
    const item={...result,title:'表格导出列名与行序',summary,ref:'table.mjs#L1-L5',source:'表格导出校验'}
    f.start('请检查表格导出功能。')
    const [slot]=f.call({candidates:[item]}).items
    assert.equal(slot.status,'ready')
    assert.equal(slot.relevance.kind,'assertions')
    const entry={...item,candidate:slot.candidate}
    const preview=f.call(entry)
    assert.ok(preview.reviewRequired)
    assert.ok(preview.risks.some(x=>x.code==='CROSS_LANGUAGE'))
    assert.equal(f.call({...entry,confirm:preview.confirm,review:'checked'}).status,'saved')
    f.stop()
    const saved=writebackStatus(f.a).recent.flatMap(r=>r.items).find(row=>row.status==='saved')
    assert.deepEqual(saved.relevance,slot.relevance)
    const row=screenProject(f.a).find(r=>r.title===item.title)
    assert.equal(row?.code,'ELIGIBLE')
    fs.appendFileSync(file,'\n')
    assert.equal(screenProject(f.a).find(r=>r.key===row.key).code,'SOURCE_CHANGED')
  })
  for(const [prompt,code] of fixtures)test(actor+' scores observed '+code+' outcomes without treating the original prompt as authority',t=>{
    const f=pair(t,actor)
    assert.equal(analyze(prompt).code,code)
    fs.writeFileSync(path.join(f.a.root,strong.ref),strong.summary)
    assert.match(JSON.stringify(f.start(prompt)),/candidates/)
    const weak={...result,title:'话题介绍',summary:'网格热场的历史背景可以在下一次讨论中介绍。'}
    const {items}=f.call({candidates:[strong,weak]})
    assert.equal(items[0].status,'ready')
    assert.ok(items[0].value.score>=70)
    assert.ok(items[0].risks.includes(code))
    assert.equal(items[0].relevance.score,100)
    assert.ok(items[1].value.score<70)
    assert.equal(items[1].status,'review')
    assert.equal(items[1].candidate,undefined)
    f.save(strong,items[0].candidate)
    f.stop()
    const saved=writebackStatus(f.a).recent.flatMap(r=>r.items).find(row=>row.status==='saved')
    assert.deepEqual(saved.value,items[0].value)
    assert.ok(readNotes(f.a).some(x=>x.title===strong.title))
    assert.ok(!readNotes(f.b).some(x=>x.title===strong.title))
  })
  test(actor+' permits a fresh finding after classification during an unclaimed soft turn, never stale handles',t=>{
    const f=pair(t,actor)
    f.start(fixtures[1][0])
    f.run('cli',['category','research','--apply','-p',f.a.id])
    const {items}=f.call({candidates:[result]})
    assert.equal(items[0].status,'ready')
    assert.ok(items[0].risks.includes('NO_TASK'))
    assert.ok(items[0].risks.includes('CATEGORY_CHANGED'))
    f.save(result,items[0].candidate)
    assert.equal(receipt(f.a).currentTurn.saves,1)
    f.stop()
    f.start('请重新检查弧线。')
    const plan=f.call({candidates:[strong]}).items[0]
    f.run('cli',['category','general','--apply','-p',f.a.id])
    assert.match(JSON.stringify(f.before({...strong,candidate:plan.candidate})),/AM_CANDIDATE_STALE|AM_TURN_RESTRICTED/)
  })
  test(actor+' cannot transfer a decision or a bare handoff to a new category',t=>{
    for(const prompt of ['进入下一步','只读检查这个网格。','不要记录。','我决定采用新网格。']){
      const f=pair(t,actor)
      f.start(prompt)
      f.run('cli',['category','research','--apply','-p',f.a.id])
      assert.match(JSON.stringify(f.before({candidates:[result]})),/deny/)
    }
  })
}
test('ordinary verified evidence is scored in every category',t=>{
  const {a}=fixture(t)
  fs.writeFileSync(path.join(a.root,result.ref),result.summary)
  for(const category of Object.keys(categoryNames)){
    const r=assess({...a,category},result)
    assert.equal(r.relevance.score,100)
    assert.ok(r.value.score>=70)
  }
})
